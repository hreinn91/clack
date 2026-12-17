<script lang="ts">
  import type { GitChange, GitDiff, RevisionFile, RevisionDiff } from '../../../shared/protocol';
  import { highlight, parseDiff } from '../lib/diff';
  import { INITIAL_CONTEXT, splitLines, visibleHunks, type ContextSizes } from '../lib/diffLayout';
  import type { DiffLine, Hunk } from '../lib/diff';
  import { areaLabel } from '../lib/gitChanges';
  import { app } from '../lib/state.svelte';
  import { chatFiles } from '../lib/chatFiles.svelte';

  // One changed file, as a diff: removed lines over added ones, with their
  // numbers in the old and new file, coloured as code in the theme's own code
  // colours. Shows the changes with a few lines around them, or the whole file.

  let {
    change,
    place,
    onprev,
    onnext,
    load,
    revision,
    onedit,
  }: {
    change: GitChange | RevisionFile;
    revision?: (whole: boolean, context: number) => Promise<RevisionDiff>;
    /** Where the diff comes from, outside a chat (the editor); by default the open chat's repository. */
    load?: (change: GitChange, whole: boolean, context: number) => Promise<GitDiff>;
    onedit?: () => void;
    /** "2 of 5", where the file is in the list. */
    place?: string;
    onprev?: () => void;
    onnext?: () => void;
  } = $props();

  let whole = $state(false);
  let sizes = $state<ContextSizes>({});
  // Ask Git for one extra line to tell whether each edge can still expand.
  const radius = $derived(Math.max(INITIAL_CONTEXT, ...Object.values(sizes)) + 1);
  function expand(key: string) {
    sizes[key] = (sizes[key] ?? INITIAL_CONTEXT) + 10;
  }
  function savedLayout(): boolean {
    try { return localStorage.getItem('clack.diffLayout') === 'split'; } catch { return false; }
  }
  let split = $state(savedLayout());
  function layout(sideBySide: boolean) {
    split = sideBySide;
    try { localStorage.setItem('clack.diffLayout', split ? 'split' : 'unified'); } catch { /* Session only. */ }
  }
  let loading = $state(true);
  let error = $state('');
  let diff = $state.raw<RevisionDiff | null>(null);
  let hunks = $state.raw<Hunk[]>([]);

  /** New files and files in conflict are always shown whole: there is nothing around the changes to leave out. */
  const always = $derived(change.area === 'pull' || change.area === 'untracked' || change.area === 'conflict');

  // Refreshes of the same file keep its scroll position. A new file starts at the top.
  let shown = '';
  $effect(() => {
    // In the Files view, the chat whose files these are (either side); elsewhere the chat on the left.
    const session = load || revision ? 'editor' : (chatFiles.chat ?? app.sessionId);
    if (!session) return;
    const file = change;
    const fetchDiff = load ?? ((change: GitChange, whole: boolean, context: number) => app.loadGitDiff(session, change, whole, context));
    const key = JSON.stringify([session, file.area, file.path]);
    if (key !== shown) {
      diff = null;
      hunks = [];
      whole = false;
      sizes = {};
      shown = key;
    }

    const showWhole = whole;
    const context = radius;
    let current = true;
    loading = true;
    error = '';
    async function read() {
      try {
        const answer = file.area === 'commit' || file.area === 'pull'
          ? await revision!(showWhole, context) : await fetchDiff(file as GitChange, showWhole, context);
        if (!current) return;
        const parsed = parseDiff(answer.diff);
        await highlight(parsed, file.path);
        if (current) {
          diff = answer;
          hunks = parsed;
        }
      } catch (err) {
        if (current) error = err instanceof Error ? err.message : String(err);
      } finally {
        if (current) loading = false;
      }
    }
    void read();
    return () => { current = false; };
  });

  const cut = $derived(change.path.lastIndexOf('/') + 1);
  const added = $derived(hunks.reduce((sum, h) => sum + h.lines.filter((l) => l.kind === 'add').length, 0));
  const removed = $derived(hunks.reduce((sum, h) => sum + h.lines.filter((l) => l.kind === 'del').length, 0));

  const sections = $derived(change.area === 'pull'
    ? hunks.map(h => ({ lines: h.lines, before: '', after: '', context: h.header + ' ' + h.context }))
    : visibleHunks(hunks, sizes, !!diff?.whole || always));
  // A conflict preview contains the working file with markers, not two snapshots.
  const comparable = $derived(change.area !== 'conflict');
  const sideBySide = $derived(split && comparable);
  const beforeLabel = $derived(change.area === 'pull' ? 'Base' : change.area === 'commit' ? 'Parent' : change.area === 'staged' ? 'Last commit' : change.area === 'unstaged' ? 'Index' : 'Before');
  const afterLabel = $derived(change.area === 'pull' ? 'Head' : change.area === 'commit' ? 'Commit' : change.area === 'staged' ? 'Staged' : 'Working copy');
</script>

