<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { copyText } from '../lib/clipboard';
  import { fileSize } from '../lib/format';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { relativeChatFile } from '../lib/editorChats';
  import { app } from '../lib/state.svelte';
  import { baseName, editHref, isMarkdown, parentOf, workspace, type Tab } from '../lib/workspace.svelte';
  import { editChanges as review } from '../lib/editChanges.svelte';
  import { gitBrowser as browser } from '../lib/gitBrowser.svelte';
  import { gitLog } from '../lib/gitLog.svelte';
  import { branchPicker } from '../lib/branchPicker.svelte';
  import { editorAddress } from '../lib/editorRoute';
  import GitReview from './GitReview.svelte';
  import GitLogPanel from './GitLogPanel.svelte';
  import GitHistoryIcon from './GitHistoryIcon.svelte';
  import ActionMenu from './ActionMenu.svelte';
  import CodeField, { forget } from './CodeField.svelte';
  import FileDiff from './FileDiff.svelte';
  import EditorChat from './EditorChat.svelte';
  import ReviewFile from './ReviewFile.svelte';
  import SidebarToggle from './SidebarToggle.svelte';

  // Edit mode's main view: the open files as tabs under a header like the
  // chat's, and the picked one in the editor. Edits save themselves.

  let { onmenu }: { onmenu: () => void } = $props();

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const split = $derived(app.editorBeside);
  const target = $derived(app.editor);
  const blocked = $derived(target?.path && !workspace.inScope(target.path) ? target.path : null);
  const tab = $derived(blocked ? null : workspace.current);
  const file = $derived(tab?.file ?? null);
  const markdown = $derived(!!tab && isMarkdown(tab.path));
  const change = $derived(tab ? workspace.changeOf(tab.path) : undefined);
  /** The Changes view instead of the editor. */
  let changesShown = $state(false);
  /** In a conflict: the text compared with what is on disk. */
  let comparing = $state(false);
  let cursor = $state({ line: 1, column: 1 });
  /** For a moment after the file was read again from disk. */
  let reloaded = $state(false);

  const reviewing = $derived(!!review.location);
  $effect(() => {
    const key = browser.key;
    return untrack(() => browser.watch(key));
  });
  /** A commit picked in the history panel, shown in the file's place. */
  const commit = $derived(!reviewing && !browser.location ? gitLog.selected : undefined);

  // The history used to be a view of its own (view=history): such an address opens the panel instead.
  $effect(() => {
    const old = target?.git?.view === 'history' ? target : undefined;
    if (!old) return;
    untrack(() => {
      gitLog.show(old.git!.repo, old.git!.file);
      location.replace(editorAddress('#/edit', old.restore, old.expanded));
    });
  });

  // Back from the commit to the files once another file is opened, or Changes or Pull requests are.
  let openings = workspace.openings;
  $effect(() => {
    if (workspace.openings === openings) return;
    openings = workspace.openings;
    untrack(() => gitLog.leave());
  });
  $effect(() => {
    if (reviewing || browser.location) untrack(() => gitLog.leave());
  });
  const position = $derived(review.selected ? review.entries.indexOf(review.selected) : -1);
  $effect(() => {
    if (!reviewing) return;
    void review.sourcesKey;
    const focus = review.focus;
    return untrack(() => review.watch(review.sources, focus));
  });

  let chatOpen = $state(false);
  let chatToggle = $state<HTMLButtonElement>();
  let code = $state<ReturnType<typeof CodeField>>();
  const chatPath = $derived(browser.location || commit ? undefined : reviewing
    ? (review.selected && !review.selected.file.path.endsWith('/') ? review.selected.repo + '/' + review.selected.file.path : undefined)
    : tab?.path);

  async function closeChat() {
    chatOpen = false;
    app.setEditorChat(null);
    await tick();
    if (code) code.focus();
    else chatToggle?.focus();
  }

  function toggleChat() {
    if (chatOpen) void closeChat();
    else if (chatPath) chatOpen = true;
  }

  function chatShortcut(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !event.altKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
    if (!(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
    if (!chatToggle || chatToggle.closest('[inert]') || document.querySelector('[aria-modal="true"]')) return;
    if (event.target instanceof Element && event.target.closest('.xterm, [role="menu"], [role="dialog"]')) return;
    // Handle the chord before either CodeMirror field treats Enter as an edit or a send.
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) toggleChat();
  }

  function step(index: number) {
    const entry = review.entries[index];
    if (entry) review.pick(entry.repo, entry.file);
  }

  // The same file in another layout or beside a different chat keeps its scroll and selection.
  const fileTarget = $derived(target && !target.changes && !target.git && !blocked ? target.target : undefined);
  /** A commit picked in Changes or Pull requests brings the files back (gitLog.pick): only another file afterwards closes it. */
  let lastTarget: string | undefined;
  $effect(() => {
    const before = lastTarget;
    lastTarget = fileTarget;
    if (before && fileTarget && before !== fileTarget) untrack(() => gitLog.leave());
  });
  $effect(() => {
    if (!fileTarget) return;
    void workspace.focus;
    untrack(() => {
      const { path, line } = target!;
      workspace.show(path, line);
      if (path) workspace.reveal(path);
    });
  });

  // Another file shown: back to its text, not comparing.
  $effect(() => {
    void tab?.id;
    changesShown = false;
    comparing = false;
  });

  $effect(() => {
    if (!tab?.conflict) comparing = false;
    if (!change) changesShown = false;
  });

  // "Read again from disk" shows in the header for a moment.
  $effect(() => {
    const at = tab?.reloadedAt;
    if (!at) return;
    reloaded = true;
    const timer = setTimeout(() => (reloaded = false), 2500);
    return () => clearTimeout(timer);
  });

  // Tabs closed (or files deleted) leave nothing of their editors behind.
  let known = new Set<string>();
  $effect(() => {
    const ids = new Set(workspace.tabs.map((other) => other.id));
    for (const id of known) if (!ids.has(id)) forget(id);
    known = ids;
  });

  onMount(() => {
    if (!workspace.rootsLoaded) void workspace.loadRoots();
    const stop = workspace.watch();
    const leave = () => workspace.saveOnLeave();
    const hidden = () => {
      if (document.visibilityState === 'hidden') void workspace.saveAll();
    };
    window.addEventListener('beforeunload', leave);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      stop();
      window.removeEventListener('beforeunload', leave);
      document.removeEventListener('visibilitychange', hidden);
      // Off to another page: what is not saved yet is saved now.
      void workspace.saveAll();
    };
  });

  function close(other: Tab) {
    void workspace.close(other.path);
  }

  /** Two open files with the same name: the folder they are in tells them apart. */
  function twin(other: Tab): string {
    const name = baseName(other.path);
    return workspace.visibleTabs.some((t) => t !== other && baseName(t.path) === name) ? baseName(parentOf(other.path)) : '';
  }

  function saveState(current: Tab): { text: string; tone: '' | 'busy' | 'warn' | 'bad' } {
    if (current.gone) return { text: 'Deleted on disk', tone: 'bad' };
    if (current.conflict) return { text: 'Changed on disk', tone: 'warn' };
    if (current.saveError) return { text: 'Not saved', tone: 'bad' };
    if (current.saving) return { text: 'Saving…', tone: 'busy' };
    if (current.file?.readOnly) return { text: 'Read-only', tone: '' };
    if (workspace.dirty(current)) return { text: 'Unsaved', tone: 'busy' };
    if (reloaded) return { text: 'Updated from disk', tone: '' };
    return { text: 'Saved', tone: '' };
  }

  const previewPath = $derived(split && tab ? relativeChatFile(tab.path, app.left.meta?.cwd) : undefined);
  const actions = $derived(
    tab
      ? [
          ...(workspace.repoOf(tab.path) ? [{ label: 'View file history', run: () => gitLog.fileHistory(tab.path) }] : []),
          ...(previewPath ? [{ label: 'Preview and share lines', run: () => chatFiles.preview(previewPath, undefined, app.left.id!) }] : []),
          { label: 'Copy path', run: () => void copyText(tab.path) },
          { label: 'Copy path from its folder', run: () => void copyText(tab.path.slice((workspace.rootOf(tab.path)?.path.length ?? -1) + 1)) },
          { label: 'Show in the tree', run: () => workspace.reveal(tab.path) },
          ...(split ? [] : [{ label: chatOpen ? 'Hide chat' : 'Open chat below file', run: toggleChat }]),
          { label: 'Rename…', run: () => { workspace.reveal(tab.path); workspace.naming = { kind: 'rename', path: tab.path }; } },
          { label: 'Delete…', run: () => (workspace.deleting = tab.path), danger: true },
        ]
      : [],
  );
