<script lang="ts">
  import { chatFileLink } from '../lib/editorChats';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import SidebarToggle from './SidebarToggle.svelte';
  import { flushSync, tick, untrack } from 'svelte';
  import ChatPlan from './ChatPlan.svelte';
  import ChatFind from './ChatFind.svelte';
  import { diagramsIn } from '../lib/chatDiagrams';
  import type { Item, ModelAvatar, PlanItem, Provider } from '../../../shared/protocol';
  import { authorName, dayKey, dayLabel, folderPlace, isOutside, modelName, providerName } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import ActionMenu from './ActionMenu.svelte';
  import ChangesPanel from './ChangesPanel.svelte';
  import ContextPanel from './ContextPanel.svelte';
  import TasksPanel from './TasksPanel.svelte';
  import SubSessionsChip from './SubSessionsChip.svelte';
  import ChildReports from './ChildReports.svelte';
  import TurnSteps from './TurnSteps.svelte';
  import { isPlanCall } from '../lib/steps';
  import { HISTORY_EVENT, JUMP_EVENT } from '../lib/chatScroll';
  import { INITIAL_GROUPS, nextBatch, reuseGroups } from '../lib/chatGroups';
  import { artifacts } from '../lib/artifacts.svelte';
  import Avatar from './Avatar.svelte';
  import Composer from './Composer.svelte';
  import Entry from './Entry.svelte';
  import RawEntry from './RawEntry.svelte';
  import Markdown from './Markdown.svelte';
  import Message from './Message.svelte';
  import PermissionCard from './PermissionCard.svelte';
  import ProviderChip from './ProviderChip.svelte';
  import ProviderMark from './ProviderMark.svelte';
  import { getChat, setChat } from '../lib/chatContext';
  import type { ChatSession } from '../lib/chat.svelte';

  let { onmenu, embedded = false, editorFile, session, paneVisible = true }: {
    paneVisible?: boolean;
    onmenu?: () => void;
    embedded?: boolean;
    editorFile?: string;
    /** The pane's chat: the one on the left by default, or the one beside it. */
    session?: ChatSession;
  } = $props();

  /** The chat this shows. Everything inside (header chips, the conversation, the message box) reads it too. */
  // svelte-ignore state_referenced_locally
  const chat = session ?? getChat();
  setChat(chat);

  const plans = $derived(chat.items.filter((item): item is PlanItem => item.kind === 'plan' && !!(item.markdown || item.steps.length)));
  const latest = $derived(plans.at(-1));
  let planOpen = $state(false);
  let planButton = $state<HTMLButtonElement>();
  let backButton = $state<HTMLButtonElement>();

  async function togglePlan(open: boolean) {
    if (open && artifacts.panel === 'plans' && artifacts.panelChat === chat.id) artifacts.closePanel();
    planOpen = open;
    await tick();
    (open ? backButton : planButton)?.focus();
  }

  $effect(() => {
    chat.id;
    planOpen = false;
  });

  $effect(() => { if (!latest) planOpen = false; });

  let scroller = $state<HTMLElement>();
  let thread = $state<HTMLElement>();
  // Follow new output only while the reader is already at the bottom.
  let follow = true;
  /** How far the view is from the end of the conversation, as of the last scroll or resize. */
  let fromEnd = 0;
  /**
   * Until when a scroll away from the end counts as the person's: set by their
   * wheel, touch, keys or the scrollbar, and by code moving the view for them
   * (a match found, a diagram; see lib/chatScroll).
   */
  let movedUntil = 0;
  const moved = (ms = 1200) => {
    movedUntil = Math.max(movedUntil, performance.now() + ms);
  };
  /** Keys that scroll a page, when not typing. */
  const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);

  // The sidebar's title is the freshest one, so the two never disagree.
  const title = $derived(
    app.sessions.find((s) => s.sessionId === chat.id)?.title ?? chat.meta?.title ?? 'New chat',
  );

  const folder = $derived(chat.meta?.folder ?? '');
  /** A folder outside data/sessions goes by its own name, and is written out from the home folder (~/code/site). */
  const outside = $derived(isOutside(folder));
  const folderName = $derived(outside ? (folder.split('/').pop() ?? folder) : folder);
  const folderShown = $derived(outside ? folderPlace(folder, app.home) : folder);
  /** The chat's folder was deleted: it can be read, and continued once it has a folder again. */
  const gone = $derived(chat.meta?.folderMissing ?? false);
  /** Closes the chat tab in use (see App): not ⌘W, which is the browser's own. */
  const closeKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌃W' : 'Alt+W';

  /** This chat as the sidebar lists it. */
  const summary = $derived(chat.currentChat);
  /** What went wrong in this chat; the chat on the left also says what went wrong on the page as a whole. */
  const shownError = $derived(chat.error ?? (chat.pane === 'left' ? app.error : null));

  let finder = $state<ReturnType<typeof ChatFind>>();

  const actions = $derived(
    summary
      ? [
          { label: `Find in chat (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl+F'})`, run: () => void finder?.show() },
          { label: 'Rename…', run: () => startRename() },
          ...(gone || !chat.items.length ? [] : [{ label: 'Fork', run: () => void app.forkChat(summary.sessionId) }]),
          ...(gone ? [{ label: 'Recreate folder', run: () => void app.restoreFolder(summary.sessionId) }] : []),
          { label: 'Change folder…', run: () => (app.dialog = { kind: 'move', session: summary }) },
          ...(summary.archived
            ? [{ label: 'Take out of archive', run: () => void app.archiveChat(summary.sessionId, false) }]
            : gone
              ? []
              : [{ label: 'Archive', run: () => app.askArchive(summary) }]),
          { label: 'Delete…', danger: true, run: () => (app.dialog = { kind: 'delete', session: summary }) },
        ]
      : [],
  );

  // Renaming happens right in the header: the title turns into a field.
  let renaming = $state(false);
  let draftTitle = $state('');
  let titleField = $state<HTMLInputElement>();

  function startRename() {
    draftTitle = title;
    renaming = true;
  }

  $effect(() => {
    if (renaming) titleField?.select();
  });

  // Another chat was opened: an unfinished rename belonged to the old one.
  $effect(() => {
    chat.id;
    renaming = false;
  });

  async function finishRename() {
    if (!renaming) return;
    renaming = false;
    const next = draftTitle.trim();
    if (!next || next === title || !chat.id) return;
    try {
      await app.renameChat(chat.id, next);
    } catch (err) {
      chat.error = err instanceof Error ? err.message : String(err);
    }
  }

  type Group = {
    id: string;
    /** `parent`: a sub session's task from the chat that started it; `reports`: sub sessions' reports passed on. */
    kind: 'person' | 'model' | 'system' | 'switch' | 'parent' | 'reports';
    name: string;
    /** For the agent's turns: which agent wrote them. A chat that switched has turns from both. */
    provider: Provider;
    model?: string;
    persona?: ModelAvatar;
    ts?: number;
    /** Set on the first group of a calendar day. */
    day?: string;
    /** A step may start just before this group, even outside the rendered slice. */
    before?: string;
    items: Item[];
  };

  /**
   * The transcript as a chat shows it: everything one sender wrote in a row
   * sits under a single name. For Claude that is a whole turn, with its
   * thinking, tool calls and text.
   */
  const stepsView = $derived(app.chatView === 'steps');
  /** Pure raw: replies as plain text, as written (RawEntry). */
  const sourceView = $derived(app.chatView === 'source');

  /** The groups last shown, kept to compare the next ones with. */
  let shownGroups: Group[] = [];
  const groups = $derived.by(() => {
    let out: Group[] = [];
    let day = '';
    // The agent before the first switch, if the chat ever switched; otherwise the one it runs on.
    let provider: Provider = chat.items.find((item) => item.kind === 'divider')?.from ?? chat.provider;
    let turnModel: string | undefined;
    for (const item of chat.items) {
      // Calls that only update the checklist are shown through it. The Steps
      // view keeps them with the turn: a step starts after one of them.
      if (isPlanCall(item) && !stepsView) continue;
      if (item.kind === 'plan' && !item.steps.length && !item.markdown) continue;
      if (item.kind === 'divider') provider = item.to;
      const kind =
        item.kind === 'user'
          ? item.from
            ? 'parent'
            : item.reports
              ? 'reports'
              : 'person'
          : item.kind === 'notice'
            ? 'system'
            : item.kind === 'divider'
              ? 'switch'
              : 'model';
      const last = out.at(-1);
      if (item.kind === 'user' || item.kind === 'divider') turnModel = undefined;
      if (kind === 'model' && item.model) turnModel = item.model;
      const model = kind === 'model' ? turnModel : undefined;
      // Raw shows a plan as a message of its own; Steps keeps it with the turn's work.
      const apart = !stepsView && (item.kind === 'plan' || last?.items[0]?.kind === 'plan');
      if (last?.kind === kind && kind !== 'switch' && kind !== 'person' && kind !== 'parent' && kind !== 'reports' && !apart && last.persona?.name === item.persona?.name && last.persona?.portrait === item.persona?.portrait && (!last.model || last.model === model)) {
        last.model ??= model;
        last.items.push(item);
        continue;
      }
      const group: Group = { id: item.id, kind, name: '', provider, model, persona: item.persona, ts: item.ts, items: [item] };
      if (item.ts && dayKey(item.ts) !== day) {
        day = dayKey(item.ts);
        group.day = dayLabel(item.ts);
      }
      out.push(group);
    }
    // A run of checklist updates on its own (before a notice, say) has nothing to show.
    if (stepsView) {
      out = out.filter((group, index) => {
        if (group.items.some((item) => !isPlanCall(item))) return true;
        const next = out[index + 1];
        if (group.day && next && !next.day) next.day = group.day;
        return false;
      });
    }
    let before: string | undefined;
    for (const group of out) {
      group.before = before;
      before = group.items.at(-1)?.id;
      const first = group.items[0];
      if (group.kind === 'person') group.name = app.userName;
      else if (group.kind === 'system' || group.kind === 'reports') group.name = 'clack';
      else if (group.kind === 'parent' && first?.kind === 'user' && first.from) {
        group.provider = first.from.provider;
        group.name = first.from.model ? modelName(first.from.model) : providerName(first.from.provider);
        group.persona = first.from.persona;
      }
      else {
        group.name = authorName(group.model, group.items.find((item) => item.effort)?.effort, group.provider);
      }
    }
    // Groups that did not change stay the same objects, so their messages are not drawn again.
    shownGroups = reuseGroups(shownGroups, out);
    return shownGroups;
  });

  // Start at the newest messages once per chat. Keep whole turns together,
  // including steps and approvals, as more items arrive.
  const ready = $derived(!chat.opening && chat.meta?.sessionId === chat.id ? chat.id : null);
  let first = $derived(ready ? untrack(() => Math.max(0, groups.length - INITIAL_GROUPS)) : 0);
  // Switching between Steps and Raw during loading can reduce the group count.
  const visible = $derived(first ? groups.slice(Math.min(first, Math.max(0, groups.length - INITIAL_GROUPS))) : groups);

  function prepend(count: number) {
    const view = scroller;
    if (!view || !first) return;
    // Measure both sides of the same DOM update. An absolute position accounts
    // for any scroll anchoring the browser has already done.
    const distance = view.scrollHeight - view.scrollTop;
    // The wheel or scrollbar can move the view before its scroll event arrives.
    if (performance.now() < movedUntil && distance > view.clientHeight + 80) follow = false;
    flushSync(() => { first = Math.max(0, first - count); });
    view.scrollTop = follow ? view.scrollHeight : view.scrollHeight - distance;
  }

  function showHistory() {
    prepend(first);
  }

  $effect(() => {
    const view = scroller;
    if (!view || !ready || !untrack(() => first)) return;
    let batch = 10;
    function more() {
      if (!first) return;
      const start = performance.now();
      prepend(batch);
      batch = nextBatch(batch, performance.now() - start);
      if (first) frame = requestAnimationFrame(more);
    }
    // Give the newest messages a paint before starting the older ones.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(more); });
    view.addEventListener(HISTORY_EVENT, showHistory);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener(HISTORY_EVENT, showHistory);
    };
  });

  // Streaming text, the working indicator and questions for the person all belong to Claude's current turn.
  const live = $derived(chat.running || chat.drafts.length > 0 || chat.pending.length > 0);
  const lastIsModel = $derived.by(() => {
    const last = groups.at(-1);
    return last?.kind === 'model' && last.provider === chat.provider && last.persona?.name === chat.persona?.name && last.persona?.portrait === chat.persona?.portrait;
  });

  const streamingText = $derived(chat.drafts.filter(draft => draft.kind === 'text').map(draft => draft.text).join('\n\n'));

  function messageText(group: Group, streaming: string): string {
    const parts = group.items.flatMap(item => {
      if (item.kind === 'plan' && item.markdown) return [item.markdown];
      return item.kind === 'user' || (item.kind === 'text' && !item.parent) ? [item.text] : [];
    });
    if (streaming) parts.push(streaming);
    return parts.join('\n\n');
  }

  function openLocalLink(event: MouseEvent) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !chat.meta || !chat.id) return;
    const link = event.target instanceof Element && event.target.closest('.md a[href]');
    if (!link) return;
    const target = chatFileLink(link.getAttribute('href') ?? '', chat.meta.cwd);
    if (!target) return;
    event.preventDefault();
    chatFiles.show(target.path, { lines: target.lines }, chat.id);
  }

  function onscroll() {
    if (!scroller?.clientHeight) return;
    fromEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    // Back at the end, new output is followed again. Away from it, only when the person went there: the browser
    // moves the view by itself as a chat opens or renders, and that does not mean they left the end.
    if (fromEnd < 80) follow = true;
    else if (performance.now() < movedUntil) follow = false;
  }

  /** To the end of the conversation, now, and again once the browser has finished moving things itself. */
  function toEnd(id: string) {
    const view = scroller;
    if (!view || !follow || ready !== id) return;
    view.scrollTop = view.scrollHeight;
    requestAnimationFrame(() => {
      if (follow && ready === id) view.scrollTop = view.scrollHeight;
      requestAnimationFrame(() => {
        if (follow && ready === id) view.scrollTop = view.scrollHeight;
      });
    });
  }

  $effect(() => {
    chat.id;
    follow = true;
    movedUntil = 0;
  });

  // A chat opened (from the sidebar, a tab, a link): it is shown at its newest message, once its conversation is here.
  $effect(() => {
    const id = ready;
    if (id) void tick().then(() => toEnd(id));
  });

  // Code moving the conversation for the person (to a match, to a diagram) is them moving it.
  $effect(() => {
    const view = scroller;
    if (!view) return;
    const jump = () => {
      moved(2000);
      // The jump may precede the first scroll event or even the first paint.
      follow = false;
      requestAnimationFrame(onscroll);
    };
    view.addEventListener(JUMP_EVENT, jump);
    return () => view.removeEventListener(JUMP_EVENT, jump);
  });

  // Whenever the conversation grows or the view shrinks (the message box
  // growing as it is typed in or dragged taller, a phone keyboard opening),
  // keep the newest output in sight. Scrolled up, the view keeps its bottom
  // edge where it was instead, so the lines just above the message box stay
  // in sight rather than going under it.
  $effect(() => {
    const view = scroller;
    const content = thread;
    if (!view || !content) return;
    let height = view.clientHeight;
    const observer = new ResizeObserver(() => {
      if (!view.clientHeight) return;
      if (follow) view.scrollTop = view.scrollHeight;
      else if (view.clientHeight !== height) view.scrollTop = view.scrollHeight - view.clientHeight - fromEnd;
      height = view.clientHeight;
      fromEnd = view.scrollHeight - view.scrollTop - view.clientHeight;
    });
    observer.observe(view);
    observer.observe(content);
    return () => observer.disconnect();
  });

  // A finished reply counts as read once its chat is open and on screen: it then leaves the Active list.
  $effect(() => {
    const id = chat.id;
    if (!paneVisible || !id || !app.visible || chat.meta?.sessionId !== id) return;
    if (app.sessions.find((chat) => chat.sessionId === id)?.activity === 'done') chat.seen(id);
  });

  /** This chat's artifacts, for the button between Context and Background. */
  const chatArtifacts = $derived(artifacts.forChat(chat.id));
  /** The diagrams and charts drawn in this chat's replies, which the same panel shows. */
  const chatDiagrams = $derived(diagramsIn(chat.items));
  const chipTitle = $derived(
    [
      chatArtifacts.length ? `${chatArtifacts.length} ${chatArtifacts.length === 1 ? 'artifact' : 'artifacts'}` : '',
      chatDiagrams.length ? `${chatDiagrams.length} ${chatDiagrams.length === 1 ? 'diagram' : 'diagrams'}` : '',
    ]
      .filter(Boolean)
      .join(' and ') + ' in this chat, beside it',
  );
