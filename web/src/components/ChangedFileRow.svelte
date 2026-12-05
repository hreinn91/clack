<script lang="ts">
  import type { GitChange } from '../../../shared/protocol';
  import { areaLabel } from '../lib/gitChanges';

  let { file, showDirectory = false, selected = false, compact = false, onpick }: {
    file: GitChange;
    showDirectory?: boolean;
    selected?: boolean;
    /** One line, under a heading for its folder: the name, how much changed, and a little bar of it. */
    compact?: boolean;
    onpick: (file: GitChange) => void;
  } = $props();

  const letters: Record<GitChange['status'], string> = {
    modified: 'M', added: 'A', deleted: 'D', renamed: 'R', copied: 'C',
    'type changed': 'T', untracked: 'U', conflict: '!',
  };
  const path = $derived(file.path.replace(/\/$/, ''));
  const cut = $derived(path.lastIndexOf('/') + 1);
  const description = $derived([
    file.from ? `${file.from} → ${file.path}` : file.path,
    areaLabel[file.area],
    ...(file.area === 'staged' || file.area === 'unstaged' ? [file.status] : []),
  ].join(' · '));
  /**
   * Five blocks for how much changed, as on GitHub: more of them lit the more
   * lines changed (1, 2–3, 4–7, 8–15, 16 or more), green for lines added and
   * red for lines removed, in proportion.
   */
  const blocks = $derived.by((): ('add' | 'del' | 'none')[] => {
    const added = file.added ?? 0;
    const deleted = file.deleted ?? 0;
    const total = added + deleted;
    const lit = total ? Math.min(5, Math.floor(Math.log2(total)) + 1) : 0;
    const green = total ? Math.round((lit * added) / total) : 0;
    return Array.from({ length: 5 }, (_, i) => (i < green ? 'add' : i < lit ? 'del' : 'none'));
  });
  /** Only what is out of the ordinary is said in one line: staged, or in conflict. */
  const tag = $derived(file.area === 'staged' ? 'staged' : file.area === 'conflict' ? 'conflict' : '');

  const lineSummary = $derived.by(() => {
    if (file.binary) return 'Binary file';
    if (file.added === undefined && file.deleted === undefined) return 'Line counts unavailable';
    return `Lines added ${file.added ?? 0}, lines removed ${file.deleted ?? 0}.`;
  });
</script>

{#if compact}
  <button class="file compact" aria-current={selected ? 'true' : undefined} aria-label={`${description}. ${lineSummary}`}
    title={description} onclick={() => onpick(file)}>
    <span class="mark" aria-hidden="true"
      class:added={file.status === 'added' || file.area === 'untracked'}
      class:removed={file.status === 'deleted' || file.area === 'conflict'}>
      {letters[file.status]}
    </span>
    <span class="name">{path.slice(cut)}{#if file.from}<small> ← {file.from.slice(file.from.lastIndexOf('/') + 1)}</small>{/if}</span>
    {#if tag}<span class="tag {tag}">{tag}</span>{/if}
    <span class="stats">
      {#if file.binary}binary
      {:else if file.added || file.deleted}
        {#if file.added}<span class="plus">+{file.added}</span>{/if}
        {#if file.deleted}<span class="minus">−{file.deleted}</span>{/if}
      {:else if file.added === 0 || file.deleted === 0}±0
      {:else}<span title="Line counts unavailable">—</span>{/if}
    </span>
    <span class="bar" aria-hidden="true">{#each blocks as block, i (i)}<i class={block}></i>{/each}</span>
  </button>
{:else}
<button class="file" aria-current={selected ? 'true' : undefined} aria-label={`${description}. ${lineSummary}`}
  title={description} onclick={() => onpick(file)}>
  <span class="mark" aria-hidden="true"
    class:added={file.status === 'added' || file.area === 'untracked'}
    class:removed={file.status === 'deleted' || file.area === 'conflict'}>
    {letters[file.status]}
  </span>
  <span class="path">
    <strong>{path.slice(cut)}</strong>
    <small>{areaLabel[file.area]}{#if showDirectory && cut} · {path.slice(0, cut - 1)}{/if}{#if file.from} · ← {file.from}{/if}</small>
  </span>
  <span class="stats">
    {#if file.binary}Binary
    {:else if file.added || file.deleted}
      {#if file.added}<span class="plus">+{file.added}</span>{/if}
      {#if file.deleted}<span class="minus">−{file.deleted}</span>{/if}
    {:else if file.added === 0 || file.deleted === 0}±0
    {:else}<span title="Line counts unavailable">—</span>{/if}
  </span>
</button>
{/if}

<style>
  .file {
    display: grid;
    grid-template-columns: 20px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 42px;
    padding: 4px 8px 4px calc(8px + var(--tree-indent, 0px));
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--text);
    text-align: left;
  }
  .file:hover { background: var(--hover); }
  .file[aria-current] { background: var(--accent-soft); box-shadow: inset 2px 0 var(--accent); }
  .file:focus-visible { outline-offset: -2px; }
  .mark {
    display: grid;
    place-items: center;
    height: 20px;
    border-radius: 4px;
    background: var(--sunken);
    color: var(--muted);
    font: 700 11px var(--mono);
  }
  .mark.added { background: var(--add); color: var(--git-added-text); }
  .mark.removed { background: var(--del); color: var(--danger); }
  .path strong, .path small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path strong { font-size: 13px; line-height: 17px; }
  .path small { color: var(--muted); font-size: 11.5px; line-height: 16px; }
  .stats { display: flex; gap: 5px; color: var(--muted); font: 11.5px var(--mono); }
  .plus { color: var(--git-added-text); }
  .minus { color: var(--danger); }
  /* One line each, under a heading for the folder. */
  .file.compact {
    grid-template-columns: 18px minmax(0, 1fr) auto auto auto;
    gap: 8px;
    min-height: 30px;
    padding: 2px 8px 2px 22px;
  }
  .compact .mark { height: 18px; font-size: 10.5px; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
  .name small { margin-left: 5px; color: var(--muted); font-size: 11.5px; }
  .tag {
    padding: 0 5px;
    border: 1px solid currentColor;
    border-radius: 4px;
    color: var(--muted);
    font-size: 10.5px;
    line-height: 15px;
  }
  .tag.conflict { color: var(--danger); }
  /* Each in its own column, so the numbers and bars line up whether a row has a tag or not. */
  .compact .name { grid-column: 2; }
  .compact .tag { grid-column: 3; }
  .compact .stats { grid-column: 4; justify-content: flex-end; min-width: 54px; }
  .bar { grid-column: 5; display: flex; gap: 2px; }
  .bar i { width: 7px; height: 7px; border-radius: 2px; background: var(--sunken); box-shadow: inset 0 0 0 1px var(--border); }
  .bar i.add { background: var(--git-added-text); box-shadow: none; }
  .bar i.del { background: var(--danger); box-shadow: none; }
  @media (pointer: coarse) {
    .file { min-height: 44px; }
    .file.compact { min-height: 40px; }
  }
  /* On a narrow phone the numbers say enough. */
  @media (max-width: 420px) {
    .bar { display: none; }
  }
</style>
