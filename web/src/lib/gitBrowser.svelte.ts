import type { GitCommit, GitHistory, PullPage, PullRequest } from '../../../shared/protocol';
import { api } from './api';
import { within } from './format';
import { app } from './state.svelte';
import { workspace } from './workspace.svelte';
import type { GitLocation } from './editorRoute';

export type Revision = GitCommit | PullRequest;

class GitBrowser {
  location = $derived(app.editor?.git);
  history = $derived(this.location?.view === 'history');
  repositories = $derived.by(() => {
    const paths = new Set(Object.keys(workspace.git).filter(path => workspace.rootOf(path)));
    for (const folder of app.folders) {
      const path = folder.repo && workspace.pathOfFolder(folder.name);
      if (path && workspace.rootOf(path)) paths.add(path);
    }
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
  scope = $derived(this.repo && workspace.focus && within(workspace.focus, this.repo)
    ? workspace.focus.slice(this.repo.length + 1) : '');
  file = $derived(this.location?.repo === this.repo && this.location?.file &&
    (!this.scope || this.location.file.startsWith(this.scope + '/')) ? this.location.file : undefined);
  query = $derived(app.editorSearch.trim().toLowerCase());
  key = $derived(this.location && this.repo ? JSON.stringify([this.repo, this.location.view,
    ...(this.history ? [this.scope, this.file, this.query] : [])]) : '');
  remote = $state('');
  loading = $state(false);
  error = $state('');
  next = $state<number>();
  rows = $state.raw<Revision[]>([]);
  selected = $state.raw<Revision>();
  path = $state('');
  #generation = 0;

  visible = $derived(this.history || !this.query ? this.rows : this.rows.filter(row =>
    'number' in row && [row.title, row.author, row.head, row.base, '#' + row.number].some(s => s.toLowerCase().includes(this.query))));

  open(view: GitLocation['view'], repo = this.repo, file?: string) {
    const params = new URLSearchParams({ view });
    if (repo) params.set('repo', repo);
    if (file) params.set('file', file);
    app.editorSearch = '';
    if (app.sidebarHidden) app.toggleSidebar(false);
    app.openEditor('#/edit?' + params);
  }

  actions(repo: string) {
    return this.repositories.includes(repo) ? [
      { label: 'View Git history', run: () => this.open('history', repo) },
      { label: 'View pull requests', run: () => this.open('pulls', repo) },
    ] : [];
  }

  fileHistory(path: string) {
    const repo = workspace.repoOf(path)?.repo;
    if (repo) this.open('history', repo, path.slice(repo.length + 1));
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
      const timer = setTimeout(() => void this.more(), this.history && this.query ? 220 : 0);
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
      if (this.history) {
        const params = new URLSearchParams({ repo, scope: this.scope, q: this.query, skip: String(this.next ?? 0) });
        if (this.file) params.set('file', this.file);
        const page = await api<GitHistory>('/api/workspace/git/history?' + params);
        if (generation !== this.#generation) return;
        this.rows = [...this.rows, ...page.commits];
        this.next = page.next;
      } else {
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
      }
    } catch (error) {
      if (generation === this.#generation) this.error = error instanceof Error ? error.message : 'Could not load this view.';
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }
}

export const gitBrowser = new GitBrowser();
