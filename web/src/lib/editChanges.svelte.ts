import type { GitChange, WorkspaceGit } from '../../../shared/protocol';
import { api } from './api';
import { within } from './format';
import { buildChangeTree, changesHref } from './gitChanges';
import { app } from './state.svelte';
import { baseName, workspace } from './workspace.svelte';

class EditChanges {
  location = $derived(app.route.name === 'edit' ? app.route.changes : undefined);
  focus = $derived(app.focus === null ? null : workspace.pathOfFolder(app.focus));
  statuses = $state.raw<WorkspaceGit[]>([]);
  errors = $state.raw<string[]>([]);
  loading = $state(false);
  refresh?: () => void;
  // Keep the open editor available for Undo after reverting its last change.
  #selectionKey = $derived(JSON.stringify([this.location, app.focus, app.search.trim()]));
  #held = $state.raw<{ key: string; repo: string; file: GitChange } | null>(null);
  keep(repo: string, file: GitChange) {
    this.#held = { key: this.#selectionKey, repo, file };
  }

  // The folder catalog includes repositories in folded branches. Include deeper
  // repositories already discovered by browsing in the editor as well.
  sources = $derived.by(() => {
    if (!this.location) return [];
    if (this.location.folder) return [this.location.folder];
    const repos = new Set(Object.keys(workspace.git).filter(path => workspace.rootOf(path)));
    for (const folder of app.folders) {
      const path = folder.repo && workspace.pathOfFolder(folder.name);
      if (path) repos.add(path);
    }
    const focus = this.focus;
    if (focus && ![...repos].some(repo => within(focus, repo))) repos.add(focus);
    return [...repos].filter(repo => !focus || within(repo, focus) || within(focus, repo)).sort();
  });
  sourcesKey = $derived(JSON.stringify(this.sources));

  groups = $derived.by(() => {
    const query = app.search.trim().toLowerCase();
    const focus = this.focus;
    if (app.focus !== null && !focus) return [];
    return this.statuses.map(status => {
      const changes = focus ? status.changes.filter(file => within(`${status.repo}/${file.path}`, focus)) : status.changes;
      const focusedRoot = !!focus && within(focus, status.repo);
      const rootPath = focusedRoot ? focus.slice(status.repo.length + 1) : '';
      const tree = buildChangeTree(changes, query, rootPath);
      return { ...tree, focusedRoot, repo: status.repo, status, count: new Set(tree.files.map(file => file.path)).size };
    }).filter(group => group.files.length || group.status.truncated);
  });
  entries = $derived(this.groups.flatMap(group => group.files.map(file => ({ repo: group.repo, file }))));
  selected = $derived.by(() => {
    const held = this.#held;
    if (held?.key === this.#selectionKey && this.statuses.some(status => status.repo === held.repo)) {
      return this.entries.find(({ repo, file }) => repo === held.repo && file.area === held.file.area && file.path === held.file.path) ?? held;
    }
    return this.entries.find(({ repo, file }) =>
      (this.location?.folder ? file.path : `${repo}/${file.path}`) === this.location?.file && file.area === this.location?.area
    ) ?? this.entries[0];
  });
  message = $derived.by(() => {
    if (this.loading) return 'Reading changes…';
    if (this.errors.length) return this.errors.join('\n');
    if (app.search.trim()) return 'No changed files match your filter.';
    if (this.statuses.some(status => status.truncated)) return 'No matching files in the reported changes.';
    if (app.focus !== null) return 'No changes in the focused folder.';
    return this.statuses.length ? 'Working tree is clean.' : 'No Git repositories in this view.';
  });

  pick(repo: string, file: GitChange) {
    const folder = this.location?.folder;
    app.drawerOpen = false;
    location.hash = changesHref({ folder, file: folder ? file.path : `${repo}/${file.path}`, area: file.area });
  }

  /** Refresh while visible. Ignore late replies when the scope or page changes. */
  watch(paths: string[], focus: string | null) {
    let current = true;
    let pending = false;
    let queued = false;
    this.statuses = [];
    this.errors = [];
    const read = async () => {
      if (pending) { queued = true; return; }
      queued = false;
      pending = true;
      this.loading = true;
      const statuses = new Map<string, WorkspaceGit>();
      const errors: string[] = [];
      for (let i = 0; current && i < paths.length; i += 4) {
        await Promise.all(paths.slice(i, i + 4).map(async path => {
          try {
            const query = new URLSearchParams({ path, ...(focus ? { focus } : {}) });
            const status = await api<WorkspaceGit | null>(`/api/workspace/git?${query}`);
            if (status) statuses.set(status.repo, status);
          } catch (error) {
            errors.push(`${baseName(path)}: ${error instanceof Error ? error.message : 'Could not read changes.'}`);
          }
        }));
      }
      if (current) {
        this.statuses = [...statuses.values()].sort((a, b) => a.repo.localeCompare(b.repo));
        this.errors = errors;
        this.loading = false;
      }
      pending = false;
      if (queued && current) void read();
    };
    this.refresh = read;
    void read();
    const refresh = () => { if (!document.hidden) void read(); };
    const timer = setInterval(refresh, 20_000);
    window.addEventListener('focus', refresh);
    return () => {
      current = false;
      this.refresh = undefined;
      this.#held = null;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }
}

export const editChanges = new EditChanges();
