<script lang="ts">
  import type { NoteNode } from '../../../shared/protocol';
  import { libraries, type NotesState } from '../lib/notes.svelte';
  import { app } from '../lib/state.svelte';
  import { SidebarSearch } from '../lib/sidebarSearch.svelte';
  import ChatList from './ChatList.svelte';
  import NoteBranch from './NoteBranch.svelte';
  import ArtifactTree from './ArtifactTree.svelte';
  import TreeDir from './TreeDir.svelte';

  // On the Data page the sidebar shows the data directory instead of the chats, and on Notes the notes.
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const onData = $derived(app.route.name === 'data');
  const activeLibrary = $derived(app.route.name === 'notes' ? libraries[app.route.collection] : null);
  const onNotes = $derived(app.route.name === 'notes');
  const onArtifacts = $derived(app.route.name === 'artifacts');
  const query = $derived(app.search.trim().toLowerCase());
  const reviewing = $derived(app.editMode && !!app.editor?.changes);
  const git = $derived(app.editMode && app.editor?.git?.view);
  const hint = $derived(git === 'history' ? 'Search commits' : git === 'pulls' ? 'Filter pull requests' : onData ? 'Filter files' : onNotes ? 'Filter notes and prompts' : onArtifacts ? 'Filter artifacts' : reviewing ? 'Filter changed files' : app.editMode ? 'Find a file by its name' : 'Filter chats and folders');
  const named = (node: NoteNode): boolean => node.title.toLowerCase().includes(query) || node.children.some(named);
  const search = new SidebarSearch();
  const finder = $derived(app.editMode && !reviewing && !git);
  let fuzzy = $state(false);
  let filterInput: HTMLInputElement;
  // Both libraries start unfolded, the prompts as well as the notes; folding one keeps it folded while Clack is open.
  let expanded = $state<Record<string, boolean>>({ notes: true, prompts: true });
  $effect(() => {
    if (activeLibrary) expanded[activeLibrary.collection] = true;
    if (onNotes) for (const library of Object.values(libraries)) if (!library.loaded) void library.load();
  });

  let topOver = $state<NotesState | null>(null);

  function dropTop(event: DragEvent, notes: NotesState) {
    event.preventDefault();
    const from = notes.dragging;
    const allowed = notes.canDrop('');
    notes.dragging = null;
    topOver = null;
    if (from && allowed) void notes.move(from, '');
  }

  let refreshing = $state(false);

  async function refresh() {
    refreshing = true;
    await app.refreshData();
    refreshing = false;
  }
</script>

