<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { GitChange } from '../../../shared/protocol';
  import { fuzzyMatch } from '../lib/fuzzy';
  import { placeBelow } from '../lib/popover';
  import { app } from '../lib/state.svelte';
  import ChangedFileRow from './ChangedFileRow.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // The summary is read again whenever git looked at the chat's folder, while it is open or the sidebar is focused on a folder.
  const gitCheckedAt = $derived(chat.meta?.gitChanges?.checkedAt);
  $effect(() => {
    if (chat.changesView === 'closed' && (app.focus === null || !chat.meta?.gitChanges?.files)) return;
    gitCheckedAt;
    void chat.refreshChanges();
  });

  const status = $derived(chat.changesScope === app.focus ? chat.changesStatus : null);
  const repoSummary = $derived(chat.meta?.gitChanges);
  const summary = $derived(app.focus === null || !repoSummary?.files ? repoSummary : status);
  const waiting = $derived(!!repoSummary && !summary);
  const dirty = $derived((summary?.files ?? 0) > 0);
  const open = $derived(chat.changesView === 'summary');
  const totals = $derived(status ?? summary);
  let chip = $state<HTMLButtonElement>();
  let card = $state<HTMLElement>();
  let place = $state({ top: 0, left: 0, width: 500 });
  /** As tall as the window has room for below the chip; the list scrolls inside. */
  let maxHeight = $state(480);
  /** Narrows the list (fuzzy, as in the sidebar), shown once there are more than a handful. */
  let query = $state('');
  const FILTER_FROM = 8;

  const changes = $derived(status?.changes ?? []);
  /** The repository's top folder, for the files right in it. */
  const top = $derived(status?.root.split('/').pop() || 'top folder');

  /** By name, numbers by their value: New2 before New10. */
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

  /** Every changed file (that matches the filter), folder by folder, with each folder's lines added and removed. */
  const groups = $derived.by(() => {
    const typed = query.trim();
    const byFolder = new Map<string, GitChange[]>();
    for (const change of changes) {
      const path = change.path.replace(/\/$/, '');
      if (typed && !fuzzyMatch(typed, path) && !(change.from && fuzzyMatch(typed, change.from))) continue;
      const cut = path.lastIndexOf('/');
      const folder = cut === -1 ? '' : path.slice(0, cut);
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), change]);
    }
    return [...byFolder.entries()]
      .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : natural(a, b)))
      .map(([folder, files]) => ({
        folder,
        files: files.sort((a, b) => natural(a.path, b.path) || a.area.localeCompare(b.area)),
        added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
        deleted: files.reduce((sum, file) => sum + (file.deleted ?? 0), 0),
      }));
  });
  const shown = $derived(groups.reduce((sum, group) => sum + group.files.length, 0));
  const label = $derived(
    !summary
      ? ''
      : dirty
        ? `Uncommitted changes in ${summary.files} file${summary.files === 1 ? '' : 's'}. Lines added ${summary.added}, lines removed ${summary.deleted}.`
        : 'No uncommitted changes',
  );

  function position() {
    if (!chip) return;
    place = placeBelow(chip, 500);
    // The card reaches down to near the bottom of the window; its list scrolls, its top and foot stay.
    maxHeight = Math.max(200, innerHeight - place.top - 12);
  }

  async function toggle() {
    if (open) {
      chat.closeChanges();
      return;
    }
    position();
    query = '';
    chat.changesView = 'summary';
    await tick();
    card?.focus({ preventScroll: true });
  }

  function dismissOutside(event: Event) {
    const target = event.target as Node;
    if (open && !card?.contains(target) && !chip?.contains(target)) chat.closeChanges();
  }

  async function escape(event: KeyboardEvent) {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    chat.closeChanges();
    await tick();
    (chip && !chip.disabled ? chip : document.querySelector<HTMLButtonElement>('.pane-bar .title'))?.focus();
  }

  onDestroy(() => {
    if (chat.changesView === 'summary') chat.closeChanges();
  });
</script>

<svelte:window onpointerdown={dismissOutside} onfocusin={dismissOutside}
  onresize={() => { if (open) position(); }} onkeydown={escape} />