{#snippet side(line: DiffLine | undefined, before: boolean)}
  <td class="split-no" class:divider={!before}>{(before ? line?.old : line?.new) ?? ''}</td>
  <td class="split-code" class:add={line?.kind === 'add'} class:del={line?.kind === 'del'} class:blank={!line} class:marker={line?.marker}>
    {#if line}<span class="prefix" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</span>{#if line.kind === 'note'}{line.text}{:else}{@html line.html ?? ''}{/if}{/if}
  </td>
{/snippet}

<div class="diff">
  <div class="head">
    <div class="file">
      <p class="path" title={change.from ? `${change.from} → ${change.path}` : change.path}>
        {#if change.from}<span class="dir">{change.from} → </span>{/if}<span class="dir">{change.path.slice(0, cut)}</span><strong>{change.path.slice(cut)}</strong>
      </p>
      <p class="meta">
        <span class="badge {change.area}">{change.area === 'commit' ? 'Commit' : change.area === 'pull' ? 'Pull request' : areaLabel[change.area]}</span>
        {#if change.area !== 'untracked' && change.area !== 'conflict'}<span>{change.status}</span>{/if}
        {#if diff && !diff.binary && !diff.tooLarge}
          {#if added}<span class="plus">+{added}</span>{/if}
          {#if removed}<span class="minus">−{removed}</span>{/if}
        {/if}
        {#if loading && diff}<span class="spinner small" aria-label="Reading again"></span>{/if}
      </p>
    </div>
    {#if onedit}<button class="edit" onclick={onedit}>Edit working copy</button>{/if}
    {#if comparable && diff && !diff.binary && !diff.tooLarge && hunks.length}
      <div class="modes" role="group" aria-label="Diff layout">
        <button aria-pressed={!split} class:on={!split} onclick={() => layout(false)}>Unified</button>
        <button aria-pressed={split} class:on={split} onclick={() => layout(true)}>Side by side</button>
      </div>
    {/if}
    {#if !always && hunks.length}
      <div class="modes" role="radiogroup" aria-label="How much to show">
        <button role="radio" aria-checked={!whole} class:on={!whole} onclick={() => { sizes = {}; whole = false; }}>Changes</button>
        <button role="radio" aria-checked={whole} class:on={whole} onclick={() => (whole = true)}>Whole file</button>
      </div>
    {/if}
    {#if onprev || onnext}
      <div class="step">
        <button aria-label="Previous file" title="Previous file" disabled={!onprev} onclick={() => onprev?.()}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>
        </button>
        {#if place}<span>{place}</span>{/if}
        <button aria-label="Next file" title="Next file" disabled={!onnext} onclick={() => onnext?.()}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
        </button>
      </div>
    {/if}
  </div>

  {#if error}
    <p class="note error" role="alert">{error}</p>
  {:else if !diff}
    <p class="note"><span class="spinner"></span> Reading the changes…</p>
  {:else if diff.binary}
    <p class="note">This is a binary file, so there is no text to show.</p>
  {:else if diff.tooLarge}
    <p class="note">This file is too big to show here (over 1 MB).</p>
  {:else if !hunks.length}
    <p class="note">
      {change.from ? `Renamed from ${change.from}; nothing in it changed.` : 'Nothing in the text changed (the file mode may have).'}
    </p>
  {:else}
    <!-- Focusable so the code can be scrolled with the keyboard. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="diff-scroll syntax" tabindex="0" role="region" aria-label={`Diff of ${change.path}`}>
      <table class:split={sideBySide}>
        {#if sideBySide}
          <colgroup><col class="number" /><col /></colgroup><colgroup><col class="number" /><col /></colgroup>
          <thead><tr><th colspan="2" scope="colgroup">{beforeLabel}</th><th colspan="2" scope="colgroup">{afterLabel}</th></tr></thead>
        {/if}
        <tbody>
          {#each sections as hunk, index (index)}
            {#if hunk.before || hunk.context}
              <tr class="hunk"><td colspan="4">
                {#if hunk.before}<button class="gap" disabled={loading} onclick={() => expand(hunk.before)}>↑ Show earlier lines</button>{/if}
                {#if hunk.context}<span class="where">{hunk.context}</span>{/if}
              </td></tr>
            {/if}
            {#if sideBySide}
              {#each splitLines(hunk.lines) as row, i (i)}
                <tr>{@render side(row.before, true)}{@render side(row.after, false)}</tr>
              {/each}
            {:else}
              {#each hunk.lines as line, i (i)}
                <tr class={line.kind} class:marker={line.marker}>
                  <td class="no old">{line.old ?? ''}</td>
                  <td class="no new">{line.new ?? ''}</td>
                  <td class="sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</td>
                  {#if line.kind === 'note'}
                    <td class="text">{line.text}</td>
                  {:else}
                    <!-- highlight.js escapes the code; what it adds is only spans with classes. -->
                    <td class="text">{@html line.html ?? ''}</td>
                  {/if}
                </tr>
              {/each}
            {/if}
            {#if hunk.after}
              <tr class="hunk"><td colspan="4"><button class="gap" disabled={loading} onclick={() => expand(hunk.after)}>↓ Show later lines</button></td></tr>
            {/if}
          {/each}
        </tbody>
      </table>
      {#if diff.truncated}<p class="note">The diff is long: only the start is shown.</p>{/if}
    </div>
  {/if}
</div>

<style>
  .diff {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
  }

  .file {
    flex: 1 1 200px;
    min-width: 0;
    display: grid;
    gap: 3px;
  }

  .path {
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font: 13.5px var(--mono);
  }

  .dir {
    color: var(--muted);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--muted);
    font-size: 12.5px;
  }

  .badge {
    padding: 0 7px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    color: var(--text);
    font-weight: 600;
  }

  .badge.conflict {
    border-color: var(--danger);
    color: var(--danger);
  }

  .plus {
    color: var(--git-added-text);
    font-weight: 700;
  }

  .minus {
    color: var(--danger);
    font-weight: 700;
  }

  .spinner.small {
    width: 11px;
    height: 11px;
  }

  .edit {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 8px;
    background: var(--surface);
    color: var(--text);
  }
  .edit:hover { background: var(--hover); }
  .modes {
    display: flex;
    flex: none;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--sunken);
  }

  .modes button {
    padding: 3px 10px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--muted);
    font-size: 13px;
  }

  .modes button.on {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
  }

  .step {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
    color: var(--muted);
    font-size: 12.5px;
  }

  .step span {
    padding: 2px 6px;
    font-variant-numeric: tabular-nums;
  }

  .step button {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: inherit;
  }

  .step button:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text);
  }

  .step button:disabled {
    opacity: 0.35;
  }

  p.note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 16px;
    color: var(--muted);
  }

  .note.error {
    color: var(--danger);
  }

  /* The code in the theme's code colours: its terminal background and palette. */
  .diff-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--code-bg);
    color: var(--code-fg);
    font: 12.5px/1.6 var(--mono);
  }

  .diff-scroll:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .diff-scroll .note {
    color: var(--code-gutter-text);
  }

  table {
    min-width: 100%;
    border-collapse: collapse;
  }

  table.split { width: 100%; min-width: 40em; table-layout: fixed; }
  .number { width: 4.5em; }
  th { position: sticky; top: 0; z-index: 1; background: var(--code-gutter); color: var(--code-gutter-text); font-weight: 600; text-align: left; padding: 4px 10px; }
  th + th, .divider { border-left: 1px solid var(--code-hunk); }
  .split-no { background: var(--code-gutter); color: var(--code-gutter-text); padding-right: 7px; text-align: right; user-select: none; }
  .split-code { white-space: pre-wrap; overflow-wrap: anywhere; padding-right: 6px; }
  .split-code.add { background: var(--code-add); }
  .split-code.del { background: var(--code-del); }
  .split-code.blank { background: var(--code-gutter); opacity: .45; }
  .prefix { display: inline-block; width: 1.4em; text-align: center; user-select: none; }
  .split-code.add .prefix { color: var(--code-add-sign); }
  .split-code.del .prefix { color: var(--code-del-sign); }
  td {
    padding: 0;
    vertical-align: top;
  }

  /* Line numbers stay in view while long lines scroll sideways. */
  .no {
    position: sticky;
    width: 4.6em;
    min-width: 4.6em;
    padding: 0 8px;
    background: var(--code-gutter);
    color: var(--code-gutter-text);
    text-align: right;
    user-select: none;
  }

  .no.old {
    left: 0;
  }

  .no.new {
    left: 4.6em;
    box-shadow: inset -1px 0 var(--code-hunk);
  }

  .sign {
    width: 1.6em;
    padding-left: 6px;
    user-select: none;
  }

  .text {
    padding-right: 16px;
    white-space: pre;
  }

  tr.add {
    background: var(--code-add);
  }

  tr.add .no {
    background: color-mix(in srgb, var(--code-add) 70%, var(--code-gutter));
  }

  tr.add .sign {
    color: var(--code-add-sign);
  }

  tr.del {
    background: var(--code-del);
  }

  tr.del .no {
    background: color-mix(in srgb, var(--code-del) 70%, var(--code-gutter));
  }

  tr.del .sign {
    color: var(--code-del-sign);
  }

  tr.marker, .split-code.marker {
    background: var(--code-mark);
    font-weight: 700;
  }

  tr.note .text {
    color: var(--code-gutter-text);
    font-style: italic;
  }

  tr.hunk td {
    background: var(--code-hunk);
    color: var(--code-hunk-text);
    padding: 3px 16px 3px 6px;
  }

  .where {
    opacity: 0.8;
  }

  .gap {
    padding: 2px 6px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
  }

  .gap:hover {
    background: var(--code-gutter);
    color: var(--code-fg);
  }
</style>
