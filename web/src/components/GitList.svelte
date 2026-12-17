<script lang="ts">
  import { ago } from '../lib/format';
  import { gitBrowser as browser } from '../lib/gitBrowser.svelte';
  import { baseName, workspace } from '../lib/workspace.svelte';

  const repo = $derived(browser.repo);
  const history = $derived(browser.history);
</script>

{#if repo}
  <div class="scope">
    {#if browser.repositories.length > 1}
      <select aria-label="Repository" value={repo} onchange={event => browser.open(history ? 'history' : 'pulls', event.currentTarget.value)}>
        {#each browser.repositories as path}
          <option value={path}>{workspace.shown(path)}</option>
        {/each}
      </select>
    {:else}
      <strong title={repo}>{baseName(repo)}</strong>
    {/if}
    {#if history}
      <span>{workspace.git[repo]?.branch ?? 'HEAD'}</span>
    {:else}
      <span>{browser.rows.length} open</span>
    {/if}
  </div>
  {#if !history}
    <p class="subtitle" title={browser.remote}>{browser.remote || 'GitHub'} · Entire repository</p>
  {:else if browser.file}
    <button class="scope file" title="Clear file history filter" onclick={() => browser.open('history', repo)}>
      <strong>{browser.file}</strong> ×
    </button>
  {/if}
  <div class="entries" role="list" aria-label={history ? 'Commits' : 'Open pull requests'}>
    {#each browser.visible as row}
      <div role="listitem">
        <button class="item" aria-current={row === browser.selected} onclick={() => browser.pick(row)}>
          {#if 'sha' in row}
            <i aria-hidden="true"></i>
            <b>{row.subject || 'Untitled commit'}</b>
            <span class="by"><code>{row.sha.slice(0, 7)}</code><span>{row.author}</span><time title={new Date(row.at).toLocaleString()}>{ago(row.at)}</time></span>
          {:else}
            <svg width="14" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" class:draft={row.draft} aria-hidden="true">
              <circle cx="4" cy="3" r="2"/><circle cx="4" cy="13" r="2"/><circle cx="12" cy="13" r="2"/><path d="M4 5v6M12 11V5Q12 3 10 3H8M10 1 8 3l2 2"/>
            </svg>
            <b>{row.title}</b>
            <span class="by"><code>#{row.number}</code>{#if row.draft}<em>Draft</em>{/if}<span>{row.author}</span><time title={new Date(row.at).toLocaleString()}>{ago(row.at)}</time></span>
            <span class="branch" title={row.head + ' → ' + row.base}>{row.head} → {row.base}</span>
          {/if}
        </button>
      </div>
    {/each}
    {#if browser.loading}
      <p role="status"><span class="spinner"></span> {history ? 'Reading commits…' : 'Reading pull requests…'}</p>
    {:else if browser.error}
      <p role="alert">{browser.error}</p>
      <button class="more" onclick={() => void browser.more()}>Try again</button>
    {:else}
      {#if !browser.visible.length}
        <p role="status">{browser.query ? (browser.next ? 'No matches in this batch.' : 'No matches.') : history ? 'No commits yet.' : 'No open pull requests.'}</p>
      {/if}
      {#if browser.next}
        <button class="more" onclick={() => void browser.more()}>{browser.query ? 'Search older commits' : 'Load older commits'}</button>
      {/if}
    {/if}
  </div>
{:else}
  <p>No Git repositories in this view.</p>
{/if}

<style>
  .scope, .by { display: flex; align-items: center; gap: 7px; color: var(--chrome-muted); font-size: 12px; }
  .scope { margin: 6px 12px; justify-content: space-between; }
  select, strong, .branch, .by span, .scope span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; min-width: 0; }
  strong, select { font-weight: 700; font-size: 13px; color: var(--chrome-strong); }
  select { background: var(--side); border: 1px solid var(--chrome-border); padding: 4px; max-width: 75%; border-radius: 5px; }
  .entries { flex: 1; overflow: auto; min-height: 0; padding: 3px 6px 10px; }
  button { background: none; color: var(--chrome-text); border: 0; border-radius: 6px; }
  .item { position: relative; display: grid; width: 100%; gap: 4px; text-align: left; padding: 10px 8px 10px 30px; }
  .item:hover, .file:hover, .more:hover { background: var(--chrome-tile); }
  .item[aria-current="true"] { box-shadow: inset 2px 0 var(--chrome-selected-bar); background: var(--chrome-selected); color: var(--chrome-strong); }
  i, svg { position: absolute; left: 8px; top: 12px; color: var(--syn-string); }
  i { width: 9px; height: 9px; left: 11px; top: 15px; border-radius: 50%; border: 2px solid var(--chrome-selected-bar); }
  .item:has(i)::before { content: ''; position: absolute; top: 24px; bottom: -15px; left: 15px; width: 1px; background: var(--chrome-border); }
  [role="listitem"]:last-of-type .item::before { display: none; }
  .item[aria-current="true"] i { background: var(--chrome-selected-bar); }
  b { font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .by { font-size: 11.5px; }
  time { margin-left: auto; white-space: nowrap; }
  code { color: var(--chrome-selected-bar); }
  em { font-style: normal; font-size: 11px; }
  .branch, .draft { color: var(--chrome-muted); font: 11px var(--mono); }
  p, .more { margin: 8px; font-size: 13px; color: var(--chrome-muted); line-height: 1.5; }
  .more { color: var(--chrome-strong); padding: 6px; }
  .subtitle { margin: 0 12px 5px; overflow-wrap: anywhere; font-size: 12px; }
</style>
