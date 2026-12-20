<script lang="ts">
  import { untrack } from 'svelte';
  import type { CommitDetail, PullCommit, PullCommits, PullDetail, PullFiles, RevisionDiff, RevisionFile } from '../../../shared/protocol';
  import { api } from '../lib/api';
  import { copyText } from '../lib/clipboard';
  import { ago } from '../lib/format';
  import { gitBrowser, type RevisionSource } from '../lib/gitBrowser.svelte';
  import { app } from '../lib/state.svelte';
  import { workspace } from '../lib/workspace.svelte';
  import FileDiff from './FileDiff.svelte';
  import Markdown from './Markdown.svelte';

  // A commit picked in the history panel, or a pull request picked in the sidebar.
  let { source: browser = gitBrowser }: { source?: RevisionSource } = $props();

  const row = $derived(browser.selected);
  const repo = $derived(browser.repo);
  let files = $state.raw<RevisionFile[]>([]);
  let commit = $state.raw<CommitDetail>();
  let pull = $state.raw<PullDetail>();
  let error = $state('');
  let busy = $state(false);
  let attempt = $state(0);
  let next = $state<number>();
  let generation = 0;
  let scroll = 0;
  // A pull request's commits, and the one picked to see only its changes (none: all of the pull request's).
  let commits = $state.raw<PullCommit[]>([]);
  let commitsNext = $state<number>();
  let commitsError = $state('');
  let only = $state.raw<PullCommit>();
  let onlyFiles = $state.raw<RevisionFile[]>([]);
  let onlyNext = $state<number>();
  let onlyBusy = $state(false);
  let onlyError = $state('');
  let onlyGeneration = 0;
  /** The files listed and stepped through: the pull request's, or the picked commit's. */
  const shown = $derived(only ? onlyFiles : files);
  const index = $derived(shown.findIndex(file => file.path === browser.path));
  const file = $derived(shown[index]);
  const working = $derived(file && repo ? repo + '/' + file.path : '');
  let exists = $state(false);

  function rememberScroll(node: HTMLElement) {
    node.scrollTop = scroll;
    return { destroy: () => { if (browser.path) scroll = node.scrollTop; } };
  }

  function pick(i: number) {
    browser.path = shown[i]?.path ?? '';
  }

  async function loadCommits(root: string, number: number, page: number, current: number) {
    commitsError = '';
    try {
      const params = new URLSearchParams({ repo: root, number: String(number), page: String(page) });
      const result = await api<PullCommits>('/api/workspace/git/pull/commits?' + params);
      if (current !== generation) return;
      commits = [...commits, ...result.commits];
      commitsNext = result.next;
    } catch (e) {
      if (current === generation) commitsError = e instanceof Error ? e.message : 'Could not load the commits.';
    }
  }

  /** Only one commit's changes (or, with none, all of the pull request's again). */
  async function choose(picked: PullCommit | undefined, page = 1) {
    if (page === 1) {
      only = picked;
      onlyFiles = [];
      onlyNext = undefined;
      browser.path = '';
    }
    onlyError = '';
    const current = ++onlyGeneration;
    if (!picked || !repo) { onlyBusy = false; return; }
    onlyBusy = true;
    try {
      const params = new URLSearchParams({ repo, sha: picked.sha, page: String(page) });
      const result = await api<PullFiles>('/api/workspace/git/pull/commit/files?' + params);
      if (current !== onlyGeneration) return;
      onlyFiles = [...onlyFiles, ...result.files];
      onlyNext = result.next;
    } catch (e) {
      if (current === onlyGeneration) onlyError = e instanceof Error ? e.message : 'Could not load this commit’s files.';
    } finally {
      if (current === onlyGeneration) onlyBusy = false;
    }
  }

  $effect(() => {
    const path = working;
    exists = false;
    if (!path || file?.area !== 'commit' || !workspace.inScope(path)) return;
    let live = true;
    void api<Record<string, number | null>>('/api/workspace/stat?' + new URLSearchParams({ path })).then(times => {
      if (live) exists = typeof times[path] === 'number';
    }).catch(() => {});
    return () => { live = false; };
  });

  async function loadFiles(root: string, number: number, page: number, current: number) {
    busy = true;
    error = '';
    try {
      const params = new URLSearchParams({ repo: root, number: String(number), page: String(page) });
      const result = await api<PullFiles>('/api/workspace/git/pull/files?' + params);
      if (current !== generation) return;
      files = [...files, ...result.files];
      next = files.length < (pull?.changedFiles ?? 0) ? result.next : undefined;
    } catch (e) {
      if (current === generation) error = e instanceof Error ? e.message : 'Could not load files.';
    } finally {
      if (current === generation) busy = false;
    }
  }

  $effect(() => {
    const selected = row;
    const root = repo;
    const scope = browser.scope;
    const single = browser.file;
    void attempt;
    const current = ++generation;
    commit = pull = undefined;
    files = [];
    error = '';
    next = undefined;
    scroll = 0;
    commits = [];
    commitsNext = undefined;
    commitsError = '';
    only = undefined;
    onlyFiles = [];
    onlyNext = undefined;
    onlyError = '';
    onlyBusy = false;
    onlyGeneration++;
    if (!selected || !root) return;
    busy = true;
    async function read() {
      if (!selected || !root) return;
      try {
        if ('sha' in selected) {
          const params = new URLSearchParams({ repo: root, sha: selected.sha, scope });
          const result = await api<CommitDetail>('/api/workspace/git/commit?' + params);
          if (current !== generation) return;
          commit = result;
          files = result.files;
          if (!browser.path && single) {
            const match = result.files.find(f => f.path === (selected.path ?? single) || f.from === single);
            if (match || result.files.length === 1) browser.path = (match ?? result.files[0])!.path;
          }
        } else {
          const params = new URLSearchParams({ repo: root, number: String(selected.number) });
          void loadCommits(root, selected.number, 1, current);
          const result = await api<PullDetail>('/api/workspace/git/pull?' + params);
          if (current !== generation) return;
          pull = result;
          if (result.changedFiles) await loadFiles(root, selected.number, 1, current);
        }
      } catch (e) {
        if (current === generation) error = e instanceof Error ? e.message : 'Could not open this review.';
      } finally {
        if (current === generation) busy = false;
      }
    }
    void untrack(read);
    return () => { generation++; };
  });

  async function diff(whole: boolean, context: number): Promise<RevisionDiff> {
    if (!repo || !file || !row) throw new Error('Choose a file.');
    if ('sha' in row) {
      const params = new URLSearchParams({ repo, sha: row.sha, path: file.path, context: String(context) });
      if (file.from) params.set('from', file.from);
      if (whole) params.set('whole', '1');
      return api<RevisionDiff>('/api/workspace/git/commit/diff?' + params);
    }
    return { path: file.path, whole: false, binary: false, tooLarge: false, truncated: false, diff: file.patch ?? '' };
  }
