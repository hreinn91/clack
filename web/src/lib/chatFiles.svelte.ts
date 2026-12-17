import { workspace } from './workspace.svelte';
import { relativeChatFile } from './editorChats';
import { tick } from 'svelte';
import type { ChatFileList, FilePreview, GitChange, GitStatus } from '../../../shared/protocol';
import { api } from './api';
import type { TextField } from './textField';
import { drafts } from './drafts.svelte';
import { fuzzyMatch } from './fuzzy';
import { app } from './state.svelte';

/** Lines of a file, from the first to the last, counted from 1. */
export type LineRange = { from: number; to: number };

/** Where to go in a file once it is open: some lines, or the lines holding a piece of text (what an edit put in). */
export type FileTarget = { path: string; lines?: LineRange; find?: string };

const IGNORED_KEY = 'clack.filesShowIgnored';

/** "src/app.ts:12" or "src/app.ts:12-20", as both agents read a reference to lines. */
export function reference(path: string, lines?: LineRange | null): string {
  if (!lines) return path;
  return `${path}:${lines.from}${lines.to !== lines.from ? `-${lines.to}` : ''}`;
}

// The Files view of a chat: every file in its folder, one of them open. It
// covers the chat like the changes review does, and the two can be switched
// between. Files with uncommitted changes are marked, and open as their diff
// on request.

class ChatFiles {
  /** The message box of each chat on screen (two, side by side), for putting mentions of files into. */
  composers = new Map<string, TextField>();
  /** The Files view is covering the chat. */
  open = $state(false);
  /** What was typed to find a file. */
  filter = $state('');
  /** The list is tucked away, leaving the file the whole width. */
  listHidden = $state(false);
  list = $state.raw<ChatFileList | null>(null);
  /** The uncommitted changes in the folder's repository, to mark the files that have some. */
  status = $state.raw<GitStatus | null>(null);
  loading = $state(false);
  error = $state('');
  /** The open file, by its path from the chat's folder. */
  selected = $state<string | undefined>();
  /** Goes up with every refresh, so the open file is read again too. */
  version = $state(0);
  /** The chat whose files these are. */
  chat = $state<string | undefined>();
  /** Where to go once the file it names is open; taken by the file view. */
  target = $state.raw<FileTarget | null>(null);
  /** In a git repository: list the files git ignores too. Kept in this browser. */
  showIgnored = $state(readFlag(IGNORED_KEY));
  #request = 0;

  /** Every file listed: the ignored ones too, when they are shown. */
  all = $derived(this.showIgnored && this.list?.ignored?.length ? [...this.list.files, ...this.list.ignored] : (this.list?.files ?? []));
  ignored = $derived(new Set(this.showIgnored ? (this.list?.ignored ?? []) : []));

  /** Changes by path from the chat's folder (a file can have staged and unstaged ones). */
  changed = $derived.by(() => {
    const map = new Map<string, GitChange[]>();
    const prefix = this.list?.repoPrefix;
    if (prefix === undefined || !this.status) return map;
    const start = prefix ? `${prefix}/` : '';
    for (const change of this.status.changes) {
      if (!change.path.startsWith(start) || change.path.endsWith('/')) continue;
      const path = change.path.slice(start.length);
      map.set(path, [...(map.get(path) ?? []), change]);
    }
    // The working tree first: conflicts, then what is not staged or not tracked, then what is staged.
    const rank = { conflict: 0, unstaged: 1, untracked: 2, staged: 3 } as const;
    for (const list of map.values()) list.sort((a, b) => rank[a.area] - rank[b.area]);
    return map;
  });

  /** The files that fit what was typed, best first: letters in order, as in the quick switcher. */
  matches = $derived.by(() => {
    const query = this.filter.trim();
    if (!query || !this.list) return [];
    const found: { path: string; score: number; positions: number[] }[] = [];
    for (const path of this.all) {
      const match = fuzzyMatch(query, path);
      if (match) found.push({ path, ...match });
    }
    return found.sort((a, b) => b.score - a.score).slice(0, 200);
  });

