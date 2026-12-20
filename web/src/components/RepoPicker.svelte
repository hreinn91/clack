<script lang="ts">
  import { folderPlace } from '../lib/format';
  import { fuzzyMatch, highlight } from '../lib/fuzzy';
  import { gitBrowser } from '../lib/gitBrowser.svelte';
  import { repoPicker as picker } from '../lib/repoPicker.svelte';
  import { app } from '../lib/state.svelte';
  import { baseName, parentOf } from '../lib/workspace.svelte';
  import Modal from './Modal.svelte';

  // Choosing a repository for its pull requests or its history. Typing finds
  // one by its folder's name, its GitHub name or where it is; with nothing
  // typed, the ones chosen lately and the one of the file or chat in use come
  // first, then all the others by name. Every repository in Clack's folders is
  // here, not only those opened in the tree (the server looks for them).

  /** Shown at most for one search; typing narrows it. */
  const LIMIT = 200;
  type Row = { path: string; name: string; where: string; github?: string; positions: number[]; score: number };
  type Section = { title: string; rows: Row[] };

  let query = $state('');
  let active = $state(0);
  let list = $state<HTMLElement>();
  const asked = $derived(picker.asked);
  const pulls = $derived(asked?.purpose === 'pulls');

  function row(path: string): Row {
    return { path, name: baseName(path), where: folderPlace(parentOf(path), app.home), github: gitBrowser.github.get(path), positions: [], score: 0 };
  }

  const sections = $derived.by((): Section[] => {
    const all = gitBrowser.repositories;
    const typed = query.trim();
    if (typed) {
      const found: Row[] = [];
      for (const path of all) {
        const entry = row(path);
        const byName = fuzzyMatch(typed, entry.name);
        const byGithub = entry.github ? fuzzyMatch(typed, entry.github) : null;
        const byPlace = fuzzyMatch(typed, `${entry.where}/${entry.name}`);
        const best = Math.max((byName?.score ?? -Infinity) + 2, (byGithub?.score ?? -Infinity) + 1, byPlace?.score ?? -Infinity);
        if (best === -Infinity) continue;
        found.push({ ...entry, positions: byName?.positions ?? [], score: best });
      }
      found.sort((a, b) => b.score - a.score);
      return [{ title: '', rows: found.slice(0, LIMIT) }];
    }
    const known = new Set(all);
    const first: string[] = [];
    for (const path of [...picker.recent, gitBrowser.suggested]) if (path && known.has(path) && !first.includes(path)) first.push(path);
    const rest = all.filter((path) => !first.includes(path))
      .map(row)
      // For pull requests, the repositories on GitHub first.
      .sort((a, b) => (pulls ? Number(!a.github) - Number(!b.github) : 0) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return [
      ...(first.length ? [{ title: 'Recent', rows: first.map(row) }] : []),
      { title: `All repositories · ${all.length}`, rows: rest.slice(0, LIMIT) },
    ];
  });
  const rows = $derived(sections.flatMap((section) => section.rows));

  $effect(() => {
    void query;
    void asked;
    active = 0;
  });

  $effect(() => {
    if (!asked) query = '';
  });

  $effect(() => {
    list?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  function keydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length) active = (active + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      const chosen = rows[active];
      if (chosen) picker.choose(chosen.path);
    }
  }
</script>

{#if asked}
  <Modal title="Choose a repository" onclose={() => picker.close()} top width={600}>
    <div class="picker">
      <h2>{pulls ? 'Pull requests of…' : 'History of…'}</h2>
      <input type="search" placeholder="Find a repository by its name, GitHub name or folder" aria-label="Find a repository"
        bind:value={query} onkeydown={keydown} aria-controls="repo-list"
        aria-activedescendant={rows[active] ? `repo-${active}` : undefined} autocomplete="off" spellcheck="false" />
      <div class="list" id="repo-list" role="listbox" aria-label="Repositories" bind:this={list}>
        {#each sections as section, s (s)}
          {#if section.title}<h3>{section.title}</h3>{/if}
          {#each section.rows as entry (section.title + entry.path)}
            {@const index = rows.indexOf(entry)}
            <button id={`repo-${index}`} data-index={index} role="option" class="row" class:active={index === active}
              aria-selected={index === active} aria-current={entry.path === asked.current || undefined} title={entry.path}
              onpointermove={() => (active = index)} onclick={() => picker.choose(entry.path)}>
              <svg class="icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
                <circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5" r="1.6" />
                <path d="M4.5 5.1v5.8M11.5 6.6c0 2.7-2.4 3.7-5.6 4.6" />
              </svg>
              <span class="name">{#each highlight(entry.name, entry.positions) as run, i (i)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
              {#if entry.path === asked.current}<span class="here">shown</span>{/if}
              <span class="where"><bdi>{entry.where}</bdi></span>
              {#if entry.github}
                <span class="github" title={`github.com/${entry.github}`}>{entry.github}</span>
              {:else if pulls && gitBrowser.found}
                <span class="github none" title="No GitHub.com remote: it has no pull requests to show">no GitHub</span>
              {/if}
            </button>
          {/each}
        {/each}
        {#if !rows.length}
          <p class="note">{query.trim() ? `No repository matches “${query.trim()}”.` : gitBrowser.found ? 'No git repositories in Clack’s folders.' : 'Looking for repositories…'}</p>
        {/if}
        {#if !gitBrowser.found && rows.length}<p class="note"><span class="spinner"></span> Looking for more repositories in your folders…</p>{/if}
        {#if gitBrowser.found?.truncated}<p class="note">Some folders were too deep or too many to look through: open a repository’s folder in the tree to add it here.</p>{/if}
      </div>
      <p class="keys" aria-hidden="true">↑↓ to choose · Enter to open · Esc to close</p>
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
    max-height: clamp(220px, calc(100dvh - 320px), 520px);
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

  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 7px 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text);
    font-size: 14px;
    text-align: left;
  }

  .row.active {
    background: var(--hover);
  }

  .icon {
    flex: none;
    color: var(--muted);
  }

  .name {
    flex: none;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 700;
  }

  mark {
    background: none;
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .here {
    flex: none;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    font-size: 11.5px;
    font-weight: 600;
  }

  /* Where it is, cut at its start so the folder it is in stays in sight. */
  .where {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
    text-align: left;
    color: var(--muted);
    font-size: 12.5px;
  }

  .github {
    flex: 0 1 auto;
    max-width: 40%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--muted);
    font: 11.5px var(--mono);
  }

  .github.none {
    border-style: dashed;
    font-family: var(--font);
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
