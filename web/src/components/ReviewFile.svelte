<script lang="ts">
  import { untrack } from 'svelte';
  import type { GitChange } from '../../../shared/protocol';
  import { api } from '../lib/api';
  import { editChanges as review } from '../lib/editChanges.svelte';
  import { workspace } from '../lib/workspace.svelte';
  import CodeField from './CodeField.svelte';
  import FileDiff from './FileDiff.svelte';

  let { repo, change, place, onprev, onnext }: {
    repo: string; change: GitChange; place: string; onprev?: () => void; onnext?: () => void;
  } = $props();
  const path = $derived(repo + '/' + change.path);
  const tab = $derived(workspace.tab(path));
  const eligible = $derived(!change.binary && change.status !== 'deleted' && !change.path.endsWith('/'));
  // Open the Git snapshot first. Editing is an explicit switch to the working file.
  let snapshot = $state(true);
  let original = $state<string | null>();
  let error = $state('');
  $effect(() => {
    const file = change;
    if (!eligible || snapshot) return;
    // The index can change even after the open file drops out of Git status.
    void review.statuses;
    let live = true;
    const query = new URLSearchParams({ repo, path: file.path, area: file.area, ...(file.from ? { from: file.from } : {}) });
    void api<{ original: string | null }>(`/api/workspace/git/base?${query}`).then(result => {
      if (!live) return;
      original = result.original;
      error = '';
      if (original !== null && (!tab?.file || workspace.active !== path)) workspace.show(path);
    }).catch(err => {
      if (live) { original = null; error = err instanceof Error ? err.message : 'Could not load comparison.'; }
    });
    return () => { live = false; };
  });
  const editable = $derived(!snapshot && eligible && typeof original === 'string' && tab?.file?.kind === 'text' && !tab.file.readOnly && !tab.gone);
  $effect(() => {
    if (editable) untrack(() => review.keep(repo, change));
  });
  let modified: number | undefined;
  $effect(() => {
    const time = tab?.file?.modified;
    if (modified !== undefined && time !== undefined && time !== modified) review.refresh?.();
    modified = time;
  });
  async function showSnapshot() {
    await workspace.saveNow(path);
    if (tab && !tab.conflict && !tab.saveError && !workspace.dirty(tab)) snapshot = true;
  }
  const baseline = $derived(change.area === 'staged' ? 'last commit' : change.area === 'conflict' ? 'local side of conflict' :
    change.area === 'untracked' ? 'empty file' : 'Git index');
</script>

{#if editable && tab}
  <div class="toolbar">
    <strong title={path}>{change.path}</strong>
    <span class="base">Working copy · compared with {baseline}</span>
    <span role="status">{tab.conflict ? 'Changed on disk' : tab.saveError ? 'Save failed' : tab.saving ? 'Saving…' : workspace.dirty(tab) ? 'Unsaved' : 'Saved'}</span>
    <button onclick={showSnapshot}>View Git diff</button>
    {#if onprev || onnext}
      <span class="steps">
        <button aria-label="Previous file" disabled={!onprev} onclick={onprev}>‹</button>
        {place}
        <button aria-label="Next file" disabled={!onnext} onclick={onnext}>›</button>
      </span>
    {/if}
  </div>
  {#if tab.conflict}
    <div class="notice" role="status">The file changed on disk while you were editing.
      <button onclick={() => workspace.useDisk(path)}>Use disk version</button>
      <button onclick={() => void workspace.keepMine(path)}>Keep my edits</button>
    </div>
  {:else if tab.saveError}
    <div class="notice" role="alert">{tab.saveError} <button onclick={() => void workspace.saveNow(path)}>Try saving again</button></div>
  {/if}
  <div class="field"><CodeField {tab} compare={original ?? null} git formatted={false} oncursor={() => {}} /></div>
{:else if eligible && !snapshot && (original === undefined || (original !== null && !tab?.file && !tab?.error))}
  <p class="notice" role="status">Opening working copy…</p>
{:else}
  {#if !snapshot && (error || tab?.error || tab?.file?.readOnly)}
    <p class="notice" role="status">{error || tab?.error || tab?.file?.readOnly}</p>
  {/if}
  <FileDiff {change} {place} {onprev} {onnext}
    onedit={snapshot && eligible ? () => snapshot = false : undefined}
    load={(c, whole, context) => workspace.repoDiff(repo, c, whole, context)} />
{/if}

<style>
  .toolbar, .notice { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 14px; color: var(--muted); font-size: 12px; }
  .toolbar { border-bottom: 1px solid var(--border); }
  strong { min-width: 0; overflow-wrap: anywhere; font: 600 13px var(--mono); color: var(--text); }
  .base { margin-right: auto; }
  button { padding: 3px 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--surface); color: var(--text); }
  button:hover:enabled { background: var(--hover); }
  .steps { display: flex; align-items: center; gap: 7px; }
  .steps button { font-size: 16px; }
  .field { flex: 1; min-height: 0; }
</style>
