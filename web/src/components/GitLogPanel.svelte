<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { GitCommit } from '../../../shared/protocol';
  import { branchPicker } from '../lib/branchPicker.svelte';
  import { commitDate } from '../lib/format';
  import { gitBrowser } from '../lib/gitBrowser.svelte';
  import { MAX_LANES, type GraphLine, type GraphRow } from '../lib/gitGraph';
  import { gitLog as log } from '../lib/gitLog.svelte';
  import { holdResizing } from '../lib/resizing';
  import { repoPicker } from '../lib/repoPicker.svelte';
  import { baseName, workspace } from '../lib/workspace.svelte';
  import GitHistoryIcon from './GitHistoryIcon.svelte';

  // The Git history under the editor, as IDEs show it: the commits of the
  // branch checked out, newest first, beside their graph, with the branches
  // and tags on them, who made them and when. A commit clicked opens in the
  // editor's place. Folded, only this bar shows. Its height is dragged.

  /** Row height, and the width of a lane of the graph, in px. */
  const ROW = 26;
  const LANE = 16;
  const PAD = 6;

  let section = $state<HTMLElement>();
  let list = $state<HTMLElement>();
  const repo = $derived(log.repo);
  const status = $derived(repo ? workspace.git[repo] : undefined);
  const dirty = $derived((status?.changes.length ?? 0) > 0);

  $effect(() => {
    if (!log.open) return;
    const key = log.key;
    return untrack(() => log.watch(key));
  });

  const lanes = $derived(Math.min(MAX_LANES, Math.max(1, ...log.layout.map((row) => row.width))));
  const graphWidth = $derived(PAD * 2 + lanes * LANE);
  const x = (lane: number) => PAD + LANE / 2 + Math.min(lane, MAX_LANES - 1) * LANE;
  const colour = (index: number) => `var(--series-${(index % 8) + 1})`;

  /** Filtered, the commits are not all there: one line through them, without lanes. */
  function rowOf(index: number): GraphRow {
    const row = log.layout[index];
    if (row) return row;
    const lines: GraphLine[] = [];
    if (index > 0) lines.push({ half: 'top', from: 0, to: 0, color: 0 });
    if (index < log.rows.length - 1 || log.next) lines.push({ half: 'bottom', from: 0, to: 0, color: 0 });
    return { lane: 0, color: 0, lines, width: 1 };
  }

  function path(line: GraphLine): string {
    const top = line.half === 'top' ? 0 : ROW / 2;
    const bottom = top + ROW / 2;
    const from = x(line.from);
    const to = x(line.to);
    if (from === to) return `M${from} ${top}V${bottom}`;
    const middle = (top + bottom) / 2;
    return `M${from} ${top}C${from} ${middle} ${to} ${middle} ${to} ${bottom}`;
  }

  const head = (commit: GitCommit) => commit.refs?.some((ref) => ref.kind === 'head') ?? false;

  function toggle() {
    log.open = !log.open;
  }

  function pick(commit: GitCommit) {
    log.pick(commit);
  }

  /** ↑ and ↓ move through the commits, each opening as it is reached. */
  function keydown(event: KeyboardEvent, index: number) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    const commit = log.rows[next];
    if (!commit) return;
    pick(commit);
    list?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus();
  }

  function scrolled() {
    if (!list || !log.next || log.loading || log.error) return;
    if (list.scrollTop + list.clientHeight > list.scrollHeight - ROW * 8) void log.more();
  }

  // ---- the height, dragged by the top edge ----
  let dragging = false;
  let bounds: { height: number; bottom: number } | undefined;
  let releaseResizing: (() => void) | undefined;
  onDestroy(() => releaseResizing?.());

  function setHeight(percent: number) {
    log.height = Math.min(80, Math.max(15, percent));
  }
</script>