{#if repoSummary}
  <button
    class="chip"
    class:dirty
    bind:this={chip}
    id="review-changes"
    aria-haspopup={dirty || open ? 'dialog' : undefined}
    aria-expanded={dirty || open ? open : undefined}
    aria-controls={open ? 'changes-summary' : undefined}
    aria-label={waiting ? 'Changes in focused folder' : label}
    title={label}
    disabled={!dirty && !waiting && !open}
    onclick={toggle}
  >
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="2.5" />
      <path d="M1.5 8h4M10.5 8h4" />
    </svg>
    {#if waiting}<span>Changes{chat.changesLoading ? '…' : ''}</span>
    {:else if dirty && summary}
      <span>Changes</span>
      <strong>{summary.files}</strong>
      {#if summary.added}<span class="plus">+{summary.added}</span>{/if}
      {#if summary.deleted}<span class="minus">−{summary.deleted}</span>{/if}
      <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m2 3.5 3 3 3-3"/></svg>
    {:else}
      <span>No changes</span>
    {/if}
  </button>
{/if}

{#if open}
  <div class="card" id="changes-summary" role="dialog" aria-labelledby="changes-heading" tabindex="-1" bind:this={card}
    style:top={`${place.top}px`} style:left={`${place.left}px`} style:width={`${place.width}px`} style:max-height={`${maxHeight}px`}>
    <header>
      <div class="heading">
        <h2 id="changes-heading">Uncommitted changes</h2>
        {#if totals}
          <p>{totals.files} {totals.files === 1 ? 'file' : 'files'}{#if status?.branch} · <span title={status.branch}>{status.branch}</span>{/if}</p>
        {/if}
      </div>
      {#if totals}
        <div class="totals" title="Total lines added and removed">
          <span class="plus">+{totals.added}</span><span class="minus">−{totals.deleted}</span>
        </div>
      {/if}
    </header>
    {#if chat.changesError}
      <div class="notice" role="alert">{chat.changesError} <button class="btn" onclick={() => { card?.focus(); void chat.refreshChanges(); }}>Retry</button></div>
    {:else if changes.length}
      {#if changes.length > FILTER_FROM}
        <div class="filter">
          <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" />
          </svg>
          <input type="search" bind:value={query} placeholder="Filter changed files" aria-label="Filter changed files"
            autocomplete="off" autocapitalize="off" spellcheck="false" />
        </div>
      {/if}
      <!-- Every changed file, folder by folder; the folder's name stays at the top while its files scroll by. -->
      <ul class="list" aria-label="Changed files">
        {#each groups as group (group.folder)}
          <li class="group">
            <div class="folder" title={group.folder || top}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
                <path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />
              </svg>
              <span class="dir"><bdi>{group.folder || top}</bdi></span>
              <span class="sum">
                {#if group.added}<span class="plus">+{group.added}</span>{/if}
                {#if group.deleted}<span class="minus">−{group.deleted}</span>{/if}
              </span>
            </div>
            <ul>
              {#each group.files as file (`${file.area}:${file.path}`)}
                <li><ChangedFileRow {file} compact onpick={(change) => chat.openChanges(change)} /></li>
              {/each}
            </ul>
          </li>
        {:else}
          <li class="notice">No changed file matches “{query.trim()}”.</li>
        {/each}
      </ul>
    {:else if !status || !status.files}
      <p class="notice" role="status">{chat.changesLoading ? 'Reading changes…' : status ? (app.focus === null ? 'Working tree is clean.' : 'No changes in the focused folder.') : 'Git repository unavailable.'}</p>
    {/if}
    {#if !chat.changesError && (chat.changesLoading || status?.files)}
      <footer>
        {#if status && changes.length}
          <span class="range">
            {query.trim() ? `${shown} of ${changes.length}` : `${changes.length} ${changes.length === 1 ? 'file' : 'files'}`}{status.truncated ? ' (more not listed)' : ''}
          </span>
        {/if}
        <button class="review-link" onclick={() => chat.openChanges()}>
          Review all changes <span aria-hidden="true">→</span>
        </button>
      </footer>
    {/if}
  </div>
{/if}

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
    padding: 2px 6px 2px 5px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: none;
    color: inherit;
    font-size: 12px;
    vertical-align: middle;
  }

  .chip.dirty:hover, .chip[aria-expanded='true'] {
    border-color: var(--border-strong);
    background: var(--hover);
    color: var(--text);
  }

  /* With nothing to show, it only says so. */
  .chip:disabled {
    border-style: dashed;
    cursor: default;
    opacity: 0.75;
  }

  .chip strong {
    color: var(--text);
    font-weight: 700;
  }

  .plus,
  .minus {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }

  .plus {
    color: var(--git-added-text);
  }

  .minus {
    color: var(--danger);
  }

  .card {
    position: fixed;
    z-index: 40;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .card:focus { outline: none; }
  .card header, .card footer { display: flex; align-items: center; gap: 12px; }
  .card header { justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--border); }
  .heading { min-width: 0; }
  h2 { margin: 0; font-size: 15px; }
  .heading p { margin: 3px 0 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 12px; }
  .heading p span { font-family: var(--mono); }
  .totals { display: flex; gap: 6px; font: 12px var(--mono); }
  ul { list-style: none; padding: 0; margin: 0; }
  .card header, .card footer, .filter { flex: none; }
  /* The list scrolls between the heading and the foot. */
  .list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 2px 6px 6px; overscroll-behavior: contain; }
  .filter {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 8px 12px 2px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--muted);
  }
  .filter:focus-within { border-color: var(--border-strong); }
  .filter input { flex: 1; min-width: 0; height: 28px; border: 0; outline: 0; background: none; color: var(--text); font: 13px var(--font); }
  /* A folder's name heads its files, and stays in sight while they scroll by. */
  .folder {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 8px 3px;
    background: var(--surface);
    color: var(--muted);
    font-size: 12px;
  }
  .folder svg { flex: none; }
  .dir { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left; font-family: var(--mono); }
  .sum { display: flex; gap: 5px; font: 11.5px var(--mono); }
  .notice { padding: 10px 16px; margin: 0; overflow-wrap: anywhere; color: var(--muted); font-size: 13px; }
  .card footer { padding: 6px 8px 6px 16px; border-top: 1px solid var(--border); }
  .range { color: var(--muted); font-size: 12px; }
  .review-link {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
    padding: 8px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--link);
    font-weight: 700;
  }
  .review-link:hover { background: var(--hover); }

  :global(.pane.compact) .chip .plus, :global(.pane.compact) .chip .minus { display: none; }

  @media (max-width: 600px) {
    .chip .plus, .chip .minus { display: none; }
  }
</style>
