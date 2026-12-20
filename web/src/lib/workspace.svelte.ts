import type { GitChange, GitDiff, WorkspaceFile, WorkspaceGit, WorkspaceListing, WorkspaceRoot, WorkspaceSearch } from '../../../shared/protocol';
import { app } from './state.svelte';
import { within } from './format';
import { api, ApiError } from './api';

// Edit mode: the files in data/sessions and in the folders added from this
// computer, as a tree in the sidebar, and open files as tabs in the main view.
// Edits are saved by themselves a moment after typing stops. Files changed on
// disk (by an agent, say) are read again; if there were unsaved edits in one,
// the editor says so and lets the person choose.

/** An open file. */
export type Tab = {
  /** Stays the same when the file is renamed. */
  id: string;
  path: string;
  /** Opened with a single click: the next file opened that way takes its place. Editing or a double click keeps it. */
  preview: boolean;
  /** The file as last read or saved; its `text` is what is on disk. */
  file: WorkspaceFile | null;
  /** The text in the editor, which may not be saved yet. */
  text: string;
  loading: boolean;
  /** It could not be opened. */
  error: string;
  saving: boolean;
  saveError: string;
  /** It changed on disk while there were unsaved edits (or saving was refused for that): what is there now. */
  conflict: WorkspaceFile | null;
  /** The file is not on disk any more. */
  gone: boolean;
  /** Goes up each time the text is replaced from outside (read again from disk), for the editor to take it. */
  version: number;
  /** A line to show, once. */
  line?: number;
  find?: string;
  end?: number;
  /** For Markdown: the plain source instead of the formatted text. */
  source?: boolean;
  /** The file changed on disk and was read again just now, for the header to say so. */
  reloadedAt?: number;
};

const TABS_KEY = 'clack.editorTabs';
/** The files shown in the editor lately, the latest first (Recent files, Cmd/Ctrl+E). */
const RECENT_KEY = 'clack.recentFiles';
const RECENT_MAX = 50;
const OPEN_KEY = 'clack.editorOpen';
const SAVE_AFTER_MS = 800;
const POLL_MS = 4000;
const INDEX_FRESH_MS = 60_000;

/** Tabs are told apart by a number (crypto.randomUUID is missing on a plain-http address on the local network). */
let tabCount = 0;

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
export const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

function load<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered this time.
  }
}

/** The address of a file in the editor, with a line to show. */
export function editHref(path: string, line?: number): string {
  return `#/edit?path=${encodeURIComponent(path)}${line ? `&line=${line}` : ''}`;
}

class Workspace {
  roots = $state<WorkspaceRoot[]>([]);
  rootsLoaded = $state(false);
  /** What is in each folder looked into, by its path. */
  listings = $state<Record<string, WorkspaceListing>>({});
  listingErrors = $state<Record<string, string>>({});
  /** Folders unfolded in the tree. Remembered by this browser. */
  unfolded = $state<Record<string, boolean>>(load(OPEN_KEY, {}));
  /** git's status, by repository top folder. */
  git = $state<Record<string, WorkspaceGit>>({});
  /** Counts the files opened by hand, the same one again too: a commit shown in the editor's place gives way (Editor.svelte). */
  openings = $state(0);
  tabs = $state<Tab[]>([]);
  active = $state<string | null>(null);
  /** The sidebar in Edit mode: the file tree, or search in files. */
  view = $state<'tree' | 'search'>('tree');
  /** A row in the tree being typed into: a new file or folder in `parent`, or a new name for `path`. */
  naming = $state<{ kind: 'file' | 'dir'; parent: string } | { kind: 'rename'; path: string } | null>(null);
  /** Waiting for the person to confirm. */
  deleting = $state<string | null>(null);
  /** Something went wrong with a file operation, for the sidebar to show. */
  error = $state('');
  /** Quick open: true to find any file by its name (Cmd/Ctrl+P), 'recent' for the files shown lately (Cmd/Ctrl+E). */
  quickOpen = $state<boolean | 'recent'>(false);
  /** The files shown in the editor lately, the latest first. Remembered by this browser. */
  recent = $state<string[]>(load<unknown[]>(RECENT_KEY, []).filter((path): path is string => typeof path === 'string').slice(0, RECENT_MAX));
  /** The folder the sidebar is focused on (app.focus), by its whole path; null for every folder. Search in files looks only in it. */
  get focus() { return app.focus === null ? null : this.pathOfFolder(app.focus); }
  inScope(path: string) {
    return app.focus === null || (!!this.focus && within(path, this.focus));
  }
  get visibleTabs() { return this.tabs.filter(tab => this.inScope(tab.path)); }
  #searchId = 0;
  search = $state({
    query: '',
    caseSensitive: false,
    regex: false,
    /** A root's path, or '' for all of them. */
    scope: '',
    results: [] as WorkspaceSearch['results'],
    truncated: false,
    loading: false,
    error: '',
    /** What the shown results were looked up for. */
    done: '',
  });

