<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { EffortLevel, PermissionMode, PasteRange, Provider, Upload } from '../../../shared/protocol';
  import { fileSize, isImagePath, providerMaker, providerName, splitAttachments, withAttachments } from '../lib/format';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { drafts, samePastes } from '../lib/drafts.svelte';
  import { app } from '../lib/state.svelte';
  import type { ChatView } from '../lib/state.svelte';
  import { MAX_MESSAGE_CHARS } from '../../../shared/messageLimits.mts';
  import ActionMenu from './ActionMenu.svelte';
  import PromptPicker from './PromptPicker.svelte';
  import FolderPrompt from './FolderPrompt.svelte';
  import Picker from './Picker.svelte';
  import CodeText from './CodeText.svelte';
  import ProviderMark from './ProviderMark.svelte';
  import UsageMeter from './UsageMeter.svelte';
  import CacheMeter from './CacheMeter.svelte';
  import MentionMenu from './MentionMenu.svelte';
  import MarkdownField from './MarkdownField.svelte';
  import ComposerOptions from './ComposerOptions.svelte';
  import VoiceButton from './VoiceButton.svelte';
  import VoiceSetup from './VoiceSetup.svelte';
  import { voice } from '../lib/voice.svelte';
  import type { TextField } from '../lib/textField';

  import { relativeChatFile } from '../lib/editorChats';
  import { workspace } from '../lib/workspace.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  let { editorFile, embedded = false }: { editorFile?: string; embedded?: boolean } = $props();
  // Undefined follows the active file until typing begins. Null omits it from this message.
  let pinnedFile = $state<string | null>();
  const contextPath = $derived(pinnedFile === undefined ? editorFile : pinnedFile ?? undefined);
  const reference = $derived(relativeChatFile(contextPath, chat.meta?.cwd));
  const referenceTab = $derived(contextPath ? workspace.tab(contextPath) : undefined);
  let focusedOnOpen = false;
  $effect(() => {
    if (embedded && ready && field && !focusedOnOpen) {
      focusedOnOpen = true;
      field.focus();
    }
  });

  // The same four modes on both agents, which carry them out in their own way.
  const MODES: Record<Provider, { value: PermissionMode; label: string; description: string }[]> = {
    claude: [
      { value: 'default', label: 'Ask before changes', description: 'Claude asks before it edits files or runs commands.' },
      { value: 'acceptEdits', label: 'Accept file edits', description: 'File edits go ahead; commands still ask.' },
      { value: 'plan', label: 'Plan only', description: 'Claude looks and plans, and changes nothing.' },
      { value: 'auto', label: 'Auto', description: 'A safety check approves routine actions; Claude asks about the rest.' },
    ],
    antigravity: [
      { value: 'default', label: 'Ask before changes', description: 'Antigravity asks before edits and commands according to your CLI permissions.' },
      { value: 'acceptEdits', label: 'Accept file edits', description: 'Allow edits inside the chat folder. Commands follow your CLI permissions.' },
      { value: 'plan', label: 'Plan only', description: 'Review the work and save a plan without editing project files.' },
    ],
    codex: [
      { value: 'default', label: 'Ask before changes', description: 'Codex can look around; it asks before changing anything or going online.' },
      { value: 'acceptEdits', label: 'Accept file edits', description: 'Codex edits and runs commands inside the folder; it asks before going outside it or online.' },
      { value: 'plan', label: 'Plan only', description: 'Codex looks and plans, and changes nothing.' },
      { value: 'auto', label: 'Auto', description: "Codex's reviewer approves routine requests; Codex asks you about the rest." },
    ],
  };

  /** How the agent's replies are shown, in every chat (kept in this browser). */
  const VIEWS: { value: ChatView; label: string; description: string }[] = [
    { value: 'steps', label: 'Steps', description: 'A checklist of the work, with the tool calls folded under each step, and the answer in full.' },
    { value: 'raw', label: 'Raw', description: 'Everything as it happened: each tool call, the thinking and all the text.' },
    { value: 'source', label: 'Pure raw', description: 'Everything as it happened, as plain text: the Markdown unformatted, the thinking, and each tool call’s whole input and output.' },
  ];

  const EFFORT_LABELS: Record<string, string> = {
    none: 'No extra effort',
    minimal: 'Minimal effort',
    low: 'Low effort',
    medium: 'Medium effort',
    high: 'High effort',
    xhigh: 'Extra high effort',
    max: 'Max effort',
    ultra: 'Ultra effort',
  };

  // Claude's list has its own "default" row, which stands for "let Claude Code choose".
  const DEFAULT_MODEL = 'default';
  /** One picker lists both agents' models, so each choice says whose it is. */
  const key = (provider: Provider, model: string) => `${provider}:${model}`;

  let text = $state('');
  let pastes = $state.raw<PasteRange[]>([]);

  // On a touch keyboard Enter should add a line; sending is the button's job.
  const touch = matchMedia('(pointer: coarse)').matches;
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

  const MARKDOWN_KEY = 'clack.composerMarkdown';

  /**
   * Whether the message box formats Markdown as it is typed (kept in this
   * browser). Both modes support the same folded pastes.
   */
  let markdownOn = $state(savedMarkdown());
  let field = $state<TextField>();
  let editorHost = $state<HTMLElement>();
  $effect(() => {
    const id = chat.id;
    const box = field;
    if (!id || !box) return;
    chatFiles.composers.set(id, box);
    chat.referenceFile = (path) => {
      if (chat.id !== id || !relativeChatFile(path, chat.meta?.cwd)) return;
      pinnedFile = path;
      void tick().then(() => box.focus());
    };
    return () => {
      chat.referenceFile = undefined;
      if (chatFiles.composers.get(id) === box) chatFiles.composers.delete(id);
    };
  });
  const placeholderText = $derived(chat.running ? `${chat.modelName} is working…` : `Message ${chat.modelName}`);

  function savedMarkdown(): boolean {
    try {
      return localStorage.getItem(MARKDOWN_KEY) === '1';
    } catch {
      return false;
    }
  }

  function setMarkdown(on: boolean) {
    markdownOn = on;
    try {
      localStorage.setItem(MARKDOWN_KEY, on ? '1' : '0');
    } catch {
      // The editor can still switch for this visit.
    }
    field?.focus();
  }

  /** Cmd/Ctrl+Shift+E switches Markdown on and off, as it switches a note between writing and its preview. (Cmd/Ctrl+E is Recent files.) */
  const markdownKey = (event: KeyboardEvent) =>
    (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'e';
  // A chat whose folder was deleted cannot go on until it has one again; the chat says how.
  const ready = $derived(app.connected && chat.meta !== null && !chat.meta.folderMissing);

  /** The models of the chat's provider. */
  const models = $derived(app.models.filter((m) => m.provider === chat.provider));
  /** No model chosen means the agent's default: Claude's list has a row for that, Codex's names its default model. */
  const modelValue = $derived(
    chat.meta?.model ?? (chat.provider === 'claude' ? DEFAULT_MODEL : (models.find((m) => m.isDefault)?.value ?? models[0]?.value ?? '')),
  );
  const chosenModel = $derived(models.find((m) => m.value === modelValue));
  /** Effort levels the chosen model accepts; empty when it has none to choose from. */
  const efforts = $derived(chosenModel?.efforts ?? []);
  const effortOptions = $derived([
    {
      value: '',
      label: 'Default effort',
      description:
        chat.provider !== 'claude'
          ? `What ${providerName(chat.provider)} uses for this model${chosenModel?.defaultEffort ? ` (${EFFORT_LABELS[chosenModel.defaultEffort]?.toLowerCase() ?? chosenModel.defaultEffort})` : ''}.`
          : 'Whatever Claude Code picks for this model.',
    },
    ...efforts.map((effort) => ({ value: effort, label: EFFORT_LABELS[effort] ?? effort })),
  ]);
  /**
   * Every agent's models in one list, grouped by agent. One that cannot be used says why instead.
   * A model of the other agent moves the chat over to it.
   */
  const modelOptions = $derived(
    app.providers.flatMap((p) => {
      const group = `${providerName(p.provider)} · ${providerMaker(p.provider)}`;
      const groupNote = p.plan ? p.plan.charAt(0).toUpperCase() + p.plan.slice(1) : undefined;
      if (!p.available || !p.models.length) {
        return [{ value: key(p.provider, ''), label: 'Not available', description: p.reason ?? 'It is not set up on this server.', group, groupNote, disabled: true }];
      }
      return p.models.map((m) => ({ value: key(p.provider, m.value), label: m.label, description: m.description, group, groupNote }));
    }),
  );
  /** The chat's agent is set up on the server but not signed in (or not there at all): said above the message box. */
  const unavailable = $derived(
    app.providers.find((p) => p.provider === chat.provider && !p.available) ??
      (chat.provider === 'antigravity' && app.providers.length && !app.providers.some(p => p.provider === chat.provider)
        ? { reason: 'Antigravity is unavailable on this server.' } : undefined),
  );
  // Switching mid-turn would change the model under a reply that is still being written.
  const canConfigure = $derived(ready && !chat.running);

  function pickModel(choice: string) {
    const cut = choice.indexOf(':');
    const provider = choice.slice(0, cut) as Provider;
    const value = choice.slice(cut + 1);
    const next = app.models.find((m) => m.provider === provider && m.value === value);
    const effort = chat.meta?.effort ?? null;
    // Keep the effort only if the new model has that level.
    const keep = effort && next?.efforts.includes(effort) ? effort : null;
    const model = provider === 'claude' && value === DEFAULT_MODEL ? null : value;
    if (provider !== chat.provider && chat.items.length) {
      // The chat has started on the other agent: switching it over is asked first.
      if (chat.id) app.switching = { chatId: chat.id, provider, model, effort: keep };
      return;
    }
    chat.configure(model, keep, provider);
  }

  function pickEffort(value: string) {
    chat.configure(chat.meta?.model ?? null, value ? (value as EffortLevel) : null);
  }

  /** Files saved in the chat's folder, waiting to go out with the next message. */
  let attached = $state<Upload[]>([]);
  /** How many files are still on their way to the server. */
  let uploading = $state(0);
  let dropping = $state(false);
  let picker = $state<HTMLInputElement>();

  let pickingFor = $state<{ chatId: string; tab: 'prompts' | 'plans' } | null>(null);

  function openPicker(tab: 'prompts' | 'plans') {
    if (chat.id) pickingFor = { chatId: chat.id, tab };
  }

  function insertBlock(target: string | null, body: string, plan = false): string | undefined {
    if (!field || !ready || !target || target !== chat.id || target !== shownFor) return 'Reopen this chat to insert a copy.';
    const { start, end } = field.selection();
    const before = text.slice(0, start);
    const after = text.slice(end);
    // Keep an inserted block apart from adjoining words, including when adding several prompts.
    const lead = before && !/\s$/.test(before) && !/^\s/.test(body) ? '\n\n' : '';
    // Leave the cursor on a fresh line for instructions after a plan.
    const separateAfter = after && !/^\s/.test(after) && !/\s$/.test(body);
    const tail = (plan && !after) || separateAfter ? '\n\n' : '';
    const insert = lead + body + tail;
    if (withAttachments(before + insert + after, attached.map((file) => file.path)).length > MAX_MESSAGE_CHARS) {
      return 'This would make the message too long. Shorten the draft before inserting it.';
    }
    pickingFor = null;
    field.insert(insert);
    typedAt = Date.now();
    recalled = null;
  }

  $effect(() => {
    chat.insertPlan = (id, body) => insertBlock(id, body, true);
    return () => { chat.insertPlan = undefined; };
  });

  /**
   * Spoken words (see lib/voice), at the cursor, with a space keeping them
   * apart from the words around them. False when this box shows another chat
   * now: the words then go to that chat's draft instead.
   */
  function insertSpoken(chatId: string, spoken: string): boolean {
    if (!field || !ready || chatId !== shownFor) return false;
    const { start, end } = field.selection();
    const before = text.slice(0, start);
    const after = text.slice(end);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    const tail = after && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
    const insert = lead + spoken + tail;
    if (withAttachments(before + insert + after, attached.map((file) => file.path)).length > MAX_MESSAGE_CHARS) {
      voice.message = { text: `With what you said the message would be too long, so it was not added: "${spoken}"`, error: true };
      return true;
    }
    field.insert(insert);
    typedAt = Date.now();
    recalled = null;
    field.focus();
    return true;
  }

  $effect(() => voice.target(insertSpoken));

  function closePromptPicker() {
    pickingFor = null;
    field?.focus();
  }

  const canSend = $derived(ready && !(chat.provider === 'antigravity' && unavailable) && !chat.running && uploading === 0 && (text.trim() !== '' || attached.length > 0));


  let mounted = true;
  onDestroy(() => { mounted = false; });

  async function attach(files: Iterable<File>) {
    const id = chat.id;
    if (!id) return;
    if (pinnedFile === undefined) pinnedFile = reference ? contextPath : null;
    const uploadContext = reference ? contextPath : undefined;
    for (const file of files) {
      uploading++;
      const saved = await chat.upload(file, id);
      uploading--;
      if (!saved) continue;
      if (mounted && chat.id === id) attached.push(saved);
      else {
        const draft = drafts.get(id);
        drafts.set(id, draft?.text ?? '', [...(draft?.attached ?? []), saved], draft?.pastes, draft?.editorFile ?? uploadContext);
      }
    }
    if (mounted && chat.id === id) field?.focus();
  }

  function onpaste(event: ClipboardEvent) {
    // Files go through the upload flow. The editor handles text pastes.
    const files = event.clipboardData?.files;
    if (!files?.length) return;
    event.preventDefault();
    void attach(files);
  }

  function ondrop(event: DragEvent) {
    dropping = false;
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    event.preventDefault();
    void attach(files);
  }

  function send() {
    if (!canSend) return;
    const message = withAttachments(
      [text.trim(), reference && 'Editor file: ' + JSON.stringify(reference)].filter(Boolean).join('\n\n'),
      attached.map((file) => file.path),
    );
    if (message.length > MAX_MESSAGE_CHARS) {
      chat.error = 'This message is too long. Shorten it before sending.';
      return;
    }
    if (chat.prompt(message)) {
      // A chat written in is one being worked in: its preview tab stays.
      if (chat.id) app.keepTab(chat.id);
      pinnedFile = undefined;
      text = '';
      attached = [];
      pastes = [];
      recalled = null;
    }
  }

  /** What was sent earlier in this chat, oldest first, without attachment lists or repeats in a row. */
  const sent = $derived.by(() => {
    const list: string[] = [];
    for (const item of chat.items) {
      if (item.kind !== 'user') continue;
      const said = splitAttachments(item.text).text.trim();
      if (said && said !== list.at(-1)) list.push(said);
    }
    return list;
  });

  /** Which earlier message the box is showing, counted back from the newest; null when it is not showing one. */
  let recalled = $state<number | null>(null);

  /** The chat whose draft the box is showing. */
  let shownFor: string | null = null;

  /**
   * What is typed (and attached) stays with the chat it was typed in: opening
   * another chat shows that one's draft instead, and coming back brings this
   * one back, after a reload or a restart too. The earlier-message history
   * starts over with each chat.
   */
  $effect(() => {
    const id = chat.id;
    void drafts.loaded;
    untrack(() => {
      // The drafts arrived after the chat opened: shown, unless typing has already begun.
      if (id === shownFor && (text !== '' || attached.length)) return;
      if (id !== shownFor) {
        pickingFor = null;
        typedAt = 0;
      }
      shownFor = id;
      const draft = id ? drafts.get(id) : undefined;
      pinnedFile = draft ? draft.editorFile ?? null : undefined;
      text = draft?.text ?? '';
      pastes = draft?.pastes ?? [];
      attached = draft ? draft.attached.map((file) => ({ ...file })) : [];
      recalled = null;
    });
  });

  // Every change is kept as the chat's draft.
  $effect(() => {
    const current = text;
    const files = $state.snapshot(attached);
    const folded = pastes;
    let pinned = pinnedFile;
    if ((current || files.length) && pinned === undefined) {
      pinned = reference ? contextPath : null;
      pinnedFile = pinned;
    }
    untrack(() => {
      if (shownFor) drafts.set(shownFor, current, files, folded, pinned ?? undefined);
    });
  });

  /** When this box was last typed in. */
  let typedAt = 0;

  // The same chat's draft changed in another browser or on another device (or was sent from there): shown here too,
  // unless someone is typing in this box right now, whose text then wins.
  $effect(() => {
    const id = chat.id;
    const draft = id ? drafts.all[id] : undefined;
    untrack(() => {
      if (id !== shownFor || Date.now() - typedAt < 1500) return;
      const next = draft?.text ?? '';
      const files = draft?.attached ?? [];
      if (next === text && (draft?.editorFile ?? null) === (pinnedFile ?? null) && samePastes(pastes, draft?.pastes) && files.length === attached.length && files.every((file, i) => file.path === attached[i]!.path)) return;
      pinnedFile = draft ? draft.editorFile ?? null : undefined;
      text = next;
      pastes = draft?.pastes ?? [];
      attached = files.map((file) => ({ ...file }));
      recalled = null;
    });
  });

  /**
   * Up and down step through earlier messages, as in a shell: only from an
   * empty box, or while an earlier message is shown untouched. Within a
   * message of several lines the arrows move the cursor until it reaches the
   * first or last line.
   */
  function recall(event: KeyboardEvent): boolean {
    const box = field;
    if (!box || event.isComposing || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    const up = event.key === 'ArrowUp';
    if (!up && event.key !== 'ArrowDown') return false;
    const showing = recalled !== null && text === sent[sent.length - 1 - recalled];
    if (!showing && text !== '') return false;
    if (showing) {
      const { start: selectionStart, end: selectionEnd } = box.selection();
      if (selectionStart !== selectionEnd) return false;
      if (up ? text.lastIndexOf('\n', selectionStart - 1) !== -1 : text.indexOf('\n', selectionStart) !== -1) return false;
    }
    const from = showing ? recalled! : -1;
    const next = up ? from + 1 : from - 1;
    if (next >= sent.length || (!showing && !up)) return false;
    event.preventDefault();
    pastes = [];
    if (next < 0) {
      recalled = null;
      text = '';
      return true;
    }
    recalled = next;
    text = sent[sent.length - 1 - next]!;
    // Going back puts the cursor at the start, going forward at the end, so the next press keeps going.
    const at = up ? 0 : text.length;
    void tick().then(() => box.select(at));
    return true;
  }

  /** The list of files to mention, while an @ is being typed. */
  let mentions = $state<MentionMenu>();

  function onkeydown(event: KeyboardEvent) {
    // While the list is open, the arrows, Enter, Tab and Esc are for it.
    if (mentions?.key(event)) return;
    if (markdownKey(event)) {
      event.preventDefault();
      void setMarkdown(!markdownOn);
      return;
    }
    if (recall(event)) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch) {
      event.preventDefault();
      send();
    }
  }

  /** The tallest the box grows by itself before it scrolls, in CSS pixels. */
  const MAX_HEIGHT = 240;
  /** Dragged taller, the box still leaves this much of the conversation in sight. */
  const KEEP_IN_VIEW = 120;
  /** How much an arrow key on the box's top edge makes it taller or shorter. */
  const STEP = 24;
  const HEIGHT_KEY = 'clack.composerHeight';

  let composer = $state<HTMLElement>();
  /** The height the box was dragged to (kept in this browser), or null while it fits the text by itself. */
  let chosen = $state<number | null>(savedHeight());
  let resizing = $state(false);
  /** The box's height and how far it can be dragged, for the edge's screen-reader values. */
  let size = $state({ now: 0, min: 0, max: 0 });

  function savedHeight(): number | null {
    try {
      const height = Number(localStorage.getItem(HEIGHT_KEY));
      return Number.isFinite(height) && height > 0 ? height : null;
    } catch {
      return null;
    }
  }

  function saveHeight() {
    try {
      if (chosen === null) localStorage.removeItem(HEIGHT_KEY);
      else localStorage.setItem(HEIGHT_KEY, String(chosen));
    } catch {
      // Not remembered this time; the box still keeps its height while the page is open.
    }
  }

  /** From the starting two lines to as tall as leaves some of the conversation in sight. */
  function bounds(): { min: number; max: number } {
    const box = editorHost;
    if (!box || !composer) return { min: 0, max: MAX_HEIGHT };
    const min = parseFloat(getComputedStyle(box).minHeight) || 0;
    const room = composer.parentElement?.clientHeight ?? window.innerHeight;
    const around = composer.offsetHeight - box.offsetHeight;
    return { min, max: Math.max(min, Math.floor(room - around - KEEP_IN_VIEW)) };
  }

  $effect(() => {
    const host = editorHost;
    const height = chosen;
    if (!host) return;
    const fit = () => {
      const { min, max } = bounds();
      host.style.height = height !== null ? `${Math.round(Math.min(Math.max(height, min), max))}px` : '';
      host.style.maxHeight = height !== null ? 'none' : '';
      size = { now: host.offsetHeight, min, max };
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    if (composer?.parentElement) observer.observe(composer.parentElement);
    return () => observer.disconnect();
  });

  // The box's top edge: drag it to make the box taller or shorter.
  let grabbedAt = 0;
  let grabbedHeight = 0;

  function setHeight(height: number) {
    const { min, max } = bounds();
    chosen = Math.round(Math.min(Math.max(height, min), max));
  }

  function startResize(event: PointerEvent) {
    const box = editorHost;
    if (event.button !== 0 || !box) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    grabbedAt = event.clientY;
    grabbedHeight = box.offsetHeight;
    resizing = true;
  }

  function resize(event: PointerEvent) {
    if (resizing) setHeight(grabbedHeight + grabbedAt - event.clientY);
  }

  function endResize() {
    if (!resizing) return;
    resizing = false;
    saveHeight();
  }

  /** Back to fitting the text by itself. */
  function resetHeight() {
    chosen = null;
    saveHeight();
  }

  function resizeKey(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      setHeight((editorHost?.offsetHeight ?? 0) + (event.key === 'ArrowUp' ? STEP : -STEP));
      saveHeight();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      resetHeight();
    }
  }
</script>

<div class="composer" class:resizing bind:this={composer}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="box"
    class:dropping
    ondragover={(event) => {
      if (!ready || !event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      dropping = true;
    }}
    ondragleave={() => (dropping = false)}
    {ondrop}
  >
    <!-- The box's top edge: drag it to make the box taller or shorter, double-click to let it fit the text again. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="edge"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Message box height"
      aria-valuemin={Math.round(size.min)}
      aria-valuemax={Math.round(size.max)}
      aria-valuenow={Math.round(size.now)}
      title={chosen === null
        ? 'Drag to make the message box taller or shorter.'
        : 'Drag to make the message box taller or shorter. Double-click to let it fit the text again.'}
      tabindex="0"
      onpointerdown={startResize}
      onpointermove={resize}
      onpointerup={endResize}
      onpointercancel={endResize}
      ondblclick={resetHeight}
      onkeydown={resizeKey}
    ></div>
    {#if reference}
      <div class="file-reference">
        <span title={reference}>{reference}</span>
        {#if referenceTab && workspace.dirty(referenceTab)}<small>Uses saved version</small>{/if}
        <button aria-label="Remove file reference" title="Remove file reference" onclick={() => { pinnedFile = null; field?.focus(); }}>×</button>
      </div>
    {/if}
    {#if attached.length || uploading}
      <ul class="attached" aria-label="Attached files">
        {#each attached as file, index (file.path)}
          <li>
            {#if isImagePath(file.path) && chat.meta}
              <img src={chat.attachmentImage(file.path)} alt="" />
            {:else}
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 1.75h5l3.25 3.25v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" />
                <path d="M9 1.75V5h3.25" />
              </svg>
            {/if}
            <span class="name" title={file.path}>{file.name}</span>
            <span class="size">{fileSize(file.size)}</span>
            <button aria-label={`Remove ${file.name}`} title="Do not attach this file" onclick={() => attached.splice(index, 1)}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </li>
        {/each}
        {#if uploading}
          <li class="busy"><span class="spinner"></span> Uploading…</li>
        {/if}
      </ul>
    {/if}
    {#if voice.message}
      <p class="voice-note" class:error={voice.message.error} role={voice.message.error ? 'alert' : 'status'}>
        <span>{voice.message.text}</span>
        <button type="button" class="dismiss" aria-label="Dismiss" title="Dismiss" onclick={() => (voice.message = null)}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </p>
    {/if}
    {#if unavailable}
      <p class="unavailable" role="status">
        <CodeText text={unavailable.reason ?? `${providerName(chat.provider)} cannot be used on this server.`} />
        <a href="#/help">How to sign in</a>{app.providers.some((p) => p.available) ? ', or pick another agent in the model menu.' : '.'}
      </p>
    {/if}
    <MentionMenu bind:this={mentions} {field} chatId={chat.id} />
    <div class="field">
      {#key chat.id}
        <MarkdownField
          bind:host={editorHost}
          bind:field
          value={text}
          {pastes}
          markdown={markdownOn}
          placeholder={placeholderText}
          disabled={!ready}
          onchange={(next, folded, typed) => {
            text = next;
            pastes = folded;
            if (typed) typedAt = Date.now();
          }}
          {onkeydown}
          {onpaste}
          onupdate={() => mentions?.refresh()}
        />
      {/key}
    </div>
    <div class="row">
      <div class="pickers">
        <ActionMenu label="Add to message" disabled={!ready} actions={[
          { label: 'Attach files', run: () => picker?.click() },
          { label: 'Insert a prompt', run: () => openPicker('prompts') },
          { label: 'Insert a plan', run: () => openPicker('plans') },
        ]}>
          {#snippet icon()}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M8 3v10M3 8h10" />
            </svg>
          {/snippet}
        </ActionMenu>
        <input
          type="file"
          multiple
          hidden
          bind:this={picker}
          onchange={(event) => {
            const input = event.currentTarget;
            if (input.files?.length) void attach([...input.files]);
            // So that picking the same file again is noticed.
            input.value = '';
          }}
        />
        {#if app.voiceEnabled}<VoiceButton chatId={chat.id} disabled={!ready} />{/if}
        <span class="sep" aria-hidden="true"></span>
        <Picker
          label="Permission mode"
          value={chat.meta?.mode ?? 'auto'}
          options={MODES[chat.provider]}
          disabled={!ready || (chat.provider === 'antigravity' && chat.running)}
          onpick={(value) => chat.setMode(value as PermissionMode)}
        />
        {#if modelOptions.length}
          <Picker label="Model" value={key(chat.provider, modelValue)} options={modelOptions} disabled={!canConfigure} onpick={pickModel}>
            {#snippet groupLead(group)}<ProviderMark provider={app.providers.find(p => group.startsWith(providerName(p.provider)))?.provider ?? 'claude'} size={12} />{/snippet}
          </Picker>
          {#if efforts.length}
            <Picker label="Effort" value={chat.meta?.effort ?? ''} options={effortOptions} disabled={!canConfigure} onpick={pickEffort} />
          {/if}
        {/if}
        <ComposerOptions
          view={app.chatView}
          views={VIEWS}
          onview={(value) => app.setChatView(value as ChatView)}
          markdown={markdownOn}
          onmarkdown={(on) => void setMarkdown(on)}
          onvoice={app.voiceEnabled ? () => (voice.setupOpen = true) : undefined}
        />
      </div>
      <span class="end">
        <CacheMeter />
        <UsageMeter />
        <FolderPrompt />
      {#if chat.running}
        <button class="act stop" onclick={() => chat.interrupt()}>
          <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2" fill="currentColor" /></svg>
          Stop
        </button>
      {:else}
        <button class="act send" aria-label="Send" title="Send" disabled={!canSend} onclick={send}>
          <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M2.7 3.3a.75.75 0 0 1 .82-.12l14 6.15a.75.75 0 0 1 0 1.37l-14 6.15a.75.75 0 0 1-1.02-.9L4.3 10 2.5 4.05a.75.75 0 0 1 .2-.75zM5.6 10.75l-1.2 4 9.1-4z M5.6 9.25h7.9l-9.1-4z" />
          </svg>
        </button>
      {/if}
      </span>
    </div>
  </div>
</div>


{#if pickingFor && pickingFor.chatId === chat.id}
  {@const { chatId, tab } = pickingFor}
  <PromptPicker {chatId} initialTab={tab} onclose={closePromptPicker} oninsert={(body, plan) => insertBlock(chatId, body, plan)} />
{/if}

{#if voice.setupOpen}<VoiceSetup />{/if}

<style>
  .file-reference {
    display: inline-flex; align-items: center; gap: 6px; justify-self: start;
    max-width: 100%; padding: 1px 3px 1px 8px; border-radius: 5px;
    background: var(--accent-soft); color: var(--text); font-size: 12px;
  }
  .file-reference span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); }
  .file-reference small { white-space: nowrap; }
  .file-reference button { border: 0; background: transparent; color: inherit; font-size: 16px; }
  .unavailable {
    margin: 0 0 6px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--danger-soft);
    color: var(--text);
    font-size: 13px;
  }

  .unavailable a {
    color: var(--link);
  }

  /* Voice input: where the words went, or why they did not come. */
  .voice-note {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 0 0 6px;
    padding: 6px 6px 6px 10px;
    border-radius: 6px;
    background: var(--accent-soft);
    color: var(--text);
    font-size: 13px;
  }

  .voice-note.error {
    background: var(--danger-soft);
  }

  .voice-note span {
    flex: 1;
    min-width: 0;
  }

  .voice-note .dismiss {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--muted);
  }

  .voice-note .dismiss:hover {
    background: var(--hover);
    color: var(--text);
  }

  .composer {
    padding: 4px 20px calc(18px + env(safe-area-inset-bottom));
  }

  /* While the box is dragged, its edge keeps up with the pointer and nothing gets selected. */
  .composer.resizing {
    cursor: ns-resize;
    user-select: none;
  }

  .box {
    position: relative;
    display: grid;
    gap: 2px;
    padding: 8px 8px 6px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface);
  }

  .box:focus-within {
    border-color: var(--muted);
    box-shadow: 0 0 0 1px var(--muted);
  }

  .box.dropping {
    border-color: var(--link);
    box-shadow: 0 0 0 2px var(--link);
  }

  /* The top edge, a strip across the box's border to grab, with a handle in the
     middle that shows when the pointer is over the message box. */
  .edge {
    position: absolute;
    top: -7px;
    left: 12px;
    right: 12px;
    z-index: 2;
    height: 13px;
    cursor: ns-resize;
    touch-action: none;
  }

  .edge::after {
    content: '';
    position: absolute;
    top: 4px;
    left: 50%;
    width: 36px;
    height: 5px;
    margin-left: -18px;
    border-radius: 999px;
    background: var(--border-strong);
    opacity: 0;
    transition: opacity 0.12s, background 0.12s;
  }

  .composer:hover .edge::after {
    opacity: 1;
  }

  .edge:hover::after,
  .edge:focus-visible::after,
  .resizing .edge::after {
    opacity: 1;
    background: var(--link);
  }

  .edge:focus-visible {
    outline: none;
  }

  .attached {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0 0 4px;
    padding: 0;
    list-style: none;
  }

  .attached li {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    height: 34px;
    padding: 0 4px 0 6px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--sunken);
    font-size: 13px;
  }

  .attached img {
    width: 24px;
    height: 24px;
    border-radius: 3px;
    object-fit: cover;
  }

  .attached svg {
    flex: none;
  }

  .attached .name {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 700;
  }

  .attached .size,
  .attached .busy {
    color: var(--muted);
    white-space: nowrap;
  }

  .attached .busy {
    padding-right: 8px;
  }

  .attached button {
    display: grid;
    place-items: center;
    flex: none;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
  }

  .attached button:hover {
    background: var(--border);
    color: var(--text);
  }

  .sep {
    align-self: center;
    width: 1px;
    height: 18px;
    margin: 0 5px;
    background: var(--border);
  }

  .field { display: grid; min-width: 0; }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 4px 8px;
  }

  .pickers {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    min-width: 0;
    margin-left: -4px;
    color: var(--muted);
  }

  /* The prompt keeps its room: when it does not fit beside the menus, it moves to a line of its own. */
  .end {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 1 auto;
    min-width: 0;
    margin-left: auto;
  }

  .act {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: none;
    height: 28px;
    min-width: 32px;
    padding: 0 8px;
    border: 0;
    border-radius: 4px;
    font-size: 13px;
    font-weight: 700;
  }

  .send {
    background: var(--accent);
    color: var(--accent-ink);
  }

  .send:hover:not(:disabled) {
    filter: brightness(1.1);
  }

  .send:disabled {
    background: none;
    color: var(--muted);
    opacity: 0.6;
    cursor: default;
  }

  .stop {
    background: var(--danger-soft);
    color: var(--danger);
  }

  /* On a touch screen nothing hovers: the handle always shows, with more room to grab it. */
  @media (pointer: coarse) {
    .edge {
      top: -11px;
      height: 21px;
    }

    .edge::after {
      top: 8px;
      opacity: 1;
    }
  }

  @media (max-width: 820px) {
    .composer {
      padding-left: 10px;
      padding-right: 10px;
    }

    .act {
      height: 34px;
      min-width: 40px;
    }
  }
</style>