</script>

<svelte:window onkeydowncapture={chatShortcut} />

<header class="pane-bar">
  <button class="icon-btn menu" aria-label="Open menu" onclick={onmenu}>
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <path d="M3 5.5h14M3 10h14M3 14.5h14" />
    </svg>
  </button>
  <SidebarToggle />
  {#if browser.location}
    <h1>{browser.history ? 'History' : 'Pull requests'}</h1>
    {#if browser.repo}<p class="where" title={browser.repo}><bdi>{workspace.shown(browser.repo)}</bdi></p>{/if}
  {:else if reviewing}
    <h1>Changes</h1>
    {#if review.selected}
      {@const entry = review.selected}
      <p class="where" title={entry.repo}><bdi>{workspace.shown(entry.repo)}</bdi></p>
      {#if entry.file.status !== 'deleted' && !entry.file.path.endsWith('/')}
        <button class="head-btn" onclick={() => { workspace.view = 'tree'; app.editorSearch = ''; workspace.open(entry.repo + '/' + entry.file.path); }}>Open in Files</button>
      {/if}
    {/if}
  {:else if commit}
    <span class="file-icon"><GitHistoryIcon size={18} /></span>
    <h1>History</h1>
    {#if gitLog.repo}<p class="where" title={gitLog.repo}><bdi>{workspace.shown(gitLog.repo)}</bdi></p>{/if}
    <button class="head-btn" title={tab ? `Close the commit and go back to ${baseName(tab.path)}` : 'Close the commit'} onclick={() => gitLog.leave()}>
      {tab ? `Back to ${baseName(tab.path)}` : 'Close commit'}
    </button>
  {:else if tab}
    {@const shown = saveState(tab)}
    <svg class="file-icon" width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" />
    </svg>
    <h1 title={tab.path}>{baseName(tab.path)}</h1>
    <!-- A long path is cut at its start, so the folder it is in stays in sight. -->
    <p class="where" title={tab.path}><bdi>{workspace.shown(parentOf(tab.path))}</bdi></p>
    <span class={`state ${shown.tone}`} role="status">{shown.text}</span>
    {#if change}
      <button class="head-btn" aria-pressed={changesShown} title="What changed in this file since the last commit" onclick={() => (changesShown = !changesShown)}>
        Changes
        {#if change.added || change.deleted}<span class="plus">+{change.added ?? 0}</span><span class="minus">−{change.deleted ?? 0}</span>{:else}<span class="new">{change.status}</span>{/if}
      </button>
    {/if}
    {#if markdown && file?.kind === 'text' && !changesShown}
      <button class="head-btn" aria-pressed={!!tab.source} title="Show the Markdown signs everywhere (the source), or the text formatted" onclick={() => (tab.source = !tab.source)}>
        {tab.source ? 'Source' : 'Formatted'}
      </button>
    {/if}
    {#if !app.connected}<span class="offline">Reconnecting…</span>{/if}
    <ActionMenu label="More for this file" {actions} />
  {:else}
    <h1>Edit mode</h1>
  {/if}
  {#if split}
    <div class="layout-actions">
      {#if chatPath && relativeChatFile(chatPath, app.left.meta?.cwd)}
        <button class="icon-btn" title="Reference in chat" aria-label="Reference in chat" onclick={() => {
          if (app.editorExpanded) app.openEditor(target!.target, 'beside');
          app.editorActive = false;
          app.left.referenceFile?.(chatPath!);
        }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 3h12v8H7l-4 3v-3H2zM5.5 7h5M8 4.5v5"/>
          </svg>
        </button>
      {/if}
      {#if app.editorExpanded}
        <button class="head-btn" onclick={() => app.openEditor(target!.target, 'beside')}>Restore split</button>
      {:else}
        <button class="icon-btn" aria-label="Expand editor" title="Expand editor" onclick={() => app.openEditor(target!.target, 'full')}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/>
          </svg>
        </button>
      {/if}
      <button class="icon-btn" aria-label="Close editor" title="Close editor" onclick={() => app.toggleEditor()}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg>
      </button>
    </div>
  {:else if chatPath || chatOpen}
    <button class="head-btn" bind:this={chatToggle} aria-expanded={chatOpen} aria-controls={chatOpen ? 'editor-chat' : undefined}
      aria-keyshortcuts={mac ? 'Meta+Alt+Enter' : 'Control+Alt+Enter'}
      title={`${chatOpen ? 'Hide chat' : 'Open chat below this file'} (${mac ? '⌘⌥Enter' : 'Ctrl+Alt+Enter'})`} onclick={toggleChat}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M3 2.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7l-4.5 3v-3H2v-7a1 1 0 0 1 1-1Z"/></svg>
      Chat
    </button>
  {/if}
</header>

{#if workspace.visibleTabs.length && !reviewing && !browser.location}
  <div class="tabs" role="tablist" aria-label="Open files">
    {#each workspace.visibleTabs as other (other.id)}
      {@const active = other.id === tab?.id && !commit}
      {@const dirty = workspace.dirty(other)}
      <div class="tab" class:active class:preview={other.preview} class:dirty>
        <button
          role="tab"
          aria-selected={active}
          title={`${workspace.shown(other.path)}${other.preview ? '\nPreview: double-click to keep it open' : ''}`}
          onclick={() => { gitLog.leave(); app.openEditor(editHref(other.path)); }}
          ondblclick={() => workspace.pin(other.path)}
          onauxclick={(event) => {
            if (event.button === 1) close(other);
          }}
        >
          <span class="name">{baseName(other.path)}</span>
          {#if twin(other)}<span class="dir">{twin(other)}</span>{/if}
        </button>
        <button class="close" aria-label={`Close ${baseName(other.path)}${dirty ? ' (it saves first)' : ''}`} title={dirty ? 'Not saved yet: it is saved on closing' : 'Close'} onclick={() => close(other)}>
          <span class="x" aria-hidden="true">×</span>
          {#if dirty}<span class="unsaved" aria-hidden="true"></span>{/if}
        </button>
      </div>
    {/each}
  </div>
{/if}

<div class="body">
  {#if browser.location}
    <GitReview />
  {:else if reviewing}
    {#if review.selected}
      {@const entry = review.selected}
      {#key JSON.stringify([entry.repo, entry.file.path, entry.file.area])}
        <ReviewFile repo={entry.repo} change={entry.file}
          place={position >= 0 ? `${position + 1} of ${review.entries.length}` : ''}
          onprev={position > 0 ? () => step(position - 1) : undefined}
          onnext={position + 1 < review.entries.length ? () => step(position + 1) : undefined} />
      {/key}
    {:else}
      <div class="empty" role="status"><p>{review.message}</p></div>
    {/if}
  {:else if commit}
    <GitReview source={gitLog} />
  {:else if blocked && workspace.rootsLoaded}
    <div class="empty">
      <h2>Outside the focused folder</h2>
      <p>{workspace.shown(blocked)}</p>
      <button class="btn" onclick={() => app.setFocus(null)}>Leave focus and open file</button>
    </div>
  {:else if !tab}
    <div class="empty">
      <svg width="40" height="40" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linejoin="round" aria-hidden="true">
        <path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" />
      </svg>
      <h2>No file open</h2>
      <p>
        Open one from the tree on the left, or press <kbd>{mac ? '⌘' : 'Ctrl'}</kbd> <kbd>P</kbd> to find a file by its
        name, and <kbd>{mac ? '⌘' : 'Ctrl'}</kbd> <kbd>⇧</kbd> <kbd>F</kbd> to look for text in all of them.
      </p>
      <button class="btn" onclick={() => (workspace.quickOpen = true)}>Find a file…</button>
    </div>
  {:else if tab.error}
    <div class="empty">
      <h2>{baseName(tab.path)} could not be opened</h2>
      <p>{tab.error}</p>
      <div class="row">
        <button class="btn" onclick={() => void workspace.read(tab)}>Try again</button>
        <button class="btn ghost" onclick={() => close(tab)}>Close tab</button>
      </div>
    </div>
  {:else if !file}
    <p class="loading"><span class="spinner"></span> Opening {baseName(tab.path)}…</p>
  {:else if file.kind === 'image'}
    <div class="picture">
      <img src={`/api/workspace/image?path=${encodeURIComponent(tab.path)}&v=${file.modified}`} alt={baseName(tab.path)} />
      <p>{fileSize(file.size)}</p>
    </div>
  {:else if file.kind === 'binary'}
    <div class="empty">
      <h2>Not a text file</h2>
      <p>{baseName(tab.path)} ({fileSize(file.size)}) is not text, so it is not shown here.</p>
    </div>
  {:else}
    {#if tab.gone}
      <div class="banner bad" role="alert">
        <p>This file is not on disk any more: it was deleted or moved. What is shown here is not saved anywhere.</p>
        <button class="btn" onclick={() => void copyText(tab.text)}>Copy the text</button>
        <button class="btn ghost" onclick={() => close(tab)}>Close tab</button>
      </div>
    {:else if tab.conflict}
      <div class="banner warn" role="alert">
        <p>
          This file changed on disk (an agent may have edited it) while you had edits that are not saved.
          {#if comparing}The differences are marked: keep each edit, or use the disk's version in its place.{/if}
        </p>
        <button class="btn" aria-pressed={comparing} onclick={() => (comparing = !comparing)}>{comparing ? 'Stop comparing' : 'Compare'}</button>
        <button class="btn" onclick={() => void workspace.keepMine(tab.path)}>Keep mine</button>
        <button class="btn" onclick={() => workspace.useDisk(tab.path)}>Use the one on disk</button>
      </div>
    {:else if tab.saveError}
      <div class="banner bad" role="alert">
        <p>{tab.saveError}</p>
        <button class="btn" onclick={() => void workspace.saveNow(tab.path)}>Try again</button>
      </div>
    {:else if file.readOnly}
      <div class="banner"><p>{file.readOnly}</p></div>
    {/if}
    {#if changesShown && change}
      <div class="changes">
        <FileDiff {change} load={(c, whole, context) => workspace.loadDiff(c, whole, tab.path, context)} />
      </div>
    {:else}
      <div class="editor">
        <CodeField bind:this={code} {tab} formatted={!tab.source} compare={comparing && tab.conflict ? (tab.conflict.text ?? '') : null} oncursor={(line, column) => (cursor = { line, column })} />
      </div>
    {/if}
  {/if}
</div>

{#if !reviewing && !browser.location && !commit && tab && file?.kind === 'text'}
  <footer class="status">
    <span>Ln {cursor.line}, Col {cursor.column}</span>
    <span>{file.eol === 'crlf' ? 'CRLF' : 'LF'}</span>
    <span>{fileSize(file.size)}</span>
    {#if workspace.repoOf(tab.path)?.branch}
      <button class="branch" title="Switch to another branch or tag" onclick={() => branchPicker.open(tab.path)}>{workspace.repoOf(tab.path)?.branch}</button>
    {/if}
  </footer>
{/if}

{#if !split}<EditorChat path={chatPath} open={chatOpen} onclose={closeChat} />{/if}
{#if browser.repositories.length}<GitLogPanel />{/if}

<style>
  .layout-actions { display: flex; align-items: center; margin-left: auto; flex: none; }
  @container (max-width: 720px) {
    .pane-bar { gap: 5px; padding-inline: 8px; }
    .file-icon, .where, .state:not(.warn, .bad, .busy) { display: none; }
    .layout-actions .icon-btn { width: 26px; }
  }

  @container (max-width: 470px) {
    .pane-bar { flex-wrap: wrap; }
    .pane-bar h1 { flex: 1 1 80px; }
    .pane-bar .head-btn { font-size: 11px; }
    .pane-bar .layout-actions { margin-left: auto; }
  }

  .file-icon {
    flex: none;
    color: var(--muted);
  }

  h1 {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .where {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    direction: rtl;
    text-align: left;
    color: var(--muted);
    font-size: 13px;
  }

  .state {
    flex: none;
    color: var(--muted);
    font-size: 12.5px;
  }

  .state.busy {
    color: var(--text);
  }

  .state.warn,
  .state.bad {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--danger-soft);
    color: var(--danger);
    font-weight: 700;
  }

  .head-btn {
    display: inline-flex;
    align-items: center;
    flex: none;
    gap: 5px;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: transparent;
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
  }

  .head-btn:hover,
  .head-btn[aria-pressed='true'],
  .head-btn[aria-expanded='true'] {
    background: var(--hover);
    border-color: var(--border-strong);
  }

  .plus {
    color: var(--syn-string);
  }

  .minus {
    color: var(--danger);
  }

  .new {
    color: var(--muted);
    font-weight: 500;
  }

  .offline {
    flex: none;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12.5px;
  }

  /* The open files, a tab each, under the header. */
  .tabs {
    display: flex;
    flex: none;
    overflow-x: auto;
    border-bottom: 1px solid var(--border);
    scrollbar-width: thin;
  }

  .tab {
    position: relative;
    display: flex;
    align-items: center;
    flex: none;
    max-width: 240px;
    border-right: 1px solid var(--border);
    color: var(--muted);
  }

  .tab.active {
    color: var(--text);
    box-shadow: inset 0 -2px 0 var(--accent);
  }

  .tab button[role='tab'] {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    padding: 7px 4px 7px 12px;
    border: 0;
    background: none;
    color: inherit;
    font-size: 13px;
  }

  .tab:hover {
    background: var(--hover);
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }

  /* A preview tab: the next file opened with a single click takes its place. */
  .preview .name {
    font-style: italic;
    font-weight: 500;
  }

  .dir {
    color: var(--muted);
    font-size: 11.5px;
    white-space: nowrap;
  }

  .close {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    width: 22px;
    height: 22px;
    margin-right: 6px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    font-size: 16px;
    line-height: 1;
  }

  .close:hover {
    background: var(--border);
    color: var(--text);
  }

  .x {
    visibility: hidden;
  }

  .tab:hover .x,
  .tab.active .x,
  .close:focus-visible .x {
    visibility: visible;
  }

  /* Not saved yet: a dot where the × goes, which the × replaces on pointing. */
  .unsaved {
    position: absolute;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--text);
  }

  .tab.dirty:hover .unsaved,
  .close:hover .unsaved,
  .close:focus-visible .unsaved {
    display: none;
  }

  .tab.dirty:not(:hover) .x {
    visibility: hidden;
  }

  .body {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .editor,
  .changes {
    flex: 1;
    min-height: 0;
  }

  .changes {
    overflow: auto;
    padding: 12px 16px;
  }

  .banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 10px 16px 0;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    font-size: 13.5px;
  }

  .banner p {
    flex: 1 1 280px;
    margin: 0;
  }

  .banner.warn,
  .banner.bad {
    border-color: color-mix(in srgb, var(--danger) 40%, var(--border));
  }

  .empty {
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 10px;
    flex: 1;
    padding: 24px;
    color: var(--muted);
    text-align: center;
  }

  .empty h2 {
    margin: 0;
    color: var(--text);
    font-size: 18px;
  }

  .empty p {
    max-width: 440px;
    margin: 0;
    line-height: 1.5;
  }

  .empty .row {
    display: flex;
    gap: 8px;
  }

  kbd {
    padding: 0 5px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    font: 12px var(--font);
  }

  .loading {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 18px 24px;
    color: var(--muted);
  }

  .picture {
    display: grid;
    place-items: center;
    align-content: center;
    gap: 8px;
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 24px;
    color: var(--muted);
    font-size: 13px;
  }

  .picture img {
    max-width: 100%;
    max-height: 70vh;
    border: 1px solid var(--border);
    background: repeating-conic-gradient(var(--sunken) 0% 25%, transparent 0% 50%) 50% / 20px 20px;
  }

  .picture p {
    margin: 0;
  }

  /* A line at the foot: where the cursor is, how lines end, how big the file is. */
  .status {
    display: flex;
    flex: none;
    gap: 14px;
    padding: 3px 16px calc(3px + env(safe-area-inset-bottom));
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .branch {
    margin: -3px 0;
    padding: 2px 6px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
  }

  .branch:hover {
    background: var(--hover);
    color: var(--text);
  }

  .branch::before {
    content: '⎇ ';
  }

  @media (max-width: 600px) {
    .where {
      display: none;
    }

    .head-btn {
      padding: 3px 6px;
    }
  }
</style>
