<script lang="ts">
  import { untrack } from 'svelte';
  import { fuzzyMatch, highlight } from '../lib/fuzzy';
  import { baseName, parentOf, workspace } from '../lib/workspace.svelte';
  import Modal from './Modal.svelte';

  // Edit mode's dialogs, wherever the page is: quick open (Cmd/Ctrl+P) to
  // find a file by its name, Recent files (Cmd/Ctrl+E) to go back to one shown
  // lately, and asking before a file or folder is deleted.

  // ---- quick open ----
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  let query = $state('');
  let at = $state(0);
  let files = $state.raw<string[] | null>(null);
  let list = $state<HTMLElement>();

  const recent = $derived(workspace.quickOpen === 'recent');

  $effect(() => {
    if (!workspace.quickOpen) return;
    query = '';
    files = null;
    if (recent) return;
    let current = true;
    void workspace.allFiles().then((all) => { if (current) files = all; });
    return () => { current = false; };
  });

  /** The best matches; with nothing typed, the files open in tabs. Recent files: those shown lately, the latest first, narrowed by typing. */
  const entries = $derived.by(() => {
    const typed = query.trim();
    if (recent) {
      return workspace.recent.flatMap((path) => {
        const shown = workspace.shown(path);
        const match = typed ? fuzzyMatch(typed, shown) : { positions: [] as number[] };
        return match ? [{ path, shown, positions: match.positions }] : [];
      });
    }
    if (!files) return [];
    if (!typed) return workspace.visibleTabs.map((tab) => ({ path: tab.path, shown: workspace.shown(tab.path), positions: [] as number[] }));
    const found: { path: string; shown: string; positions: number[]; score: number }[] = [];
    for (const path of files) {
      const shown = workspace.shown(path);
      const match = fuzzyMatch(typed, shown);
      if (!match) continue;
      const cut = shown.lastIndexOf('/') + 1;
      const inName = match.positions.filter((p) => p >= cut).length;
      found.push({ path, shown, positions: match.positions, score: match.score + inName * 0.5 });
    }
    return found.sort((a, b) => b.score - a.score).slice(0, 50);
  });

  // Recent files starts on the one before the file shown, as IntelliJ does: Cmd+E, Enter goes back and forth between two.
  $effect(() => {
    void query;
    void workspace.quickOpen;
    at = untrack(() => (recent && !query.trim() && entries[0]?.path === workspace.active && entries.length > 1 ? 1 : 0));
  });

  $effect(() => {
    void at;
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });

  function choose(path: string | undefined, pin = true) {
    if (!path) return;
    workspace.quickOpen = false;
    workspace.view = 'tree';
    workspace.open(path, { pin });
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (entries.length) at = (at + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      choose(entries[at]?.path);
    }
  }

  // ---- deleting ----
  let busy = $state(false);
  const deleting = $derived(workspace.deleting);
  /** What the folder it is in says it is (a file open in a tab, if that folder was not looked into). */
  const isFolder = $derived(!!deleting && workspace.listings[parentOf(deleting)]?.entries.find((entry) => entry.name === baseName(deleting))?.kind === 'dir');

  async function remove(event: SubmitEvent) {
    event.preventDefault();
    if (!deleting) return;
    busy = true;
    const ok = await workspace.remove(deleting);
    busy = false;
    if (ok) workspace.deleting = null;
  }
</script>

