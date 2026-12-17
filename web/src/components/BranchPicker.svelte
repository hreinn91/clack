<script lang="ts">
  import type { GitRef } from '../../../shared/protocol';
  import { branchPicker as picker } from '../lib/branchPicker.svelte';
  import { ago, folderPlace } from '../lib/format';
  import { fuzzyMatch, highlight } from '../lib/fuzzy';
  import { app } from '../lib/state.svelte';
  import Modal from './Modal.svelte';

  // Switching a repository to another branch, a remote's branch or a tag:
  // the branches first, then the remotes', then the tags, each newest first,
  // narrowed by typing. Only with nothing uncommitted: the server checks too.

  const GROUPS: { kind: GitRef['kind']; title: string }[] = [
    { kind: 'branch', title: 'Branches' },
    { kind: 'remote', title: 'Remote branches' },
    { kind: 'tag', title: 'Tags' },
  ];
  /** Shown at most for one search; typing narrows it. */
  const LIMIT = 200;

  let query = $state('');
  let active = $state(0);
  let list = $state<HTMLElement>();
  const refs = $derived(picker.refs);
  const blocked = $derived(refs ? refs.busy
    ? `${refs.busy} is working in this repository. Wait for it to finish, or stop it, then switch.`
    : refs.changed ? `${refs.changed} ${refs.changed === 1 ? 'file has' : 'files have'} uncommitted changes. Commit or stash them, then switch.` : '' : '');

  const current = (ref: GitRef) => ref.kind === 'branch' && ref.name === refs?.branch;
  /** A tag checked out leaves HEAD on its commit, with no branch. */
  const here = (ref: GitRef) => current(ref) || (!refs?.branch && ref.kind === 'tag' && ref.sha === refs?.head);

  const found = $derived.by(() => {
    const matches: { ref: GitRef; positions: number[]; score: number }[] = [];
    for (const ref of refs?.refs ?? []) {
      const match = fuzzyMatch(query, ref.name);
      if (match) matches.push({ ref, positions: match.positions, score: match.score });
    }
    // Typing, the best names first within each group; otherwise the newest first, as listed.
    if (query.trim()) matches.sort((a, b) => b.score - a.score);
    const order = GROUPS.map((group) => group.kind);
    return matches.sort((a, b) => order.indexOf(a.ref.kind) - order.indexOf(b.ref.kind)).slice(0, LIMIT);
  });

  $effect(() => {
    void query;
    active = Math.max(0, found.findIndex((entry) => !here(entry.ref)));
  });

  $effect(() => {
    if (!picker.path) query = '';
  });

  $effect(() => {
    list?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  function keydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (found.length) active = (active + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      const entry = found[active];
      if (entry && !blocked && !here(entry.ref)) void picker.choose(entry.ref);
    }
  }
</script>

{#snippet icon(kind: GitRef['kind'])}
  {#if kind === 'tag'}
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
      <path d="M1.75 2.75v4.5l7 7 5.5-5.5-7-7h-4.5a1 1 0 0 0-1 1Z" /><circle cx="5" cy="5" r="1" fill="currentColor" stroke="none" />
    </svg>
  {:else if kind === 'remote'}
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4.5 12.5h7.25a2.75 2.75 0 0 0 .4-5.47A4 4 0 0 0 4.4 6.1 3.2 3.2 0 0 0 4.5 12.5Z" />
    </svg>
  {:else}
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5" r="1.6" />
      <path d="M4.5 5.1v5.8M11.5 6.6c0 2.7-2.4 3.7-5.6 4.6" />
    </svg>
  {/if}
{/snippet}

{#if picker.path}
  <Modal title="Switch branch" onclose={() => picker.close()} top width={560}>
    <div class="picker">
      <header>
        <h2>Switch branch</h2>
        {#if refs}
          <p class="where" title={refs.repo}>
            <bdi>{folderPlace(refs.repo, app.home)}</bdi>
            <span>· {refs.branch ? `on ${refs.branch}` : refs.head ? `on commit ${refs.head.slice(0, 7)}` : 'no commits yet'}</span>
          </p>
        {/if}
      </header>
      {#if blocked}
        <p class="blocked" role="status">{blocked}</p>
      {/if}
      <input type="search" placeholder="Find a branch or tag" aria-label="Find a branch or tag" bind:value={query} onkeydown={keydown}
        aria-controls="branch-list" aria-activedescendant={found[active] ? `branch-${active}` : undefined} autocomplete="off" spellcheck="false" />
      {#if picker.error}<p class="error" role="alert">{picker.error}</p>{/if}
      <div class="list" id="branch-list" role="listbox" aria-label="Branches and tags" bind:this={list}>
        {#if picker.loading && !refs}
          <p class="note" role="status"><span class="spinner"></span> Reading branches…</p>
        {:else if refs}
          {#each GROUPS as group (group.kind)}
            {@const entries = found.map((entry, index) => ({ ...entry, index })).filter((entry) => entry.ref.kind === group.kind)}
            {#if entries.length}
              <h3>{group.title}</h3>
              {#each entries as { ref, positions, index } (ref.kind + ':' + ref.name)}
                {@const on = here(ref)}
                <button id={`branch-${index}`} data-index={index} role="option" class="ref" class:active={index === active}
                  aria-selected={index === active} aria-current={on || undefined} disabled={on || !!blocked || !!picker.switching}
                  title={`${ref.name}\n${ref.subject}${ref.upstream ? `\nFollows ${ref.upstream}` : ''}`}
                  onpointermove={() => (active = index)} onclick={() => void picker.choose(ref)}>
                  <span class="kind">{@render icon(ref.kind)}</span>
                  <span class="name">{#each highlight(ref.name, positions) as run, i (i)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
                  {#if on}<span class="here">current</span>{:else if picker.switching === `${ref.kind}:${ref.name}`}<span class="here"><span class="spinner"></span> Switching…</span>{/if}
                  <span class="subject">{ref.subject}</span>
                  <time title={new Date(ref.at).toLocaleString()}>{ago(ref.at)}</time>
                </button>
              {/each}
            {/if}
          {/each}
          {#if !found.length}
            <p class="note">{query.trim() ? `No branch or tag matches “${query.trim()}”.` : 'This repository has no branches or tags yet.'}</p>
          {:else if refs.truncated || found.length === LIMIT}
            <p class="note">Showing the most recent. Type to find others.</p>
          {/if}
        {/if}
      </div>
      <p class="keys" aria-hidden="true">↑↓ to choose · Enter to switch · Esc to close</p>
    </div>
  </Modal>
{/if}

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    padding: 18px 20px 12px;
  }

  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 900;
  }

  .where {
    display: flex;
    gap: 6px;
    min-width: 0;
    margin: 4px 0 0;
    color: var(--muted);
    font-size: 13px;
  }

  .where bdi {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .where span {
    flex: none;
  }

  .blocked,
  .error {
    margin: 0;
    padding: 8px 12px;
    border-left: 3px solid var(--danger);
    border-radius: 4px;
    background: var(--danger-soft);
    font-size: 13.5px;
  }

  input {
    min-height: 38px;
    padding: 6px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--bg);
    font-size: 15px;
  }

  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    max-height: clamp(200px, calc(100dvh - 380px), 460px);
    overflow-y: auto;
    margin: 0 -8px;
    padding: 0 8px;
  }

  h3 {
    position: sticky;
    top: 0;
    z-index: 1;
    margin: 0;
    padding: 8px 4px 4px;
    background: var(--surface);
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .ref {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 6px 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text);
    font-size: 13.5px;
    text-align: left;
  }

  .ref.active:not(:disabled) {
    background: var(--hover);
  }

  .ref:disabled {
    cursor: default;
    color: var(--muted);
  }

  .ref[aria-current='true'] {
    color: var(--text);
  }

  /* Blocked (uncommitted changes, or a chat at work): all but the current one greyed out. */
  .ref:disabled:not([aria-current='true']) {
    opacity: 0.5;
  }

  .kind {
    display: grid;
    flex: none;
    color: var(--muted);
  }

  .name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 600 13px var(--mono);
  }

  mark {
    background: none;
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .here {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--text);
    font-size: 11.5px;
    font-weight: 600;
  }

  .subject {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12.5px;
  }

  time {
    flex: none;
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .note,
  .keys {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 8px 4px;
    color: var(--muted);
    font-size: 13px;
  }

  .keys {
    margin: 0;
    font-size: 11.5px;
  }
</style>