<section class="git-log" class:open={log.open} bind:this={section} style:--log-height={log.height + '%'} aria-label="Git history">
  {#if log.open}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="grip" role="separator" aria-label="Git history height" aria-orientation="horizontal"
      aria-valuenow={Math.round(log.height)} aria-valuemin={15} aria-valuemax={80} tabindex="0"
      title="Drag to resize the history" onpointerdown={(event) => {
        if (event.button !== 0 || !section?.parentElement) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        bounds = { height: section.parentElement.getBoundingClientRect().height, bottom: section.getBoundingClientRect().bottom };
        dragging = true;
        releaseResizing = holdResizing();
      }} onpointermove={(event) => {
        if (dragging && bounds) setHeight((100 * (bounds.bottom - event.clientY)) / bounds.height);
      }} onlostpointercapture={() => {
        dragging = false;
        releaseResizing?.();
      }}
      onkeydown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        setHeight(log.height + (event.key === 'ArrowUp' ? 5 : -5));
      }}></div>
  {/if}
  <div class="bar">
    <button class="title" aria-expanded={log.open} aria-controls={log.open ? 'git-log-list' : undefined}
      title={log.open ? 'Fold the Git history' : 'Show the Git history'} onclick={toggle}>
      <svg class="chevron" class:open={log.open} width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" /></svg>
      <GitHistoryIcon />
      <span>Git history</span>
    </button>
    {#if repo}
      <button class="repo" title={`${repo}\nChoose another repository`} aria-label={`Repository ${baseName(repo)}: choose another`}
        onclick={() => repoPicker.open('history', repo, (path) => log.show(path))}>
        <span>{baseName(repo)}</span>
        <svg class="caret" width="8" height="8" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M1.5 3 5 7.5 8.5 3z" /></svg>
      </button>
      <button class="branch" title={`On ${log.branch ?? 'no branch'}${dirty ? ', with uncommitted changes' : ''}. Click to switch to another branch or tag.`}
        aria-label={`Switch branch (now ${log.branch ?? 'none'})`} onclick={() => branchPicker.open(repo)}>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <circle cx="4.5" cy="3.5" r="1.75" /><circle cx="4.5" cy="12.5" r="1.75" /><circle cx="11.5" cy="5.5" r="1.75" />
          <path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2.5 2.75-5.6 4.1" />
        </svg>
        <span>{log.branch ?? 'detached'}</span>{#if dirty}<span class="star" aria-hidden="true">*</span>{/if}
        <svg class="caret" width="8" height="8" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M1.5 3 5 7.5 8.5 3z" /></svg>
      </button>
      {#if log.file}
        <button class="chip" title={`Only the commits that changed ${log.file}. Click to see them all.`} onclick={() => (log.file = undefined)}>
          <span>{baseName(log.file)}</span> <span aria-hidden="true">×</span>
        </button>
      {:else if log.scope}
        <span class="chip" title={`Focused on ${log.scope}: only the commits that changed something in it`}><span>{baseName(log.scope)}/</span></span>
      {/if}
      <span class="spacer"></span>
      {#if log.open}
        <input type="search" placeholder="Search commits" aria-label="Search commits by message, author or hash" bind:value={log.search} />
        <button class="icon" aria-label="Refresh the history" title="Refresh" disabled={log.loading} onclick={() => log.refresh()}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
          </svg>
        </button>
      {/if}
    {/if}
  </div>
  {#if log.open}
    <div class="list" id="git-log-list" role="list" aria-label="Commits" bind:this={list} onscroll={scrolled} style:--graph={graphWidth + 'px'}>
      {#if !repo}
        <p class="note">Open a folder with a Git repository to see its history.</p>
      {:else}
        {#each log.rows as commit, index (commit.sha)}
          {@const row = rowOf(index)}
          {@const refs = commit.refs ?? []}
          <div role="listitem">
            <button class="commit" data-index={index} aria-current={commit === log.selected || undefined}
              title={`${commit.sha.slice(0, 8)} · ${commit.author} · ${new Date(commit.at).toLocaleString()}\n${commit.subject}`}
              onclick={() => pick(commit)} onkeydown={(event) => keydown(event, index)}>
              <svg class="graph" width={graphWidth} height={ROW} aria-hidden="true">
                {#each row.lines as line, i (i)}
                  {#if line.from < MAX_LANES && line.to < MAX_LANES}<path d={path(line)} stroke={colour(line.color)} />{/if}
                {/each}
                <circle class:head={head(commit)} cx={x(row.lane)} cy={ROW / 2} r={head(commit) ? 4.5 : 3.5} style:--dot={colour(row.color)} />
              </svg>
              <span class="subject">
                {#each refs.slice(0, 3) as ref (ref.kind + ref.name)}
                  <span class={`ref ${ref.kind}`} style:--lane={colour(row.color)}>
                    {#if ref.kind === 'tag'}<svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M1.75 2.75v4.5l7 7 5.5-5.5-7-7h-4.5a1 1 0 0 0-1 1Z" /></svg>{/if}
                    {ref.name}
                  </span>
                {/each}
                {#if refs.length > 3}<span class="ref more" title={refs.slice(3).map((ref) => ref.name).join(', ')}>+{refs.length - 3}</span>{/if}
                <span class="text">{commit.subject || 'No message'}</span>
              </span>
              <span class="author">{commit.author}</span>
              <time datetime={new Date(commit.at).toISOString()}>{commitDate(commit.at)}</time>
            </button>
          </div>
        {/each}
        {#if log.loading}
          <p class="note" role="status"><span class="spinner"></span> {log.query ? 'Searching commits…' : 'Reading commits…'}</p>
        {:else if log.error}
          <p class="note" role="alert">{log.error} <button class="btn ghost" onclick={() => void log.more()}>Try again</button></p>
        {:else if !log.rows.length}
          <p class="note">{log.query ? 'No commits match.' : log.file ? 'No commits changed this file.' : 'No commits yet.'}</p>
        {:else if log.next}
          <p class="note"><button class="btn ghost" onclick={() => void log.more()}>{log.query ? 'Search older commits' : 'Load older commits'}</button></p>
        {/if}
      {/if}
    </div>
  {/if}
</section>

<style>
  .git-log {
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    border-top: 1px solid var(--border-strong);
    background: var(--surface);
    container-type: inline-size;
  }

  .git-log.open {
    height: clamp(min(140px, 50%), var(--log-height), 80%);
  }

  .grip {
    position: absolute;
    top: -5px;
    inset-inline: 0;
    z-index: 2;
    height: 9px;
    cursor: ns-resize;
    touch-action: none;
  }

  .grip:hover,
  .grip:focus-visible {
    background: var(--accent-soft);
  }

  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 32px;
    padding: 0 8px 0 4px;
    font-size: 12.5px;
  }

  .open .bar {
    border-bottom: 1px solid var(--border);
  }

  .bar button,
  input {
    min-width: 0;
    height: 24px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--text);
    font: inherit;
  }

  .bar button:hover:not(:disabled) {
    background: var(--hover);
  }

  .title {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    padding: 0 6px;
    font-weight: 700;
  }

  .chevron {
    color: var(--muted);
    transition: transform 0.12s;
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .repo {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 4px;
    max-width: 24ch;
    padding: 0 6px;
    color: var(--muted) !important;
  }

  .repo span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .branch {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 4px;
    max-width: 26ch;
    padding: 0 6px;
    color: var(--series-7) !important;
    font: 700 12px var(--mono) !important;
  }

  .branch span:first-of-type {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .branch svg {
    flex: none;
  }

  .caret {
    color: var(--muted);
  }

  .star {
    color: var(--danger);
  }

  .chip {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 2px;
    min-width: 0;
    max-width: 22ch;
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--border) !important;
    border-radius: 999px !important;
    color: var(--muted);
    font: 12px var(--mono);
  }

  .chip span:first-child {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .spacer {
    flex: 1;
  }

  input {
    flex: 0 1 200px;
    padding: 0 8px;
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    color: var(--muted) !important;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .commit {
    display: grid;
    grid-template-columns: var(--graph) minmax(0, 1fr) minmax(0, 16ch) 15ch;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 26px;
    padding: 0 12px 0 4px;
    border: 0;
    background: none;
    color: var(--text);
    font-size: 13px;
    text-align: left;
  }

  .commit:hover {
    background: var(--hover);
  }

  .commit[aria-current='true'] {
    background: var(--accent-soft);
  }

  .commit:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .graph {
    overflow: visible;
  }

  .graph path {
    fill: none;
    stroke-width: 2;
  }

  circle {
    fill: var(--dot);
    stroke: var(--surface);
    stroke-width: 1.5;
  }

  circle.head {
    fill: var(--surface);
    stroke: var(--dot);
    stroke-width: 2.5;
  }

  .subject {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }

  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ref {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 3px;
    max-width: 22ch;
    overflow: hidden;
    padding: 0 6px;
    border: 1px solid color-mix(in srgb, var(--lane, var(--muted)) 55%, transparent);
    border-radius: 4px;
    color: var(--text);
    font: 600 11px/17px var(--mono);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The branch checked out stands out; others' are outlined, and remotes' and tags' quieter still. */
  .ref.head {
    background: color-mix(in srgb, var(--lane) 22%, transparent);
    border-color: var(--lane);
  }

  .ref.remote,
  .ref.more {
    border-style: dashed;
    color: var(--muted);
  }

  .ref.tag {
    border-color: var(--border-strong);
    color: var(--muted);
  }

  .author,
  time {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12px;
  }

  time {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 10px 14px;
    color: var(--muted);
    font-size: 13px;
  }

  @container (max-width: 640px) {
    .commit {
      grid-template-columns: var(--graph) minmax(0, 1fr) 15ch;
    }

    .author,
    .repo {
      display: none;
    }

    input {
      flex-basis: 120px;
    }
  }

  @container (max-width: 420px) {
    .title span,
    .chip {
      display: none;
    }
  }

  @media (max-width: 700px) {
    .grip {
      display: none;
    }

    .git-log.open {
      height: 50%;
    }
  }
</style>
