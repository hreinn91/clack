<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import type { FolderInfo, SessionSummary } from '../../../shared/protocol';
  import { ago, folderPath, folderPlace, isOutside, modelName, providerName, within } from '../lib/format';
  import { filterChatTree, groupRootChats, sidebarMatcher, splitLabel, type ChatFolder, type NameMatch } from '../lib/chatSearch';
  import { highlight } from '../lib/fuzzy';
  import type { SidebarSearch } from '../lib/sidebarSearch.svelte';
  import { app } from '../lib/state.svelte';
  import ActionMenu from './ActionMenu.svelte';
  import FileTree from './FileTree.svelte';
  import ProviderMark from './ProviderMark.svelte';
  import { nameOf } from '../lib/children';

  let { search, fuzzy }: { search: SidebarSearch; fuzzy: boolean } = $props();

  const OPEN_KEY = 'clack.tree';
  const COMPACT_KEY = 'clack.topFoldersOnly';
  let compact = $state(localStorage.getItem(COMPACT_KEY) === 'true');
  let compactFolds = $state<Record<string, boolean>>({});

  const CHILDREN_KEY = 'clack.hideChildChats';
  /** Chats other chats started are left out of the tree (they stay in Active, under the chat that started them). */
  let hideChildren = $state(localStorage.getItem(CHILDREN_KEY) === 'true');
  const anyChildren = $derived(app.sessions.some((chat) => chat.parent));

  function toggleChildren() {
    hideChildren = !hideChildren;
    try {
      localStorage.setItem(CHILDREN_KEY, String(hideChildren));
    } catch {
      // Still changed for now.
    }
  }

  /** Who a chat came from, for its tooltip: the chat that started it, or the one it was forked from. */
  function origin(chat: SessionSummary): string {
    const title = (id: string) => app.sessions.find((other) => other.sessionId === id)?.title;
    if (chat.parent) return `\nStarted by ${nameOf(chat.parent)}${title(chat.parent) ? ` · ${title(chat.parent)}` : ''}`;
    if (chat.forkOf) return `\nForked from ${title(chat.forkOf) ?? 'another chat'}`;
    return '';
  }

  function toggleCompact() {
    compact = !compact;
    try {
      localStorage.setItem(COMPACT_KEY, String(compact));
    } catch {
      // The layout can still be changed when browser storage is unavailable.
    }
  }

  /** Folders unfolded (true) or folded (false) by hand. Remembered by this browser. */
  function savedOpen(): Record<string, boolean> {
    try {
      const saved = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null') as Record<string, boolean> | null;
      if (saved && typeof saved === 'object') return saved;
      // Folders folded shut in the flat list this tree replaced stay shut.
      const old = JSON.parse(localStorage.getItem('clack.collapsed') ?? 'null') as Record<string, boolean> | null;
      if (old && typeof old === 'object') return Object.fromEntries(Object.keys(old).map((folder) => [folder, false]));
    } catch {
      // Nothing saved: folders with chats start unfolded, the rest folded.
    }
    return {};
  }

  // The sidebar's two modes: the chats, or (Edit mode) every file in the same folders.
  const editMode = $derived(app.editMode);

  /** The chats on screen: one, or two side by side. */
  const onScreen = $derived(new Set([app.left.id, app.right.id].filter((id): id is string => !!id)));

  /**
   * A click on a chat shows it in the pane in use (the link does that). ⌥-click
   * shows it on the right instead, and ⌘-click (Ctrl-click) opens it in a tab
   * in the background. Without stopping them, the browser would download the
   * link (⌥) or open it in a browser tab of its own (⌘).
   */
  function clickChat(event: MouseEvent, id: string) {
    if (event.button !== 0 || event.shiftKey) return;
    if (event.altKey) {
      event.preventDefault();
      app.openBeside(id);
    } else if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      app.openTab(id, true);
    }
  }

  /** A middle click opens a tab in the background, as it would in a browser. */
  function middleClickChat(event: MouseEvent, id: string) {
    if (event.button !== 1) return;
    event.preventDefault();
    app.openTab(id, true);
  }
  const LAST_CHAT_KEY = 'clack.lastChat';
  let lastChat = $state(localStorage.getItem(LAST_CHAT_KEY));
  $effect(() => {
    if (!app.sessionId) return;
    lastChat = app.sessionId;
    try {
      localStorage.setItem(LAST_CHAT_KEY, lastChat);
    } catch {
      // Not remembered this time.
    }
  });

  const returnChat = $derived.by(() => {
    if (app.editorChatId) return app.editorChatId;
    if (!lastChat || app.emptyChat?.sessionId === lastChat) return lastChat;
    return app.sessions.some((chat) => chat.sessionId === lastChat) ? lastChat : null;
  });
  const canSplit = $derived(app.route.name === 'session' || (app.route.name === 'edit' && !!returnChat));
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const splitTitle = $derived(!canSplit ? 'Open a chat to use the split editor'
    : app.route.name === 'edit' ? 'Show the editor to the left of your last chat'
    : `${app.editorBeside ? 'Close editor' : 'Open editor to the left of chat'} (${mac ? '⌘⌥Enter' : 'Ctrl+Alt+Enter'})`);

  function toggleSplit() {
    if (app.route.name === 'edit' && returnChat) app.openEditor(app.route.target, 'beside', returnChat);
    else app.toggleEditor();
  }

  /** Edit mode, on the file open last. */
  function toEdit() {
    if (app.editorBeside) app.editorSidebar = app.editorActive = true;
    else if (!editMode) app.openEditor();
  }

  /** Chat mode, back in the chat open last (or the new-chat page). */
  function toChats() {
    if (app.editorBeside) {
      if (app.editorExpanded) app.openEditor(app.editor!.target, 'beside');
      app.editorSidebar = app.editorActive = false;
      return;
    }
    if (!editMode) return;
    location.hash = returnChat ? `#/s/${returnChat}` : '#/new';
  }

  let opened = $state(savedOpen());
  let showArchived = $state(false);

  const ACTIVE_KEY = 'clack.activeOpen';
  /** The Active list is unfolded unless it was folded shut in this browser. */
  let showActive = $state(localStorage.getItem(ACTIVE_KEY) !== 'false');

  function toggleActive() {
    if (filterFolds) {
      filterFolds.set(activeSection, !activeOpen);
      return;
    }
    showActive = !showActive;
    try {
      localStorage.setItem(ACTIVE_KEY, String(showActive));
    } catch {
      // Not remembered this time.
    }
  }

  function remember() {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(opened));
    } catch {
      // Not remembered this time.
    }
  }

  // In Edit mode the search field finds files by name: the chats are not filtered by it.
  const query = $derived(app.editMode ? '' : app.search.trim());
  const matchName = $derived(sidebarMatcher(query, fuzzy));
  /** Folders that are the top of a git repository, by path. */
  const repos = $derived(new Map(app.folders.filter((folder) => folder.repo).map((folder) => [folder.name, folder])));
  const openFolder = $derived(app.route.name === 'new' ? app.route.folder : undefined);

  /** Put away by hand, or left without a folder when it was deleted. */
  const away = (chat: SessionSummary) => chat.archived || chat.missing;

  /** Which tree a folder belongs to: an added outside folder's path, or '' for data/sessions. */
  function treeOf(folder: string): string | undefined {
    if (!isOutside(folder)) return '';
    return app.roots.find((root) => within(folder, root.path))?.path;
  }

  /** The tree of one root: data/sessions ('') or an added outside folder (its absolute path). */
  function build(top: string): ChatFolder {
    const root: ChatFolder = { path: top, name: '', depth: -1, chats: [], children: [], total: 0, recent: 0 };
    const nodes = new Map<string, ChatFolder>([[top, root]]);
    const ensure = (path: string): ChatFolder => {
      const known = nodes.get(path);
      if (known) return known;
      const cut = path.lastIndexOf('/');
      const parent = ensure(cut === -1 ? '' : path.slice(0, cut));
      const node: ChatFolder = { path, name: path.slice(cut + 1), depth: parent.depth + 1, chats: [], children: [], total: 0, recent: 0 };
      parent.children.push(node);
      nodes.set(path, node);
      return node;
    };
    for (const folder of app.folders) if (treeOf(folder.name) === top) ensure(folder.name);
    // A chat's folder can be missing from the list (it is cut short in huge projects), so chats add their own.
    for (const chat of app.sessions) {
      if (!away(chat) && !(hideChildren && chat.parent) && treeOf(chat.folder) === top) ensure(chat.folder).chats.push(chat);
    }

    const finish = (node: ChatFolder) => {
      for (const child of node.children) finish(child);
      node.chats.sort((a, b) => b.lastModified - a.lastModified);
      node.total = node.chats.length + node.children.reduce((sum, child) => sum + child.total, 0);
      node.recent = Math.max(0, ...node.chats.map((chat) => chat.lastModified), ...node.children.map((child) => child.recent));
      // Folders with chats first, the most recently used at the top; the rest by name.
      node.children.sort((a, b) => Number(b.total > 0) - Number(a.total > 0) || b.recent - a.recent || a.name.localeCompare(b.name));
    };
    finish(root);
    return root;
  }

  const tree = $derived(build(''));
  /** The added outside folders, each with its tree. */
  const outsideTrees = $derived(app.roots.map((root) => ({ root, tree: build(root.path) })));

  const folderLabel = (folder: string) => isOutside(folder) ? folderPlace(folder, app.home) : folder;
  const subfolderLabel = (folder: string, root: string) => root ? folder.slice(root.length + 1) : folder;

  const chatMatches = $derived.by(() => {
    const matches = new Map<string, NameMatch>();
    if (matchName) {
      for (const chat of app.sessions) {
        const place = folderLabel(chat.folder);
        let match = matchName(chat.title, place, 'chat');
        if (!match && compact && !away(chat) && inFocus(chat.folder)) {
          const root = focusTree?.path ?? treeOf(chat.folder);
          if (root !== undefined) {
            const relative = subfolderLabel(chat.folder, root);
            const location = matchName(relative, '', 'folder');
            if (location) match = { inName: [], inPlace: location.inName.map(i => i + place.length - relative.length) };
          }
        }
        if (match) matches.set(chat.sessionId, match);
      }
    }
    return matches;
  });

  function includesChat(chat: SessionSummary): boolean {
    return !query || chatMatches.has(chat.sessionId);
  }

  const layoutRoot = (root: ChatFolder) => compact ? groupRootChats(root) : root;
  const managedLayout = $derived(layoutRoot(tree));
  const outsideLayout = $derived(outsideTrees.map(({ root, tree }) => ({ root, tree: layoutRoot(tree) })));
  const visibleTree = $derived(filterChatTree(managedLayout, matchName, chatMatches, folderLabel));
  const visibleOutside = $derived(outsideLayout.flatMap(({ root, tree }) => {
    const visible = filterChatTree(tree, matchName, chatMatches, folderLabel);
    return visible ? [{ root, tree: visible }] : [];
  }));

  // ---- focus mode: one folder and what is inside it, nothing above it or beside it ----

  /** A folder in a tree, by its path. */
  function findFolder(node: ChatFolder, path: string): ChatFolder | undefined {
    if (node.path === path) return node;
    const next = node.children.find((child) => path === child.path || path.startsWith(`${child.path}/`));
    return next ? findFolder(next, path) : undefined;
  }

  /** A folder lifted to the top of the tree, everything in it lifted with it. */
  function lifted(node: ChatFolder, depth = -1): ChatFolder {
    return { ...node, depth, children: node.children.map((child) => lifted(child, depth + 1)) };
  }

  /** The focused folder at the top of a tree of its own; null when nothing is focused (or it is not there yet). */
  const focusTree = $derived.by(() => {
    const folder = app.focus;
    if (folder === null) return null;
    const top = treeOf(folder);
    const base = top === '' ? tree : outsideTrees.find((each) => each.root.path === top)?.tree;
    const found = top === undefined || !base ? undefined : findFolder(base, folder);
    return found ? lifted(found) : null;
  });
  const focusLayout = $derived(focusTree ? layoutRoot(focusTree) : null);
  const visibleFocus = $derived(focusLayout ? filterChatTree(focusLayout, matchName, chatMatches, folderLabel) : null);
  /** The focused folder's name, and where it is. */
  const focusLabel = $derived(focusTree ? splitLabel(focusTree.path === '' ? 'data/sessions' : folderLabel(focusTree.path)) : null);
  /** A folder inside the focused one (every folder, when nothing is focused). */
  const inFocus = (folder: string) =>
    !focusTree || (focusTree.path === '' ? !isOutside(folder) : within(folder, focusTree.path));

  /** Each query has its own temporary folds. Browsing matches never overwrites the saved tree. */
  const filterFolds = $derived(matchName ? new SvelteMap<string | symbol, boolean>() : null);
  const activeSection = Symbol('active');
  const archiveSection = Symbol('archive');
  const activeOpen = $derived(filterFolds?.get(activeSection) ?? showActive);
  const archiveOpen = $derived(filterFolds ? filterFolds.get(archiveSection) ?? true : showArchived);

  function isOpen(node: ChatFolder): boolean {
    if (filterFolds) return filterFolds.get(node.path) ?? Boolean(node.chats.length || node.children.length);
    if (compact) return compactFolds[node.path] ?? true;
    return opened[node.path] ?? (node.depth === -1 || node.total > 0);
  }

  function toggle(node: ChatFolder) {
    const open = !isOpen(node);
    if (filterFolds) filterFolds.set(node.path, open);
    else if (compact) compactFolds[node.path] = open;
    else {
      opened[node.path] = open;
      remember();
    }
  }

  function toggleArchive() {
    if (filterFolds) filterFolds.set(archiveSection, !archiveOpen);
    else showArchived = !showArchived;
  }

  /** Order in the Active list: what needs you first, then replies to read, then what is still being written. */
  const ACTIVITY_ORDER = { waiting: 0, done: 1, working: 2 } as const;
  /** Chats whose agent is writing a reply, waiting for you, or done with one you have not opened yet. */
  const active = $derived(
    app.sessions
      .filter((chat) => chat.activity && includesChat(chat))
      .sort((a, b) => ACTIVITY_ORDER[a.activity!] - ACTIVITY_ORDER[b.activity!] || (b.activityAt ?? 0) - (a.activityAt ?? 0)),
  );
  const unreadCount = $derived(active.filter((chat) => chat.activity === 'done').length);
  const waitingCount = $derived(active.filter((chat) => chat.activity === 'waiting').length);

  const ACTIVITY_LABEL = { working: 'Working', waiting: 'Needs you', done: 'Done' } as const;

  /**
   * The Active list with sub sessions under the chat that started them, so a
   * chat that started five does not fill it: "Release prep · 5 sub sessions".
   * A parent is listed for its children even while it is quiet itself.
   */
  const activeRows = $derived.by(() => {
    const byId = new Map(app.sessions.map((chat) => [chat.sessionId, chat]));
    const kids = new Map<string, SessionSummary[]>();
    const rows: SessionSummary[] = [];
    for (const chat of active) {
      const parent = chat.parent ? byId.get(chat.parent) : undefined;
      if (parent) kids.set(parent.sessionId, [...(kids.get(parent.sessionId) ?? []), chat]);
      else rows.push(chat);
    }
    for (const id of kids.keys()) if (!rows.some((row) => row.sessionId === id)) rows.push(byId.get(id)!);
    const rank = (chat: SessionSummary) =>
      Math.min(chat.activity ? ACTIVITY_ORDER[chat.activity] : 3, ...(kids.get(chat.sessionId) ?? []).map((kid) => ACTIVITY_ORDER[kid.activity!]));
    return rows.sort((a, b) => rank(a) - rank(b)).map((chat) => ({ chat, kids: kids.get(chat.sessionId) ?? [] }));
  });
  /** Groups of sub sessions unfolded in the Active list. One with a child that needs you starts unfolded. */
  const openGroups = new SvelteMap<string, boolean>();

  /** What a group of sub sessions is up to, in a few words: "3 working, 1 needs you". */
  function groupSum(kids: SessionSummary[]): string {
    const count = (activity: keyof typeof ACTIVITY_LABEL) => kids.filter((kid) => kid.activity === activity).length;
    return [
      count('waiting') ? `${count('waiting')} need${count('waiting') === 1 ? 's' : ''} you` : '',
      count('working') ? `${count('working')} working` : '',
      count('done') ? `${count('done')} done` : '',
    ].filter(Boolean).join(', ');
  }

  /** How long ago, said in a tooltip: "for 3 min", "2 h ago". */
  function since(chat: SessionSummary): string {
    if (!chat.activityAt) return '';
    const when = ago(chat.activityAt);
    if (chat.activity === 'done') return when === 'now' ? 'Finished just now' : `Finished ${when} ago`;
    return when === 'now' ? 'Started just now' : `Started ${when} ago`;
  }

  const archived = $derived(app.sessions.filter(chat => away(chat) && includesChat(chat) && inFocus(chat.folder)));

  // ---- making a folder ----------------------------------------------------------

  /** The folder a new folder is being typed into; '' for the top level, null when none is. */
  let creating = $state<string | null>(null);
  let newName = $state('');
  let createError = $state('');
  let saving = $state(false);
  /** The folder just made, marked for a moment so it is easy to spot. */
  let fresh = $state('');

  const newPath = $derived(folderPath(newName));

  async function startCreate(parent: string) {
    creating = parent;
    newName = '';
    createError = '';
    // Reveal the destination so the new folder will be visible even if its name differs from the filter.
    app.search = '';
    const top = treeOf(parent) ?? '';
    if (compact) {
      compactFolds[top] = true;
    } else {
      let path = parent;
      while (path !== top) {
        opened[path] = true;
        path = path.slice(0, Math.max(top.length, path.lastIndexOf('/')));
      }
      opened[top] = true;
      remember();
    }
    await tick();
    document.querySelector<HTMLInputElement>('.new-folder input')?.focus();
  }

  function stopCreate() {
    if (!saving) creating = null;
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (creating === null || saving) return;
    if (!newPath) return stopCreate();
    saving = true;
    createError = '';
    try {
      const name = await app.createFolder(creating ? `${creating}/${newPath}` : newPath);
      opened[name] = true;
      remember();
      creating = null;
      fresh = name;
      setTimeout(() => {
        if (fresh === name) fresh = '';
      }, 2500);
      await tick();
      document.querySelector('.folder.fresh')?.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      createError = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
    }
  }

  function actions(chat: SessionSummary) {
    return [
      // A chat on screen is open in a tab already.
      ...(onScreen.has(chat.sessionId) ? [] : [{ label: 'Open in new tab', run: () => app.openTab(chat.sessionId, false) }]),
      { label: 'Rename…', run: () => (app.dialog = { kind: 'rename', session: chat }) },
      { label: 'Fork', run: () => void app.forkChat(chat.sessionId) },
      ...(chat.missing ? [{ label: 'Recreate folder', run: () => void app.restoreFolder(chat.sessionId) }] : []),
      { label: 'Change folder…', run: () => (app.dialog = { kind: 'move', session: chat }) },
      ...(chat.archived
        ? [{ label: 'Take out of archive', run: () => void app.archiveChat(chat.sessionId, false) }]
        : chat.missing || chat.imported
          ? []
          : [{ label: 'Archive', run: () => app.askArchive(chat) }]),
      ...(chat.imported && chat.archived ? [] : [{
        label: chat.imported ? 'Remove from Clack…' : 'Delete…', danger: !chat.imported,
        run: () => (app.dialog = { kind: 'delete', session: chat }),
      }]),
    ];
  }
