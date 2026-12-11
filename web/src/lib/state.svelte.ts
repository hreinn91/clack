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
  GitStatus,
  BrowseListing,
  FolderInfo,
  FolderRoot,
  Item,
  LogEntry,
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
  SessionEvent,
  SessionMeta,
  SessionSummary,
  TerminalInfo,
  Upload,
} from '../../../shared/protocol';
import { changesHref, type ChangesLocation } from './gitChanges';
import { api, ApiError } from './api';
import { authorName, isOutside, within, withEffort } from './format';
import { drafts } from './drafts.svelte';
import { artifacts } from './artifacts.svelte';
import { libraries } from './notes.svelte';

function readChatVisits(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem('clack.chatVisits') ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

export type Route =
  | { name: 'new'; folder?: string; elsewhere?: boolean }
  | { name: 'session'; id: string }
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
  | { name: 'edit'; path?: string; line?: number; changes?: ChangesLocation };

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
  const match = location.hash.match(/^#\/s\/([0-9a-f-]{36})$/i);
  if (match) return { name: 'session', id: match[1]! };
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
  const edit = location.hash.match(/^#\/edit(?:\?(.*))?$/);
  if (edit) {
    const query = new URLSearchParams(edit[1] ?? '');
    if (query.get('view') === 'changes') {
      return { name: 'edit', changes: {
        folder: query.get('folder') || undefined, file: query.get('file') || undefined, area: query.get('area') || undefined,
      } };
    }
    const path = query.get('path') ?? '';
    const line = Number(query.get('line'));
    // An absolute path that does not step up; the server checks it is in a folder Clack manages.
    const plain = path.startsWith('/') && !path.split('/').some((part) => part === '..' || part === '.');
    return plain ? { name: 'edit', path, ...(line > 0 ? { line } : {}) } : { name: 'edit' };
  }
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

const MAX_LOGS = 2000;
/** The server refuses anything larger. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** How narrow and wide the sidebar can be dragged, and where it starts, in pixels. */
export const SIDEBAR = { min: 180, max: 520, initial: 260 };
const SIDEBAR_KEY = 'clack.sidebar';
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
 * it happened.
 */
export type ChatView = 'steps' | 'raw';

function savedView(): ChatView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'raw' ? 'raw' : 'steps';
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
  search = $state('');
  /** Whether the page is on screen (not a hidden tab or a locked phone): a reply only counts as read then. */
  visible = $state(document.visibilityState === 'visible');
  /** How much of each provider's plan limits is used, by provider. Empty until the first answer. */
  usages = $state<Partial<Record<Provider, PlanUsage>>>({});
  /** True while the figures are being asked for. */
  usageLoading = $state(false);
  /** Whether the quick switcher (Cmd+K) is showing. */
  paletteOpen = $state(false);
  /** A question about one chat that is waiting for an answer: its new name, its new folder, or whether to delete it. */
  dialog = $state<{ kind: 'rename' | 'move' | 'delete' | 'archive'; session: SessionSummary } | null>(null);
  /** A folder in the chat tree waiting for its deletion to be confirmed: its name, as the tree has it. */
  deletingFolder = $state<string | null>(null);
  drawerOpen = $state(false);
  changesView = $state<'closed' | 'summary'>('closed');
  changesStatus = $state.raw<GitStatus | null>(null);
  changesScope = $state<string | null>(null);
  changesLoading = $state(false);
  changesError = $state('');
  #changesRequest = 0;

  /** A switch of the open chat to the other agent, waiting to be confirmed. */
  switching = $state<{ provider: Provider; model: string | null; effort: EffortLevel | null } | null>(null);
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
  route = $state<Route>(parseRoute());
  /** A link to a file the address held: opened in the Files view once its chat is open. */
  fileLink = $state<FileLink | null>(takeFileLink());

  // The open session, kept in sync by snapshots and events from the server.
  meta = $state<SessionMeta | null>(null);
  items = $state<Item[]>([]);
  drafts = $state<Draft[]>([]);
  pending = $state<PermissionRequest[]>([]);
  opening = $state(false);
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
  logs = $state<LogEntry[]>([]);
  logDir = $state('');
  #watchingLogs = false;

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
    this.#switchConversation();
  }

  get sessionId(): string | null {
    return this.route.name === 'session' ? this.route.id : this.route.name === 'edit' ? this.editorChatId : null;
  }

  get running(): boolean {
    return this.meta?.state === 'running';
  }

  /**
   * The name Claude's next reply will be shown under, such as "Fable 5.2 High".
   * Until Claude Code reports the model it is running, the model picker's own
   * label stands in, then whoever replied last in this chat.
   */
  /**
   * The open chat as the sidebar lists it, so menus and dialogs can act on it.
   * A brand-new chat is not listed until it has something in it; it is made up from what is known.
   */
  get currentChat(): SessionSummary | undefined {
    const id = this.sessionId;
    if (!id) return undefined;
    const listed = this.sessions.find((chat) => chat.sessionId === id);
    if (listed) return listed;
    const meta = this.meta;
    if (!meta) return undefined;
    return {
      sessionId: id,
      provider: meta.provider,
      title: meta.title ?? 'New chat',
      folder: meta.folder,
      lastModified: Date.now(),
      running: this.running,
      archived: false,
      missing: meta.folderMissing,
    };
  }

  /** Every model of every provider that can be used, Claude's first. */
  get models(): ModelOption[] {
    return this.providers.flatMap((p) => (p.available ? p.models : []));
  }

  /** The provider of the open chat; Claude where there is none. */
  get provider(): Provider {
    return this.meta?.provider ?? 'claude';
  }

  /** The open chat's provider's plan usage, which is what the ring by the send button shows. */
  get usage(): PlanUsage | null {
    return this.usages[this.provider] ?? null;
  }

  get modelName(): string {
    const meta = this.meta;
    if (meta?.activeModel) return authorName(meta.activeModel, meta.effort);
    const picked = meta?.model ? this.models.find((m) => m.provider === meta.provider && m.value === meta.model)?.label : undefined;
    if (picked) return withEffort(picked, meta?.effort);
    return authorName(meta?.model ?? undefined, meta?.effort, this.provider);
  }

  get persona() {
    return this.meta?.persona;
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
      this.sessions = await api<SessionSummary[]>('/api/sessions');
      this.sessionsLoaded = true;
      if (this.emptyChat && this.sessions.some(chat => chat.sessionId === this.emptyChat?.sessionId)) this.emptyChat = undefined;
    } catch (err) {
      this.#fail(err);
    }
  }

  async loadFolders(): Promise<void> {
    try {
      [this.folders, this.roots] = await Promise.all([api<FolderInfo[]>('/api/folders'), api<FolderRoot[]>('/api/roots')]);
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

  /** Read the open chat’s Git summary, ignoring replies from an earlier request. */
  async refreshChanges(): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    const focus = this.focus;
    const request = ++this.#changesRequest;
    this.changesLoading = true;
    this.changesError = '';
    try {
      const { status } = await api<{ status: GitStatus | null }>(`/api/sessions/${id}/git${focus === null ? '' : '?focus=' + encodeURIComponent(focus)}`);
      if (request === this.#changesRequest) {
        this.changesStatus = status;
        this.changesScope = focus;
      }
    } catch (err) {
      if (request === this.#changesRequest) this.changesError = err instanceof Error ? err.message : String(err);
    } finally {
      if (request === this.#changesRequest) this.changesLoading = false;
    }
  }

  openChanges(file?: GitChange): void {
    if (!this.meta) return;
    this.search = '';
    if (this.sidebarHidden) this.toggleSidebar(false);
    location.hash = changesHref({ folder: this.meta.cwd, file: file?.path, area: file?.area });
  }

  closeChanges(): void {
    this.#changesRequest++;
    this.changesView = 'closed';
    this.changesStatus = null;
    this.changesError = '';
    this.changesLoading = false;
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
    // A sub session goes back to the chat that started it (its Sub sessions panel stays open); any other to a new chat.
    const parent = this.sessions.find((chat) => chat.sessionId === id)?.parent;
    await api(`/api/sessions/${id}${query}`, undefined, 'DELETE');
    // Leave before the list refreshes, so the page never shows a chat that is gone.
    if (this.sessionId === id) location.hash = parent ? `#/s/${parent}` : '#/new';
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

  /** Starts a chat in a folder under data/sessions, creating the folder if the name is new. */
  async newSession(folder: string): Promise<void> {
    try {
      const { sessionId } = await api<{ sessionId: string }>('/api/sessions', { folder });
      location.hash = `#/s/${sessionId}`;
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

  /** Loads recent log entries and, while `on`, keeps receiving new ones as they are written. */
  async watchLogs(on: boolean): Promise<void> {
    this.#watchingLogs = on;
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify({ t: 'logs', on } satisfies ClientMessage));
    if (!on) return;
    try {
      const page = await api<LogPage>('/api/logs?limit=1000');
      this.logDir = page.dir;
      this.logs = page.entries;
    } catch (err) {
      this.#fail(err);
    }
  }

  /** The open chat is on screen: its finished reply leaves the Active list. */
  seen(sessionId: string): void {
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify({ t: 'seen', sessionId } satisfies ClientMessage));
  }

  /** A model and effort for the open chat; a model of the other provider moves the chat over to it. */
  configure(model: string | null, effort: EffortLevel | null, provider: Provider = this.provider): void {
    if (this.sessionId) this.#send({ t: 'config', sessionId: this.sessionId, provider, model, effort });
  }

  uploadDataPath(path: string): string | undefined {
    const prefix = `${this.dataDir}/uploads/`;
    if (this.dataDir && path.startsWith(prefix)) return path.slice(this.dataDir.length + 1);
  }

  attachmentImage(path: string): string {
    const dataPath = this.uploadDataPath(path);
    return dataPath
      ? `/api/files/image?path=${encodeURIComponent(dataPath)}`
      : `/api/sessions/${this.sessionId}/image?path=${encodeURIComponent(path)}`;
  }

  /** Saves a file in the data directory so it can be attached to a message. */
  async upload(file: File, id = this.sessionId): Promise<Upload | null> {
    if (!id) return null;
    if (file.size > MAX_UPLOAD_BYTES) {
      this.error = `${file.name} is larger than 25 MB, which is the most that can be attached.`;
      return null;
    }
    try {
      const res = await fetch(`/api/sessions/${id}/files?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      if (res.status === 401) this.authed = false;
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `${file.name} could not be attached (${res.status}).`);
      return (await res.json()) as Upload;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  prompt(text: string): boolean {
    const id = this.sessionId;
    return id !== null && this.#send({ t: 'prompt', sessionId: id, text });
  }

  interrupt(): void {
    if (this.sessionId) this.#send({ t: 'interrupt', sessionId: this.sessionId });
  }

  decide(id: string, decision: PermissionDecision, answers?: Record<string, string>): void {
    if (this.sessionId) this.#send({ t: 'permission', sessionId: this.sessionId, id, decision, answers });
  }

  setMode(mode: PermissionMode): void {
    if (this.sessionId) this.#send({ t: 'mode', sessionId: this.sessionId, mode });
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
      this.#retryMs = 500;
      // The server keeps the transcript, so (re)opening always yields a full, current snapshot.
      if (this.sessionId) this.#send({ t: 'open', sessionId: this.sessionId });
      // Entries written while the connection was down are picked up by loading again.
      if (this.#watchingLogs) void this.watchLogs(true);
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

  #send(message: ClientMessage): boolean {
    if (this.#ws?.readyState !== WebSocket.OPEN) {
      this.error = 'Not connected to the server. Reconnecting…';
      return false;
    }
    this.error = null;
    this.#ws.send(JSON.stringify(message));
    return true;
  }

  #fail(err: unknown): void {
    if (err instanceof ApiError && err.status === 401) this.authed = false;
    else this.error = err instanceof Error ? err.message : String(err);
  }

  // ---- routing and incoming messages -----------------------------------------

  #onRouteChange(): void {
    const before = this.sessionId;
    this.route = parseRoute();
    if (this.route.name !== 'edit') this.editorChatId = null;
    this.fileLink = takeFileLink();
    if (before === this.sessionId && (before || this.route.name === 'edit')) return;
    this.#switchConversation();
  }

  #switchConversation(): void {
    // Another chat has other changes.
    this.closeChanges();
    this.meta = null;
    this.items = [];
    this.drafts = [];
    this.pending = [];
    this.error = null;
    const id = this.sessionId;
    this.opening = id !== null;
    if (this.#ws?.readyState !== WebSocket.OPEN) return;
    this.#send(id ? { t: 'open', sessionId: id } : { t: 'close' });
  }

  #onMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'snapshot':
        if (msg.sessionId !== this.sessionId) return;
        if (this.recentChats[0] !== msg.sessionId) {
          this.recentChats = [msg.sessionId, ...this.recentChats.filter(id => id !== msg.sessionId)].slice(0, 250);
          try { localStorage.setItem('clack.chatVisits', JSON.stringify(this.recentChats)); } catch { /* Private browsing. */ }
        }
        this.meta = msg.meta;
        if (!msg.items.length && !msg.meta.parent && !msg.meta.folderMissing && !this.sessions.some(chat => chat.sessionId === msg.sessionId)) {
          this.emptyChat = this.currentChat;
        }
        this.items = msg.items;
        this.drafts = msg.drafts;
        this.pending = msg.pending;
        this.opening = false;
        break;
      case 'event':
        if (msg.sessionId === this.sessionId) this.#apply(msg.event);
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
        this.logs.push(msg.entry);
        if (this.logs.length > MAX_LOGS) this.logs.splice(0, this.logs.length - MAX_LOGS);
        break;
      case 'error':
        if (msg.sessionId && msg.sessionId !== this.sessionId) return;
        this.error = msg.message;
        this.opening = false;
        break;
    }
  }

  #apply(event: SessionEvent): void {
    switch (event.t) {
      case 'item': {
        if (event.replaces) this.drafts = this.drafts.filter((d) => d.id !== event.replaces);
        // An item that replaces itself is one that changed (a todo list moving on): it keeps its place.
        const at = event.replaces === event.item.id ? this.items.findIndex((item) => item.id === event.item.id) : -1;
        if (at === -1) this.items.push(event.item);
        else this.items[at] = event.item;
        break;
      }
      case 'draft':
        this.drafts.push(event.draft);
        break;
      case 'plan_delta': {
        const plan = this.items.find(item => item.id === event.id);
        if (plan?.kind === 'plan') plan.markdown = (plan.markdown ?? '') + event.text;
        break;
      }
      case 'draft_delta': {
        const draft = this.drafts.find((d) => d.id === event.id);
        if (draft) draft.text += event.text;
        break;
      }
      case 'draft_end':
        this.drafts = this.drafts.filter((d) => d.id !== event.id);
        break;
      case 'drafts_clear':
        this.drafts = [];
        break;
      case 'tool_result': {
        const tool = this.items.find((i) => i.kind === 'tool' && i.id === event.id);
        if (tool?.kind === 'tool') tool.result = { text: event.text, isError: event.isError };
        break;
      }
      case 'permission':
        this.pending.push(event.request);
        break;
      case 'permission_done':
        this.pending = this.pending.filter((p) => p.id !== event.id);
        break;
      case 'meta':
        this.meta = event.meta;
        break;
    }
  }
}

export const app = new AppState();
