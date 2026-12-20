import type {
  ClientMessage,
  DeviceInfo,
  Draft,
  EffortLevel,
  FileListing,
  FilePreview,
  Capabilities,
  ContextDetail,
  GitChange,
  GitDiff,
  BrowseListing,
  FolderInfo,
  FolderRoot,
  Item,
  LogEntry,
  LogKind,
  LogPage,
  Me,
  ModelOption,
  NoteCollection,
  Pairing,
  Provider,
  ProviderModels,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PlanUsage,
  ServerMessage,
  SessionMeta,
  SessionSummary,
  TerminalInfo,
  Upload,
} from '../../../shared/protocol';
import { editorAddress, parseEditorAddress, type EditorLocation } from './editorRoute';
import { api, ApiError } from './api';
import { isOutside, within } from './format';
import { drafts } from './drafts.svelte';
import { artifacts } from './artifacts.svelte';
import { libraries } from './notes.svelte';
import { ChatSession, type Pane } from './chat.svelte';
import * as panes from './panes';
import type { Panes } from './panes';
import { reconcile } from './reconcile';

function readChatVisits(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem('clack.chatVisits') ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

export type Route =
  | { name: 'new'; folder?: string; elsewhere?: boolean }
  /** A chat, and the one beside it when two are shown (a chat id, or 'new' for the folder chooser). */
  | { name: 'session'; id: string; beside?: string; editor?: EditorLocation }
  /** The chat window with no chat in it, once the last one is closed; until another is picked. */
  | { name: 'empty' }
  | { name: 'debug'; tab: 'log' }
  | { name: 'data' }
  | { name: 'devices' }
  | { name: 'theme' }
  | { name: 'help' }
  | { name: 'usage' }
  | { name: 'tools' }
  | { name: 'stats' }
  /** The Artifacts page, on one artifact when one is picked. */
  | { name: 'artifacts'; chatId?: string; id?: string }
  /** A note, by its path; '' for the notes overview. */
  | { name: 'notes'; collection: NoteCollection; path: string }
  /** Edit mode: a file in a folder Clack manages, by its absolute path, with a line to show. */
  | ({ name: 'edit' } & EditorLocation);

/** A link to a file in a chat's folder (see chatFiles.link), waiting for the chat to open. */
export type FileLink = { chat: string; path: string; lines?: { from: number; to: number } };
let linked: FileLink | null = null;

/** The file link the address held, once: the chat opens it, and the address is the chat's own again. */
function takeFileLink(): FileLink | null {
  const link = linked;
  linked = null;
  return link;
}

function parseRoute(): Route {
  const chats = panes.parseChatAddress(location.hash);
  if (location.hash === panes.NO_CHAT) return { name: 'empty' };
  if (chats) return { name: 'session', id: chats.left, ...(chats.right ? { beside: chats.right } : {}) };
  const file = location.hash.match(/^#\/s\/([0-9a-f-]{36})\/files\?(.*)$/i);
  if (file) {
    const query = new URLSearchParams(file[2]);
    const path = query.get('path') ?? '';
    const [from, to] = (query.get('lines') ?? '').split('-').map(Number);
    if (path && !path.split('/').includes('..')) {
      linked = { chat: file[1]!, path, ...(from && from > 0 ? { lines: { from, to: to && to >= from ? to : from } } : {}) };
    }
    history.replaceState(null, '', `${location.pathname}${location.search}#/s/${file[1]}`);
    return { name: 'session', id: file[1]! };
  }
  const editor = parseEditorAddress(location.hash);
  if (editor) return editor.restore
    ? { name: 'session', id: editor.restore, editor } : { name: 'edit', ...editor };
  // Only one debug view so far, so #/debug lands on it too.
  if (/^#\/debug(\/log)?$/.test(location.hash)) return { name: 'debug', tab: 'log' };
  if (location.hash === '#/data') return { name: 'data' };
  if (location.hash === '#/devices') return { name: 'devices' };
  if (location.hash === '#/theme') return { name: 'theme' };
  if (location.hash === '#/help') return { name: 'help' };
  if (location.hash === '#/usage') return { name: 'usage' };
  if (location.hash === '#/tools') return { name: 'tools' };
  if (location.hash === '#/stats') return { name: 'stats' };
  const artifact = location.hash.match(/^#\/artifacts(?:\/([0-9a-f-]{36})\/([a-z0-9-]+))?$/i);
  if (artifact) return artifact[1] ? { name: 'artifacts', chatId: artifact[1].toLowerCase(), id: artifact[2]! } : { name: 'artifacts' };
  const note = location.hash.match(/^#\/(notes|prompts)(?:\/(.*))?$/);
  if (note) {
    const parts = (note[2] ?? '').split('/').map(safeDecode);
    const plain = parts.every((part) => part !== '' && !part.startsWith('.') && !part.includes('\\'));
    return { name: 'notes', collection: note[1] === 'prompts' ? 'prompts' : 'notes', path: note[2] && plain ? parts.join('/') : '' };
  }
  // The new-chat page, opened on picking a folder anywhere on this computer.
  if (location.hash === '#/new-elsewhere') return { name: 'new', elsewhere: true };
  // A folder picked in the sidebar: the new-chat page opens with it filled in.
  // Any name a folder in the tree can have ("MyRepo", "my_project"), but nothing hidden or stepping up.
  const folder = location.hash.match(/^#\/new\/(.+)$/);
  const path = folder ? safeDecode(folder[1]!) : '';
  const parts = path.split('/');
  // An absolute path is a folder in an added outside folder; the server checks it is one.
  const rest = isOutside(path) ? parts.slice(1) : parts;
  const plain = path !== '' && rest.every((part) => part !== '' && part !== '.' && part !== '..' && !part.includes('\\'));
  return plain ? { name: 'new', folder: path } : { name: 'new' };
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return '';
  }
}

/** Entries in one page of the Logs page. */
const LOG_PAGE = 1000;

/**
 * What the Logs page shows: some kinds of entry (every kind when missing), text to look for,
 * and how many days back (the whole log when missing).
 */
export type LogFilter = { kinds?: LogKind[]; search?: string; days?: number };

function logsAddress(filter: LogFilter, since: number | undefined, before?: string): string {
  const query = new URLSearchParams({ limit: String(LOG_PAGE) });
  if (before) query.set('before', before);
  if (filter.kinds) query.set('kinds', filter.kinds.join(','));
  if (filter.search?.trim()) query.set('q', filter.search.trim());
  if (since !== undefined) query.set('since', String(since));
  return `/api/logs?${query}`;
}

/** How narrow and wide the sidebar can be dragged, and where it starts, in pixels. */
export const SIDEBAR = { min: 180, max: 520, initial: 260 };
const SIDEBAR_KEY = 'clack.sidebar';
const TABS_KEY = 'clack.tabs';
/** Addresses the tabs wrote themselves, so Back and Forward show them as they were (see #onRouteChange). */
const TABS_STATE = { clack: 'tabs' } as const;

function savedTabs(): Panes {
  try {
    return panes.restore(JSON.parse(localStorage.getItem(TABS_KEY) ?? 'null'));
  } catch {
    return panes.EMPTY;
  }
}
const VIEW_KEY = 'clack.chatView';
const FOCUS_KEY = 'clack.focus';
const RAIL_KEY = 'clack.railPinned';

/** The folder the sidebar was focused on in this browser, if any. */
function savedFocus(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(FOCUS_KEY) ?? 'null') as unknown;
    return typeof saved === 'string' ? saved : null;
  } catch {
    return null;
  }
}

/**
 * How the agent's turns are shown. Steps: a checklist of the work, with the
 * details folded under each step, and the answer in full. Raw: everything as
 * it happened. Source ("Pure raw"): the same as plain text, the Markdown
 * unformatted and each tool call's whole input and output.
 */
export type ChatView = 'steps' | 'raw' | 'source';

function savedView(): ChatView {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    return saved === 'raw' || saved === 'source' ? saved : 'steps';
  } catch {
    return 'steps';
  }
}

// A layout preference belongs to the screen it was set on, so it stays in the browser.
function savedSidebar(): { width: number; hidden: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? 'null') as { width?: unknown; hidden?: unknown } | null;
    const width = Number(saved?.width);
    if (width >= SIDEBAR.min && width <= SIDEBAR.max) return { width, hidden: saved?.hidden === true };
  } catch {
    // Storage is unavailable or holds something else: start from the defaults.
  }
  return { width: SIDEBAR.initial, hidden: false };
}

