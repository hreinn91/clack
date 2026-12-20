import type { GitCommit, PullPage, PullRequest, WorkspaceRepos } from '../../../shared/protocol';
import { api } from './api';
import { within } from './format';
import { app } from './state.svelte';
import { workspace } from './workspace.svelte';

export type Revision = GitCommit | PullRequest;

/** What GitReview shows a commit or pull request of: the history panel (gitLog) or the pull requests (here). */
export interface RevisionSource {
  readonly selected: Revision | undefined;
  readonly repo: string | undefined;
  readonly scope: string;
  readonly file: string | undefined;
  /** The changed file being looked at, or '' for the summary. */
  path: string;
  readonly history: boolean;
  readonly loading: boolean;
  readonly error: string;
  readonly query: string;
  readonly visible: readonly Revision[];
  refresh(): void;
}

// The pull requests of a repository, in Edit mode's sidebar. Its commits are
// in the history panel under the editor (gitLog.svelte.ts).
class GitBrowser implements RevisionSource {
  /** Old addresses of the history (view=history) open the panel instead (Editor.svelte). */
  location = $derived(app.editor?.git?.view === 'pulls' ? app.editor.git : undefined);
  readonly history = false;
  /** Every repository in Clack's folders, as the server found them (with their GitHub names): the tree only knows those in folders opened so far. */
  found = $state.raw<WorkspaceRepos>();
  #foundAt = 0;
  #finding: Promise<void> | undefined;
  /** The GitHub.com repository ("owner/name") of each repository found, by its path. */
  github = $derived(new Map((this.found?.repos ?? []).flatMap(repo => repo.github ? [[repo.path, repo.github] as const] : [])));

  repositories = $derived.by(() => {
    const paths = new Set(Object.keys(workspace.git).filter(path => workspace.rootOf(path)));
    for (const folder of app.folders) {
      const path = folder.repo && workspace.pathOfFolder(folder.name);
      if (path && workspace.rootOf(path)) paths.add(path);
    }
    for (const repo of this.found?.repos ?? []) if (workspace.rootOf(repo.path)) paths.add(repo.path);
    const focus = workspace.focus;
    if (app.focus !== null && !focus) return [];
    return [...paths].filter(repo => !focus || within(repo, focus) || within(focus, repo)).sort();
  });

  suggested = $derived.by(() => {
    for (const path of [workspace.current?.path, app.meta?.cwd, workspace.focus]) {
      if (!path) continue;
      const best = this.repositories.filter(repo => within(path, repo)).sort((a, b) => b.length - a.length)[0];
      if (best) return best;
    }
    return this.repositories[0];
  });
  repo = $derived(this.location?.repo && this.repositories.includes(this.location.repo) ? this.location.repo : this.suggested);
  /** Pull requests are the whole repository's, focused on a folder or not. */
  readonly scope = '';
  readonly file = undefined;
  query = $derived(app.editorSearch.trim().toLowerCase());
  key = $derived(this.location && this.repo ? JSON.stringify([this.repo, 'pulls']) : '');
  remote = $state('');
  loading = $state(false);
  error = $state('');
  next = $state<number>();
  rows = $state.raw<Revision[]>([]);
  selected = $state.raw<Revision>();
  path = $state('');
  #generation = 0;

  visible = $derived(!this.query ? this.rows : this.rows.filter(row =>
    'number' in row && [row.title, row.author, row.head, row.base, '#' + row.number].some(s => s.toLowerCase().includes(this.query))));

  /** Looks for every repository in Clack's folders (again after a while: folders come and go). */
  findRepositories(): Promise<void> {
    if (this.#finding) return this.#finding;
    if (this.found && Date.now() - this.#foundAt < 30_000) return Promise.resolve();
    this.#finding = api<WorkspaceRepos>('/api/workspace/repos')
      .then((found) => { this.found = found; this.#foundAt = Date.now(); })
      .catch(() => { /* The repositories the tree knows are still there to choose from. */ })
      .finally(() => { this.#finding = undefined; });
    return this.#finding;
  }

  open(view: 'pulls', repo = this.repo) {
    const params = new URLSearchParams({ view });
    if (repo) params.set('repo', repo);
    app.editorSearch = '';
    if (app.sidebarHidden) app.toggleSidebar(false);
    app.openEditor('#/edit?' + params);
  }

  pick(row: Revision) {
    this.selected = row;
    this.path = '';
    app.editorActive = true;
    app.drawerOpen = false;
  }

  // Owned by the editor, so hiding the file sidebar never restarts a GitHub request.
  watch(key: string) {
    if (!key) { this.reset(); return; }
    if (this.#loaded !== key || this.loading) {
      this.reset();
      this.loading = true;
      const timer = setTimeout(() => void this.more(), 0);
      return () => { clearTimeout(timer); this.#generation++; };
    }
    return () => { this.#generation++; };
  }
  #loaded = '';

  reset() {
    this.#generation++;
    this.#loaded = '';
    this.rows = [];
    this.selected = undefined;
    this.path = this.remote = this.error = '';
    this.loading = false;
    this.next = undefined;
  }

  refresh() {
    this.reset();
    void this.more();
  }

  async more() {
    const repo = this.repo;
    if (!repo || !this.location) return;
    const generation = ++this.#generation;
    this.loading = true;
    this.error = '';
    this.#loaded = this.key;
    try {
      const seen = new Set(this.rows.map(row => 'number' in row ? row.number : 0));
      do {
        const params = new URLSearchParams({ repo, page: String(this.next ?? 1) });
        const page = await api<PullPage>('/api/workspace/git/pulls?' + params);
        if (generation !== this.#generation) return;
        this.remote = page.remote;
        const fresh = page.pulls.filter(row => !seen.has(row.number));
        fresh.forEach(row => seen.add(row.number));
        this.rows = [...this.rows, ...fresh];
        this.next = page.next;
      } while (this.next);
    } catch (error) {
      if (generation === this.#generation) this.error = error instanceof Error ? error.message : 'Could not load this view.';
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }
}

export const gitBrowser = new GitBrowser();