{#if workspace.quickOpen}
  <Modal title={recent ? 'Recent files' : 'Open a file'} onclose={() => (workspace.quickOpen = false)} top width={640}>
    {#if recent}<h2 class="heading">Recent files</h2>{/if}
    <label class="field">
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
        <path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" />
      </svg>
      <input
        type="text"
        placeholder={recent ? 'Find a recent file' : 'Open a file by its name'}
        aria-label={recent ? 'Find a recent file' : 'Open a file by its name'}
        role="combobox"
        aria-expanded="true"
        aria-controls="quick-open-list"
        aria-activedescendant={entries[at] ? `quick-open-${at}` : undefined}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        bind:value={query}
        {onkeydown}
      />
    </label>
    <ul id="quick-open-list" role="listbox" bind:this={list}>
      {#each entries as entry, index (entry.path)}
        {@const cut = entry.shown.lastIndexOf('/') + 1}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li id={`quick-open-${index}`} role="option" aria-selected={index === at} onpointermove={() => (at = index)} onclick={() => choose(entry.path)}>
          <span class="label">{#each highlight(entry.shown.slice(cut), entry.positions.filter((p) => p >= cut).map((p) => p - cut)) as run, i (i)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
          <span class="hint">{entry.shown.slice(0, cut - 1)}</span>
          {#if recent && workspace.tab(entry.path)}<span class="open" title="Open in a tab">open</span>{/if}
        </li>
      {:else}
        <li class="none">{recent ? (query.trim() ? 'No recent file matches.' : 'No files opened yet.') : files === null ? 'Listing the files…' : query.trim() ? 'No file name matches.' : 'Type part of a file’s name.'}</li>
      {/each}
    </ul>
    <p class="keys"><kbd>↑</kbd><kbd>↓</kbd> to move <kbd>↵</kbd> to open <kbd>esc</kbd> to close{#if recent}{' · '}<kbd>{mac ? '⌘P' : 'Ctrl+P'}</kbd> any file{/if}</p>
  </Modal>
{/if}

{#if deleting}
  <Modal title={isFolder ? 'Delete folder' : 'Delete file'} onclose={() => (workspace.deleting = null)}>
    <form onsubmit={remove}>
      <h2>Delete {baseName(deleting)}?</h2>
      <p>
        <code>{workspace.shown(deleting)}</code>{isFolder ? ' and everything in it' : ''} will be deleted for good. It does not go to
        the bin and cannot be brought back here (a file git knows of can be restored with git).
      </p>
      {#if workspace.error}<p class="error" role="alert">{workspace.error}</p>{/if}
      <div class="actions">
        <!-- The keyboard starts on Cancel, so a stray Enter deletes nothing. -->
        <button type="button" class="btn" data-autofocus="" onclick={() => (workspace.deleting = null)} disabled={busy}>Cancel</button>
        <button class="btn delete" disabled={busy}>Delete</button>
      </div>
    </form>
  </Modal>
{/if}

<style>
  .field {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 16px;
    border-bottom: 1px solid var(--border);
    color: var(--muted);
  }

  input {
    flex: 1;
    min-width: 0;
    height: 52px;
    padding: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font-size: 17px;
  }

  ul {
    min-height: 0;
    max-height: min(52vh, 440px);
    margin: 0;
    padding: 6px;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-height: 34px;
    padding: 6px 10px;
    border-radius: 6px;
    cursor: pointer;
  }

  li[aria-selected='true'] {
    background: var(--accent);
    color: var(--accent-ink);
  }

  .label {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 600;
  }

  .hint {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 12.5px;
    opacity: 0.7;
  }

  /* Recent files: its name above the field, as IntelliJ's popup has it. */
  .heading {
    margin: 0;
    padding: 12px 16px 0;
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .open {
    flex: none;
    font-size: 11.5px;
    opacity: 0.7;
  }

  mark {
    background: none;
    color: inherit;
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 2px;
  }

  .none {
    color: var(--muted);
    cursor: default;
  }

  .keys {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0;
    padding: 8px 16px;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12.5px;
  }

  kbd {
    min-width: 20px;
    padding: 0 5px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--sunken);
    font: 11.5px var(--font);
    text-align: center;
  }

  kbd:not(:first-child):not(kbd + kbd) {
    margin-left: 10px;
  }

  form {
    display: grid;
    gap: 12px;
    padding: 20px 24px;
  }

  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 900;
    overflow-wrap: anywhere;
  }

  form p {
    margin: 0;
  }

  code {
    padding: 0.1em 0.3em;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--sunken);
    font: 0.85em var(--mono);
    overflow-wrap: anywhere;
  }

  .error {
    color: var(--danger);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .delete {
    border-color: var(--danger);
    background: var(--danger);
    color: #fff;
  }
</style>