</script>

{#snippet marked(text: string, positions?: number[])}
  {#if positions?.length}
    {#each highlight(text, positions) as part, i (i)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
  {:else}{text}{/if}
{/snippet}

{#snippet folderIcon(withChats: boolean)}
  {#if withChats}
    <!-- A folder that chats work in: filled, with a speech bubble cut out of it. -->
    <svg class="icon chats" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        fill-rule="evenodd"
        d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25zM5.5 7a.75.75 0 0 0-.75.75v1.5c0 .41.34.75.75.75h.5v1l1.4-1h3.1c.41 0 .75-.34.75-.75v-1.5A.75.75 0 0 0 10.5 7z"
      />
    </svg>
  {:else}
    <svg class="icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
      <path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />
    </svg>
  {/if}
{/snippet}

{#snippet repoBadge(repo: FolderInfo)}
  <span class="repo" aria-label={`Git repository${repo.branch ? `, on branch ${repo.branch}` : ''}`}>
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.75" />
      <circle cx="4.5" cy="12.5" r="1.75" />
      <circle cx="11.5" cy="5.5" r="1.75" />
      <path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2.5 3-6 3.75" />
    </svg>
    {#if repo.branch}<span class="branch">{repo.branch}</span>{/if}
  </span>
{/snippet}

{#snippet newChatIcon()}
  <svg style:color="var(--side-new-chat)" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8.5 2.75H4A1.75 1.75 0 0 0 2.25 4.5v5.25c0 .97.78 1.75 1.75 1.75h1v2.25l3-2.25h3A1.75 1.75 0 0 0 12.75 9.75V7.5" />
    <path d="M12.25 1.5v4.5M10 3.75h4.5" />
  </svg>
{/snippet}

{#snippet focusIcon()}
  <svg style:color="var(--side-focus)" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">
    <circle cx="8" cy="8" r="4.75" />
    <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
    <path d="M8 1.25v2M8 12.75v2M1.25 8h2M12.75 8h2" />
  </svg>
{/snippet}

{#snippet focusButton(folder: string, shown: string)}
  <button class="tool" aria-label={`Focus on ${shown}`} title="Focus on this folder: hide every other one" onclick={() => app.setFocus(folder)}>
    {@render focusIcon()}
  </button>
{/snippet}

{#snippet newFolderIcon()}
  <svg style:color="var(--side-new-folder)" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 13H3c-.7 0-1.25-.55-1.25-1.25v-7.5C1.75 3.55 2.3 3 3 3h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25V8" />
    <path d="M12 10v4.5M9.75 12.25h4.5" />
  </svg>
{/snippet}

{#snippet chatRow(chat: SessionSummary, depth: number | null, rootPath?: string)}
  <li class="chat" data-chat={chat.sessionId} class:active={onScreen.has(chat.sessionId)} style:--depth={depth ?? 0} class:flat={depth === null}>
    <a
      href={`#/s/${chat.sessionId}`}
      aria-current={onScreen.has(chat.sessionId) ? 'page' : undefined}
      onclick={(event) => clickChat(event, chat.sessionId)}
      onauxclick={(event) => middleClickChat(event, chat.sessionId)}
      title={`${chat.title}\nRuns on ${providerName(chat.provider)}${chat.model ? ` · ${modelName(chat.model)}` : ''}\nFolder: ${chat.folder}${chat.missing ? ' (deleted)' : ''} · ${ago(chat.lastModified)}${origin(chat)}`}
    >
      <span
        class="dot"
        class:busy={chat.activity === 'working'}
        class:waiting={chat.activity === 'waiting'}
        class:done={chat.activity === 'done'}
        aria-label={chat.activity ? ACTIVITY_LABEL[chat.activity] : undefined}
      ></span>
      <span class="agent {chat.provider}" aria-label={`On ${providerName(chat.provider)}`}><ProviderMark provider={chat.provider} size={11} /></span>
      {#if chat.parent}<span class="child-mark" aria-label="Started by another chat">↳</span>{/if}
      <span class="label" class:unread={chat.activity === 'done'}>{@render marked(chat.title, chatMatches.get(chat.sessionId)?.inName)}</span>
      {#if depth === null}
        <span class="where" class:gone={chat.missing}>{@render marked(folderLabel(chat.folder), chatMatches.get(chat.sessionId)?.inPlace)}</span>
        {#if chat.missing}<span class="tag" title="This chat's folder was deleted">deleted</span>{/if}
      {:else if compact && rootPath !== undefined && chat.folder !== rootPath}
        {@const relative = subfolderLabel(chat.folder, rootPath)}
        {@const start = folderLabel(chat.folder).length - relative.length}
        <span class="where" title={folderPlace(chat.folder, app.home)}>{@render marked(relative, chatMatches.get(chat.sessionId)?.inPlace.map(i => i - start))}</span>
      {/if}
    </a>
    <span class="more">
      <!-- Fork: a copy of the chat with its whole conversation, to take another way. -->
      <button class="tool fork" aria-label={`Fork ${chat.title}`} title="Fork: a copy of this chat, to take another way" onclick={() => void app.forkChat(chat.sessionId)}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
          <circle cx="4.5" cy="3.5" r="1.6" /><circle cx="11.5" cy="3.5" r="1.6" /><circle cx="8" cy="12.5" r="1.6" />
          <path d="M4.5 5.1v1.4c0 1.4 1 2.2 2.3 2.6L8 9.4v1.5M11.5 5.1v1.4c0 1.4-1 2.2-2.3 2.6L8 9.4" />
        </svg>
      </button>
      <ActionMenu label={`More for ${chat.title}`} actions={actions(chat)} chrome />
    </span>
  </li>
{/snippet}

{#snippet activeRow(chat: SessionSummary, child: boolean, kids: SessionSummary[] = [])}
  <!-- A quiet parent shows how its children stand instead. -->
  {@const shown = chat.activity ?? (kids.some((kid) => kid.activity === 'waiting') ? 'waiting' : kids.some((kid) => kid.activity === 'working') ? 'working' : 'done')}
  <li class="chat flat activity-row" class:active={onScreen.has(chat.sessionId)} class:child>
    <a
      href={`#/s/${chat.sessionId}`}
      aria-current={onScreen.has(chat.sessionId) ? 'page' : undefined}
      onclick={(event) => clickChat(event, chat.sessionId)}
      onauxclick={(event) => middleClickChat(event, chat.sessionId)}
      title={`${chat.title}\n${chat.activity ? ACTIVITY_LABEL[chat.activity] : `Its sub sessions: ${groupSum(kids)}`}${since(chat) ? ` · ${since(chat)}` : ''}\nFolder: ${chat.folder}${origin(chat)}`}
    >
      <span class="status {shown}" aria-hidden="true">
        {#if shown === 'done'}
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2.5 6.5l2.25 2.25L9.5 3.75" />
          </svg>
        {:else if shown === 'waiting'}
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="5" y="1.75" width="2" height="5.5" rx="1" /><circle cx="6" cy="9.5" r="1.15" /></svg>
        {:else}
          <span class="spin"></span>
        {/if}
      </span>
      {#if child}<span class="child-mark" aria-hidden="true">↳</span>{/if}
      <span class="agent {chat.provider}" aria-label={`On ${providerName(chat.provider)}`}><ProviderMark provider={chat.provider} size={11} /></span>
      <span class="label" class:unread={chat.activity === 'done'}>{@render marked(chat.title, chatMatches.get(chat.sessionId)?.inName)}</span>
      {#if chat.activity}<span class="state {chat.activity}">{ACTIVITY_LABEL[chat.activity]}</span>{/if}
    </a>
  </li>
{/snippet}

{#snippet newFolderRow(depth: number)}
  <li class="new-folder" style:--depth={depth}>
    <form onsubmit={create}>
      {@render folderIcon(false)}
      <input
        type="text"
        aria-label={creating ? `New folder in ${creating}` : 'New folder'}
        placeholder="folder-name"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        maxlength="80"
        disabled={saving}
        bind:value={newName}
        onkeydown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            stopCreate();
          }
        }}
        onblur={() => {
          if (!newName.trim()) stopCreate();
        }}
      />
    </form>
    {#if createError}
      <p class="hint error" role="alert">{createError}</p>
    {:else if newPath}
      <p class="hint">{creating ? `${folderPlace(creating, app.home)}/` : 'data/sessions/'}<strong>{newPath}</strong> · Enter to create</p>
    {/if}
  </li>
{/snippet}

{#snippet folderRow(node: ChatFolder)}
  {@const open = isOpen(node)}
  {@const own = node.chats.length > 0}
  {@const repo = repos.get(node.path)}
  <li>
    <div
      class="folder"
      class:active={node.path === openFolder}
      class:fresh={node.path === fresh}
      class:quiet={node.total === 0}
      class:holds={own}
      style:--depth={node.depth}
    >
      <button
        class="name"
        aria-expanded={open}
        title={`${folderPlace(node.path, app.home)}${repo ? `\nGit repository${repo.branch ? `, on ${repo.branch}` : ''}` : ''}${own ? `\n${node.chats.length} chat${node.chats.length === 1 ? '' : 's'} work here` : ''}`}
        onclick={() => toggle(node)}
      >
        <svg class="chevron" class:open width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
          <path d="M3 1.5 7.5 5 3 8.5z" />
        </svg>
        {@render folderIcon(own)}
        {#if repo}{@render repoBadge(repo)}{/if}
        <span class="label">{@render marked(node.name, node.matched)}</span>
        {#if own}
          <span class="count" aria-label={`${node.chats.length} chats`}>{node.chats.length}</span>
        {:else if !open && node.total}
          <span class="count below" aria-label={`${node.total} chats in folders inside`}>{node.total}</span>
        {/if}
      </button>
      <button class="tool" aria-label={`New chat in ${node.path}`} title="New chat in this folder" onclick={() => void app.newSession(node.path)}>
        {@render newChatIcon()}
      </button>
      <button class="tool" aria-label={`New folder in ${node.path}`} title="New folder inside this one" onclick={() => void startCreate(node.path)}>
        {@render newFolderIcon()}
      </button>
      {@render focusButton(node.path, node.name)}
      <button class="tool danger" aria-label={`Delete folder ${node.path}`} title="Delete this folder" onclick={() => (app.deletingFolder = node.path)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5M4 4.25l.6 8.6c.05.66.6 1.15 1.25 1.15h4.3c.66 0 1.2-.5 1.25-1.15l.6-8.6M6.75 7v4.25M9.25 7v4.25" />
        </svg>
      </button>
    </div>
    {#if open}
      <ul class="kids" style:--depth={node.depth}>
        {#each node.chats as chat (chat.sessionId)}
          {@render chatRow(chat, node.depth + 1)}
        {/each}
        {#if creating === node.path}
          {@render newFolderRow(node.depth + 1)}
        {/if}
        {#each node.children as child (child.path)}
          {@render folderRow(child)}
        {/each}
        {#if !node.chats.length && !node.children.length && creating !== node.path}
          <li class="none" style:--depth={node.depth + 1}>{query ? 'No matching items inside' : 'No chats here yet'}</li>
        {/if}
      </ul>
    {/if}
  </li>
{/snippet}

{#if !editMode || !app.search.trim()}
<section class="activity" class:idle={!active.length}>
  <button class="heading fold" aria-expanded={activeOpen} onclick={toggleActive}>
    <svg class="chevron" class:open={activeOpen} width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
      <path d="M3 1.5 7.5 5 3 8.5z" />
    </svg>
    <h2>Active</h2>
    {#if active.length}<span class="count">{active.length}</span>{/if}
    <span class="sums">
      {#if waitingCount}<span class="sum waiting" title="Waiting for your answer">{waitingCount} need{waitingCount === 1 ? 's' : ''} you</span>{/if}
      {#if unreadCount}<span class="sum done" title="Finished replies you have not opened yet">{unreadCount} done</span>{/if}
    </span>
  </button>
  {#if activeOpen}
    <ul>
      {#each activeRows as row (row.chat.sessionId)}
        {@render activeRow(row.chat, false, row.kids)}
        {#if row.kids.length}
          {@const open = openGroups.get(row.chat.sessionId) ?? row.kids.some((kid) => kid.activity === 'waiting')}
          <li class="group">
            <button class="group-toggle" aria-expanded={open} onclick={() => openGroups.set(row.chat.sessionId, !open)}
              title={open ? 'Hide its sub sessions' : 'Show its sub sessions'}>
              <svg class="chevron" class:open width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" /></svg>
              {row.kids.length} sub {row.kids.length === 1 ? 'session' : 'sessions'}<span class="group-sum">{groupSum(row.kids)}</span>
            </button>
          </li>
          {#if open}
            {#each row.kids as kid (kid.sessionId)}{@render activeRow(kid, true)}{/each}
          {/if}
        {/if}
      {:else}
        <li class="none">{query ? 'No matching active chats' : 'No chats are working right now'}</li>
      {/each}
    </ul>
  {/if}
</section>
{/if}

<section>
  <div class="mode-controls">
    {#if !editMode}
      <button type="button" class="layout-toggle" role="switch" aria-label="Top folders only" aria-checked={compact}
        title={compact ? 'Top folders only · Switch to the full tree' : 'Show top folders only'} onclick={toggleCompact}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 3h4l1 1.5h6.5V9H2z" />
          {#if compact}<path d="M3 11.5h10M3 14h10" />{:else}<path d="M4 10v3h3m2 0h4" />{/if}
        </svg>
      </button>
    {/if}
    {#if !editMode && anyChildren}
      <button type="button" class="layout-toggle" role="switch" aria-label="Hide sub sessions" aria-checked={hideChildren}
        title={hideChildren ? 'Sub sessions are hidden from the tree (they show in Active) · Show them' : 'Hide sub sessions (chats other chats started) from the tree'} onclick={toggleChildren}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3.5 2.5v5.5a2 2 0 0 0 2 2H12" /><path d="m9.5 7.5 2.5 2.5-2.5 2.5" />
          {#if hideChildren}<path d="M2 14 14 2" />{/if}
        </svg>
      </button>
    {/if}
    <div class="modes" role="tablist" aria-label="What the sidebar shows">
      <button role="tab" aria-label="Chat mode" aria-selected={!editMode} title="The chats, folder by folder" onclick={toChats}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
          <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
        </svg>
        <span>Chat<span class="mode-word">{' mode'}</span></span>
      </button>
      <button role="tab" aria-label="Edit mode" aria-selected={editMode} title="Every file in these folders, to open and edit" onclick={toEdit}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" /><path d="M9 4l3 3" />
        </svg>
        <span>Edit<span class="mode-word">{' mode'}</span></span>
      </button>
    </div>
    <button type="button" class="layout-toggle" role="switch" aria-label="Editor to the left of chat"
      aria-checked={app.editorBeside} disabled={!canSplit} title={splitTitle} onclick={toggleSplit}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="1.25" y="2.25" width="13.5" height="11.5" rx="1.75" />
        <path d="M8.5 2.5v11M3.5 5.5h2.75m-2.75 2.4h1.75m-1.75 2.4h2.75" />
      </svg>
    </button>
  </div>

  {#if editMode}
    <FileTree {search} />
  {:else}

  <ul class="tree">
    {#if focusTree && focusLabel}
      {@const repo = repos.get(focusTree.path)}
      {@const shown = visibleFocus ?? { ...focusTree, chats: [], children: [], matched: undefined }}
        <!-- Focus mode: the focused folder heads the tree, highlighted, with the way back to every folder on its row. -->
        <li class="focused">
          <div class="folder root" class:active={focusTree.path === openFolder} class:fresh={focusTree.path === fresh} style:--depth={-1}>
            <span class="name" title={focusTree.path === '' ? 'data/sessions' : folderPlace(focusTree.path, app.home)}>
              <span class="spacer" aria-hidden="true"></span>
              {@render folderIcon(focusTree.chats.length > 0)}
              {#if repo}{@render repoBadge(repo)}{/if}
              <span class="label">{@render marked(focusLabel.name, shown.matched)}{#if focusLabel.pre}<span class="pre in">{focusLabel.pre.replace(/\/$/, '')}</span>{/if}</span>
            </span>
            {#if focusTree.path !== ''}
              <button class="tool" aria-label={`New chat in ${focusLabel.name}`} title="New chat in this folder" onclick={() => void app.newSession(focusTree.path)}>
                {@render newChatIcon()}
              </button>
            {/if}
            <button class="tool" aria-label={`New folder in ${focusLabel.name}`} title="New folder inside this one" onclick={() => void startCreate(focusTree.path)}>
              {@render newFolderIcon()}
            </button>
            <button class="tool unfocus" aria-pressed="true" aria-label={`Leave focus on ${focusLabel.name}`} title="Leave focus: show every folder again" onclick={() => app.setFocus(null)}>
              {@render focusIcon()}
            </button>
          </div>
          <ul class="kids" style:--depth={-1}>
            {#if creating === focusTree.path}
              {@render newFolderRow(0)}
            {/if}
            {#each shown.chats as chat (chat.sessionId)}
              {@render chatRow(chat, 0, shown.path)}
            {/each}
            {#each shown.children as node (node.path)}
              {@render folderRow(node)}
            {/each}
            {#if !shown.chats.length && !shown.children.length && creating !== focusTree.path}
              <li class="none" style:--depth={0}>{query ? `Nothing in ${focusLabel.name} matches “${query}”` : 'No chats here yet'}</li>
            {/if}
          </ul>
        </li>
    {:else}
    {#if visibleTree}
      {@const rootOpen = isOpen(visibleTree)}
      <li>
        <div class="folder root" class:quiet={visibleTree.total === 0} style:--depth={-1}>
          <button
            class="name"
            aria-expanded={rootOpen}
            title={`data/sessions: every chat works in a folder in here${visibleTree.total ? ` (${visibleTree.total} chat${visibleTree.total === 1 ? '' : 's'})` : ''}`}
            onclick={() => toggle(visibleTree)}
          >
            <svg class="chevron" class:open={rootOpen} width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
              <path d="M3 1.5 7.5 5 3 8.5z" />
            </svg>
            <svg class="icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
              <path d="M3.75 2.5h2.5l1.25 1.25h4.75c.55 0 1 .45 1 1v1" />
              <path d="M1.75 6.75c0-.55.45-1 1-1h3l1.25 1.25h6.25c.55 0 1 .45 1 1v4.75c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1z" />
            </svg>
            <span class="label"><span class="pre">data/</span>{@render marked('sessions', visibleTree.matched)}</span>
            {#if (compact || !rootOpen) && visibleTree.total}
              <span class="count below" aria-label={`${visibleTree.total} chats inside`}>{visibleTree.total}</span>
            {/if}
          </button>
          {@render focusButton('', 'data/sessions')}
          <button class="tool shown" aria-label="New folder in data/sessions" title="New folder in data/sessions" onclick={() => void startCreate('')}>
            {@render newFolderIcon()}
          </button>
        </div>
        {#if rootOpen}
          <ul class="kids" style:--depth={-1}>
            {#if creating === ''}
              {@render newFolderRow(0)}
            {/if}
            {#each visibleTree.chats as chat (chat.sessionId)}
              {@render chatRow(chat, 0, visibleTree.path)}
            {/each}
            {#each visibleTree.children as node (node.path)}
              {@render folderRow(node)}
            {/each}
            {#if !visibleTree.chats.length && !visibleTree.children.length && creating !== ''}
              <li class="none" style:--depth={0}>{query ? 'No matching items inside' : compact ? 'No chats here yet' : 'No folders yet. Make one with the button on this row, or start a chat.'}</li>
            {/if}
          </ul>
        {/if}
      </li>
    {/if}

    <!-- Each folder added from elsewhere on this computer has a tree of its own. -->
    {#each visibleOutside as { root, tree: top } (root.path)}
      {@const open = isOpen(top)}
      {@const label = splitLabel(root.label)}
      {@const repo = repos.get(root.path)}
      <li class="outside">
        <div
          class="folder root"
          class:quiet={top.total === 0}
          class:active={root.path === openFolder}
          class:fresh={root.path === fresh}
          class:gone={root.missing}
          style:--depth={-1}
        >
          <button
            class="name"
            aria-expanded={open}
            title={`${root.path}\nA folder added from this computer${repo ? `\nGit repository${repo.branch ? `, on ${repo.branch}` : ''}` : ''}${root.missing ? '\nIt is not there any more' : ''}`}
            onclick={() => toggle(top)}
          >
            <svg class="chevron" class:open width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
              <path d="M3 1.5 7.5 5 3 8.5z" />
            </svg>
            <!-- A folder with an arrow out of it: it lives elsewhere on this computer. -->
            <svg class="icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 13H3c-.7 0-1.25-.55-1.25-1.25v-7.5C1.75 3.55 2.3 3 3 3h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25V7.5" />
              <path d="M10.5 13.5l4-4M11.5 9.5h3v3" />
            </svg>
            {#if repo}{@render repoBadge(repo)}{/if}
            <span class="label">{@render marked(label.name, top.matched)}{#if label.pre}<span class="pre in">{label.pre.replace(/\/$/, '')}</span>{/if}</span>
            {#if (compact || !open) && top.total}
              <span class="count below" aria-label={`${top.total} chats inside`}>{top.total}</span>
            {/if}
          </button>
          {#if !root.missing}
            <button class="tool" aria-label={`New chat in ${root.label}`} title="New chat in this folder" onclick={() => void app.newSession(root.path)}>
              {@render newChatIcon()}
            </button>
            <button class="tool" aria-label={`New folder in ${root.label}`} title="New folder inside this one" onclick={() => void startCreate(root.path)}>
              {@render newFolderIcon()}
            </button>
            {@render focusButton(root.path, root.label)}
          {/if}
          <button class="tool" aria-label={`Remove ${root.label} from clack`} title="Remove from clack (the files stay)" onclick={() => (app.removingRoot = root)}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </div>
        {#if open}
          <ul class="kids" style:--depth={-1}>
            {#each top.chats as chat (chat.sessionId)}
              {@render chatRow(chat, 0, top.path)}
            {/each}
            {#if creating === root.path}
              {@render newFolderRow(0)}
            {/if}
            {#each top.children as node (node.path)}
              {@render folderRow(node)}
            {/each}
            {#if root.missing}
              <li class="none" style:--depth={0}>This folder is not there any more.</li>
            {:else if !top.chats.length && !top.children.length && creating !== root.path}
              <li class="none" style:--depth={0}>{query ? 'No matching items inside' : 'No chats here yet'}</li>
            {/if}
          </ul>
        {/if}
      </li>
    {/each}
    {/if}
  </ul>
  {#if compact && fresh}
    <p class="none" role="status">Created {folderLabel(fresh)}</p>
  {/if}
  {#if query && !focusTree && !visibleTree && !visibleOutside.length && !archived.length && !active.length}
    <p class="none" role="status">No chats or folders match “{query}”.</p>
  {/if}

    <a
      class="new"
      href={focusTree && focusTree.path !== '' ? `#/new/${encodeURIComponent(focusTree.path)}` : '#/new'}
      title={focusLabel && focusTree?.path !== '' ? `A new chat in ${focusLabel.name}` : 'A new chat, in a folder you pick'}
    >
      <!-- Drawn, not typed: a "+" from the font sits below the middle of its tile. -->
      <span class="plus" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <path d="M6 1.5v9M1.5 6h9" />
        </svg>
      </span>
      <span class="label">New chat</span>
    </a>
    {#if app.outsideFolders}
      <a class="new" href="#/new-elsewhere" title="Pick a folder anywhere on this computer for chats to work in">
        <span class="plus" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
            <path d="M8 13H3c-.7 0-1.25-.55-1.25-1.25v-7.5C1.75 3.55 2.3 3 3 3h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25V7.5" />
            <path d="M10.5 13.5l4-4M11.5 9.5h3v3" />
          </svg>
        </span>
        <span class="label">Add a folder from this computer</span>
      </a>
    {/if}
  {/if}
</section>

{#if archived.length && !editMode}
  <section>
    <button class="heading fold" aria-expanded={archiveOpen} onclick={toggleArchive}>
      <svg class="chevron" class:open={archiveOpen} width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
        <path d="M3 1.5 7.5 5 3 8.5z" />
      </svg>
      <h2>Archived</h2>
      <span class="count">{archived.length}</span>
    </button>
    {#if archiveOpen}
      <ul>
        {#each archived as chat (chat.sessionId)}
          {@render chatRow(chat, null)}
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  /* The agent a chat runs on, in its colour, small enough not to crowd the title. */
  .agent {
    display: grid;
    place-items: center;
    flex: none;
    color: var(--provider-claude);
    opacity: 0.85;
  }

  .agent.codex {
    color: var(--provider-codex);
  }

  .agent.antigravity {
    color: var(--provider-antigravity);
  }

  section + section {
    margin-top: 14px;
  }

  .heading {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 4px 4px 8px;
  }

  .heading h2 {
    flex: 1;
  }

  .mode-controls {
    display: flex;
    align-items: center;
    gap: 2px;
    margin: 2px 4px 10px;
    padding: 3px;
    border-radius: 9px;
    background: var(--chrome-hover);
  }

  .modes {
    container-type: inline-size;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .modes button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border-radius: 7px;
    color: var(--chrome-muted);
    font-size: 13.5px;
    font-weight: 600;
    white-space: nowrap;
    transition: background 0.12s, color 0.12s;
  }

  .modes button:hover:not([aria-selected='true']) {
    color: var(--chrome-strong);
  }

  .modes button[aria-selected='true'] {
    background: var(--chrome-selected);
    color: var(--chrome-strong);
    box-shadow: 0 1px 2px rgb(0 0 0 / 18%), inset 0 0 0 1px color-mix(in srgb, var(--chrome-selected-bar) 30%, transparent);
  }

  .modes button[aria-selected='true'] svg {
    color: var(--chrome-selected-bar);
  }

  .layout-toggle {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: none;
    padding: 0;
    border-radius: 6px;
    color: var(--chrome-muted);
  }

  .layout-toggle:disabled {
    cursor: default;
    opacity: 0.45;
  }

  .layout-toggle:enabled:hover,
  .layout-toggle[aria-checked='true'] {
    background: var(--chrome-selected);
    color: var(--chrome-strong);
  }

  .layout-toggle[aria-checked='true'] {
    color: var(--chrome-selected-bar);
    box-shadow: inset 0 -2px currentColor;
  }

  @container (max-width: 210px) {
    .modes button { padding: 0 2px; gap: 3px; font-size: 13px; }
  }

  @container (max-width: 169px) {
    .modes .mode-word { display: none; }
  }

  @container (max-width: 113px) {
    .modes button span { display: none; }
  }

  h2 {
    margin: 0;
    color: var(--chrome-text);
    font-size: 15px;
    font-weight: 700;
  }

  button {
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
  }

  .fold {
    width: 100%;
    border-radius: 6px;
  }

  .fold h2 {
    flex: none;
  }

  .fold:hover {
    background: var(--chrome-hover);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .tree {
    margin-bottom: 4px;
  }

  /* Inside the tree everything sits one step in from data/sessions, the root row. */
  .tree .folder,
  .tree .chat,
  .tree .new-folder {
    --indent: calc(8px + (var(--depth, 0) + 1) * 14px);
  }

  .tree .none {
    padding-left: calc(8px + (var(--depth, 0) + 1) * 14px + 16px);
  }

  /* A thin line down from each open folder's arrow, along everything inside it. */
  .kids {
    position: relative;
  }

  .kids::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 6px;
    left: calc(8px + (var(--depth, 0) + 1) * 14px + 4.5px);
    border-left: 1px solid color-mix(in srgb, var(--chrome-text) 40%, transparent);
    pointer-events: none;
  }

  .folder.root {
    color: var(--chrome-strong);
  }

  .root .name {
    font-weight: 800;
  }

  /* Where an added folder is, after its name, quieter and cut short first. */
  .pre.in {
    margin-left: 6px;
    font-size: 12px;
    font-weight: 400;
  }

  /* An added outside folder's tree sits a little apart from the one above it. */
  .tree > .outside {
    margin-top: 6px;
  }

  .folder.root.gone .label {
    text-decoration: line-through;
    opacity: 0.7;
  }

  .pre {
    color: var(--chrome-muted);
    font-weight: 500;
  }

  .folder,
  .chat {
    --indent: calc(8px + var(--depth, 0) * 14px);
    display: flex;
    align-items: center;
    border-radius: 6px;
  }

  .folder:hover,
  .folder:focus-within,
  .chat:hover,
  .chat:focus-within {
    background: var(--chrome-hover);
  }

  .folder {
    margin-top: 1px;
    color: var(--chrome-text);
    transition: background 0.4s;
  }

  /* Folders with no chats anywhere inside step back, so the ones that matter stand out. */
  .folder.quiet {
    color: var(--chrome-muted);
  }

  .folder.holds {
    color: var(--chrome-strong);
  }

  .folder.fresh {
    background: var(--chrome-tile);
  }

  /* The open one: a soft tint of the theme's highlight, with a bar of it at the left edge. */
  .folder.active,
  .chat.active {
    position: relative;
    background: var(--chrome-selected);
    color: var(--chrome-strong);
  }

  .folder.active::after,
  .chat.active::after {
    content: '';
    position: absolute;
    top: 6px;
    bottom: 6px;
    left: 0;
    width: 3px;
    border-radius: 3px;
    background: var(--chrome-selected-bar);
    pointer-events: none;
  }

  .name,
  .chat a {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 6px 0 var(--indent);
    border-radius: 6px;
    color: inherit;
    text-decoration: none;
  }

  .name {
    font-weight: 600;
  }

  .holds .name {
    font-weight: 700;
  }

  .name svg,
  .heading svg {
    flex: none;
  }

  /* A chat sits under its folder's name, in line with it. */
  .chat a {
    padding-left: calc(var(--indent) + 16px);
  }

  .chat.flat a {
    padding-left: 8px;
  }

  .chevron {
    opacity: 0.7;
    transition: transform 0.1s;
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .icon.chats {
    color: var(--presence);
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .where {
    flex: 0 1 auto;
    max-width: 45%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font: 11.5px var(--mono);
    opacity: 0.7;
  }

  .where.gone {
    text-decoration: line-through;
  }

  mark {
    background: transparent;
    color: inherit;
    font-weight: 800;
    text-decoration: underline;
    text-decoration-color: var(--chrome-selected-bar);
    text-underline-offset: 2px;
  }

  .tag {
    flex: none;
    padding: 0 5px;
    border: 1px solid currentColor;
    border-radius: 4px;
    font-size: 10.5px;
    line-height: 15px;
    opacity: 0.75;
  }

  .count {
    flex: none;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--chrome-hover);
    font-size: 11.5px;
    font-weight: 700;
    line-height: 17px;
  }

  /* The top of a git repository: a branch icon and the branch it is on, in a quiet pill. */
  .repo {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 3px;
    min-width: 0;
    max-width: 40%;
    padding: 0 6px 0 5px;
    border: 1px solid var(--chrome-tile);
    border-radius: 999px;
    color: var(--chrome-muted);
    font: 500 11px/16px var(--mono);
  }

  .repo svg {
    flex: none;
  }

  .branch {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* While the row's buttons are out the name needs the room: the branch steps aside, the icon stays. */
  .folder:hover .branch,
  .folder:focus-within .branch {
    display: none;
  }

  .folder:hover .repo,
  .folder:focus-within .repo {
    padding: 0 4px;
  }

  .count.below {
    background: none;
    font-weight: 500;
    opacity: 0.8;
  }

  /* Where a person's presence would be: hollow when the chat is idle, lit while Claude is working in it. */
  .dot {
    flex: none;
    width: 9px;
    height: 9px;
    border: 1.5px solid currentColor;
    border-radius: 50%;
    opacity: 0.55;
  }

  /* In the tree the dots share the green of the chat folders, so chats are easy to spot. Archived ones stay quiet. */
  .chat:not(.flat) .dot {
    border-color: var(--presence);
    opacity: 1;
  }

  .dot.busy {
    border-color: var(--presence);
    background: var(--presence);
    opacity: 1;
    animation: pulse 1.2s ease-in-out infinite;
  }

  /* The Active list: what each agent is up to, at a glance. Greyed out while nothing is. */
  .activity.idle h2 {
    color: var(--chrome-muted);
  }

  .activity .none {
    padding-left: 30px;
  }

  .sums {
    display: flex;
    gap: 4px;
    margin-left: auto;
  }

  .sum {
    padding: 0 6px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    line-height: 17px;
    white-space: nowrap;
  }

  .sum.done {
    background: color-mix(in srgb, var(--presence) 22%, transparent);
    color: var(--chrome-strong);
  }

  .sum.waiting {
    background: color-mix(in srgb, var(--attention) 28%, transparent);
    color: var(--chrome-strong);
  }

  .status {
    display: grid;
    place-items: center;
    flex: none;
    width: 14px;
    height: 14px;
  }

  .status.done {
    border-radius: 50%;
    background: var(--presence);
    color: #fff;
  }

  .status.waiting {
    border-radius: 50%;
    background: var(--attention);
    color: #1d1c1d;
  }

  .spin {
    width: 11px;
    height: 11px;
    border: 2px solid color-mix(in srgb, var(--presence) 30%, transparent);
    border-top-color: var(--presence);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }

  .state {
    flex: none;
    font-size: 11px;
    font-weight: 700;
    opacity: 0.75;
  }

  .state.done {
    color: var(--presence);
    opacity: 1;
  }

  .state.waiting {
    color: var(--attention);
    opacity: 1;
  }

  .chat.active .state {
    color: inherit;
  }

  /* A reply nobody has opened yet stands out, as unread mail does. */
  .label.unread {
    color: var(--chrome-strong);
    font-weight: 800;
  }

  .chat.active .label.unread {
    color: inherit;
  }

  .dot.done {
    border-color: var(--presence);
    background: var(--presence);
    opacity: 1;
  }

  .dot.waiting {
    border-color: var(--attention);
    background: var(--attention);
    opacity: 1;
    animation: pulse 1.2s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  .tool,
  .more {
    display: none;
    flex: none;
  }

  .tool {
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: 2px;
    padding: 0;
    border-radius: 4px;
    color: var(--chrome-text);
  }

  .tool:hover {
    background: var(--chrome-tile);
    color: var(--chrome-strong);
  }

  .tool.danger:hover {
    color: var(--danger);
  }

  .more .fork {
    display: inline-grid;
  }

  /* A chat another chat started. */
  .child-mark {
    flex: none;
    margin-right: -2px;
    color: var(--chrome-muted);
    font-size: 12px;
  }

  /* Sub sessions under the chat that started them, in the Active list. */
  .group-toggle {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    min-width: 0;
    padding: 1px 8px 3px 34px;
    border: 0;
    background: none;
    color: var(--chrome-muted);
    font-size: 12px;
    text-align: left;
    white-space: nowrap;
  }

  .group-toggle:hover {
    color: var(--chrome-strong);
  }

  .group-toggle .chevron {
    flex: none;
    transition: transform 0.1s;
  }

  .group-toggle .chevron.open {
    transform: rotate(90deg);
  }

  .group-sum {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    opacity: 0.85;
  }

  .group-sum::before {
    content: '· ';
  }

  .group-sum:empty {
    display: none;
  }

  .activity-row.child > a {
    padding-left: 22px;
  }

  /* Focus mode: a slim bar saying so, with the way back. */
  /* Focus mode: the focused folder's row stands out, and its target button (pressed) leads back out. */
  .focused > .folder {
    background: var(--chrome-selected);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--chrome-selected-bar) 40%, transparent);
  }

  .tool.unfocus {
    display: grid;
    background: var(--chrome-hover);
  }

  .tool.unfocus:hover {
    background: var(--chrome-tile);
  }

  /* The focused folder heads the tree: always open, so no fold arrow. */
  .focused .name {
    cursor: default;
  }

  .spacer {
    flex: none;
    width: 10px;
  }

  .tool.shown,
  .folder:hover .tool,
  .folder:focus-within .tool {
    display: grid;
  }

  .more {
    margin-right: 3px;
  }

  .chat:hover .more,
  .chat:focus-within .more,
  .more:has(:global([aria-expanded='true'])) {
    display: flex;
  }

  .new-folder {
    --indent: calc(8px + var(--depth, 0) * 14px);
    padding: 2px 4px 4px calc(var(--indent) + 16px);
    color: var(--chrome-text);
  }

  .new-folder form {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .new-folder input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 7px;
    border: 1px solid var(--chrome-tile);
    border-radius: 5px;
    background: var(--chrome-field);
    color: var(--chrome-strong);
    font: 13px var(--mono);
  }

  .hint {
    margin: 3px 0 0 21px;
    overflow-wrap: anywhere;
    font: 11.5px var(--mono);
    opacity: 0.75;
  }

  .hint strong {
    color: var(--chrome-strong);
  }

  .hint.error {
    font-family: inherit;
    font-size: 12.5px;
    opacity: 1;
  }

  .none {
    margin: 0;
    overflow-wrap: anywhere;
    padding: 4px 8px 4px calc(8px + var(--depth, 0) * 14px + 16px);
    font-size: 13px;
    opacity: 0.6;
  }


  .new {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    margin-top: 6px;
    padding: 0 8px;
    border-radius: 6px;
    color: inherit;
    text-decoration: none;
  }

  .new:hover {
    background: var(--chrome-hover);
  }

  .new + .new {
    margin-top: 0;
  }

  .plus {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: 4px;
    background: var(--chrome-hover);
    font-size: 16px;
  }

  @media (max-width: 820px), (pointer: coarse) {
    .name,
    .chat a,
    .new {
      height: 36px;
    }

    .new-folder input {
      height: 34px;
      font-size: 16px;
    }

    /* Nothing hovers on a touch screen, so the buttons are always there. */
    .tool {
      display: grid;
    }

    .more {
      display: flex;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .dot.busy,
    .dot.waiting,
    .spin {
      animation: none;
    }

    .folder {
      transition: none;
    }
  }
</style>
