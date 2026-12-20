<script lang="ts">
  import { onMount } from 'svelte';
  import { ago, folderPlace } from '../lib/format';
  import { gitBrowser as browser } from '../lib/gitBrowser.svelte';
  import { repoPicker } from '../lib/repoPicker.svelte';
  import { app } from '../lib/state.svelte';
  import { baseName, parentOf } from '../lib/workspace.svelte';

  // The open pull requests of a repository, in Edit mode's sidebar. (Its commits are in the panel under the editor.)
  // The repository is chosen in a searchable list of every one in Clack's folders (RepoPicker).
  const repo = $derived(browser.repo);
  onMount(() => void browser.findRepositories());
  // The repository shown is remembered among the recent ones, however it was chosen.
  $effect(() => {
    if (repo && browser.location) repoPicker.remember(repo);
  });
</script>

{#if repo}
  <div class="scope">
    <button class="repo" title={`${repo}\nChoose another repository`} aria-label={`Repository ${baseName(repo)}: choose another`}
      onclick={() => repoPicker.open('pulls', repo, (path) => browser.open('pulls', path))}>
      <strong>{baseName(repo)}</strong>
      <small><bdi>{folderPlace(parentOf(repo), app.home)}</bdi></small>
      <svg class="caret" width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M1.5 3 5 7.5 8.5 3z" /></svg>
    </button>
    <span class="count">{browser.rows.length} open</span>
  </div>
  <p class="subtitle" title={browser.remote}>{browser.remote || 'GitHub'} · Entire repository</p>
  <div class="entries" role="list" aria-label="Open pull requests">
    {#each browser.visible as row}
      <div role="listitem">
        <button class="item" aria-current={row === browser.selected} onclick={() => browser.pick(row)}>
          {#if 'number' in row}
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
      <p role="status"><span class="spinner"></span> Reading pull requests…</p>
    {:else if browser.error}
      <p role="alert">{browser.error}</p>
      <button class="more" onclick={() => void browser.more()}>Try again</button>
    {:else}
      {#if !browser.visible.length}
        <p role="status">{browser.query ? 'No matches.' : 'No open pull requests.'}</p>
      {/if}
    {/if}
  </div>
{:else}
  <p>No Git repositories in this view.</p>
{/if}

<style>
  .scope, .by { display: flex; align-items: center; gap: 7px; color: var(--chrome-muted); font-size: 12px; }
  .scope { margin: 6px 8px 6px 6px; justify-content: space-between; }
  strong, small, .branch, .by span, .scope span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; min-width: 0; }
  strong { font-weight: 700; font-size: 13px; color: var(--chrome-strong); }
  /* The repository: its name, and where it is, a click away from choosing another. */
  .repo { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 6px; min-width: 0; padding: 4px 6px; text-align: left; border: 1px solid var(--chrome-border); }
  .repo:hover { background: var(--chrome-tile); }
  .repo small { grid-row: 2; color: var(--chrome-muted); font-size: 11px; direction: rtl; text-align: left; }
  .caret { grid-row: 1 / 3; grid-column: 2; color: var(--chrome-muted); }
  .count { flex: none; }
  .entries { flex: 1; overflow: auto; min-height: 0; padding: 3px 6px 10px; }
  button { background: none; color: var(--chrome-text); border: 0; border-radius: 6px; }
  .item { position: relative; display: grid; width: 100%; gap: 4px; text-align: left; padding: 10px 8px 10px 30px; }
  .item:hover, .more:hover { background: var(--chrome-tile); }
  .item[aria-current="true"] { box-shadow: inset 2px 0 var(--chrome-selected-bar); background: var(--chrome-selected); color: var(--chrome-strong); }
  svg { position: absolute; left: 8px; top: 12px; color: var(--syn-string); }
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
