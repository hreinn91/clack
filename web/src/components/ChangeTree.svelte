<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { type ChangeFolder, changesHref } from '../lib/gitChanges';
  import { editChanges as review } from '../lib/editChanges.svelte';
  import { app } from '../lib/state.svelte';
  import { baseName } from '../lib/workspace.svelte';
  import ChangedFileRow from './ChangedFileRow.svelte';

  let tree: HTMLElement;
  const folded = new SvelteSet<string>();
  // Filtering opens matching branches. Returning to the full tree restores its folds.
  const activeFolds = $derived(app.search.trim() ? new SvelteSet<string>() : folded);
  const selectedPath = $derived(review.selected && review.selected.repo + '/' + review.selected.file.path);
  const selectedArea = $derived(review.selected?.file.area);
  $effect(() => {
    if (!selectedPath) return;
    void selectedArea;
    let at = selectedPath.lastIndexOf('/');
    while (at > 0) {
      activeFolds.delete(selectedPath.slice(0, at));
      at = selectedPath.lastIndexOf('/', at - 1);
    }
    void tick().then(() => tree?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }));
  });
</script>

{#snippet branch(repo: string, folder: ChangeFolder)}
  <ul>
    {#each folder.folders as child (child.path)}
      {@const key = repo + '/' + child.path}
      {@const expanded = !activeFolds.has(key)}
      <li>
        <button class="folder" aria-expanded={expanded} title={child.path}
          onclick={() => expanded ? activeFolds.add(key) : activeFolds.delete(key)}>
          <svg class:expanded width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true"><path d="m3 2 3 3-3 3"/></svg>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 3.5h5L8 5h6.5v8h-13z"/></svg>
          <span>{child.name}</span>
        </button>
        {#if expanded}{@render branch(repo, child)}{/if}
      </li>
    {/each}
    {#each folder.files as file (file.area + ':' + file.path)}
      <li><ChangedFileRow {file} selected={review.selected?.repo === repo && review.selected.file === file}
        onpick={() => review.pick(repo, file)} /></li>
    {/each}
  </ul>
{/snippet}

<nav class="changes" aria-label="Changed file tree" bind:this={tree}>
  {#if review.focus}
    <div class="scope focus" title={review.focus}>
      <strong>Focused on {baseName(review.focus)}</strong>
      <button onclick={() => app.setFocus(null)} aria-label="Leave folder focus" title="Leave folder focus">×</button>
    </div>
  {/if}
  {#if review.location?.folder}
    <a class="scope" href={changesHref()}>Show workspace changes</a>
  {/if}
  {#each review.groups as group (group.repo)}
    <div class="repo" title={group.repo}>
      <strong>{baseName(group.repo)}</strong><small title="Changed files">{group.count}</small>
      {#if group.status.branch}<span>{group.status.branch}</span>{/if}
      {#if group.status.ahead}<small title="Commits to push">↑{group.status.ahead}</small>{/if}
      {#if group.status.behind}<small title="Commits to pull">↓{group.status.behind}</small>{/if}
    </div>
    {@render branch(group.repo, group.root)}
    {#if group.status.truncated}<p>Git returned a partial file list.</p>{/if}
  {/each}
  {#if !review.entries.length || review.errors.length}<p role="status">{review.message}</p>{/if}
</nav>

<style>
  .changes { --text: var(--chrome-strong); --muted: var(--chrome-muted); --hover: var(--chrome-hover); --accent-soft: var(--chrome-selected); --accent: var(--chrome-selected-bar); margin: 0 4px; color: var(--chrome-text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li > ul { margin-left: 9px; padding-left: 3px; border-left: 1px solid var(--chrome-border); }
  ul ul ul ul ul ul ul { margin-left: 0; padding-left: 0; border-left: 0; }
  .scope, p { display: block; margin: 8px; font-size: 12px; }
  .focus { display: flex; align-items: center; gap: 6px; }
  .focus strong { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .focus button { margin-left: auto; border: 0; background: transparent; color: inherit; font-size: 16px; }
  .scope { color: var(--chrome-text); }
  p { color: var(--chrome-muted); white-space: pre-line; }
  .repo, .folder { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 5px 6px; }
  .repo { margin-top: 5px; font-size: 13px; }
  .repo small { color: var(--chrome-muted); font: 11px var(--mono); }
  .repo span { margin-left: auto; font: 11px var(--mono); color: var(--chrome-muted); }
  .repo strong, .repo span, .folder span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .folder { width: 100%; background: none; border: 0; border-radius: 4px; color: inherit; font: inherit; font-size: 13px; }
  .folder:hover { background: var(--chrome-hover); }
  svg { flex: none; }
  svg.expanded { transform: rotate(90deg); }
</style>