</script>

<svelte:window
  onkeydown={(event) => {
    if (!paneVisible) return;
    // Scrolling with the keys, outside a field being typed in.
    const target = event.target as HTMLElement | null;
    if (SCROLL_KEYS.has(event.key) && !target?.closest?.('input, textarea, select, [contenteditable]')) {
      moved();
      if (event.key === 'Home' && chat.pane === app.paneInUse) showHistory();
    }
  }}
/>

{#if !embedded}
<header class="pane-bar">
  {#if onmenu}
    <button class="icon-btn menu" aria-label="Open menu" onclick={onmenu}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M3 5.5h14M3 10h14M3 14.5h14" />
      </svg>
    </button>
    <SidebarToggle />
  {/if}
  {#if folder}<Avatar kind="folder" label={folderName} size={24} />{/if}
  {#if renaming}
    <input
      class="title-field"
      aria-label="Chat name"
      maxlength="120"
      bind:this={titleField}
      bind:value={draftTitle}
      onblur={finishRename}
      onkeydown={(event) => {
        if (event.key === 'Enter') void finishRename();
        else if (event.key === 'Escape') renaming = false;
      }}
    />
  {:else}
    <h1><button class="title" title={`${title} · Rename chat`} onclick={startRename}>{title}</button></h1>
  {/if}
  <p class="where">
    {#if chat.meta?.parent}
      <a class="family" href={`#/s/${chat.meta.parent.chatId}`} title={`Open parent chat · ${chat.meta.parent.title}`}>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3.5M4 7l4-4 4 4" /></svg>
        Parent chat
      </a>
    {:else if chat.meta?.forkOf}
      <a class="family" href={`#/s/${chat.meta.forkOf.chatId}`} title={`A fork of ${chat.meta.forkOf.title}. Open that chat.`}>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
          <circle cx="4.5" cy="3.5" r="1.6" /><circle cx="11.5" cy="3.5" r="1.6" /><circle cx="8" cy="12.5" r="1.6" />
          <path d="M4.5 5.1v1.4c0 1.4 1 2.2 2.3 2.6L8 9.4v1.5M11.5 5.1v1.4c0 1.4-1 2.2-2.3 2.6L8 9.4" />
        </svg>
        Fork
      </a>
    {/if}
    {#if summary}<ProviderChip />{/if}
    {#if summary && !gone}
      <ContextPanel />
      {#if chatArtifacts.length || chatDiagrams.length}
        <button class="artifacts-chip" aria-pressed={artifacts.panel === 'artifacts' && artifacts.panelChat === chat.id} title={chipTitle}
          onclick={() => artifacts.togglePanel(chat.id!, chatDiagrams.map((d) => d.key))}>
          {#if chatArtifacts.length}
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
              <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
              <path d="M2.5 7h15M6 10.5h4M6 13h6" />
            </svg>
            Artifacts <span class="n">{chatArtifacts.length}</span>
          {/if}
          {#if chatArtifacts.length && chatDiagrams.length}<span class="dot" aria-hidden="true">·</span>{/if}
          {#if chatDiagrams.length}
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
              <rect x="1.75" y="2" width="5" height="4" rx="1" /><rect x="9.25" y="10" width="5" height="4" rx="1" /><path d="M4.25 6v3.5a1 1 0 0 0 1 1h4" stroke-linecap="round" />
            </svg>
            Diagrams <span class="n">{chatDiagrams.length}</span>
          {/if}
        </button>
      {/if}
      {#if chat.provider !== 'antigravity'}<TasksPanel />{/if}
      <SubSessionsChip />
    {/if}
    {#if gone}
      <span class="archived" title="This chat's folder was deleted">Folder deleted</span>
    {:else if summary?.archived}
      <span class="archived">Archived</span>
    {/if}
  </p>
  {#if chat.id}
    <div class="plan-tabs">
      <button class="plan-tab" title="Browse saved plans from all chats" aria-pressed={artifacts.panel === 'plans' && artifacts.panelChat === chat.id}
        onclick={() => { planOpen = false; artifacts.togglePlans(chat.id!); }}>
        <span aria-hidden="true">📋</span> Plans
      </button>
      {#if latest}
        <button class="plan-tab plan-count" title="View this chat’s latest plan" aria-label="View latest plan in this chat"
          aria-pressed={planOpen} bind:this={planButton} onclick={() => togglePlan(!planOpen)}>
          {#if latest.steps.length}{latest.steps.filter(step => step.status === 'completed').length}/{latest.steps.length}{:else}Latest{/if}
        </button>
      {/if}
    </div>
  {/if}
  {#if summary && !gone}
    <ChangesPanel />
  {/if}
  {#if !app.connected}<span class="offline">Reconnecting…</span>{/if}
  {#if summary}<ActionMenu label="More for this chat" {actions} />{/if}
  {#if chat.pane === 'right'}
    <button class="icon-btn pane-btn" aria-label="Swap sides" title="Swap the two chats" onclick={() => app.swapPanes()}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.5 5.5h10.5M10.5 3l2.5 2.5L10.5 8M13.5 10.5H3M5.5 8 3 10.5 5.5 13" />
      </svg>
    </button>
    <button class="icon-btn pane-btn" aria-label="Close split" title="Back to one chat (this one stays a tab)" onclick={() => app.closeSplit()}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  {:else if app.panes.right}
    <button class="icon-btn pane-btn" title="Open editor on left" aria-label="Open editor on left" onclick={() => app.openEditor('#/edit', 'beside', chat.id ?? undefined)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
        <path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" /><path d="M9 4l3 3" />
      </svg>
    </button>
  {:else if app.route.name === 'session'}
    <button class="icon-btn pane-btn" aria-label="Open beside this chat"
      title={app.editorBeside ? 'Close the editor or open another chat' : 'Open the editor on the left or another chat on the right'}
      onclick={() => (app.paletteOpen = 'beside')}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
        <rect x="1.75" y="2.5" width="12.5" height="11" rx="2" />
        <path d="M8 2.5v11" />
        <path d="M10 8h2.5M11.25 6.75v2.5" stroke-linecap="round" />
      </svg>
    </button>
    <!-- The next tab shows in its place; with none, the chat window is empty until a chat is picked. -->
    <button class="icon-btn pane-btn" aria-label="Close this chat" title={`Close this chat (${closeKeys}). It keeps its place in the sidebar.`} onclick={() => { if (chat.id) app.closeTab(chat.id); }}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  {/if}
</header>
{/if}

{#snippet liveOutput()}
  {#each chat.drafts as draft (draft.id)}
    {#if draft.kind === 'text' && sourceView}
      <pre class="streaming raw-draft">{draft.text}</pre>
    {:else if draft.kind === 'text'}
      <div class="streaming"><Markdown text={draft.text} streaming /></div>
    {:else if draft.kind === 'thinking'}
      <p class="working"><span class="spinner"></span> Thinking…</p>
    {:else}
      <p class="working"><span class="spinner"></span> Preparing {draft.text}…</p>
    {/if}
  {/each}

  {#if chat.running && !chat.drafts.length && !chat.pending.length}
    <p class="working"><span class="spinner"></span> Working…</p>
  {/if}

  {#each chat.pending as request (request.id)}
    {#if !request.planId}<PermissionCard {request} />{/if}
  {/each}
{/snippet}

{#snippet planWithApproval(plan: PlanItem)}
  <ChatPlan {plan} />
  {#each chat.pending.filter(request => request.planId === plan.id) as request (request.id)}
    <PermissionCard {request} />
  {/each}
{/snippet}

<div class="workspace">
<div class="conversation" class:covered={planOpen && latest} inert={planOpen && !!latest}>
<ChatFind bind:this={finder} {scroller} {thread} paused={planOpen && !!latest} />
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div
  class="scroll"
  data-conversation={chat.id}
  onclick={openLocalLink}
  bind:this={scroller}
  {onscroll}
  onwheel={(event) => {
    moved();
    if (event.deltaY < 0 && scroller && scroller.scrollTop > 0 && follow) {
      follow = false;
      // A scrolling code block may consume the wheel without moving the chat.
      requestAnimationFrame(onscroll);
    }
  }}
  ontouchstart={() => moved()}
  ontouchmove={() => moved()}
  onpointerdown={() => moved()}
>
  <div class="thread" bind:this={thread}>
    {#if chat.opening}
      <p class="empty"><span class="spinner"></span> Loading conversation…</p>
    {:else if chat.meta && !chat.items.length}
      <div class="empty">
        <Avatar kind="folder" label={folderName} size={48} />
        <h2>{folderName}</h2>
        <p>This is the very beginning of this chat. {providerName(chat.provider)} will work in <code>{folderShown}</code>. What would you like to do?</p>
      </div>
    {/if}

    {#each visible as group (group.id)}
      {#if group.day}
        <div class="day" role="separator"><span>{group.day}</span></div>
      {/if}
      {#if group.kind === 'switch'}
        {@const item = group.items[0]}
        {#if item?.kind === 'divider'}
          <div class="switch" role="separator">
            <span>
              <ProviderMark provider={item.from} size={13} />
              {providerName(item.from)}{item.fromModel ? ` · ${modelName(item.fromModel)}` : ''}
              <span class="arrow" aria-label="to">→</span>
              <ProviderMark provider={item.to} size={13} />
              {providerName(item.to)}{item.toModel ? ` · ${modelName(item.toModel)}` : ''}
            </span>
            <small>The chat moved to {providerName(item.to)} here, and it was handed the conversation so far.</small>
          </div>
        {/if}
      {:else if group.kind === 'parent'}
        {@const item = group.items[0]}
        {#if item?.kind === 'user' && item.from}
          <Message kind="model" name={group.name} ts={group.ts} provider={group.provider} persona={group.persona} copyText={item.text}>
            <!-- The task a parent chat gave this one: a click away from the chat that sent it. -->
            <a class="from-parent" href={`#/s/${item.from.chatId}`} title="Open the chat that started this one">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3.5M4 7l4-4 4 4" /></svg>
              Parent chat{chat.meta?.parent?.chatId === item.from.chatId ? ` · ${chat.meta.parent.title}` : ''}
            </a>
            <div class="task"><Markdown text={item.text} /></div>
          </Message>
        {/if}
      {:else if group.kind === 'reports'}
        {@const item = group.items[0]}
        {#if item?.kind === 'user' && item.reports}
          <Message kind="system" name="clack" ts={group.ts}>
            <ChildReports reports={item.reports} />
          </Message>
        {/if}
      {:else}
        {@const current = live && lastIsModel && group === groups.at(-1)}
        <Message kind={group.kind} name={current && !group.model ? chat.modelName : group.name} ts={group.ts} provider={group.provider} persona={group.persona ?? (current ? chat.persona : undefined)}
          copyText={messageText(group, current ? streamingText : '')}>
          {#if stepsView && group.kind === 'model'}
            <TurnSteps items={group.items} before={group.before} live={current}
              agent={providerName(group.provider)} />
          {:else}
            {#each group.items as item (item.id)}
              {#if item.kind === 'plan' && sourceView}
                <RawEntry {item} />
                {#each chat.pending.filter(request => request.planId === item.id) as request (request.id)}
                  <PermissionCard {request} />
                {/each}
              {:else if item.kind === 'plan'}
                {@render planWithApproval(item)}
              {:else if sourceView}
                <RawEntry {item} />
              {:else}
                <Entry {item} />
              {/if}
            {/each}
          {/if}
          {#if current}
            {@render liveOutput()}
          {/if}
        </Message>
      {/if}
    {/each}

    {#if live && !lastIsModel}
      <!-- Nothing finished to take a name from yet, so this is signed with who is expected to answer. -->
      <Message kind="model" name={chat.modelName} provider={chat.provider} persona={chat.persona} copyText={streamingText}>
        {@render liveOutput()}
      </Message>
    {/if}

    {#if shownError}
      <p class="error" role="alert">
        {shownError}
        <button class="btn ghost" onclick={() => {
          chat.error = null;
          if (chat.pane === 'left') app.error = null;
        }}>Dismiss</button>
      </p>
    {/if}
  </div>
</div>

{#if chat.meta?.reportsWaiting && !chat.running}
  <!-- Reports held back near the plan's limit (or after many wake-ups today), for the person to send. -->
  <div class="held" role="status">
    <p>
      {chat.meta.reportsWaiting === 1 ? 'A sub session reported back' : `${chat.meta.reportsWaiting} sub sessions reported back`}.
      Clack held {chat.meta.reportsWaiting === 1 ? 'the report' : 'their reports'} instead of starting a turn, as the plan is near its limit. Send
      {chat.meta.reportsWaiting === 1 ? 'it' : 'them'} to {providerName(chat.provider)} when you are ready.
    </p>
    <button class="btn primary" onclick={() => chat.id && void app.sendReports(chat.id)}>Send {chat.meta.reportsWaiting === 1 ? 'report' : 'reports'}</button>
  </div>
{/if}

{#if gone && summary}
  <div class="gone" role="status">
    <p>
      The folder <code>{folderShown}</code> was deleted, so this chat is with the archived ones. You can read it; to carry on,
      create the folder again (empty) or move the chat to another folder.
    </p>
    <div class="gone-actions">
      <button class="btn primary" onclick={() => void app.restoreFolder(summary.sessionId)}>Recreate folder</button>
      <button class="btn" onclick={() => (app.dialog = { kind: 'move', session: summary })}>Change folder…</button>
    </div>
  </div>
{/if}

<Composer {editorFile} {embedded} />
</div>
{#if planOpen && latest}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="plan-reader" aria-label="Latest plan" onkeydown={(event) => {
    if (event.key === 'Escape') { event.stopPropagation(); void togglePlan(false); }
  }}>
    <div class="reader-bar">
      <button class="btn ghost" bind:this={backButton} onclick={() => togglePlan(false)}>← Back to chat</button>
    </div>
    <div class="reader-body">{@render planWithApproval(latest)}</div>
  </section>
{/if}
</div>

<style>
  .workspace, .conversation, .plan-reader { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; }
  .workspace { position: relative; }
  /* A reply arriving, in the Pure raw view: plain text as RawEntry shows it once it is whole. */
  .raw-draft {
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    font: 13px/1.5 var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  /* The find bar and its marks along the scrollbar sit over the conversation. */
  .conversation { position: relative; }
  .covered { visibility: hidden; }
  .plan-reader { position: absolute; inset: 0; background: var(--bg); }
  .reader-bar { padding: 6px 14px; border-bottom: 1px solid var(--border); }
  .reader-body { display: flex; flex-direction: column; gap: 12px; overflow: auto; padding: 16px; }
  .plan-tabs { display: flex; flex: none; border: 1px solid var(--border); border-radius: 6px; }
  .plan-tab {
    display: inline-flex; align-items: center; flex: none; gap: 5px;
    padding: 2px 6px; border: 0; border-radius: 5px;
    color: var(--text); background: transparent; font-size: 12px; font-weight: 600;
  }
  .plan-tab:hover, .plan-tab[aria-pressed="true"] { background: var(--accent-soft); }
  .plan-count { border-left: 1px solid var(--border); color: var(--muted); font-variant-numeric: tabular-nums; }
  h1 {
    flex: 1 1 0;
    min-width: 0;
  }

  .where {
    flex: 0 1 auto;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--muted);
    font-size: 13px;
  }

  h1:has(.title) {
    margin-left: -6px;
  }

  .title {
    display: block;
    max-width: 100%;
    margin: 0;
    padding: 2px 6px;
    border: 0;
    border-radius: 6px;
    background: none;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font: inherit;
    cursor: text;
  }

  .title:hover {
    background: var(--hover);
  }

  .title-field {
    flex: 0 1 420px;
    min-width: 0;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--bg);
    font-size: 18px;
    font-weight: 900;
  }

  .gone {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    margin: 0 16px 8px;
    padding: 10px 14px;
    border-radius: 8px;
    background: var(--sunken);
    font-size: 14px;
  }

  .gone p {
    flex: 1 1 280px;
    margin: 0;
  }

  .gone-actions {
    display: flex;
    gap: 8px;
  }

  .archived {
    margin-left: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--sunken);
    font-size: 12px;
    font-weight: 700;
    vertical-align: middle;
  }

  .offline {
    flex: none;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12.5px;
  }

  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  /* A short conversation sits just above the message box, as it would in any chat. */
  .thread {
    min-height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    padding: 16px 0 8px;
  }

  /* Where the chat moved to the other agent: a line across, with both agents on it. */
  .switch {
    display: grid;
    justify-items: center;
    gap: 4px;
    margin: 14px 0 8px;
    position: relative;
  }

  .switch::before {
    content: '';
    position: absolute;
    top: 14px;
    left: 0;
    right: 0;
    border-top: 1px dashed var(--border-strong);
  }

  .switch > span {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 14px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    background: var(--bg);
    font-size: 13px;
    font-weight: 700;
  }

  .switch .arrow {
    color: var(--muted);
  }

  .switch small {
    color: var(--muted);
    font-size: 12px;
  }

  .day {
    position: relative;
    display: grid;
    place-items: center;
    margin: 10px 0 6px;
  }

  .day::before {
    content: '';
    position: absolute;
    inset: 50% 0 auto;
    border-top: 1px solid var(--border);
  }

  .day span {
    position: relative;
    padding: 3px 14px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg);
    font-size: 13px;
    font-weight: 700;
  }

  .empty,
  .working {
    margin: 0;
    color: var(--muted);
  }

  .empty {
    padding: 8px 20px 20px;
  }

  .empty h2 {
    margin: 10px 0 2px;
    color: var(--text);
    font-size: 22px;
    font-weight: 900;
  }

  .empty p {
    margin: 0;
  }

  .empty code {
    font-family: var(--mono);
    font-size: 0.9em;
    color: var(--text);
  }

  .working {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
  }

  .error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 8px 20px 0;
    padding: 6px 6px 6px 12px;
    border-radius: 6px;
    background: var(--danger-soft);
    color: var(--danger);
  }

  :global(.pane.compact) .pane-bar {
    flex-wrap: wrap;
    gap: 4px 6px;
    padding-inline: 10px;
  }
  :global(.pane.compact) .where {
    order: 1;
    flex: 1 0 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }

  /* Give the title and its controls one row, and the chat metadata a second. */
  @media (max-width: 600px) {
    .pane-bar { flex-wrap: wrap; row-gap: 3px; }

    .where {
      order: 1;
      flex: 1 0 100%;
    }

    .where .archived {
      display: none;
    }
  }

  @media (max-width: 820px) {
    .empty {
      padding-left: 14px;
      padding-right: 14px;
    }

    .error {
      margin-left: 14px;
      margin-right: 14px;
    }
  }

  /* Looks like the Context and Background chips beside it. */
  .artifacts-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 6px 2px 5px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: none;
    color: inherit;
    font-size: 12px;
    vertical-align: middle;
  }

  .artifacts-chip:hover,
  .artifacts-chip[aria-pressed='true'] {
    border-color: var(--border-strong);
    background: var(--hover);
    color: var(--text);
  }

  .artifacts-chip .n {
    color: var(--text);
    font-weight: 700;
  }

  .family {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-right: 6px;
    padding: 2px 6px 2px 5px;
    border: 1px solid var(--border);
    border-radius: 5px;
    color: inherit;
    font-size: 12px;
    text-decoration: none;
    vertical-align: middle;
  }

  .family:hover {
    border-color: var(--border-strong);
    background: var(--hover);
    color: var(--text);
  }

  /* A sub session's task, from the chat that started it. */
  .from-parent {
    display: inline-flex;
    justify-self: start;
    width: fit-content;
    align-items: center;
    gap: 5px;
    margin: 0 0 4px;
    padding: 2px 8px 2px 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--text);
    font-size: 12.5px;
    text-decoration: none;
  }

  .from-parent:hover {
    text-decoration: underline;
  }

  .held {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0 16px 8px;
    padding: 10px 14px;
    border: 1px solid color-mix(in srgb, var(--attention) 50%, var(--border));
    border-radius: 10px;
    background: color-mix(in srgb, var(--attention) 10%, var(--surface));
  }

  .held p {
    flex: 1;
    margin: 0;
    font-size: 13.5px;
  }

  .artifacts-chip .dot {
    margin: 0 1px;
    color: var(--muted);
  }
</style>
