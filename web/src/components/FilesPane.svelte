<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { GitChange } from '../../../shared/protocol';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { baseName, buildFileTree, foldersOf, type FileFolder } from '../lib/fileTree';
  import { folderPlace, isOutside } from '../lib/format';
  import { highlight as marks } from '../lib/fuzzy';
  import { areaLabel } from '../lib/gitChanges';
  import { app } from '../lib/state.svelte';
  import FileDiff from './FileDiff.svelte';
  import FileShow from './FileShow.svelte';
  import PaneSwitch from './PaneSwitch.svelte';

  // The files in a chat's folder: a tree on the left (or, while a name is
  // typed, the best matches), the open file on the right. A file with
  // uncommitted changes is marked, and shows its diff on request.

  const list = $derived(chatFiles.list);
  const tree = $derived(buildFileTree(chatFiles.all));
  const query = $derived(chatFiles.filter.trim());
  const matches = $derived(chatFiles.matches);
  const selected = $derived(chatFiles.selected);
  const changes = $derived(selected ? (chatFiles.changed.get(selected) ?? []) : []);
  /** Folders with changed files in them, to mark them while they are folded. */
  const changedFolders = $derived(new Set([...chatFiles.changed.keys()].flatMap(foldersOf)));

  /** The folders opened in the tree. A file opened from elsewhere opens the folders it is in. */
  const opened = new SvelteSet<string>();
  let reading = $state(!!chatFiles.selected);
  /** For a file with changes: the file itself, or its diff. */
  let showing = $state<'file' | 'changes'>('file');
  let back = $state<HTMLButtonElement>();
  let filesButton = $state<HTMLButtonElement>();
  let fileList = $state<HTMLElement>();

  /** The chat whose files these are, on whichever side it is. */
  const chat = $derived(app.chatFor(chatFiles.chat) ?? app.left);
  const folder = $derived(chat.meta?.folder ?? '');
  const place = $derived(isOutside(folder) ? folderPlace(folder, app.home) : `data/sessions/${folder}`);
  const branch = $derived(chatFiles.status?.branch ?? chat.meta?.gitBranch);

  // Opening the view with no file chosen shows the folder's README, as a repository page does.
  $effect(() => {
    if (!list || chatFiles.selected) return;
    const readme = list.files.find((path) => /^readme(\.(md|markdown|txt|rst))?$/i.test(path));
    if (readme) chatFiles.selected = readme;
  });

  $effect(() => {
    const path = chatFiles.selected;
    if (path) for (const at of foldersOf(path)) opened.add(at);
  });

  // Another file starts as the file, not its diff.
  $effect(() => {
    void selected;
    showing = 'file';
  });

  function currentRow() {
    return fileList?.querySelector<HTMLButtonElement>('[aria-current="true"]');
  }

  onMount(() => {
    (reading && filesButton?.offsetWidth ? filesButton : back)?.focus();
    void tick().then(() => currentRow()?.scrollIntoView({ block: 'nearest' }));
  });

  async function close() {
    chatFiles.close();
    await tick();
    document.querySelector<HTMLButtonElement>('.pane-bar .title')?.focus();
  }

  async function showList() {
    reading = false;
    await tick();
    (currentRow() ?? back)?.focus();
  }

  async function pick(path: string) {
    chatFiles.selected = path;
    reading = true;
    await tick();
    if (filesButton?.offsetWidth) filesButton.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement && matches[0]) {
      event.preventDefault();
      void pick(matches[0].path);
      return;
    }
    if (event.key !== 'Escape') return;
    if (event.target instanceof HTMLInputElement && chatFiles.filter) {
      chatFiles.filter = '';
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    if (reading && filesButton?.offsetWidth) void showList();
    else void close();
  }

  const letters: Record<GitChange['status'], string> = {
    modified: 'M', added: 'A', deleted: 'D', renamed: 'R', copied: 'C', 'type changed': 'T', untracked: 'U', conflict: '!',
  };

  const message = $derived.by(() => {
    if (chatFiles.error) return chatFiles.error;
    if (!list) return chatFiles.loading ? 'Reading the folder…' : '';
    if (!list.files.length) return 'This folder is empty.';
    if (query && !matches.length) return 'No file matches that.';
    return '';
  });
</script>