</script>

{#if !row || !repo}
  <div class="empty">
    <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {#if browser.history}
        <path d="M3 11a9 9 0 1 1 1 5M3 6v5h5M12 7v5l3 2" />
      {:else}
        <circle cx="6" cy="5" r="3"/><circle cx="6" cy="19" r="3"/><circle cx="18" cy="19" r="3"/><path d="M6 8v8M18 16V9Q18 5 15 5H12M15 2l-3 3 3 3"/>
      {/if}
    </svg>
    <h2>{browser.history ? 'Commit history' : 'Open pull requests'}</h2>
    <p>{!repo ? 'Open a folder with a Git repository.' : browser.error || (browser.loading ? 'Loading…' :
      browser.visible.length ? browser.history ? 'Choose a commit to explore its changed files.' : 'Choose a pull request to review the description, checks and files.' :
      browser.query ? 'No matching results.' : browser.history ? 'No commits in this view.' : 'No open pull requests.')}</p>
    {#if browser.error}<button class="btn ghost" onclick={() => browser.refresh()}>Refresh</button>{/if}
  </div>
{:else}
  {#if file}
    <div class="back">
      <button onclick={() => pick(-1)}>← {'sha' in row ? row.sha.slice(0, 7) : '#' + row.number + (only ? ' · ' + only.sha.slice(0, 7) : '')}</button>
      <span>{'sha' in row ? row.subject : only ? only.subject : row.title}</span>
      {#if exists}
        <button onclick={() => { workspace.view = 'tree'; app.editorSearch = ''; workspace.open(working); }}>Open working file</button>
      {:else if 'number' in row}
        <a href={row.url + (only ? '/commits/' + only.sha : '/files')} target="_blank" rel="noopener noreferrer">GitHub ↗</a>
      {/if}
    </div>
    {#key file}
      {#if file.area === 'pull' && !file.patch}
        <div class="empty"><strong>{file.path}</strong><p>GitHub didn’t supply a text patch that Clack can display. Open the file on GitHub to review it.</p></div>
      {:else}
        <FileDiff change={file} revision={diff} place={`${index + 1} of ${shown.length}`}
          onprev={index ? () => pick(index - 1) : undefined}
          onnext={index + 1 < shown.length ? () => pick(index + 1) : undefined} />
      {/if}
    {/key}
  {:else}
    {#key row}
      <section class="summary" use:rememberScroll>
        <div class="meta">
          {#if 'sha' in row}
            <button title="Copy commit hash" onclick={() => 'sha' in row! && void copyText(row.sha)}>{row.sha.slice(0, 8)} ⧉</button>
          {:else}
            <a href={row.url} target="_blank" rel="noopener noreferrer">#{row.number} · Open on GitHub ↗</a>
            <b>{row.draft ? 'Draft' : 'Open'}</b>
          {/if}
          <span>{row.author}</span><time>{new Date(row.at).toLocaleString()}</time>
        </div>
        <h2>{'sha' in row ? row.subject : row.title}</h2>
        {#if 'number' in row}
          <p class="branches"><code>{row.head}</code> → <code>{row.base}</code></p>
          {#if pull}
            {#if pull.body}<Markdown text={pull.body} />{/if}
            <details>
              <summary>{pull.checks ? pull.checks.length ? 'Checks · ' + pull.checks.filter(c => c.status === 'SUCCESS').length + ' of ' + pull.checks.length + ' passed' : 'No checks reported' : 'Checks unavailable'}</summary>
              {#each pull.checks ?? [] as check}
                <p class="check">{check.name}<strong class:pass={check.status === 'SUCCESS'} class:fail={check.status === 'FAILURE'}>{check.status.toLowerCase().replaceAll('_', ' ')}</strong></p>
              {/each}
            </details>
          {/if}
        {:else if commit}
          <p class="message">{commit.message.split('\n').slice(1).join('\n').trim()}</p>
          <p>{commit.parent ? 'Compared with ' + commit.parent.slice(0, 7) : 'Initial commit'}</p>
        {/if}
        {#if 'number' in row && (commits.length || commitsError)}
          <!-- The pull request's commits: one picked shows only its changes below. -->
          <h3>Commits <span>{commits.length}{commitsNext ? '+' : ''}</span></h3>
          {#if commitsError}<p role="alert">{commitsError}</p>{/if}
          {#if commits.length}
            <div class="commits" role="radiogroup" aria-label="Show the changes of">
              <button class="commit all" role="radio" aria-checked={!only} onclick={() => void choose(undefined)}>
                <span class="subject">All changes</span><span class="by">{commits.length}{commitsNext ? '+' : ''} commits</span>
              </button>
              {#each commits as entry (entry.sha)}
                <button class="commit" role="radio" aria-checked={only?.sha === entry.sha} title={entry.message ? `${entry.subject}\n\n${entry.message}` : entry.subject}
                  onclick={() => void choose(entry)}>
                  <code>{entry.sha.slice(0, 7)}</code>
                  <span class="subject">{entry.subject || 'No message'}</span>
                  <span class="by">{entry.author}</span>
                  <time title={new Date(entry.at).toLocaleString()}>{ago(entry.at)}</time>
                </button>
              {/each}
            </div>
            {#if commitsNext}<button class="btn ghost" onclick={() => 'number' in row! && void loadCommits(repo!, row.number, commitsNext!, generation)}>Load more commits</button>{/if}
          {/if}
        {/if}
        {#if only}
          <h3>Changed in {only.sha.slice(0, 7)} <span>{onlyFiles.length}{onlyNext ? '+' : ''}</span>
            <button class="all-changes" onclick={() => void choose(undefined)}>Show all changes</button></h3>
          {#if only.message}<p class="message">{only.message}</p>{/if}
          <div class="files">
            {#each onlyFiles as entry, i (entry.path)}
              <button class="file" onclick={() => pick(i)}>
                <b class:pass={entry.status === 'added'} class:fail={entry.status === 'deleted'} title={entry.status}>{entry.status[0]?.toUpperCase()}</b>
                <span>{entry.path}{#if entry.from}<small>From {entry.from}</small>{/if}</span>
                {#if entry.added}<code class="pass">+{entry.added}</code>{/if}
                {#if entry.deleted}<code class="fail">−{entry.deleted}</code>{/if}
                <span aria-hidden="true">›</span>
              </button>
            {/each}
          </div>
          {#if onlyBusy}<p role="status"><span class="spinner"></span> Reading the commit’s changes…</p>{/if}
          {#if onlyError}<p role="alert">{onlyError}</p><button class="btn ghost" onclick={() => void choose(only)}>Try again</button>{/if}
          {#if !onlyBusy && onlyNext}<button class="btn ghost" onclick={() => void choose(only, onlyNext)}>Load more files</button>{/if}
        {:else if commit || pull}
          <h3>Changed files <span>{pull?.changedFiles ?? files.length}</span></h3>
          <div class="files">
            {#each files as entry, i}
              <button class="file" onclick={() => pick(i)}>
                <b class:pass={entry.status === 'added'} class:fail={entry.status === 'deleted'} title={entry.status}>{entry.status[0]?.toUpperCase()}</b>
                <span>{entry.path}{#if entry.from}<small>From {entry.from}</small>{/if}</span>
                {#if entry.binary}<small>Binary</small>{:else}
                  {#if entry.added}<code class="pass">+{entry.added}</code>{/if}
                  {#if entry.deleted}<code class="fail">−{entry.deleted}</code>{/if}
                {/if}
                <span aria-hidden="true">›</span>
              </button>
            {/each}
          </div>
          {#if !busy && !error && 'number' in row && pull && files.length < pull.changedFiles && !only}
            {#if next}
              <button class="btn ghost" onclick={() => 'number' in row! && void loadFiles(repo!, row.number, next!, generation)}>Load more files</button>
            {:else}
              <a href={row.url + '/files'} target="_blank" rel="noopener noreferrer">View remaining files on GitHub ↗</a>
            {/if}
          {/if}
        {/if}
        {#if busy}<p role="status"><span class="spinner"></span> Reading changes…</p>{/if}
        {#if error}<p role="alert">{error}</p><button class="btn ghost" onclick={() => attempt++}>Try again</button>{/if}
      </section>
    {/key}
  {/if}
{/if}

<style>
  .empty { margin: auto; max-width: 46ch; text-align: center; padding: 24px; overflow-wrap: anywhere; color: var(--muted); }
  .summary { overflow: auto; flex: 1; padding: clamp(14px, 3%, 36px); overflow-wrap: anywhere; }
  .meta, .back, .check, .file { display: flex; align-items: center; gap: 10px; }
  .back { border-bottom: 1px solid var(--border); padding: 6px 12px; }
  .back span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600; }
  .back a, .back button { flex: none; }
  .meta, .back, p { font-size: 13px; color: var(--muted); }
  .meta { flex-wrap: wrap; }
  .meta button, .back button, code { padding: 3px 6px; border: 0; color: var(--link); background: var(--hover); border-radius: 5px; font-size: 13px; }
  .meta button, code { font-family: var(--mono); }
  a { color: var(--link); font-weight: 600; }
  button:hover, summary:hover { background: var(--hover); color: var(--text); }
  h2 { font-size: 20px; margin: 14px 0; color: var(--text); }
  h3 { margin: 22px 0 10px; font-size: 15px; }
  h3 span, small { color: var(--muted); }
  .message { white-space: pre-wrap; color: var(--text); font-size: 14px; }
  .branches { margin: 12px 0 22px; }
  details { margin: 16px 0; border-block: 1px solid var(--border); padding-block: 10px; }
  summary { cursor: pointer; font-weight: 600; }
  .check { justify-content: space-between; }
  /* The pull request's commits, one per row; the picked one (or All changes) is marked. */
  .commits { display: grid; max-height: 280px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 8px; }
  .commit { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 12px; border: 0; background: transparent; color: var(--text); font-size: 13px; text-align: left; }
  .commit + .commit { border-top: 1px solid var(--border); }
  .commit[aria-checked='true'] { background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent); }
  .commit code { flex: none; background: transparent; padding: 0; color: var(--link); }
  .commit .subject { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .commit.all .subject { font-weight: 600; }
  .commit .by, .commit time { flex: none; color: var(--muted); font-size: 12px; }
  .all-changes { margin-left: 8px; padding: 2px 8px; border: 1px solid var(--border); border-radius: 5px; background: none; color: var(--link); font-size: 12px; font-weight: 600; }
  .files { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; margin-bottom: 14px; }
  .files:empty { display: none; }
  .file { width: 100%; padding: 10px 12px; text-align: left; background: transparent; color: var(--text); border: 0; font-size: 13px; }
  .file + .file { border-top: 1px solid var(--border); }
  .file span:first-of-type { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .file b { font: 600 12px var(--mono); color: var(--muted); }
  small { display: block; }
  .file code { background: transparent; padding: 0; }
  .pass, .file .pass { color: var(--syn-string); }
  .fail, .file .fail { color: var(--danger); }
</style>
