import type { GitCommit, GitHistory } from '../../../shared/protocol';
import { api } from './api';
import { within } from './format';
import { gitBrowser } from './gitBrowser.svelte';
import { layoutGraph } from './gitGraph';
import { app } from './state.svelte';
import { editHref, workspace } from './workspace.svelte';

// The Git history panel under the editor in Edit mode: the commits of the
// branch checked out, newest first, with their graph. A commit picked there
// shows in the editor's place (GitReview) until a file is opened again.

const KEY = 'clack.gitLog';

function saved(): { open: boolean; height: number } {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { open?: unknown; height?: unknown } | null;
    return {
      open: value?.open === true,
      height: typeof value?.height === 'number' && value.height >= 15 && value.height <= 80 ? value.height : 36,
    };
  } catch {
    return { open: false, height: 36 };
  }
}

class GitLog {
  /** Unfolded: the list shows. Folded, only its bar does. Remembered by this browser. */
  open = $state(saved().open);
  /** Its share of the editor's height, in percent. */
  height = $state(saved().height);
  /** The repository picked in the panel; otherwise the one of the file or chat in use. */
  chosen = $state<string>();
  /** Only the commits that changed this file (from the repository's top). */
  file = $state<string>();
  /** Commits whose message, author or hash has this in it. */
  search = $state('');

  repo = $derived(this.chosen && gitBrowser.repositories.includes(this.chosen) ? this.chosen : gitBrowser.suggested);
  branch = $derived(this.repo ? workspace.git[this.repo]?.branch : undefined);
  /** Focused on a folder inside the repository: only the commits that changed something in it. */
  scope = $derived(this.repo && workspace.focus && within(workspace.focus, this.repo)
    ? workspace.focus.slice(this.repo.length + 1) : '');
  query = $derived(this.search.trim().toLowerCase());
  /** The graph only makes sense for the whole history: filtered, commits are missing between those shown. */
  graph = $derived(!this.file && !this.scope && !this.query);
  /** What is listed; a new key reads the list again. The branch is in it, so switching (here or in a terminal) does. */
  key = $derived(this.repo ? JSON.stringify([this.repo, this.branch ?? '', this.scope, this.file ?? '', this.query]) : '');
  readonly history = true;

  loading = $state(false);
  error = $state('');
  next = $state<number>();
  rows = $state.raw<GitCommit[]>([]);
  layout = $derived(this.graph ? layoutGraph(this.rows) : []);
  /** The commit shown in the editor's place. */
  selected = $state.raw<GitCommit>();
  /** The file of that commit being looked at. */
  path = $state('');
  visible = $derived(this.rows);
  #generation = 0;
  #loaded = '';

  constructor() {
    $effect.root(() => {
      $effect(() => {
        localStorage.setItem(KEY, JSON.stringify({ open: this.open, height: Math.round(this.height) }));
      });
    });
  }

  /** Unfolds the panel on a repository, and on one file's commits if given (its path from the repository's top). */
  show(repo?: string, file?: string) {
    if (repo) this.chosen = repo;
    this.file = file || undefined;
    this.search = '';
    this.open = true;
    if (!app.editor) app.openEditor(workspace.current ? editHref(workspace.current.path) : '#/edit');
  }

  fileHistory(path: string) {
    const repo = workspace.repoOf(path)?.repo;
    if (repo) this.show(repo, path.slice(repo.length + 1));
  }

  /** The Git entries of a folder's menu. */
  actions(repo: string) {
    return gitBrowser.repositories.includes(repo) ? [
      { label: 'View Git history', run: () => this.show(repo) },
      { label: 'View pull requests', run: () => gitBrowser.open('pulls', repo) },
    ] : [];
  }

  pick(row: GitCommit) {
    this.selected = row;
    this.path = '';
    app.editorActive = true;
    app.drawerOpen = false;
    // A commit shows in the editor's place, so out of Changes and Pull requests back to the files.
    if (app.editor?.changes || app.editor?.git) app.openEditor(workspace.current ? editHref(workspace.current.path) : '#/edit');
  }

  /** Back from the commit to the file (or to nothing open). */
  leave() {
    this.selected = undefined;
    this.path = '';
  }

  // Owned by the panel while it is unfolded, so folding it keeps what was read.
  watch(key: string) {
    if (!key) { this.reset(); return; }
    if (this.#loaded !== key || this.loading) {
      this.reset();
      this.loading = true;
      const timer = setTimeout(() => void this.more(), this.query ? 220 : 0);
      return () => { clearTimeout(timer); this.#generation++; };
    }
    return () => { this.#generation++; };
  }

  reset() {
    this.#generation++;
    this.#loaded = '';
    this.rows = [];
    this.selected = undefined;
    this.path = this.error = '';
    this.loading = false;
    this.next = undefined;
  }

  refresh() {
    const selected = this.selected;
    this.reset();
    // The commit being looked at stays on screen: it is still in the history after a refresh, usually.
    this.selected = selected;
    void this.more();
  }

  async more() {
    const repo = this.repo;
    if (!repo) return;
    const generation = ++this.#generation;
    this.loading = true;
    this.error = '';
    this.#loaded = this.key;
    try {
      const params = new URLSearchParams({ repo, scope: this.scope, q: this.query, skip: String(this.next ?? 0) });
      if (this.file) params.set('file', this.file);
      const page = await api<GitHistory>('/api/workspace/git/history?' + params);
      if (generation !== this.#generation) return;
      this.rows = [...this.rows, ...page.commits];
      this.next = page.next;
    } catch (error) {
      if (generation === this.#generation) this.error = error instanceof Error ? error.message : 'Could not read the history.';
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }
}

export const gitLog = new GitLog();