class AppState {
  /** null until the first check has come back. */
  authed = $state<boolean | null>(null);
  /** Why signing in did not work, when it was not the form's doing: a sign-in code that was used or expired. */
  loginError = $state('');
  /** The browsers that are signed in, this one included. */
  devices = $state<DeviceInfo[]>([]);
  /** The sign-in code this device is showing, if any. */
  pairing = $state<Pairing | null>(null);
  /** The name of the device that just signed in with that code. */
  pairedName = $state<string | null>(null);
  /** The name the person's own messages are shown under. */
  userName = $state('You');
  /** When the person's own picture was saved, to ask for the new one after a change; undefined with no picture. */
  avatar = $state<number | undefined>();
  /** Typed into the search field: narrows the chats and folders in the sidebar. */
  #search = $state('');
  editorSearch = $state('');
  get search() { return this.editMode ? this.editorSearch : this.#search; }
  set search(value: string) {
    if (this.editMode) this.editorSearch = value;
    else this.#search = value;
  }
  editorSidebar = $state(true);
  editorActive = $state(true);
  get editor() {
    return this.route.name === 'edit' ? this.route : this.route.name === 'session' ? this.route.editor : undefined;
  }
  get editorBeside() { return this.route.name === 'session' && !!this.route.editor; }
  get editorExpanded() { return !!this.editor?.expanded; }
  get editMode() { return this.route.name === 'edit' || (this.editorBeside && this.editorSidebar); }

  // The split editor never occupies a chat tab or subscribes to a second chat.
  openEditor(target = '#/edit', mode: 'current' | 'beside' | 'full' = 'current', chat?: string): void {
    const beside = mode === 'beside' || (mode === 'current' && this.editorBeside && !this.editorExpanded);
    const id = chat ?? this.editor?.restore ?? (beside ? this.chatInUse.id : undefined);
    this.editorSidebar = this.editorActive = true;
    if (mode === 'beside' && !this.editorExpanded) {
      if (artifacts.panelOpen) artifacts.closePanel();
      if (this.route.name !== 'edit') this.editorSearch = '';
      if (this.sidebarHidden) this.toggleSidebar(false);
    }
    location.hash = editorAddress(target, id ?? undefined, !beside);
  }

  toggleEditor(): void {
    if (this.editorBeside) this.#setPanes(this.panes, 'push', false);
    else if (this.route.name === 'session') this.openEditor('#/edit', 'beside', this.chatInUse.id ?? this.route.id);
  }
  /** Whether the page is on screen (not a hidden tab or a locked phone): a reply only counts as read then. */
  visible = $state(document.visibilityState === 'visible');
  /** How much of each provider's plan limits is used, by provider. Empty until the first answer. */
  usages = $state<Partial<Record<Provider, PlanUsage>>>({});
  /** True while the figures are being asked for. */
  usageLoading = $state(false);
  /**
   * Whether the quick switcher (Cmd+K) is showing: true as usual, or to pick a
   * chat for a new tab ('tab', the tabs' +) or for beside the one shown ('beside').
   */
  paletteOpen = $state<boolean | 'tab' | 'beside'>(false);
  /** A question about one chat that is waiting for an answer: its new name, its new folder, or whether to delete it. */
  dialog = $state<{ kind: 'rename' | 'move' | 'delete' | 'archive'; session: SessionSummary } | null>(null);
  /** A folder in the chat tree waiting for its deletion to be confirmed: its name, as the tree has it. */
  deletingFolder = $state<string | null>(null);
  drawerOpen = $state(false);

  /** A switch of a chat on screen to the other agent, waiting to be confirmed. */
  switching = $state<{ chatId: string; provider: Provider; model: string | null; effort: EffortLevel | null } | null>(null);
  /** An added outside folder waiting for its removal from clack to be confirmed. */
  removingRoot = $state<FolderRoot | null>(null);
  /**
   * Focus mode: the one folder the sidebar shows, with what is inside it, and
   * nothing above it or beside it. Named as chats name their folders: from
   * data/sessions ("work/client-a", '' for data/sessions itself), or the
   * whole path of one added from this computer. Null shows every folder.
   * Kept in this browser.
   */
  focus = $state<string | null>(savedFocus());
  /**
   * The rail of sections (Home, Notes…) kept open. By default it folds into a
   * slim strip at the window's edge and comes out when pointed at (on a
   * screen with a mouse). Kept in this browser.
   */
  railPinned = $state(localStorage.getItem(RAIL_KEY) === 'true');
  /** The sidebar's width in pixels, and whether it is tucked away to leave the page more room. */
  sidebarWidth = $state(savedSidebar().width);
  sidebarHidden = $state(savedSidebar().hidden);
  /** Steps or Raw, for every chat; kept in this browser. */
  chatView = $state<ChatView>(savedView());
  sessions = $state<SessionSummary[]>([]);
  folders = $state<FolderInfo[]>([]);
  /** Folders outside data/sessions that were added, each with its own tree. */
  roots = $state<FolderRoot[]>([]);
  /** Each provider's models and whether it can be used. Empty until the server has been asked. */
  providers = $state<ProviderModels[]>([]);
  connected = $state(false);
  /** Open plan browsers refresh on updates and reconnects. */
  plansRevision = $state(0);
  route = $state<Route>(parseRoute());
  /** A link to a file the address held: opened in the Files view once its chat is open. */
  fileLink = $state<FileLink | null>(takeFileLink());

  /**
   * The chats on screen: the one on the left (the only one, unless two are
   * shown side by side) and the one on the right. Each is kept in sync by the
   * snapshots and events the server sends for it.
   */
  left: ChatSession = new ChatSession('left', this);
  right: ChatSession = new ChatSession('right', this);
  /** The chat tabs, and which are on screen (see panes.ts). Kept in this browser. */
  panes = $state<Panes>(savedTabs());
  /** The New chat page was opened for a new tab (from the tabs' +): the chat started there opens in one. */
  newChatInto = $state<'tab' | null>(null);
  /** Something that went wrong outside any one chat (loading the list, a folder that could not be made). */
  error = $state<string | null>(null);

  // The Data page: the data directory as a tree, the file being looked at, and the shells opened in it.
  /** Where the data directory is on the server. */
  dataDir = $state('');
  /** Whether this server lets the UI open terminals. */
  terminalEnabled = $state(false);
  /** Whether chats may work in folders outside data/sessions on this server. */
  outsideFolders = $state(false);
  /** Whether voice input is turned on for this server (CLACK_VOICE_INPUT); see lib/voice. */
  voiceEnabled = $state(false);
  /** The server account's home folder, so paths in it can be shown as ~/…. */
  home = $state('');
  /** Folder listings loaded so far, by path relative to the data directory ('' is the directory itself). */
  tree = $state<Record<string, FileListing>>({});
  /** Which folders are unfolded in the tree. */
  treeOpen = $state<Record<string, boolean>>({ '': true, sessions: true });
  file = $state<FilePreview | null>(null);
  /** The path of a file that is being fetched, so the page can say so. */
  fileLoading = $state<string | null>(null);
  terminals = $state<TerminalInfo[]>([]);
  /** The terminal whose tab is in front. */
  terminalId = $state<string | null>(null);

  // The activity log, filled only while the debug page is open.
  /** The Logs page's entries, oldest first: the pages read so far, then what came in since. */
  logs = $state<LogEntry[]>([]);
  logDir = $state('');
  /** Where to carry on for older entries; null when the log begins at the first one shown. */
  logsBefore = $state<string | null>(null);
  /** The days asked for begin at the first one shown, and the log goes back further (from `logsBefore`). */
  logsOlder = $state(false);
  logsLoading = $state(false);
  #watchingLogs = false;
  #logFilter: LogFilter = {};
  /** The time `days` counts back to, fixed when the filter is loaded so every page ends at the same place. */
  #logSince: number | undefined;
  /** Counts the pages asked for, so an answer to an older question (filters changed since) is dropped. */
  #logAsk = 0;

  #ws: WebSocket | null = null;
  #retryMs = 500;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #listTimer: ReturnType<typeof setTimeout> | undefined;

  editorChatId = $state<string | null>(null);
  sessionsLoaded = $state(false);
  // A just-opened chat with no messages or saved draft is still absent from the sidebar list.
  emptyChat = $state.raw<SessionSummary>();
  recentChats = $state.raw<string[]>(readChatVisits());

  setEditorChat(id: string | null) {
    if (this.route.name !== 'edit' || this.editorChatId === id) return;
    this.editorChatId = id;
    this.left.show(id);
  }

  // ---- the chat on the left, as pages outside the chats see it ---------------------
  // (A chat's own components read the chat of their pane instead: see chatContext.)

  get sessionId(): string | null {
    return this.left.id;
  }

  get meta(): SessionMeta | null {
    return this.left.meta;
  }

  get items(): Item[] {
    return this.left.items;
  }

  get drafts(): Draft[] {
    return this.left.drafts;
  }

  get pending(): PermissionRequest[] {
    return this.left.pending;
  }

  get opening(): boolean {
    return this.left.opening;
  }

  get running(): boolean {
    return this.left.running;
  }

  get currentChat(): SessionSummary | undefined {
    return this.left.currentChat;
  }

  /** The chat on screen with this id, on either side. */
  chatFor(id: string | null | undefined): ChatSession | undefined {
    if (!id) return undefined;
    return this.left.id === id ? this.left : this.right.id === id ? this.right : undefined;
  }

  /** The pane clicks and shortcuts go to: the one last clicked or typed in. */
  get paneInUse(): Pane {
    return this.route.name === 'session' ? panes.paneInUse(this.panes) : 'left';
  }

  get chatInUse(): ChatSession {
    return this.paneInUse === 'right' ? this.right : this.left;
  }

  /** Every model of every provider that can be used, Claude's first. */
  get models(): ModelOption[] {
    return this.providers.flatMap((p) => (p.available ? p.models : []));
  }

  get provider(): Provider {
    return this.left.provider;
  }

  get usage(): PlanUsage | null {
    return this.left.usage;
  }

  get modelName(): string {
    return this.left.modelName;
  }

  get persona() {
    return this.left.persona;
  }

  /** Sets the sidebar's width, kept within its limits. Resizing a hidden sidebar brings it back. */
  resizeSidebar(width: number): void {
    this.sidebarWidth = Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, width)));
    this.sidebarHidden = false;
    this.#saveSidebar();
  }

  toggleSidebar(hidden = !this.sidebarHidden): void {
    this.sidebarHidden = hidden;
    this.#saveSidebar();
  }

  setRailPinned(pinned: boolean): void {
    this.railPinned = pinned;
    try {
      localStorage.setItem(RAIL_KEY, String(pinned));
    } catch {
      // Not remembered this time; the rail still changes.
    }
  }

  /** Focuses the sidebar on a folder, or (null) shows every folder again. */
  setFocus(folder: string | null): void {
    this.focus = folder;
    try {
      if (folder === null) localStorage.removeItem(FOCUS_KEY);
      else localStorage.setItem(FOCUS_KEY, JSON.stringify(folder));
    } catch {
      // Not remembered this time; the sidebar still changes.
    }
  }

  setChatView(view: ChatView): void {
    this.chatView = view;
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // Not remembered this time; the view still changes.
    }
  }

  #saveSidebar(): void {
    try {
      localStorage.setItem(SIDEBAR_KEY, JSON.stringify({ width: this.sidebarWidth, hidden: this.sidebarHidden }));
    } catch {
      // Not remembered this time; the layout still changes.
    }
  }

  async init(): Promise<void> {
    window.addEventListener('storage', event => {
      if (event.key === 'clack.chatVisits') this.recentChats = readChatVisits();
    });
    window.addEventListener('hashchange', () => this.#onRouteChange());
    window.addEventListener('online', () => this.#wake());
    // A phone drops the socket while its screen is off: reconnect as soon as it is back.
    document.addEventListener('visibilitychange', () => {
      this.visible = document.visibilityState === 'visible';
      if (document.visibilityState !== 'visible') return;
      this.#wake();
      // Folders can be deleted or made outside clack (a terminal, the file manager): look again on coming back.
      if (this.authed) {
        void this.loadSessions();
        void this.loadFolders();
      }
    });
    // Opened from a sign-in QR code. The code comes out of the address straight
    // away, so it is not left in the address bar or offered for sharing.
    const code = location.hash.match(/^#pair=([\w-]{20,100})$/)?.[1];
    if (code) {
      history.replaceState(null, '', location.pathname + location.search);
      this.route = parseRoute();
      await this.#redeem(code);
    }
    this.#startPanes();
    await this.#checkAuth();
  }

  async #redeem(code: string): Promise<void> {
    try {
      // A device that is signed in already keeps its own sign-in, and the code stays unused.
      if ((await api<Me>('/api/me')).authed) return;
      await api('/api/pair/redeem', { code });
    } catch (err) {
      this.loginError = err instanceof Error ? err.message : String(err);
    }
  }

  async login(token: string): Promise<void> {
    await api('/api/login', { token });
    this.loginError = '';
    await this.#checkAuth();
  }

  /**
   * Makes a picture the person's own: the middle square of it, shrunk to
   * 256 pixels, so any photo will do. Throws, so the menu can say what went wrong.
   */
  async setAvatar(file: File): Promise<void> {
    if (!file.type.startsWith('image/')) throw new Error('That is not a picture.');
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error('That picture could not be opened.');
    }
    const SIZE = 256;
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
    bitmap.close();
    // WebP where the browser can make it; others hand back a PNG instead.
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.9));
    if (!blob) throw new Error('That picture could not be prepared.');
    const res = await fetch('/api/me/avatar', { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: blob });
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'The picture could not be saved.');
    this.avatar = ((await res.json()) as { avatar: number }).avatar;
  }

  /** Goes back to initials. Throws, so the menu can say what went wrong. */
  async clearAvatar(): Promise<void> {
    await api('/api/me/avatar', undefined, 'DELETE');
    this.avatar = undefined;
  }

  async logout(): Promise<void> {
    await api('/api/logout', {});
    this.#signedOut();
  }

  #signedOut(): void {
    this.emptyChat = undefined;
    this.authed = false;
    this.devices = [];
    this.pairing = null;
    this.pairedName = null;
    this.#ws?.close();
  }

  // ---- devices ---------------------------------------------------------------------

  async loadDevices(): Promise<void> {
    try {
      this.devices = await api<DeviceInfo[]>('/api/devices');
    } catch (err) {
      this.#fail(err);
    }
  }

  async renameDevice(id: string, name: string): Promise<void> {
    await api(`/api/devices/${encodeURIComponent(id)}`, { name }, 'PATCH');
    await this.loadDevices();
  }

  /** Signs a device out. Signing out this one goes back to the sign-in form. */
  async signOutDevice(id: string): Promise<void> {
    const current = this.devices.find((d) => d.id === id)?.current;
    await api(`/api/devices/${encodeURIComponent(id)}`, undefined, 'DELETE');
    if (current) this.#signedOut();
    else await this.loadDevices();
  }

  /** Makes a new one-time sign-in code to show as a QR code. It replaces any code this device showed before. */
  async newPairing(): Promise<void> {
    this.pairedName = null;
    try {
      this.pairing = await api<Pairing>('/api/pair', {});
    } catch (err) {
      this.#fail(err);
    }
  }

  closePairing(): void {
    // Put away before anyone used it: it stops working now rather than when it would have run out.
    if (this.pairing) void api('/api/pair', undefined, 'DELETE').catch(() => {});
    this.pairing = null;
    this.pairedName = null;
  }

  async loadSessions(): Promise<void> {
    try {
      // Chats that did not change keep their rows; a list that did not change at all is left as it is.
      const sessions = reconcile(this.sessions, await api<SessionSummary[]>('/api/sessions'), (chat) => chat.sessionId);
      if (sessions !== this.sessions) this.sessions = sessions;
      this.sessionsLoaded = true;
      // Deleted chats (here or elsewhere) lose their tabs; the ones on screen close when they are deleted.
      const known = new Set(this.sessions.map((chat) => chat.sessionId));
      if (this.emptyChat) known.add(this.emptyChat.sessionId);
      const pruned = panes.prune(this.panes, known);
      if (pruned !== this.panes) this.#setPanes(pruned, 'none');
      if (this.emptyChat && this.sessions.some(chat => chat.sessionId === this.emptyChat?.sessionId)) this.emptyChat = undefined;
    } catch (err) {
      this.#fail(err);
    }
  }

  async loadFolders(): Promise<void> {
    try {
      const [folders, roots] = await Promise.all([api<FolderInfo[]>('/api/folders'), api<FolderRoot[]>('/api/roots')]);
      const shownFolders = reconcile(this.folders, folders, (folder) => folder.name);
      const shownRoots = reconcile(this.roots, roots, (root) => root.path);
      if (shownFolders !== this.folders) this.folders = shownFolders;
      if (shownRoots !== this.roots) this.roots = shownRoots;
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Reads how much of the plan's limits is used. `fresh` asks Claude Code again instead of taking the server's last answer. */
  async loadUsage(fresh = false): Promise<void> {
    this.usageLoading = true;
    try {
      const all = await api<PlanUsage[]>(`/api/usage${fresh ? '?fresh=1' : ''}`);
      for (const usage of all) this.usages[usage.provider] = usage;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) this.authed = false;
    } finally {
      this.usageLoading = false;
    }
  }

  /** Each agent's models and sign-in. `fresh` looks at the sign-ins again, after signing in on the server. */
  async loadModels(fresh = false): Promise<void> {
    if (this.providers.length && !fresh) return;
    try {
      this.providers = await api<ProviderModels[]>(`/api/models${fresh ? '?fresh=1' : ''}`);
    } catch (err) {
      // The chat works without the list; the pickers just stay hidden.
      if (err instanceof ApiError && err.status === 401) this.authed = false;
    }
  }

  // ---- changes to an existing chat. These throw, so whoever asked can say what went wrong. ----

  async renameChat(id: string, title: string): Promise<void> {
    await api(`/api/sessions/${id}`, { title }, 'PATCH');
    await this.loadSessions();
  }

  /** Makes a chat work in another folder under data/sessions, creating it if the name is new. */
  async moveChat(id: string, folder: string): Promise<void> {
    await api(`/api/sessions/${id}`, { folder }, 'PATCH');
    await Promise.all([this.loadSessions(), this.loadFolders()]);
  }

  /** What Claude Code can use in a folder ('' for everywhere). Throws, so the page can say what went wrong. */
  async loadCapabilities(folder: string, fresh = false, provider: Provider = 'claude'): Promise<Capabilities> {
    const query = new URLSearchParams({ provider, ...(folder ? { folder } : {}), ...(fresh ? { fresh: '1' } : {}) }).toString();
    return api<Capabilities>(`/api/capabilities${query ? `?${query}` : ''}`);
  }

  // The left chat's git summary, for pages outside the chat (each chat's header uses its own).
  refreshChanges(): Promise<void> {
    return this.left.refreshChanges();
  }

  openChanges(file?: GitChange): void {
    this.left.openChanges(file);
  }

  closeChanges(): void {
    this.left.closeChanges();
  }

  /** One changed file's diff. Throws, so the diff view can say what went wrong. */
  async loadGitDiff(sessionId: string, change: GitChange, whole: boolean, context = 3): Promise<GitDiff> {
    const query = new URLSearchParams({
      path: change.path,
      context: String(context),
      area: change.area,
      ...(change.from ? { from: change.from } : {}),
      ...(whole ? { whole: '1' } : {}),
    });
    return api<GitDiff>(`/api/sessions/${sessionId}/git/diff?${query}`);
  }

  /** Stops one of a chat's background tasks. Throws, so the list can say what went wrong. */
  async stopTask(sessionId: string, taskId: string): Promise<void> {
    await api(`/api/sessions/${sessionId}/tasks/${encodeURIComponent(taskId)}/stop`, {});
  }

  /** What fills a chat's context window. Throws, so the panel can say what went wrong. */
  async loadContext(id: string): Promise<ContextDetail> {
    return api<ContextDetail>(`/api/sessions/${id}/context`);
  }

  /** Where a chat's agent compacts its conversation on its own, in tokens, for that chat only; null leaves it to the agent. */
  async setCompactLimit(id: string, limit: number | null): Promise<void> {
    await api(`/api/sessions/${id}`, { compactLimit: limit }, 'PATCH');
  }

  /** Creates a chat's deleted folder again, empty, so the chat can carry on. */
  async restoreFolder(id: string): Promise<void> {
    try {
      await api(`/api/sessions/${id}`, { restoreFolder: true }, 'PATCH');
      await Promise.all([this.loadSessions(), this.loadFolders()]);
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Creates an empty folder under data/sessions and returns its path from there. Throws, so the form can say what went wrong. */
  async createFolder(path: string): Promise<string> {
    const { name } = await api<{ name: string }>('/api/folders', { path });
    await this.loadFolders();
    return name;
  }

  /** Folders on the server computer, for the picker. Throws, so the picker can say what went wrong. */
  async browse(path?: string): Promise<BrowseListing> {
    return api<BrowseListing>(`/api/browse${path ? `?path=${encodeURIComponent(path)}` : ''}`);
  }

  createBrowsedFolder(parent: string, name: string): Promise<BrowseListing> {
    return api<BrowseListing>('/api/browse/folders', { parent, name });
  }

  /** Adds a folder outside data/sessions and returns its real path, where a chat can start. Throws, so the picker can say what went wrong. */
  async addRoot(path: string): Promise<string> {
    const { path: real } = await api<{ path: string }>('/api/roots', { path });
    await this.loadFolders();
    return real;
  }

  /** Takes an added folder off the list; its files stay. Throws, so the dialog can say what went wrong. */
  async removeRoot(path: string): Promise<void> {
    await api('/api/roots', { path }, 'DELETE');
    if (this.route.name === 'new' && this.route.folder && within(this.route.folder, path)) location.hash = '#/new';
    // The open chat worked in it: it is no longer one clack has.
    if (this.sessionId && this.meta && within(this.meta.folder, path)) location.hash = '#/new';
    await Promise.all([this.loadSessions(), this.loadFolders()]);
  }

  /** Deletes a chat folder and everything in it. Throws, so the dialog can say what went wrong. */
  async deleteFolder(path: string): Promise<void> {
    await api('/api/folders', { path }, 'DELETE');
    // A new-chat page offering that folder would offer one that is gone.
    if (this.route.name === 'new' && this.route.folder && within(this.route.folder, path)) location.hash = '#/new';
    await Promise.all([this.loadSessions(), this.loadFolders()]);
  }

  /**
   * The folders worth offering in a list: the top-level ones and any that
   * hold chats. Deeper folders inside projects can still be typed or picked
   * in the sidebar's tree.
   */
  get pickableFolders(): FolderInfo[] {
    const used = new Set(this.sessions.map((chat) => chat.folder));
    const roots = new Set(this.roots.map((root) => root.path));
    return this.folders
      .filter((folder) => (!isOutside(folder.name) && !folder.name.includes('/')) || roots.has(folder.name) || used.has(folder.name))
      .sort((a, b) => b.modified - a.modified);
  }

  /** Archives a chat, or takes it out; `withChildren` does the same to the chats it started. */
  async archiveChat(id: string, archived: boolean, withChildren = false): Promise<void> {
    try {
      const ids = [id, ...(withChildren ? this.childrenOf(id).filter((chat) => chat.archived !== archived).map((chat) => chat.sessionId) : [])];
      for (const chat of ids) await api(`/api/sessions/${chat}`, { archived }, 'PATCH');
      await this.loadSessions();
    } catch (err) {
      this.#fail(err);
    }
  }

  /** The chats a chat started (its sub sessions), as the sidebar lists them. */
  childrenOf(id: string): SessionSummary[] {
    return this.sessions.filter((chat) => chat.parent === id);
  }

  /** Archive from a menu: a chat that started chats asks what to do with them first. */
  askArchive(chat: SessionSummary): void {
    if (this.childrenOf(chat.sessionId).some((child) => !child.archived)) this.dialog = { kind: 'archive', session: chat };
    else void this.archiveChat(chat.sessionId, true);
  }

  /**
   * Deletes a chat; its artifacts are kept (for the Artifacts page) unless
   * `withArtifacts`. `withChildren` deletes the chats it started too (their
   * artifacts kept or not the same way); otherwise they stay, as chats of their own.
   */
  async deleteChat(id: string, withArtifacts = false, withChildren = false): Promise<void> {
    const query = withArtifacts ? '?artifacts=delete' : '';
    if (withChildren) {
      for (const child of this.childrenOf(id)) {
        await api(`/api/sessions/${child.sessionId}${query}`, undefined, 'DELETE');
        if (this.sessionId === child.sessionId) location.hash = '#/new';
      }
    }
    // A sub session on screen gives way to the chat that started it; any other to its neighbouring tab.
    const parent = this.sessions.find((chat) => chat.sessionId === id)?.parent;
    await api(`/api/sessions/${id}${query}`, undefined, 'DELETE');
    // Leave before the list refreshes, so the page never shows a chat that is gone.
    const shown = this.route.name === 'session' && this.chatFor(id);
    if (shown) {
      let next = panes.closeTab(this.panes, id);
      if (parent && shown.pane === 'left' && !next.ids.includes(parent)) next = panes.show(panes.use(next, 'left'), parent);
      this.#setPanes(next, 'replace');
    } else if (this.sessionId === id) location.hash = parent ? `#/s/${parent}` : '#/new';
    else if (this.panes.ids.includes(id)) this.#setPanes(panes.closeTab(this.panes, id), 'none');
    await this.loadSessions();
  }

  /** A copy of a chat with its whole conversation, to take another way. Opens it. */
  async forkChat(id: string): Promise<void> {
    try {
      const { sessionId } = await api<{ sessionId: string }>(`/api/sessions/${id}/fork`, {});
      await this.loadSessions();
      location.hash = `#/s/${sessionId}`;
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Stops a chat's sub sessions: the ones given, or all of them. */
  async stopChildren(id: string, chats?: string[]): Promise<void> {
    try {
      await api(`/api/sessions/${id}/children/stop`, { chats: chats ?? [] });
      await this.loadSessions();
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Passes the sub sessions' reports, held near the plan's limit, on to the chat's agent now. */
  async sendReports(id: string): Promise<void> {
    try {
      await api(`/api/sessions/${id}/children/reports`, {});
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Starts a chat in a folder under data/sessions, creating the folder if the
   * name is new. It shows in the pane in use, or in a new tab, or beside.
   */
  async newSession(folder: string, into?: 'tab' | 'beside'): Promise<void> {
    try {
      const { sessionId } = await api<{ sessionId: string }>('/api/sessions', { folder });
      if (into === 'beside') this.openBeside(sessionId);
      else if (into === 'tab') this.openTab(sessionId, false);
      else location.hash = `#/s/${sessionId}`;
      void this.loadFolders();
    } catch (err) {
      this.#fail(err);
    }
  }

  // ---- the data directory ---------------------------------------------------------

  async loadDir(path: string): Promise<void> {
    try {
      this.tree[path] = await api<FileListing>(`/api/files?path=${encodeURIComponent(path)}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // The folder was removed since the tree last looked.
        delete this.tree[path];
        delete this.treeOpen[path];
      } else {
        this.#fail(err);
      }
    }
  }

  toggleDir(path: string): void {
    this.treeOpen[path] = !this.treeOpen[path];
    if (this.treeOpen[path]) void this.loadDir(path);
  }

  /** Reads every unfolded folder again, and the open file with them. */
  async refreshData(): Promise<void> {
    const open = Object.keys(this.treeOpen).filter((path) => this.treeOpen[path]);
    await Promise.all(open.map((path) => this.loadDir(path)));
    if (this.file) await this.openFile(this.file.path);
  }

  async openFile(path: string): Promise<void> {
    this.fileLoading = path;
    try {
      const preview = await api<FilePreview>(`/api/files/preview?path=${encodeURIComponent(path)}`);
      // A slow answer must not replace a file picked after it.
      if (this.fileLoading === path) this.file = preview;
    } catch (err) {
      if (this.file?.path === path) this.file = null;
      this.#fail(err);
    } finally {
      if (this.fileLoading === path) this.fileLoading = null;
    }
  }

  closeFile(): void {
    this.file = null;
    this.fileLoading = null;
  }

  async loadTerminals(): Promise<void> {
    if (!this.terminalEnabled) return;
    try {
      this.terminals = await api<TerminalInfo[]>('/api/terminals');
      if (!this.terminals.some((t) => t.id === this.terminalId)) this.terminalId = this.terminals.at(-1)?.id ?? null;
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Starts a shell in a folder of the data directory and brings its tab to the front. */
  async newTerminal(path = ''): Promise<void> {
    try {
      const terminal = await api<TerminalInfo>('/api/terminals', { path });
      if (!this.terminals.some((t) => t.id === terminal.id)) this.terminals.push(terminal);
      this.terminalId = terminal.id;
      if (this.route.name !== 'data') location.hash = '#/data';
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Ends a shell, and with it whatever was running there. */
  async closeTerminal(id: string): Promise<void> {
    try {
      await api(`/api/terminals/${id}`, undefined, 'DELETE');
    } catch (err) {
      this.#fail(err);
    }
  }

  /** While `on`, new log entries come in as they are written (the Logs page loads the pages itself). */
  watchLogs(on: boolean): void {
    this.#watchingLogs = on;
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify({ t: 'logs', on } satisfies ClientMessage));
  }

  /** The newest page of the log that matches `filter`, in place of what was shown. */
  async loadLogs(filter: LogFilter): Promise<void> {
    this.#logFilter = filter;
    this.#logSince = filter.days ? Date.now() - filter.days * 24 * 60 * 60 * 1000 : undefined;
    const ask = ++this.#logAsk;
    if (filter.kinds && !filter.kinds.length) {
      this.logs = [];
      this.logsBefore = null;
      this.logsOlder = false;
      return;
    }
    this.logsLoading = true;
    try {
      const page = await api<LogPage>(logsAddress(filter, this.#logSince));
      if (ask !== this.#logAsk) return;
      this.logDir = page.dir;
      this.logs = page.entries;
      this.logsBefore = page.before;
      this.logsOlder = page.older;
    } catch (err) {
      if (ask === this.#logAsk) this.#fail(err);
    } finally {
      if (ask === this.#logAsk) this.logsLoading = false;
    }
  }

  /**
   * Takes `filter` in place of the one loaded when it only goes further back: what is shown
   * stays, and the pages before it now carry on past where the shorter time began. False when
   * it is not that, and the log has to be loaded again.
   */
  widenLogs(filter: LogFilter): boolean {
    const now = this.#logFilter;
    const further = !!now.days && (!filter.days || filter.days > now.days);
    const same = filter.search === now.search && filter.kinds?.join() === now.kinds?.join();
    if (!further || !same || this.logsLoading) return false;
    this.#logFilter = filter;
    this.#logSince = filter.days ? Date.now() - filter.days * 24 * 60 * 60 * 1000 : undefined;
    // A page that stopped at the old time may have entries the new one takes in: they come next.
    this.logsOlder = false;
    return true;
  }

  /** The page before the oldest shown, put in front. */
  async loadEarlierLogs(): Promise<void> {
    const before = this.logsBefore;
    if (!before || this.logsOlder || this.logsLoading) return;
    const ask = ++this.#logAsk;
    this.logsLoading = true;
    try {
      const page = await api<LogPage>(logsAddress(this.#logFilter, this.#logSince, before));
      if (ask !== this.#logAsk) return;
      this.logs = [...page.entries, ...this.logs];
      this.logsBefore = page.before;
      this.logsOlder = page.older;
    } catch (err) {
      if (ask === this.#logAsk) this.#fail(err);
    } finally {
      if (ask === this.#logAsk) this.logsLoading = false;
    }
  }

  /** A chat is on screen: its finished reply leaves the Active list. */
  seen(sessionId: string): void {
    this.transmit({ t: 'seen', sessionId });
  }

  configure(model: string | null, effort: EffortLevel | null, provider: Provider = this.provider): void {
    this.left.configure(model, effort, provider);
  }

  uploadDataPath(path: string): string | undefined {
    const prefix = `${this.dataDir}/uploads/`;
    if (this.dataDir && path.startsWith(prefix)) return path.slice(this.dataDir.length + 1);
  }

  attachmentImage(path: string): string {
    return this.left.attachmentImage(path);
  }

  upload(file: File, id = this.sessionId): Promise<Upload | null> {
    return (this.chatFor(id) ?? this.left).upload(file, id);
  }

  prompt(text: string): boolean {
    return this.left.prompt(text);
  }

  interrupt(): void {
    this.left.interrupt();
  }

  decide(id: string, decision: PermissionDecision, answers?: Record<string, string>): void {
    this.left.decide(id, decision, answers);
  }

  setMode(mode: PermissionMode): void {
    this.left.setMode(mode);
  }

  // ---- what each chat on screen needs from the page (see ChatHost) ---------------------

  /** Sends on the page's connection; false while it is down. */
  transmit(message: ClientMessage): boolean {
    if (this.#ws?.readyState !== WebSocket.OPEN) return false;
    this.#ws.send(JSON.stringify(message));
    return true;
  }

  unauthorized(): void {
    this.authed = false;
  }

  /** A chat's snapshot came: it is remembered as visited, and a new one is kept listed while it is empty. */
  opened(chat: ChatSession, items: number): void {
    const id = chat.id;
    if (!id) return;
    if (this.recentChats[0] !== id) {
      this.recentChats = [id, ...this.recentChats.filter((other) => other !== id)].slice(0, 250);
      try {
        localStorage.setItem('clack.chatVisits', JSON.stringify(this.recentChats));
      } catch {
        // Private browsing.
      }
    }
    const meta = chat.meta;
    if (!items && meta && !meta.parent && !meta.folderMissing && !this.sessions.some((listed) => listed.sessionId === id)) {
      this.emptyChat = chat.currentChat;
    }
  }

  // ---- chat tabs, and two chats side by side (see panes.ts) -------------------------------

  /** Shows a chat in the pane in use: what a click on it, or a link to it, does. */
  showChat(id: string): void {
    this.editorActive = false;
    this.#setPanes(panes.show(this.panes, id), 'push');
  }

  /** A preview tab stays until it is closed: double-clicked, or written in. */
  keepTab(id: string): void {
    const next = panes.keep(this.panes, id);
    if (next !== this.panes) this.#setPanes(next, 'none');
  }

  /** ⌘-click or a middle click: a new tab, in the background unless `background` is false. */
  openTab(id: string, background = true): void {
    // In the background from another page (Notes, say): the tab is kept, and the page stays.
    // With no chat open, it is shown, as in an empty pane.
    const write = !background || this.route.name === 'empty' ? 'push' : this.route.name === 'session' ? 'replace' : 'none';
    this.#setPanes(panes.openTab(this.panes, id, background), write);
  }

  /** ⌥-click: the chat on the right, beside the one on the left. 'new' shows the folder chooser there. */
  openBeside(id: string): void {
    this.#setPanes(panes.openBeside(this.panes, id), 'push');
  }

  closeTab(id: string): void {
    this.#setPanes(panes.closeTab(this.panes, id), 'push');
  }

  /** ⌃W (Alt+W), or × in a chat's header: the chat tab in use closes; the folder chooser on the right just goes. */
  closeTabInUse(): void {
    const id = this.panes[panes.paneInUse(this.panes)];
    if (!id) return;
    if (id === panes.NEW_CHAT) this.closeSplit();
    else this.closeTab(id);
  }

  /** Back to one chat; the one on the right stays a tab. */
  closeSplit(): void {
    this.#setPanes(panes.closeSplit(this.panes), 'push');
  }

  swapPanes(): void {
    this.#setPanes(panes.swap(this.panes), 'replace');
  }

  /** The pane clicked or typed in becomes the one clicks and shortcuts go to. */
  usePane(pane: Pane): void {
    const next = panes.use(this.panes, pane);
    if (next !== this.panes) this.#setPanes(next, 'none');
  }

  /**
   * New tabs, and what is on screen. `push` and `replace` write the address
   * (marked as the tabs' own, see #onRouteChange); `none` leaves it.
   */
  #setPanes(next: Panes, write: 'push' | 'replace' | 'none', retainEditor = true): void {
    this.panes = next;
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(next));
    } catch {
      // Not remembered this time; the tabs still change.
    }
    if (write !== 'none') {
      const hash = retainEditor && this.editorBeside && next.left && !next.right
        ? editorAddress(this.editor!.target, next.left, this.editorExpanded && this.editorActive) : panes.address(next);
      if (hash !== location.hash || history.state?.clack !== TABS_STATE.clack) {
        history[write === 'push' && hash !== location.hash ? 'pushState' : 'replaceState'](TABS_STATE, '', `${location.pathname}${location.search}${hash}`);
      }
      this.route = parseRoute();
    }
    this.#syncPanes();
  }

  /** The chats on screen follow the page: the tabs' left and right on a chat's page, the Edit-mode chat in Edit mode. */
  #syncPanes(): void {
    if (this.route.name === 'session') {
      // Close the right subscription before opening that chat on the left.
      if (this.right.id && this.right.id === this.panes.left && !this.panes.right) this.right.show(null);
      this.left.show(this.panes.left);
      this.right.show(this.panes.right && this.panes.right !== panes.NEW_CHAT ? this.panes.right : null);
    } else {
      this.right.show(null);
      this.left.show(this.route.name === 'edit' ? this.editorChatId : null);
    }
  }

  // ---- connection -------------------------------------------------------------

  async #checkAuth(): Promise<void> {
    try {
      const me = await api<Me>('/api/me');
      this.authed = me.authed;
      if (me.authed) this.loginError = '';
      if (me.name) this.userName = me.name;
      this.dataDir = me.dataDir ?? '';
      this.terminalEnabled = me.terminal === true;
      this.outsideFolders = me.outsideFolders === true;
      this.voiceEnabled = me.voice === true;
      this.home = me.home ?? '';
      this.avatar = me.avatar;
      if (me.authed) {
        this.#connect();
        void this.loadSessions();
        void this.loadFolders();
        void this.loadModels();
        void this.loadUsage();
      }
    } catch {
      // The server is unreachable: keep trying rather than showing a login form that cannot work.
      setTimeout(() => void this.#checkAuth(), 2000);
    }
  }

  #connect(): void {
    if (this.#ws && this.#ws.readyState <= WebSocket.OPEN) return;
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${location.host}/ws`);
    this.#ws = ws;

    ws.onopen = () => {
      this.connected = true;
      this.plansRevision++;
      this.#retryMs = 500;
      // The server keeps the transcript, so (re)opening always yields a full, current snapshot.
      this.left.reopen();
      this.right.reopen();
      // Entries written while the connection was down are picked up by loading again.
      if (this.#watchingLogs) {
        this.watchLogs(true);
        void this.loadLogs(this.#logFilter);
      }
      void this.loadSessions();
      // Notes may have changed in another browser while this one was away.
      for (const library of Object.values(libraries)) if (library.loaded) void library.load();
      // So may the unsent messages; and any typed here while the server was away go out now.
      void drafts.resync();
      void artifacts.load();
    };
    ws.onmessage = (event) => this.#onMessage(JSON.parse(event.data));
    ws.onclose = (event) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.connected = false;
      // This device was signed out from another one.
      if (event.code === 4401) this.#signedOut();
      else if (this.authed) this.#scheduleReconnect();
    };
  }

  #scheduleReconnect(): void {
    clearTimeout(this.#retryTimer);
    this.#retryTimer = setTimeout(async () => {
      try {
        const me = await api<Me>('/api/me');
        if (!me.authed) {
          this.authed = false;
          return;
        }
      } catch {
        // Unreachable for now; the failed socket below schedules the next attempt.
      }
      this.#connect();
    }, this.#retryMs);
    this.#retryMs = Math.min(this.#retryMs * 2, 5000);
  }

  #wake(): void {
    // Back after a while: the limits may have moved, or started over, in the meantime.
    const stale = Object.values(this.usages).some((usage) => usage && Date.now() - usage.fetchedAt > 5 * 60_000);
    if (this.authed && stale) void this.loadUsage();
    if (!this.authed || this.#ws) return;
    clearTimeout(this.#retryTimer);
    this.#retryMs = 500;
    this.#connect();
  }

  #fail(err: unknown): void {
    if (err instanceof ApiError && err.status === 401) this.authed = false;
    else this.error = err instanceof Error ? err.message : String(err);
  }

  // ---- routing and incoming messages -----------------------------------------

  /**
   * The address changed. On a chat's page, an address the tabs wrote (Back,
   * Forward) shows what it says; any other, a link to a chat (the sidebar, a
   * card, Parent chat), shows that chat in the pane in use, as a click on it
   * would, and the address is put right.
   */
  #onRouteChange(): void {
    const previous = this.route;
    this.route = parseRoute();
    if (this.route.name !== 'edit') this.editorChatId = null;
    if (this.route.name !== 'new') this.newChatInto = null;
    this.fileLink = takeFileLink();
    const route = this.route;
    if (route.name === 'session') {
      const theirs = history.state?.clack === TABS_STATE.clack;
      if (!theirs && !route.beside && !route.editor) {
        if (previous.name === 'session' && previous.editor) route.editor = previous.editor;
        this.editorActive = false;
        return this.#setPanes(panes.show(this.panes, route.id), 'replace');
      }
      this.#setPanes(panes.fromAddress(this.panes, route.id, route.beside ?? null), theirs ? 'none' : 'replace');
      return;
    }
    if (route.name === 'empty') return this.#setPanes(panes.hide(this.panes), 'none');
    this.#syncPanes();
  }

  /** The page opened on a chat's address: what it shows becomes the tabs' own. */
  #startPanes(): void {
    const route = this.route;
    if (route.name === 'empty') this.#setPanes(panes.hide(this.panes), 'none');
    if (route.name !== 'session') return;
    this.#setPanes(panes.fromAddress(this.panes, route.id, route.beside ?? null), 'replace');
  }

  #onMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'snapshot':
        for (const chat of [this.left, this.right]) if (chat.id === msg.sessionId) chat.snapshot(msg);
        break;
      case 'event':
        for (const chat of [this.left, this.right]) if (chat.id === msg.sessionId) chat.apply(msg.event);
        break;
      case 'sessions_changed':
        clearTimeout(this.#listTimer);
        this.#listTimer = setTimeout(() => {
          void this.loadSessions();
          void this.loadFolders();
        }, 150);
        break;
      case 'terminals_changed':
        void this.loadTerminals();
        break;
      case 'message_draft':
        drafts.onRemote(msg.sessionId, msg.draft, msg.client);
        break;
      case 'artifacts_changed':
        void artifacts.load();
        break;
      case 'plans_changed':
        this.plansRevision++;
        break;
      case 'notes_changed':
        void libraries[msg.collection ?? 'notes'].load();
        break;
      case 'note_saved':
        void libraries[msg.collection ?? 'notes'].onSaved(msg.path, msg.modified);
        break;
      case 'usage':
        this.usages[msg.usage.provider] = msg.usage;
        break;
      case 'devices_changed':
        if (this.route.name === 'devices') void this.loadDevices();
        break;
      case 'paired':
        // The code has been used up: what is worth showing now is who came in with it.
        this.pairing = null;
        this.pairedName = msg.name;
        break;
      case 'log':
        // The initial load and the live feed can overlap by an entry or two.
        if (this.logs.slice(-50).some((entry) => entry.id === msg.entry.id)) return;
        // Kept however many there are: dropping the oldest would leave a gap before the pages read.
        this.logs.push(msg.entry);
        break;
      case 'error':
        // About one chat: said in its pane, if it is on screen.
        if (msg.sessionId) {
          for (const chat of [this.left, this.right]) {
            if (chat.id !== msg.sessionId) continue;
            chat.error = msg.message;
            chat.opening = false;
          }
          return;
        }
        this.error = msg.message;
        break;
    }
  }
}

export const app = new AppState();
