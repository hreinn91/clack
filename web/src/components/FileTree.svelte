<script lang="ts">
  import { fuzzyMatch, highlight } from '../lib/fuzzy';
  import { copyText } from '../lib/clipboard';
  import { folderPlace } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import GitList from './GitList.svelte';
  import { gitBrowser as browser } from '../lib/gitBrowser.svelte';
  import { gitLog } from '../lib/gitLog.svelte';
  import { branchPicker } from '../lib/branchPicker.svelte';
  import GitHistoryIcon from './GitHistoryIcon.svelte';
  import ChangeTree from './ChangeTree.svelte';
  import { changesHref } from '../lib/gitChanges';
  import { editChanges as review } from '../lib/editChanges.svelte';
  import { baseName, editHref, parentOf, workspace } from '../lib/workspace.svelte';
  import ActionMenu from './ActionMenu.svelte';
  import FileSearch from './FileSearch.svelte';
  import FileTreeDir from './FileTreeDir.svelte';

  import type { SidebarSearch } from '../lib/sidebarSearch.svelte';

  let { search }: { search: SidebarSearch } = $props();

  // The sidebar in Edit mode: every file in data/sessions and in the folders
  // added from this computer, hidden ones too, folder by folder. Typing in the
  // sidebar's search field finds files by name instead; Search looks inside them.

  $effect(() => {
    if (!workspace.rootsLoaded) void workspace.loadRoots();
  });

  let refreshing = $state(false);

  async function refresh() {
    if (browser.location) { browser.refresh(); return; }
    refreshing = true;
    if (review.location) {
      await app.loadFolders();
      review.refresh?.();
    } else await workspace.refresh();
    refreshing = false;
  }

  function switchView(view: 'tree' | 'search') {
    workspace.view = view;
    if (review.location || browser.location) {
      app.search = '';
      app.openEditor(workspace.current ? editHref(workspace.current.path) : '#/edit');
    }
  }

  const view = $derived(browser.location?.view ?? (review.location ? 'changes' : workspace.view));
  // ---- focus mode: only the focused folder (app.focus) and what is inside it ----
  const focusPath = $derived(workspace.focus);
  /** The root the focused folder is in; without one (an old focus, or the folders not read yet) every root shows. */
  const focusRoot = $derived(focusPath ? workspace.rootOf(focusPath) : undefined);
  const focused = $derived(focusPath && focusRoot ? focusPath : null);

  $effect(() => {
    if (focused && !workspace.listings[focused] && !workspace.listingErrors[focused]) void workspace.list(focused);
  });

  // ---- finding a file by name (the sidebar's search field) ----
  const query = $derived(app.search.trim());
  const searching = $derived(!!query && !review.location && !browser.location);
  let files = $state.raw<string[]>([]);
  let loadingFiles = $state(false);
  $effect(() => {
    if (!searching) return;
    let current = true;
    loadingFiles = true;
    void workspace.allFiles().then((all) => {
      if (!current) return;
      files = all;
      loadingFiles = false;
    });
    return () => { current = false; };
  });
  const found = $derived.by(() => {
    if (!query) return [];
    const matches: { path: string; score: number; positions: number[] }[] = [];
    for (const path of files) {
      // Focused, only the files in that folder.
      if (focused && !path.startsWith(`${focused}/`)) continue;
      const shown = workspace.shown(path);
      const match = fuzzyMatch(query, shown);
      if (!match) continue;
      // A match in the file's own name counts for more than one in its folders.
      const cut = shown.lastIndexOf('/') + 1;
      const inName = match.positions.filter((at) => at >= cut).length;
      matches.push({ path, score: match.score + inName * 0.5, positions: match.positions });
    }
    return matches.sort((a, b) => b.score - a.score).slice(0, 60);
  });

  function choose(path: string, pin = false) {
    app.search = '';
    workspace.open(path, { pin });
  }

  $effect(() => {
    if (searching) return search.connect(() => found.length, index => choose(found[index]!.path));
  });

  function rootActions(path: string, sessions: boolean) {
    return [
      { label: 'New file…', run: () => { workspace.toggle(path, true); workspace.naming = { kind: 'file', parent: path }; } },
      { label: 'New folder…', run: () => { workspace.toggle(path, true); workspace.naming = { kind: 'dir', parent: path }; } },
      ...(sessions ? [] : [{ label: 'Start a chat here', run: () => void app.newSession(path) }]),
      { label: 'Focus on this folder', run: () => app.setFocus(workspace.folderOfPath(path)) },
      ...gitLog.actions(path),
      { label: 'Copy path', run: () => void copyText(path) },
    ];
  }