{#snippet mark(path: string)}
  {@const change = chatFiles.changed.get(path)?.[0]}
  {#if change}
    <span class="mark" class:added={change.status === 'added' || change.area === 'untracked'} class:removed={change.area === 'conflict'}
      title={`${areaLabel[change.area]}${change.area === 'staged' || change.area === 'unstaged' ? ` · ${change.status}` : ''}`}>{letters[change.status]}</span>
  {/if}
{/snippet}

{#snippet fileRow(path: string, depth: number)}
  {@const ignored = chatFiles.ignored.has(path)}
  <button class="file" class:dot={baseName(path).startsWith('.')} class:ignored aria-current={path === selected ? 'true' : undefined}
    style:--tree-indent={`${Math.min(depth, 6) * 12}px`} title={ignored ? `${path} · ignored by git` : path} onclick={() => pick(path)}>
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" /></svg>
    <span class="name">{baseName(path)}</span>
    {@render mark(path)}
  </button>
{/snippet}

{#snippet branchOf(folder: FileFolder, depth: number)}
  <ul class="tree">
    {#each folder.folders as child (child.path)}
      {@const expanded = opened.has(child.path)}
      <li>
        <button class="folder" title={child.path} aria-expanded={expanded} style:--tree-indent={`${Math.min(depth, 6) * 12}px`}
          onclick={() => (expanded ? opened.delete(child.path) : opened.add(child.path))}>
          <svg class="chevron" class:expanded width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m3.5 2 3 3-3 3" /></svg>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" /></svg>
          <span class="name">{child.name}</span>
          {#if !expanded && changedFolders.has(child.path)}<span class="changed" title="Has uncommitted changes"></span>{/if}
        </button>
        {#if expanded}{@render branchOf(child, depth + 1)}{/if}
      </li>
    {/each}
    {#each folder.files as path (path)}
      <li>{@render fileRow(path, depth)}</li>
    {/each}
  </ul>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="files" class:reading class:collapsed={chatFiles.listHidden} aria-label="Files"
  style:--files-width={`${app.sidebarWidth}px`} onkeydown={handleKey}>
  <header class="bar">
    <button class="list-toggle" aria-label={chatFiles.listHidden ? 'Show the list' : 'Hide the list'} aria-pressed={!chatFiles.listHidden}
      title={`${chatFiles.listHidden ? 'Show' : 'Hide'} the list (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘⇧D' : 'Ctrl+Shift+D'})`} onclick={() => (chatFiles.listHidden = !chatFiles.listHidden)}>
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
        <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
        <path d="M7.5 3.5v13" />
        {#if !chatFiles.listHidden}<path d="M3 5.5h4.5v9H3z" fill="currentColor" stroke="none" opacity="0.55" />{/if}
      </svg>
    </button>
    <button class="back" bind:this={back} onclick={close}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8H3m5-5L3 8l5 5" /></svg>
      Back to chat
    </button>
    <span class="chat-title">{chat.currentChat?.title ?? chat.meta?.title}</span>
    <PaneSwitch current="files" />
    <button class="refresh" title="Read the folder again" aria-label="Read the folder again" disabled={chatFiles.loading} onclick={() => chatFiles.refresh()}>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 10a6 6 0 1 1-1.8-4.3M16.5 3.5v3h-3" /></svg>
    </button>
  </header>
  <aside class="sidebar" aria-label="The folder's files">
    <div class="summary">
      <h1>Files {#if list}<span>{chatFiles.all.length.toLocaleString()}{list.truncated ? '+' : ''}</span>{/if}</h1>
      <div class="where" title={place}>{place}</div>
      {#if branch}
        <div class="branch">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="4" cy="3" r="1.5" /><circle cx="4" cy="13" r="1.5" /><circle cx="12" cy="4" r="1.5" /><path d="M4 4.5v7M12 5.5c0 3-2.5 4-8 4" /></svg>
          <span>{branch}</span>
        </div>
      {/if}
      {#if list?.repoPrefix !== undefined}
        <label class="ignored-switch" title="Files such as .env or logs that .gitignore keeps out of the repository. Dependency and build folders (node_modules, dist…) stay out.">
          <input type="checkbox" checked={chatFiles.showIgnored} onchange={(event) => chatFiles.setShowIgnored(event.currentTarget.checked)} />
          Show files git ignores
        </label>
      {/if}
    </div>
    <input class="filter" type="search" aria-label="Find a file" placeholder="Find a file" bind:value={chatFiles.filter} />
    <nav bind:this={fileList} aria-label={query ? 'Files that match' : 'File tree'}>
      {#if query}
        <ul class="tree">
          {#each matches as match (match.path)}
            {@const cut = match.path.lastIndexOf('/') + 1}
            <li>
              <button class="file match" class:ignored={chatFiles.ignored.has(match.path)} aria-current={match.path === selected ? 'true' : undefined} title={match.path} onclick={() => pick(match.path)}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" /></svg>
                <span class="name">
                  <strong>{#each marks(match.path.slice(cut), match.positions.filter((p) => p >= cut).map((p) => p - cut)) as part, i (i)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</strong>
                  {#if cut}<small>{#each marks(match.path.slice(0, cut - 1), match.positions.filter((p) => p < cut - 1)) as part, i (i)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</small>{/if}
                </span>
                {@render mark(match.path)}
              </button>
            </li>
          {/each}
        </ul>
      {:else if list}
        {@render branchOf(tree, 0)}
      {/if}
      {#if list?.truncated && !query}<p>Showing the first {list.files.length.toLocaleString()} files.</p>{/if}
      {#if list?.repoPrefix !== undefined && !query && list.files.length}
        <p class="hint">{chatFiles.showIgnored ? 'Dependency and build folders (node_modules, dist…) are left out.' : 'Files git ignores are left out.'}</p>
      {/if}
      {#if message}<p class="list-note" role="status">{message}</p>{/if}
    </nav>
  </aside>
  <section class="detail" aria-label="The open file">
    <button class="files-button" bind:this={filesButton} onclick={showList}>‹ Files</button>
    {#if selected && changes.length}
      <div class="tabs" role="tablist" aria-label="The file or its changes">
        <button role="tab" aria-selected={showing === 'file'} onclick={() => (showing = 'file')}>File</button>
        <button role="tab" aria-selected={showing === 'changes'} onclick={() => (showing = 'changes')}>
          Changes
          {#if changes[0]!.added}<span class="plus">+{changes[0]!.added}</span>{/if}
          {#if changes[0]!.deleted}<span class="minus">−{changes[0]!.deleted}</span>{/if}
        </button>
      </div>
    {/if}
    {#if selected && showing === 'changes' && changes[0]}
      <FileDiff change={changes[0]} />
    {:else if selected}
      <FileShow path={selected} />
    {:else if message}
      <p class="note" role="status">{message}</p>
    {:else if list}
      <p class="note">Pick a file to read it.</p>
    {/if}
  </section>
</main>

<style>
  .files {
    grid-column: 2 / -1;
    grid-row: 1;
    z-index: 1;
    min-height: 0;
    min-width: 0;
    display: grid;
    grid-template-columns: min(40%, max(210px, var(--files-width))) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    overflow: hidden;
    border-radius: 8px 0 0;
    background: var(--bg);
    color: var(--text);
  }

  .bar {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 50px;
    padding: 6px 14px;
    border-bottom: 1px solid var(--border);
  }

  button {
    color: inherit;
  }

  .back,
  .refresh,
  .files-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    font-size: 13px;
    font-weight: 600;
  }

  .back,
  .refresh {
    flex: none;
  }

  .back:hover,
  .refresh:hover,
  .files-button:hover,
  .folder:hover,
  .file:hover {
    background: var(--hover);
  }

  .chat-title {
    flex: 1;
    min-width: 0;
    border-left: 1px solid var(--border);
    padding-left: 14px;
    color: var(--muted);
    font-size: 14px;
  }

  .sidebar,
  .detail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }

  .sidebar {
    border-right: 1px solid var(--border);
    background: var(--surface);
  }

  .summary {
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }

  h1 {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0;
    font-size: 16px;
  }

  h1 span {
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--sunken);
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .where,
  .branch {
    margin-top: 5px;
    color: var(--muted);
    font: 12px var(--mono);
  }

  .branch {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .branch svg {
    flex: none;
  }

  nav {
    min-height: 0;
    overflow: auto;
    padding: 8px 6px 14px;
  }

  .tree {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .folder,
  .file {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 30px;
    padding: 4px 8px 4px calc(5px + var(--tree-indent, 0px));
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    text-align: left;
  }

  .folder {
    font-weight: 600;
  }

  /* Files line up with the names of the folders above them, past the folder's arrow. */
  .file {
    padding-left: calc(20px + var(--tree-indent, 0px));
  }

  .file.match {
    padding-left: 8px;
  }

  .folder svg,
  .file svg {
    flex: none;
    color: var(--muted);
  }

  .chevron.expanded {
    transform: rotate(90deg);
  }

  .file[aria-current] {
    background: var(--accent-soft);
    box-shadow: inset 2px 0 var(--accent);
  }

  .file:focus-visible,
  .folder:focus-visible {
    outline-offset: -2px;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Hidden files (.env, .gitignore) are there, but quieter; so are the ones git ignores. */
  .file.dot .name,
  .file.ignored .name {
    color: var(--muted);
  }

  .file.ignored .name {
    font-style: italic;
  }

  .ignored-switch {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-top: 10px;
    color: var(--muted);
    font-size: 12.5px;
    cursor: pointer;
  }

  .ignored-switch input {
    margin: 0;
    accent-color: var(--accent);
  }

  .ignored-switch:hover {
    color: var(--text);
  }

  .match .name strong,
  .match .name small {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .match .name strong {
    font-weight: 600;
  }

  .match .name small {
    color: var(--muted);
    font-size: 11.5px;
  }

  mark {
    background: none;
    color: var(--accent);
    font-weight: 700;
  }

  .mark {
    flex: none;
    display: grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    padding: 0 3px;
    border-radius: 4px;
    background: var(--sunken);
    color: var(--muted);
    font: 700 11px var(--mono);
  }

  .mark.added {
    background: var(--add);
    color: var(--git-added-text);
  }

  .mark.removed {
    background: var(--del);
    color: var(--danger);
  }

  .changed {
    flex: none;
    width: 6px;
    height: 6px;
    margin-right: 4px;
    border-radius: 50%;
    background: var(--accent);
  }

  nav p {
    margin: 0;
    padding: 12px 8px 0;
    color: var(--muted);
    font-size: 12.5px;
  }

  .tabs {
    display: flex;
    gap: 2px;
    padding: 6px 12px 0;
    border-bottom: 1px solid var(--border);
  }

  .tabs button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-bottom: -1px;
    padding: 6px 12px;
    border: 1px solid transparent;
    border-radius: 6px 6px 0 0;
    background: none;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
  }

  .tabs button:hover {
    color: var(--text);
  }

  .tabs button[aria-selected='true'] {
    border-color: var(--border);
    border-bottom-color: var(--bg);
    background: var(--bg);
    color: var(--text);
  }

  .plus {
    color: var(--git-added-text);
    font: 600 12px var(--mono);
  }

  .minus {
    color: var(--danger);
    font: 600 12px var(--mono);
  }

  .chat-title,
  .where,
  .branch span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note {
    margin: auto;
    padding: 14px 8px;
    color: var(--muted);
    font-size: 13px;
  }

  .files-button,
  .list-note {
    display: none;
  }

  @media (min-width: 821px) {
    .collapsed {
      grid-template-columns: minmax(0, 1fr);
    }

    .collapsed .sidebar {
      display: none;
    }
  }

  @media (max-width: 820px) {
    .files {
      grid-area: 1 / 1;
      grid-template-columns: minmax(0, 1fr);
      border-radius: 0;
    }

    .bar {
      padding-top: calc(6px + env(safe-area-inset-top));
    }

    .chat-title {
      display: none;
    }

    .bar :global(.switch) {
      margin-left: auto;
    }

    .sidebar {
      border: 0;
    }

    .detail,
    .reading .sidebar {
      display: none;
    }

    .reading .detail,
    .list-note {
      display: flex;
    }

    .files-button {
      display: inline-flex;
      align-self: start;
      margin: 5px 8px 0;
    }

    .folder,
    .file {
      min-height: 40px;
    }
  }

  /* Narrows the list (on a phone, above the list it is shown instead of). */
  .filter {
    display: block;
    margin: 10px 12px 2px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-size: 13.5px;
  }

  /* Shows or hides the list beside the file; on a phone the list and the file take turns instead. */
  .list-toggle {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    margin-right: -6px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--muted);
  }

  .list-toggle:hover {
    background: var(--hover);
    color: var(--text);
  }

  @media (max-width: 820px) {
    .list-toggle {
      display: none;
    }

    .filter {
      font-size: 16px;
    }
  }
</style>
