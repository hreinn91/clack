<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { workspace } from '../lib/workspace.svelte';

  // Search in files, in the sidebar in Edit mode: text (or a regular
  // expression) in every file of the folders, or of one of them. Files git
  // ignores are left out. Each matching line opens its file at that line.

  const search = workspace.search;
  let field = $state<HTMLInputElement>();
  /** Files whose matches are folded away. */
  let folded = $state<Record<string, boolean>>({});

  // Opened with Cmd/Ctrl+Shift+F: straight into the field.
  $effect(() => {
    void workspace.view;
    void tick().then(() => {
      field?.focus();
      field?.select();
    });
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Looks again a moment after typing stops, and at once on Enter or a changed option. */
  function soon(delay = 350) {
    clearTimeout(timer);
    timer = setTimeout(() => void workspace.runSearch(), delay);
  }

  $effect(() => {
    void workspace.focus;
    untrack(() => { if (search.query.trim()) soon(); });
    return () => clearTimeout(timer);
  });

  const total = $derived(search.results.reduce((sum, result) => sum + result.matches.length, 0));

  function parts(text: string, column: number, length: number) {
    // The server cut a long line to start at most 60 characters before the match.
    const at = Math.min(column - 1 - Math.max(0, column - 1 - 60), text.length);
    return { before: text.slice(0, at).trimStart(), match: text.slice(at, at + length), after: text.slice(at + length) };
  }
</script>

<div class="search">
  <div class="query">
    <input
      bind:this={field}
      bind:value={search.query}
      type="search"
      placeholder="Look for text in the files"
      aria-label="Look for text in the files"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      oninput={() => soon()}
      onkeydown={(event) => {
        if (event.key === 'Enter') soon(0);
      }}
    />
    <button class="opt" aria-pressed={search.caseSensitive} title="Match capitals exactly" onclick={() => { search.caseSensitive = !search.caseSensitive; soon(0); }}>Aa</button>
    <button class="opt" aria-pressed={search.regex} title="As a regular expression" onclick={() => { search.regex = !search.regex; soon(0); }}>.*</button>
  </div>
  {#if workspace.focus}
    <p class="scope">In <strong>{workspace.focus.slice(workspace.focus.lastIndexOf('/') + 1)}</strong>, the folder in focus</p>
  {:else}
  <label class="scope">
    In
    <select bind:value={search.scope} onchange={() => soon(0)}>
      <option value="">every folder</option>
      {#each workspace.roots.filter((root) => !root.missing) as root (root.path)}
        <option value={root.path}>{root.label}</option>
      {/each}
    </select>
  </label>
  {/if}

  {#if search.error}
    <p class="note bad" role="alert">{search.error}</p>
  {:else if search.loading && !search.results.length}
    <p class="note"><span class="spinner"></span> Looking…</p>
  {:else if search.done && !search.results.length}
    <p class="note">Nothing found for “{search.done}”.</p>
  {:else if search.results.length}
    <p class="note" role="status">
      {total} {total === 1 ? 'match' : 'matches'} in {search.results.length} {search.results.length === 1 ? 'file' : 'files'}{search.truncated ? ' (stopped early: narrow it down)' : ''}{search.loading ? ' · looking again…' : ''}
    </p>
  {/if}

  <ul class="results">
    {#each search.results as result (result.path)}
      {@const shown = workspace.shown(result.path)}
      {@const cut = shown.lastIndexOf('/') + 1}
      <li>
        <button class="file" aria-expanded={!folded[result.path]} title={result.path} onclick={() => (folded[result.path] = !folded[result.path])}>
          <svg class="chevron" class:open={!folded[result.path]} width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" /></svg>
          <span class="name">{shown.slice(cut)}</span>
          <span class="dir">{shown.slice(0, cut - 1)}</span>
          <span class="count">{result.matches.length}</span>
        </button>
        {#if !folded[result.path]}
          <ul>
            {#each result.matches as match (match.line)}
              {@const piece = parts(match.text, match.column, match.length)}
              <li>
                <button class="line" title={`Line ${match.line}`} onclick={() => workspace.open(result.path, { line: match.line })}>
                  <span class="at">{match.line}</span>
                  <span class="text">{piece.before}<mark>{piece.match}</mark>{piece.after}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  /* One column, as wide as the sidebar: long lines are cut, not let out past its edge. */
  .search {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    padding: 0 6px;
  }

  .query {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px 2px 2px;
    border: 1px solid var(--chrome-border, var(--border));
    border-radius: 6px;
    background: var(--chrome-tile, var(--surface));
  }

  .query input {
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    border: 0;
    outline: 0;
    background: none;
    color: inherit;
    font: 14px var(--font);
  }

  .opt {
    flex: none;
    width: 28px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--chrome-text);
    font: 700 12px var(--mono);
  }

  .opt[aria-pressed='true'] {
    background: var(--chrome-selected);
    color: var(--chrome-strong);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--chrome-selected-bar) 45%, transparent);
  }

  p.scope {
    margin: 0;
  }

  .scope {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    opacity: 0.85;
  }

  .scope select {
    min-width: 0;
    flex: 1;
    padding: 2px 4px;
    border: 1px solid var(--chrome-border, var(--border));
    border-radius: 5px;
    background: var(--chrome-tile, var(--surface));
    color: inherit;
    font: 12.5px var(--font);
  }

  .note {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 2px 4px;
    font-size: 12.5px;
    opacity: 0.8;
  }

  .note.bad {
    color: var(--danger);
    opacity: 1;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .results {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }

  .file,
  .line {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: inherit;
    text-align: left;
  }

  .file {
    height: 26px;
    padding: 0 6px;
    font-size: 13.5px;
  }

  .file:hover,
  .line:hover {
    background: var(--chrome-hover);
  }

  .chevron {
    flex: none;
    opacity: 0.7;
    transition: transform 0.1s;
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .name {
    flex: none;
    max-width: 60%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 700;
  }

  .dir {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 11.5px;
    opacity: 0.65;
  }

  .count {
    flex: none;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--chrome-tile, var(--sunken));
    font-size: 11px;
    font-weight: 700;
  }

  .line {
    padding: 2px 6px 2px 22px;
    font-size: 12.5px;
  }

  .at {
    flex: none;
    min-width: 24px;
    opacity: 0.6;
    font: 11.5px var(--mono);
    text-align: right;
  }

  .text {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font: 12px var(--mono);
  }

  mark {
    border-radius: 2px;
    background: color-mix(in srgb, var(--syn-number) 45%, transparent);
    color: inherit;
  }
</style>