<nav class="side" aria-label={onData ? 'Files' : onNotes ? 'Notes' : onArtifacts ? 'Artifacts' : 'Chats'}>
  <header>
    <span class="brand">Clack</span>
    {#if activeLibrary}
      <button class="compose" aria-label={`New ${activeLibrary.item}`} title={`New ${activeLibrary.item}`} onclick={() => void activeLibrary?.create()}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M11 2.75H5.5a1.5 1.5 0 0 0-1.5 1.5v11.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V7.75z" />
          <path d="M11 2.75v5h5M10 10.25v4.5M7.75 12.5h4.5" />
        </svg>
      </button>
    {:else if onData}
      <button class="compose" class:spin={refreshing} aria-label="Refresh" title="Read the folders again" onclick={refresh}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M16 10a6 6 0 1 1-1.8-4.3M16.5 3.5v3h-3" />
        </svg>
      </button>
    {:else}
    <a class="compose" href="#/new" aria-label="New chat" title="New chat">
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 4H5a1.5 1.5 0 0 0-1.5 1.5v9.5A1.5 1.5 0 0 0 5 16.5h9.5A1.5 1.5 0 0 0 16 15v-4" />
        <path d="M14.5 3.2a1.4 1.4 0 0 1 2 2L10 11.7l-2.7.7.7-2.7z" />
      </svg>
    </a>
    {/if}
  </header>

  <!-- Narrows whatever the sidebar lists: chats and folders, notes, artifacts, or the data directory's files. -->
  <div class="find">
    <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.2 13.2 17 17" />
    </svg>
    <input
      type="search"
      placeholder={hint}
      aria-label={hint}
      bind:this={filterInput}
      bind:value={app.search}
      role={finder ? 'combobox' : undefined}
      aria-autocomplete={finder ? 'list' : undefined}
      aria-expanded={finder ? !!search.list : undefined}
      aria-controls={finder && search.list ? 'sidebar-matches' : undefined}
      aria-activedescendant={finder ? search.activeId : undefined}
      autocomplete="off"
      onkeydown={(event) => {
        if (event.isComposing) return;
        if (finder) search.key(event);
        if (event.key === 'Escape' && app.search) {
          event.preventDefault();
          event.stopPropagation();
          app.search = '';
        }
      }}
    />
    {#if !finder && !git && !reviewing && !onData && !onNotes && !onArtifacts}
      <button type="button" class="fuzzy" aria-label="Fuzzy matching (fzf)" aria-pressed={fuzzy}
        title={fuzzy ? 'Switch to exact text matching' : 'Enable fuzzy matching (fzf)'}
        onclick={() => { fuzzy = !fuzzy; filterInput.focus(); }}>fzf</button>
    {/if}
    <button class="jump" title="Go to a chat or start one" aria-label="Open the quick switcher" onclick={() => (app.paletteOpen = true)}>
      {mac ? '⌘K' : 'Ctrl K'}
    </button>
  </div>

  <div class="scroll">
    {#if onArtifacts}
      <section>
        <div class="root"><h2>Artifacts</h2></div>
        <ArtifactTree />
      </section>
    {:else if onNotes}
      {#each Object.values(libraries) as library (library.collection)}
        {@const open = Boolean(query || expanded[library.collection])}
        <section class="library" aria-label={library.label}>
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="root" class:over={topOver === library}
            ondragover={(event) => {
              if (!library.canDrop('')) return;
              event.preventDefault();
              topOver = library;
            }}
            ondragleave={() => (topOver = null)}
            ondrop={(event) => dropTop(event, library)}
          >
            <button aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${library.label}`}
              disabled={Boolean(query)} onclick={() => (expanded[library.collection] = !open)}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" class:open aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
            </button>
            <h2><a href={library.href()} aria-current={app.route.name === 'notes' && app.route.collection === library.collection && !app.route.path ? 'page' : undefined}>
              {topOver === library ? 'Move to the top' : library.label}
            </a></h2>
            <button aria-label={`New top-level ${library.item}`} title={`New ${library.item}`} onclick={() => void library.create()}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
            </button>
            {#if library.tree.length}
              <button aria-label={`Export all ${library.collection} as a zip`} title="Export all (.zip)" onclick={() => void library.download('', true)}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M2.75 12.5v.75c0 .41.34.75.75.75h9c.41 0 .75-.34.75-.75v-.75" />
                </svg>
              </button>
            {/if}
          </div>
          {#if library.error && activeLibrary !== library}
            <p class="empty" role="alert">{library.error} <button class="start" onclick={() => (library.error = null)}>Dismiss</button></p>
          {/if}
          {#if open}
            {#if library.loadError}
              <p class="empty" role="alert">{library.loadError} <button class="start" onclick={() => void library.load()}>Retry</button></p>
            {:else if !library.loaded}
              <p class="empty">Loading…</p>
            {:else if !library.tree.length}
              <p class="empty">No {library.collection} yet.</p>
            {:else if query && !library.tree.some(named)}
              <p class="empty">No matching {library.collection}.</p>
            {:else}
              <NoteBranch notes={library} nodes={library.tree} depth={0} {query} />
            {/if}
          {/if}
        </section>
      {/each}
    {:else if onData}
      <section>
        <div class="root">
          <h2 title={app.dataDir}>Data</h2>
          {#if app.terminalEnabled}
            <button aria-label="Open a terminal in the data directory" title="Open a terminal in the data directory" onclick={() => app.newTerminal()}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
                <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
                <path d="M4.5 6l2 2-2 2M8.5 10h3" />
              </svg>
            </button>
          {/if}
        </div>
        <TreeDir path="" depth={0} />
      </section>
    {:else}
      <ChatList {search} {fuzzy} />
    {/if}
  </div>
</nav>

<style>
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
    color: var(--chrome-muted);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 50px;
    padding: 6px 12px 6px 16px;
    padding-top: calc(6px + env(safe-area-inset-top));
  }

  .brand {
    color: var(--chrome-strong);
    font-size: 18px;
    font-weight: 900;
  }

  .compose {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 6px;
    color: var(--chrome-text);
  }

  .compose:hover {
    background: var(--chrome-hover);
    color: var(--chrome-strong);
  }

  button.compose {
    padding: 0;
    border: 0;
    background: none;
  }

  .compose.spin svg {
    animation: spin 0.8s linear infinite;
  }

  .root {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-right: 4px;
  }

  .root button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--chrome-text);
  }

  .root button:hover {
    background: var(--chrome-tile);
    color: var(--chrome-strong);
  }

  .root.over {
    border-radius: 6px;
    box-shadow: inset 0 0 0 2px var(--link);
  }

  .empty {
    margin: 4px 8px;
    font-size: 13px;
  }

  .library + .library {
    margin-top: 12px;
    padding-top: 8px;
    border-top: 1px solid var(--chrome-tile);
  }

  .library h2 { flex: 1; padding-inline: 2px; }
  .library h2 a { color: inherit; text-decoration: none; }
  .library h2 a:hover { text-decoration: underline; }
  .root svg.open { transform: rotate(90deg); }

  .start {
    height: 30px;
    padding: 0 12px;
    border: 0;
    border-radius: 6px;
    background: var(--chrome-tile);
    color: var(--chrome-strong);
    font-weight: 700;
  }

  .start:hover {
    background: var(--chrome-hover);
  }

  .find {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0 12px 8px;
    height: 32px;
    padding: 0 4px 0 10px;
    border-radius: 6px;
    background: var(--chrome-field);
    color: var(--chrome-text);
  }

  .find:focus-within {
    box-shadow: 0 0 0 2px var(--chrome-tile);
  }

  .find svg {
    flex: none;
  }

  .find input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--chrome-strong);
    font-size: 14px;
    outline: none;
  }

  .find input::placeholder {
    color: var(--chrome-text);
    opacity: 1;
  }

  /* The quick switcher (also on the keyboard): every chat and folder, by name. */
  .jump,
  .fuzzy {
    flex: none;
    padding: 2px 6px;
    border: 1px solid color-mix(in srgb, var(--chrome-text) 35%, transparent);
    border-radius: 4px;
    background: none;
    color: var(--chrome-text);
    font-size: 11px;
    font-weight: 700;
  }

  .jump:hover,
  .fuzzy:hover {
    color: var(--chrome-strong);
    border-color: var(--chrome-text);
  }

  .fuzzy {
    min-height: 24px;
    font-family: var(--mono);
  }

  .fuzzy[aria-pressed='true'] {
    background: var(--chrome-selected);
    color: var(--chrome-strong);
    border-color: var(--chrome-selected-bar);
    box-shadow: inset 0 -2px var(--chrome-selected-bar);
  }

  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 8px calc(16px + env(safe-area-inset-bottom));
  }

  h2 {
    margin: 0;
    padding: 4px 8px;
    color: var(--chrome-text);
    font-size: 15px;
    font-weight: 700;
  }

  @media (max-width: 820px) {
    /* Large enough on a phone that focusing it does not zoom the page; the switcher's key is no use there. */
    .find input {
      font-size: 16px;
    }

    .jump {
      display: none;
    }
  }
</style>