</script>

{#snippet focusedRow(focused: string, sessions: boolean, actions: boolean)}
  {@const group = review.location ? review.groups.find(group => group.focusedRoot) : undefined}
  {@const branch = group?.status.branch ?? workspace.repoOf(focused)?.branch}
  <div class="row root focused">
    <span class="main" title={focused}>
      <span class="chevron"></span>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
        <path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />
      </svg>
      {#if branch}
        <button class="branch-badge" title={`Git branch ${branch}. Click to switch to another branch or tag.`} onclick={() => branchPicker.open(focused)}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.75"/><circle cx="4.5" cy="12.5" r="1.75"/><circle cx="11.5" cy="5.5" r="1.75"/><path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2.5 3-6 3.75"/></svg>
          <span>{branch}</span>
        </button>
      {/if}
      {#if sessions}
        <span class="label"><span class="pre">data/</span>sessions</span>
      {:else}
        <span class="label">{baseName(focused)}<span class="pre in">{folderPlace(workspace.folderOfPath(parentOf(focused)), app.home)}</span></span>
      {/if}
      {#if group}
        <small title="Changed files">{group.count}</small>
        {#if group.status.ahead}<small title="Commits to push">↑{group.status.ahead}</small>{/if}
        {#if group.status.behind}<small title="Commits to pull">↓{group.status.behind}</small>{/if}
      {:else if workspace.holdsChanges(focused)}<span class="dot" title="Something in here is changed or new"></span>{/if}
    </span>
    {#if actions}<span class="acts"><ActionMenu label={`More for ${baseName(focused)}`} actions={rootActions(focused, sessions).filter((action) => action.label !== 'Focus on this folder')} chrome /></span>{/if}
    <button class="unfocus" aria-pressed="true" aria-label={`Leave focus on ${baseName(focused)}`} title="Leave focus: show every folder again" onclick={() => app.setFocus(null)}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">
        <circle cx="8" cy="8" r="4.75" />
        <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
        <path d="M8 1.25v2M8 12.75v2M1.25 8h2M12.75 8h2" />
      </svg>
    </button>
  </div>
{/snippet}

<div class="views" role="tablist" aria-label="Edit mode">
  <button role="tab" aria-label="Files" title="Files" aria-selected={view === 'tree'} onclick={() => switchView('tree')}>
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" />
    </svg>
    <span>Files</span>
  </button>
  <button role="tab" aria-label="Search" aria-selected={view === 'search'} title="Look for text in the files (⌘⇧F)" onclick={() => switchView('search')}>
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" />
    </svg>
    <span>Search</span>
  </button>
  <button role="tab" aria-label="Changes" aria-selected={!!review.location} title="Review uncommitted changes" onclick={() => {
    if (!review.location) { app.search = ''; app.openEditor(changesHref()); }
  }}>
    <!-- Git's own picture of changes: a branch off the line of commits. -->
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5" r="1.6" />
      <path d="M4.5 5.1v5.8M11.5 6.6c0 2.7-2.4 3.7-5.6 4.6" />
    </svg>
    <span>Changes</span>
  </button>
  {#if browser.repositories.length || browser.location}
    <!-- Not a view of the sidebar: the history is a panel under the editor, shown or folded from here too. -->
    <button class="toggle" aria-label="Git history" title={gitLog.open ? 'Fold the Git history under the editor' : 'Show the Git history under the editor'}
      aria-pressed={gitLog.open} onclick={() => (gitLog.open ? (gitLog.open = false) : gitLog.show())}>
      <GitHistoryIcon /><span>History</span>
    </button>
    <button role="tab" aria-label="Pull requests" title="GitHub pull requests" aria-selected={view === 'pulls'} onclick={() => browser.open('pulls')}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
        <circle cx="4" cy="3" r="2"/><circle cx="4" cy="13" r="2"/><circle cx="12" cy="13" r="2"/><path d="M4 5v6M12 11V5Q12 3 10 3H8M10 1 8 3l2 2"/>
      </svg><span class="long">Pull requests</span><span class="short">PRs</span>
    </button>
  {/if}
  <button class="refresh" aria-label="Refresh" title="Refresh" disabled={refreshing || (!!browser.location && browser.loading) || (!!review.location && review.loading)} onclick={() => void refresh()}>
    <svg class:spin={refreshing} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
    </svg>
  </button>
</div>

{#if workspace.error}
  <p class="error" role="alert">
    {workspace.error}
    <button aria-label="Dismiss" onclick={() => (workspace.error = '')}>×</button>
  </p>
{/if}

{#if browser.location}
  {#if focused && focusRoot}{@render focusedRow(focused, focusRoot.sessions && focused === focusRoot.path, false)}{/if}
  <GitList />
{:else if review.location}
  {#if focused && focusRoot}{@render focusedRow(focused, focusRoot.sessions && focused === focusRoot.path, false)}{/if}
  <ChangeTree />
{:else if query}
  <ul class="found" id="sidebar-matches" role="listbox" aria-label="Files whose names match">
    {#each found as match, index (match.path)}
      {@const shown = workspace.shown(match.path)}
      {@const cut = shown.lastIndexOf('/') + 1}
      <li id={`sidebar-match-${index}`} role="option" aria-selected={index === search.picked}>
        <button
          class="hit"
          class:active={workspace.active === match.path}
          class:picked={index === search.picked}
          title={match.path}
          onclick={() => workspace.open(match.path)}
          ondblclick={() => choose(match.path, true)}
          onpointermove={() => search.point(index)}
        >
          <span class="name">{#each highlight(shown.slice(cut), match.positions.filter((at) => at >= cut).map((at) => at - cut)) as run, i (i)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
          <span class="dir">{#each highlight(shown.slice(0, Math.max(0, cut - 1)), match.positions) as run, i (i)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
        </button>
      </li>
    {/each}
    {#if loadingFiles && !files.length}
      <li class="note">Listing the files…</li>
    {:else if !found.length}
      <li class="note">No file name matches “{query}”.</li>
    {/if}
  </ul>
  {#if found.length}<p class="keys" aria-hidden="true">↑↓ to choose · Enter to open · Esc to clear</p>{/if}
{:else if workspace.view === 'search'}
  <FileSearch />
{:else}
  <ul class="roots">
    {#if focused && focusRoot}
      <!-- Focus mode: the focused folder heads the tree, highlighted, with the way back to every folder on its row. -->
      <li>
        {@render focusedRow(focused, focusRoot.sessions && focused === focusRoot.path, true)}
        <FileTreeDir path={focused} depth={1} />
      </li>
    {:else}
    {#each workspace.roots as root (root.path)}
      {@const open = workspace.unfolded[root.path] === true}
      <li>
        <div class="row root" class:gone={root.missing}>
          <button class="main" aria-expanded={open} title={root.path} onclick={() => workspace.toggle(root.path)} disabled={root.missing}>
            <svg class="chevron" class:open width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" /></svg>
            {#if root.sessions}
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
                <path d="M3.75 2.5h2.5l1.25 1.25h4.75c.55 0 1 .45 1 1v1" />
                <path d="M1.75 6.75c0-.55.45-1 1-1h3l1.25 1.25h6.25c.55 0 1 .45 1 1v4.75c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1z" />
              </svg>
              <span class="label"><span class="pre">data/</span>sessions</span>
            {:else}
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M8 13H3c-.7 0-1.25-.55-1.25-1.25v-7.5C1.75 3.55 2.3 3 3 3h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25V7.5" />
                <path d="M10.5 13.5l4-4M11.5 9.5h3v3" />
              </svg>
              <span class="label">{baseName(root.path)}<span class="pre in">{parentOf(root.label)}</span></span>
            {/if}
            {#if workspace.holdsChanges(root.path)}<span class="dot" title="Something in here is changed or new"></span>{/if}
          </button>
          {#if !root.missing}
            <span class="acts"><ActionMenu label={`More for ${root.label}`} actions={rootActions(root.path, root.sessions)} chrome /></span>
          {/if}
        </div>
        {#if open && !root.missing}
          <FileTreeDir path={root.path} depth={1} />
        {/if}
      </li>
    {/each}
    {/if}
    {#if workspace.rootsLoaded && !workspace.roots.length}
      <li class="note">No folders yet.</li>
    {:else if !workspace.rootsLoaded}
      <li class="note">Loading…</li>
    {/if}
  </ul>
{/if}

<style>
  /* Focus mode: the focused folder's row stands out, and its target button (pressed) leads back out (as in Chat mode). */
  .branch-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex: 0 1 auto;
    max-width: 35%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    padding: 0 5px;
    border: 1px solid var(--chrome-border);
    border-radius: 8px;
    color: var(--chrome-muted);
    font: 11px var(--mono);
  }
  .focused small { font: 11px var(--mono); color: var(--chrome-muted); }
  .branch-badge span { overflow: hidden; text-overflow: ellipsis; }
  .row.focused {
    background: var(--chrome-selected);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--chrome-selected-bar) 40%, transparent);
  }

  .unfocus {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: 4px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--chrome-selected-bar);
  }

  .unfocus:hover {
    background: var(--chrome-tile);
    color: var(--chrome-strong);
  }

  .views span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .views button[role='tab'] svg { flex: none; }
  .views span.short { display: none; }
  @container (min-width: 221px) and (max-width: 279px) {
    .views button[aria-selected='true'] span.long { display: none; }
    .views button[aria-selected='true'] span.short { display: inline; }
  }
  @container (max-width: 415px) {
    .views button[aria-selected='false'] span { display: none; }
    .views button[role='tab'] { padding-inline: 5px; justify-content: center; flex: 1 0 auto; }
    .views button[aria-selected='true'] { flex-shrink: 1; min-width: 25px; }
  }
  @container (max-width: 220px) {
    .views button[role='tab'] span { display: none; }
  }

  .views {
    container-type: inline-size;
    display: flex;
    align-items: center;
    gap: 2px;
    margin: 0 4px 6px;
  }

  /* Files, Search and Changes: plain tabs, the picked one underlined in the theme's highlight. */
  .views button[role='tab'] {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 30px;
    padding: 0 5px;
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--chrome-muted);
    font-size: 13px;
    font-weight: 600;
    box-shadow: inset 0 -2px 0 transparent;
  }

  .views button[aria-selected='true'] {
    color: var(--chrome-strong);
    box-shadow: inset 0 -2px 0 var(--chrome-selected-bar);
  }

  .views button[role='tab']:hover:not([aria-selected='true']) {
    color: var(--chrome-strong);
  }

  /* History is not a tab: it shows or folds the panel under the editor, lit while shown. */
  .views .toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 6px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--chrome-muted);
    font-size: 13px;
    font-weight: 600;
  }

  .views .toggle :global(svg) { flex: none; }
  .views .toggle:hover { color: var(--chrome-strong); }
  .views .toggle[aria-pressed='true'] { color: var(--chrome-strong); background: var(--chrome-tile); }
  @container (max-width: 415px) {
    .views .toggle span { display: none; }
    .views .toggle { flex: 1 0 auto; justify-content: center; padding-inline: 5px; }
  }

  .refresh {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    margin-left: auto;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--chrome-text);
  }

  .refresh:hover {
    background: var(--chrome-hover);
  }

  .spin {
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .error {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin: 0 6px 6px;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }

  .error button {
    margin-left: auto;
    border: 0;
    background: none;
    color: inherit;
    font-size: 15px;
    line-height: 1;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: 6px;
  }

  .row:hover,
  .row:focus-within {
    background: var(--chrome-hover);
  }

  .main {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    font-size: 14.5px;
    font-weight: 700;
    text-align: left;
  }

  .main svg {
    flex: none;
  }

  .row.gone .main {
    opacity: 0.5;
  }

  .chevron {
    width: 10px;
    flex: none;
    opacity: 0.7;
    transition: transform 0.1s;
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .pre {
    font-weight: 500;
    opacity: 0.7;
  }

  .pre.in {
    margin-left: 6px;
    font-size: 12px;
  }

  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--attention);
  }

  .acts {
    display: none;
    flex: none;
  }

  .row:hover .acts,
  .row:focus-within .acts {
    display: flex;
  }

  .found {
    display: grid;
  }

  .hit {
    display: grid;
    width: 100%;
    padding: 4px 10px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    text-align: left;
  }

  .hit:hover,
  .hit.active {
    background: var(--chrome-hover);
  }

  .hit .name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 14px;
    font-weight: 600;
  }

  .hit .dir {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 12px;
    opacity: 0.7;
  }

  /* The outline marks the file Enter will open. */
  .hit.picked {
    background: var(--chrome-hover);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--chrome-selected-bar) 45%, transparent);
  }

  mark {
    background: none;
    color: var(--chrome-selected-bar);
    font-weight: 800;
  }

  .keys {
    margin: 6px 10px 0;
    color: var(--chrome-muted);
    font-size: 11.5px;
  }

  .note {
    padding: 6px 12px;
    font-size: 13px;
    opacity: 0.7;
  }

  @media (max-width: 820px), (pointer: coarse) {
    .main {
      height: 38px;
    }

    .acts {
      display: flex;
    }
  }
</style>