  /** Opens the Files view on a chat on screen (the left one by default), at a file if one is given, and at some lines in it. */
  show(path?: string, at?: { lines?: LineRange; find?: string }, chat = app.sessionId ?? undefined): void {
    if (!chat) return;
    const meta = (app.chatFor(chat) ?? app.left).meta;
    if (path && meta && (!path.endsWith('/') || app.editor)) {
      const file = meta.cwd + '/' + path.replace(/^\.\//, '').replace(/\/$/, '');
      if (!relativeChatFile(file, meta.cwd)) return;
      workspace.view = 'tree';
      if (path.endsWith('/')) {
        if (!workspace.inScope(file)) return;
        workspace.reveal(file);
        workspace.toggle(file, true);
        app.editorSearch = '';
        app.openEditor();
        if (app.sidebarHidden) app.toggleSidebar(false);
      } else {
        app.chatFor(chat)?.closeChanges();
        workspace.open(file, { line: at?.lines?.from, end: at?.lines?.to, find: at?.find, beside: app.route.name === 'session' ? chat : undefined });
      }
      return;
    }
    this.preview(path, at, chat);
  }

  /** Keep the chat's read-only preview available for line links and mentions. */
  preview(path: string | undefined, at: { lines?: LineRange; find?: string } | undefined, chat: string) {
    if (chat !== this.chat) {
      this.list = null;
      this.status = null;
      this.selected = undefined;
      this.chat = chat;
    }
    if (path && !path.endsWith('/')) {
      this.selected = path.replace(/^\.\//, '');
      this.target = at?.lines || at?.find ? { path: this.selected, ...at } : null;
    }
    this.filter = path?.endsWith('/') ? path : '';
    this.listHidden = false;
    app.chatFor(chat)?.closeChanges();
    this.open = true;
    void this.refresh();
  }

  close(): void {
    this.open = false;
    this.filter = '';
    this.#request++;
    this.loading = false;
  }

  /** Reads the list again (and the changes), and with it the open file. */
  async refresh(): Promise<void> {
    const chat = this.chat;
    if (!chat) return;
    const request = ++this.#request;
    this.loading = true;
    this.error = '';
    try {
      const [list, git] = await Promise.all([
        api<ChatFileList>(`/api/sessions/${chat}/files${this.showIgnored ? '?ignored=1' : ''}`),
        app.chatFor(chat)?.meta?.gitChanges
          ? api<{ status: GitStatus | null }>(`/api/sessions/${chat}/git`).catch(() => ({ status: null }))
          : Promise.resolve({ status: null }),
      ]);
      if (request !== this.#request) return;
      this.list = list;
      this.status = git.status;
      this.version++;
    } catch (err) {
      if (request === this.#request) this.error = err instanceof Error ? err.message : String(err);
    } finally {
      if (request === this.#request) this.loading = false;
    }
  }

  setShowIgnored(on: boolean): void {
    this.showIgnored = on;
    try {
      localStorage.setItem(IGNORED_KEY, on ? '1' : '0');
    } catch {
      // Not remembered this time.
    }
    void this.refresh();
  }

  /** A link that opens this file (at these lines) in the Files view, from anywhere Clack is open. */
  link(path: string, lines?: LineRange | null): string {
    const query = new URLSearchParams({ path, ...(lines ? { lines: `${lines.from}-${lines.to}` } : {}) });
    return `${location.origin}${location.pathname}#/s/${this.chat}/files?${query}`;
  }

  /**
   * Puts a reference to the file (and lines) into the chat's message, after
   * what is there, and goes back to the chat with the cursor after it.
   */
  async mention(path: string, lines?: LineRange | null): Promise<void> {
    const chat = this.chat;
    if (!chat) return;
    const ref = `\`${reference(path, lines)}\``;
    this.close();
    await tick();
    const box = this.composers.get(chat);
    const draft = drafts.get(chat);
    const text = box?.value() ?? draft?.text ?? '';
    const insert = (text && !/\s$/.test(text) ? ' ' : '') + ref + ' ';
    if (box) {
      box.select(text.length);
      box.insert(insert);
    } else {
      drafts.set(chat, text + insert, draft?.attached ?? [], draft?.pastes, draft?.editorFile);
    }
  }

  read(path: string): Promise<FilePreview> {
    return api<FilePreview>(`/api/sessions/${this.chat}/files/read?path=${encodeURIComponent(path)}`);
  }

  /** A picture in the folder, as the browser loads it; `modified` makes a changed picture load afresh. */
  imageUrl(path: string, modified: number): string {
    return `/api/sessions/${this.chat}/image?path=${encodeURIComponent(path)}&v=${Math.round(modified)}`;
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export const chatFiles = new ChatFiles();