  /** Every file of each root, for quick open, and when it was read. */
  #index = new Map<string, { files: string[]; at: number }>();
  #saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #saving = new Map<string, Promise<void>>();
  #poll: ReturnType<typeof setInterval> | null = null;

  constructor() {
    const saved = load<{ tabs: { path: string; preview?: boolean }[]; active: string | null }>(TABS_KEY, { tabs: [], active: null });
    this.tabs = saved.tabs.filter((tab) => typeof tab.path === 'string').map((tab) => this.#blank(tab.path, !!tab.preview));
    this.active = saved.active && this.tabs.some((tab) => tab.path === saved.active) ? saved.active : (this.tabs[0]?.path ?? null);
  }

  #blank(path: string, preview: boolean): Tab {
    return { id: `tab-${++tabCount}`, path, preview, file: null, text: '', loading: false, error: '', saving: false, saveError: '', conflict: null, gone: false, version: 0 };
  }

  #remember() {
    store(TABS_KEY, { tabs: this.tabs.map((tab) => ({ path: tab.path, preview: tab.preview })), active: this.active });
  }

  get current(): Tab | null {
    return this.visibleTabs.find((tab) => tab.path === this.active) ?? null;
  }

  tab(path: string): Tab | undefined {
    return this.tabs.find((tab) => tab.path === path);
  }

  dirty(tab: Tab): boolean {
    return !!tab.file && tab.file.kind === 'text' && !tab.file.readOnly && tab.text !== tab.file.text;
  }

  /** The root a path is in. */
  rootOf(path: string): WorkspaceRoot | undefined {
    return this.roots.find((root) => path === root.path || path.startsWith(root.path + '/'));
  }

  /** A folder's whole path from the name chats give it (app.focus): from data/sessions, or already whole. */
  pathOfFolder(folder: string): string | null {
    if (folder.startsWith('/')) return folder;
    const sessions = this.roots.find((root) => root.sessions);
    if (!sessions) return null;
    return folder ? `${sessions.path}/${folder}` : sessions.path;
  }

  /** The other way: the name chats give a folder, from its whole path. */
  folderOfPath(path: string): string {
    const root = this.rootOf(path);
    if (root?.sessions) return path === root.path ? '' : path.slice(root.path.length + 1);
    return path;
  }

  /** A path as the tree shows it: from its root, with the root's name in front. */
  shown(path: string): string {
    const root = this.rootOf(path);
    if (!root) return path;
    const rest = path.slice(root.path.length + 1);
    return rest ? `${root.label}/${rest}` : root.label;
  }

  // ---- the tree ---------------------------------------------------------------

  async loadRoots(): Promise<void> {
    try {
      this.roots = await api<WorkspaceRoot[]>('/api/workspace/roots');
      this.rootsLoaded = true;
      for (const root of this.roots) {
        // Every root starts unfolded; folding one is remembered.
        if (this.unfolded[root.path] === undefined) this.unfolded[root.path] = true;
        if (this.unfolded[root.path] && !root.missing) void this.list(root.path);
      }
      // A file opened before the folders were known (a reload, a link) shows in the tree now.
      if (this.active) this.reveal(this.active);
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'The folders could not be read.';
    }
  }

  async list(path: string): Promise<void> {
    try {
      const listing = await api<WorkspaceListing>(`/api/workspace/list?path=${encodeURIComponent(path)}`);
      this.listings[path] = listing;
      delete this.listingErrors[path];
      // Folders opened before, inside this one, are read too.
      for (const entry of listing.entries) {
        const child = `${path}/${entry.name}`;
        if (entry.kind === 'dir' && this.unfolded[child] && !this.listings[child]) void this.list(child);
      }
      const repos = new Set<string>();
      if (listing.repo) repos.add(listing.repo);
      for (const entry of listing.entries) if (entry.repo) repos.add(`${path}/${entry.name}`);
      for (const repo of repos) if (!this.git[repo]) void this.loadGit(repo);
    } catch (err) {
      this.listingErrors[path] = err instanceof Error ? err.message : 'This folder could not be read.';
    }
  }

  toggle(path: string, open = !this.unfolded[path]): void {
    this.unfolded[path] = open;
    store(OPEN_KEY, this.unfolded);
    if (open && !this.listings[path]) void this.list(path);
  }

  /** Unfolds the folders down to a file, so it shows in the tree. */
  reveal(path: string): void {
    const root = this.rootOf(path);
    if (!root) return;
    let at = root.path;
    this.toggle(at, true);
    for (const part of path.slice(root.path.length + 1).split('/').slice(0, -1)) {
      at = `${at}/${part}`;
      this.toggle(at, true);
    }
  }

  /** Reads again every folder that is open, and git's status (files change behind the page's back). */
  async refresh(): Promise<void> {
    await this.loadRoots();
    const open = Object.keys(this.listings).filter((path) => this.unfolded[path] || this.roots.some((root) => root.path === path));
    await Promise.all(open.map((path) => this.list(path)));
    await Promise.all(Object.keys(this.git).map((repo) => this.loadGit(repo)));
  }

  async loadGit(repo: string): Promise<void> {
    try {
      const status = await api<WorkspaceGit | null>(`/api/workspace/git?path=${encodeURIComponent(repo)}`);
      if (status) this.git[status.repo] = status;
    } catch {
      // Without git's answer the tree is simply not coloured.
    }
  }

  /** The repository a path is in, of those known. */
  repoOf(path: string): WorkspaceGit | undefined {
    let best: WorkspaceGit | undefined;
    for (const status of Object.values(this.git)) {
      if ((path === status.repo || path.startsWith(status.repo + '/')) && (!best || status.repo.length > best.repo.length)) best = status;
    }
    return best;
  }

  /** git's word on a file: changed, new, and so on. */
  changeOf(path: string): GitChange | undefined {
    const status = this.repoOf(path);
    if (!status) return undefined;
    const rel = path.slice(status.repo.length + 1);
    return status.changes.find((change) => change.path === rel);
  }

  /** True when something inside a folder is changed or new. */
  holdsChanges(path: string): boolean {
    for (const status of Object.values(this.git)) {
      if (path === status.repo || path.startsWith(status.repo + '/')) {
        const rel = path === status.repo ? '' : path.slice(status.repo.length + 1) + '/';
        if (status.changes.some((change) => change.status !== 'deleted' && change.path.startsWith(rel))) return true;
      } else if (status.repo.startsWith(path + '/') && status.changes.length) {
        return true;
      }
    }
    return false;
  }

  loadDiff(change: GitChange, whole: boolean, path: string, context = 3): Promise<GitDiff> {
    const status = this.repoOf(path);
    if (!status) return Promise.reject(new Error('This file is not in a git repository.'));
    return this.repoDiff(status.repo, change, whole, context);
  }

  repoDiff(repo: string, change: GitChange, whole: boolean, context = 3): Promise<GitDiff> {
    const query = new URLSearchParams({ repo, context: String(context), path: change.path, area: change.area, ...(change.from ? { from: change.from } : {}), ...(whole ? { whole: '1' } : {}) });
    return api<GitDiff>(`/api/workspace/git/diff?${query}`);
  }

  // ---- tabs -------------------------------------------------------------------

  /**
   * Opens a file in a tab and goes to it. A single click (`pin` false) uses
   * the preview tab, which the next such click replaces; a double click, or
   * editing it, keeps the tab.
   */
  open(path: string, options: { pin?: boolean; line?: number; end?: number; find?: string; beside?: string } = {}): void {
    this.openings++;
    const target = editHref(path, options.line);
    if (!this.inScope(path)) {
      app.openEditor(target, options.beside ? 'beside' : 'current', options.beside);
      return;
    }
    const tab = this.tab(path);
    if (!tab) {
      const blank = this.#blank(path, !options.pin);
      const preview = this.tabs.findIndex((other) => other.preview && this.inScope(other.path) && !this.dirty(other));
      const at = this.tabs.findIndex((other) => other.path === this.active);
      if (!options.pin && preview >= 0) this.tabs[preview] = blank;
      else this.tabs.splice(at >= 0 ? at + 1 : this.tabs.length, 0, blank);
    } else if (options.pin) {
      tab.preview = false;
    }
    const opened = this.tab(path)!;
    opened.find = options.find;
    opened.end = options.end;
    if (path === this.current?.path && options.line) opened.line = options.line;
    app.openEditor(target, options.beside ? 'beside' : 'current', options.beside);
  }

  /** The address says which file: it gets a tab (if it has none) and is shown. */
  show(path: string | undefined, line?: number): void {
    if (!path) {
      if (!this.current && this.visibleTabs.length) this.active = this.visibleTabs[0]!.path;
    } else {
      if (!this.tab(path)) {
        const blank = this.#blank(path, true);
        const preview = this.tabs.findIndex((other) => other.preview && this.inScope(other.path) && !this.dirty(other));
        if (preview >= 0) this.tabs[preview] = blank;
        else this.tabs.push(blank);
      }
      // The tab as the list holds it, so changes to it show.
      const tab = this.tab(path)!;
      if (line) tab.line = line;
      this.active = path;
      if (this.recent[0] !== path) {
        this.recent = [path, ...this.recent.filter((other) => other !== path)].slice(0, RECENT_MAX);
        store(RECENT_KEY, this.recent);
      }
    }
    this.#remember();
    const current = this.current;
    if (current && !current.file && !current.loading && !current.error) void this.read(current);
  }

  async read(tab: Tab): Promise<void> {
    tab.loading = true;
    tab.error = '';
    try {
      const file = await api<WorkspaceFile>(`/api/workspace/read?path=${encodeURIComponent(tab.path)}`);
      tab.file = file;
      tab.text = file.text ?? '';
      tab.gone = false;
      tab.conflict = null;
      tab.version++;
    } catch (err) {
      tab.error = err instanceof Error ? err.message : 'This file could not be opened.';
    } finally {
      tab.loading = false;
    }
  }

  /** Closes a tab, saving it first. The one beside it is shown instead. */
  async close(path: string): Promise<void> {
    const tab = this.tab(path);
    if (!tab) return;
    await this.saveNow(path);
    if (this.dirty(tab) && !tab.gone) return;
    const visibleAt = this.visibleTabs.indexOf(tab);
    const at = this.tabs.indexOf(tab);
    this.tabs.splice(at, 1);
    if (this.active === path) {
      const next = this.visibleTabs[visibleAt] ?? this.visibleTabs[visibleAt - 1] ?? null;
      this.active = next?.path ?? null;
      app.openEditor(next ? editHref(next.path) : '#/edit');
    }
    this.#remember();
  }

  pin(path: string): void {
    const tab = this.tab(path);
    if (tab?.preview) {
      tab.preview = false;
      this.#remember();
    }
  }

  // ---- editing and saving -------------------------------------------------------

  /** The editor's text changed: saved a moment after typing stops. */
  edit(path: string, text: string): void {
    const tab = this.tab(path);
    if (!tab || tab.text === text) return;
    tab.text = text;
    if (tab.preview) this.pin(path);
    clearTimeout(this.#saveTimers.get(path));
    this.#saveTimers.set(
      path,
      setTimeout(() => {
        this.#saveTimers.delete(path);
        void this.save(path);
      }, SAVE_AFTER_MS),
    );
  }

  /** Saves at once (Cmd/Ctrl+S, leaving the file, closing it). */
  async saveNow(path: string): Promise<void> {
    clearTimeout(this.#saveTimers.get(path));
    this.#saveTimers.delete(path);
    await this.save(path);
  }

  async saveAll(): Promise<void> {
    await Promise.all(this.tabs.map((tab) => this.saveNow(tab.path)));
  }

  /** Writes the tab's text, unless the file changed on disk since it was read (`force` writes anyway). */
  async save(path: string, force = false): Promise<void> {
    while (this.#saving.get(path)) await this.#saving.get(path);
    const tab = this.tab(path);
    if (!tab?.file || !this.dirty(tab) || tab.gone || (tab.conflict && !force)) return;
    const text = tab.text;
    const file = tab.file;
    tab.saving = true;
    tab.saveError = '';
    const job = (async () => {
      try {
        const res = await fetch('/api/workspace/file', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path, text, base: force ? undefined : file.modified }),
        });
        const body = (await res.json().catch(() => null)) as { modified?: number; size?: number; error?: string; file?: WorkspaceFile } | null;
        if (res.status === 409 && body?.file) {
          tab.conflict = body.file;
          return;
        }
        if (!res.ok || typeof body?.modified !== 'number') throw new ApiError(res.status, body?.error ?? 'This file could not be saved.');
        tab.file = { ...file, text, modified: body.modified, size: body.size ?? file.size };
        tab.conflict = null;
        const repo = this.repoOf(path);
        if (repo) void this.loadGit(repo.repo);
      } catch (err) {
        tab.saveError = err instanceof Error ? err.message : 'This file could not be saved.';
      } finally {
        tab.saving = false;
      }
    })();
    this.#saving.set(path, job);
    await job;
    this.#saving.delete(path);
    // Typed on while it was saving: that goes in the next save.
    if (this.dirty(tab) && !tab.conflict && !tab.saveError && !this.#saveTimers.has(path)) void this.save(path);
  }

  /** Leaving the page: what is not saved yet goes out while the page closes (small files only). */
  saveOnLeave(): void {
    for (const tab of this.tabs) {
      if (!tab.file || !this.dirty(tab) || tab.conflict) continue;
      const body = JSON.stringify({ path: tab.path, text: tab.text, base: tab.file.modified });
      if (body.length > 60_000) continue;
      void fetch('/api/workspace/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive: true });
    }
  }

  /** In a conflict: keep the edits, writing them over what is on disk. */
  async keepMine(path: string): Promise<void> {
    const tab = this.tab(path);
    if (!tab?.conflict) return;
    tab.file = tab.conflict;
    tab.conflict = null;
    await this.save(path, true);
  }

  /** In a conflict, or after a failed save: drop the edits and take what is on disk. */
  useDisk(path: string): void {
    const tab = this.tab(path);
    if (!tab) return;
    clearTimeout(this.#saveTimers.get(path));
    const file = tab.conflict ?? tab.file;
    if (file) {
      tab.file = file;
      tab.text = file.text ?? '';
    }
    tab.conflict = null;
    tab.saveError = '';
    tab.version++;
  }

  // ---- files changed on disk ------------------------------------------------------

  /** Looks every few seconds (while the page is on screen) whether the open files changed on disk. */
  watch(): () => void {
    const look = () => {
      if (document.visibilityState === 'visible') void this.check();
    };
    // A commit can change the editor's baseline without changing a file's mtime.
    const refreshGit = () => {
      if (document.visibilityState !== 'visible' || !this.current) return;
      const repo = this.repoOf(this.current.path);
      if (repo) void this.loadGit(repo.repo);
    };
    // A full status scan can be expensive in large repositories. While the
    // editor stays focused, poll only for files with outstanding changes.
    const gitPoll = setInterval(() => {
      if (this.current && this.changeOf(this.current.path)) refreshGit();
    }, 20_000);
    refreshGit();
    this.#poll = setInterval(look, POLL_MS);
    window.addEventListener('focus', look);
    window.addEventListener('focus', refreshGit);
    return () => {
      clearInterval(gitPoll);
      if (this.#poll) clearInterval(this.#poll);
      window.removeEventListener('focus', look);
      window.removeEventListener('focus', refreshGit);
    };
  }

  async check(): Promise<void> {
    const open = this.tabs.filter((tab) => tab.file && !tab.saving);
    if (!open.length) return;
    let times: Record<string, number | null>;
    try {
      const query = open.map((tab) => `path=${encodeURIComponent(tab.path)}`).join('&');
      times = await api<Record<string, number | null>>(`/api/workspace/stat?${query}`);
    } catch {
      return;
    }
    for (const tab of open) {
      const time = times[tab.path];
      if (time === undefined || tab.saving || !tab.file) continue;
      if (time === null) {
        tab.gone = true;
        continue;
      }
      tab.gone = false;
      if (time === tab.file.modified || (tab.conflict && time === tab.conflict.modified)) continue;
      let fresh: WorkspaceFile;
      try {
        fresh = await api<WorkspaceFile>(`/api/workspace/read?path=${encodeURIComponent(tab.path)}`);
      } catch {
        continue;
      }
      if (this.dirty(tab)) {
        tab.conflict = fresh;
      } else {
        tab.file = fresh;
        tab.text = fresh.text ?? '';
        tab.version++;
        tab.reloadedAt = Date.now();
      }
      const repo = this.repoOf(tab.path);
      if (repo) void this.loadGit(repo.repo);
    }
  }

  // ---- new, rename, delete ------------------------------------------------------------

  async create(parent: string, name: string, kind: 'file' | 'dir'): Promise<boolean> {
    this.error = '';
    const path = `${parent}/${name.trim()}`;
    try {
      await api('/api/workspace/file', { path, kind });
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'That could not be made.';
      return false;
    }
    this.#index.clear();
    this.toggle(parent, true);
    await this.list(parent);
    if (kind === 'file') this.open(path, { pin: true });
    return true;
  }

  async rename(path: string, name: string): Promise<boolean> {
    this.error = '';
    const to = `${parentOf(path)}/${name.trim()}`;
    if (to === path) return true;
    await this.saveAll();
    try {
      await api('/api/workspace/file', { path, to }, 'PATCH');
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'That could not be renamed.';
      return false;
    }
    this.#index.clear();
    // Open tabs (and unfolded folders) inside follow it to its new name.
    const moved = (p: string) => (p === path ? to : p.startsWith(path + '/') ? to + p.slice(path.length) : p);
    for (const tab of this.tabs) tab.path = moved(tab.path);
    if (this.active) this.active = moved(this.active);
    this.recent = this.recent.map(moved);
    store(RECENT_KEY, this.recent);
    for (const key of Object.keys(this.unfolded)) {
      const next = moved(key);
      if (next !== key) {
        this.unfolded[next] = this.unfolded[key]!;
        delete this.unfolded[key];
      }
    }
    store(OPEN_KEY, this.unfolded);
    this.#remember();
    await this.list(parentOf(path));
    if (this.current) app.openEditor(editHref(this.current.path));
    return true;
  }

  async remove(path: string): Promise<boolean> {
    this.error = '';
    try {
      await api(`/api/workspace/file?path=${encodeURIComponent(path)}`, undefined, 'DELETE');
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'That could not be deleted.';
      return false;
    }
    this.#index.clear();
    const gone = (p: string) => p === path || p.startsWith(path + '/');
    for (const tab of this.tabs.filter((tab) => gone(tab.path))) clearTimeout(this.#saveTimers.get(tab.path));
    this.tabs = this.tabs.filter((tab) => !gone(tab.path));
    this.recent = this.recent.filter((other) => !gone(other));
    store(RECENT_KEY, this.recent);
    if (this.active && gone(this.active)) {
      this.active = this.visibleTabs[0]?.path ?? null;
      app.openEditor(this.active ? editHref(this.active) : '#/edit');
    }
    this.#remember();
    await this.list(parentOf(path));
    const repo = this.repoOf(path);
    if (repo) void this.loadGit(repo.repo);
    return true;
  }

  // ---- quick open and search ------------------------------------------------------------

  /** Index only the focused folder when there is one, including for Quick Open. */
  async allFiles(): Promise<string[]> {
    if (!this.rootsLoaded) await this.loadRoots();
    const scope = this.focus;
    const paths = scope ? [scope] : this.roots.filter(root => !root.missing).map(root => root.path);
    const lists = await Promise.all(
      paths.map(async (path) => {
        const cached = this.#index.get(path);
        if (cached && Date.now() - cached.at < INDEX_FRESH_MS) return cached.files;
        try {
          const { files } = await api<{ files: string[] }>(`/api/workspace/files?path=${encodeURIComponent(path)}`);
          const absolute = files.map((file) => `${path}/${file}`);
          this.#index.set(path, { files: absolute, at: Date.now() });
          return absolute;
        } catch {
          return [];
        }
      }),
    );
    return lists.flat().filter(path => this.inScope(path));
  }

  resetSearch(): void {
    this.#searchId++;
    Object.assign(this.search, { done: '', results: [], loading: false, error: '', scope: '' });
  }

  async runSearch(): Promise<void> {
    const request = ++this.#searchId;
    const search = this.search;
    const query = search.query;
    if (!query.trim() || (app.focus !== null && !this.focus)) {
      search.loading = false;
      search.results = [];
      search.done = '';
      return;
    }
    search.loading = true;
    search.error = '';
    // Focused on a folder, only that one; otherwise the folder picked, or every one.
    const scopes = this.focus ? [this.focus] : search.scope ? [search.scope] : this.roots.filter((root) => !root.missing).map((root) => root.path);
    const results: WorkspaceSearch['results'] = [];
    let truncated = false;
    try {
      for (const scope of scopes) {
        const params = new URLSearchParams({ path: scope, q: query, ...(search.caseSensitive ? { case: '1' } : {}), ...(search.regex ? { regex: '1' } : {}) });
        const found = await api<WorkspaceSearch>(`/api/workspace/search?${params}`);
        results.push(...found.results);
        truncated ||= found.truncated;
      }
      // A newer search may have started meanwhile; only the latest shows.
      if (request !== this.#searchId || search.query !== query) return;
      search.results = results;
      search.truncated = truncated;
      search.done = query;
    } catch (err) {
      if (request !== this.#searchId) return;
      search.error = err instanceof Error ? err.message : 'The search did not work.';
    } finally {
      if (request === this.#searchId) search.loading = false;
    }
  }
}

export const workspace = new Workspace();
