import type {
  ClientMessage,
  DeviceInfo,
  Draft,
  EffortLevel,
  FileListing,
  FilePreview,
  FolderInfo,
  Item,
  LogEntry,
  LogPage,
  Me,
  ModelOption,
  Pairing,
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
import { api, ApiError } from './api';
import { authorName, withEffort } from './format';

export type Route =
  | { name: 'new'; folder?: string }
  | { name: 'session'; id: string }
  | { name: 'debug'; tab: 'log' }
  | { name: 'data' }
  | { name: 'devices' }
  | { name: 'theme' }
  | { name: 'usage' };

function parseRoute(): Route {
  const match = location.hash.match(/^#\/s\/([0-9a-f-]{36})$/i);
  if (match) return { name: 'session', id: match[1]! };
  // Only one debug view so far, so #/debug lands on it too.
  if (/^#\/debug(\/log)?$/.test(location.hash)) return { name: 'debug', tab: 'log' };
  if (location.hash === '#/data') return { name: 'data' };
  if (location.hash === '#/devices') return { name: 'devices' };
  if (location.hash === '#/theme') return { name: 'theme' };
  if (location.hash === '#/usage') return { name: 'usage' };
  // A folder picked in the sidebar: the new-chat page opens with it filled in.
  const folder = location.hash.match(/^#\/new\/([a-z0-9-]{1,64})$/);
  return folder ? { name: 'new', folder: folder[1]! } : { name: 'new' };
}

const MAX_LOGS = 2000;
/** The server refuses anything larger. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** How narrow and wide the sidebar can be dragged, and where it starts, in pixels. */
export const SIDEBAR = { min: 180, max: 520, initial: 260 };
const SIDEBAR_KEY = 'clack.sidebar';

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
  /** Typed into the search field: narrows the chats and folders in the sidebar. */
  search = $state('');
  /** How much of the Claude plan's limits is used. Null until the first answer. */
  usage = $state<PlanUsage | null>(null);
  /** True while the figures are being asked for. */
  usageLoading = $state(false);
  /** Whether the quick switcher (Cmd+K) is showing. */
  paletteOpen = $state(false);
  /** A question about one chat that is waiting for an answer: its new name, its new folder, or whether to delete it. */
  dialog = $state<{ kind: 'rename' | 'move' | 'delete'; session: SessionSummary } | null>(null);
  /** The sidebar's width in pixels, and whether it is tucked away to leave the page more room. */
  sidebarWidth = $state(savedSidebar().width);
  sidebarHidden = $state(savedSidebar().hidden);
  sessions = $state<SessionSummary[]>([]);
  folders = $state<FolderInfo[]>([]);
  /** Empty until Claude Code has been asked which models this account can use. */
  models = $state<ModelOption[]>([]);
  connected = $state(false);
  route = $state<Route>(parseRoute());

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

  get sessionId(): string | null {
    return this.route.name === 'session' ? this.route.id : null;
  }

  get running(): boolean {
    return this.meta?.state === 'running';
  }

  /**
   * The name Claude's next reply will be shown under, such as "Fable 5.2 High".
   * Until Claude Code reports the model it is running, the model picker's own
   * label stands in, then whoever replied last in this chat.
   */
  get modelName(): string {
    const meta = this.meta;
    if (meta?.activeModel) return authorName(meta.activeModel, meta.effort);
    const picked = meta?.model ? this.models.find((m) => m.value === meta.model)?.label : undefined;
    if (picked) return withEffort(picked, meta?.effort);
    let last: string | undefined;
    for (const item of this.items) if (item.model) last = item.model;
    return authorName(last, meta?.effort);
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

  #saveSidebar(): void {
    try {
      localStorage.setItem(SIDEBAR_KEY, JSON.stringify({ width: this.sidebarWidth, hidden: this.sidebarHidden }));
    } catch {
      // Not remembered this time; the layout still changes.
    }
  }

  async init(): Promise<void> {
    window.addEventListener('hashchange', () => this.#onRouteChange());
    window.addEventListener('online', () => this.#wake());
    // A phone drops the socket while its screen is off: reconnect as soon as it is back.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.#wake();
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

  async logout(): Promise<void> {
    await api('/api/logout', {});
    this.#signedOut();
  }

  #signedOut(): void {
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
    this.pairing = null;
    this.pairedName = null;
  }

  async loadSessions(): Promise<void> {
    try {
      this.sessions = await api<SessionSummary[]>('/api/sessions');
    } catch (err) {
      this.#fail(err);
    }
  }

  async loadFolders(): Promise<void> {
    try {
      this.folders = await api<FolderInfo[]>('/api/folders');
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Reads how much of the plan's limits is used. `fresh` asks Claude Code again instead of taking the server's last answer. */
  async loadUsage(fresh = false): Promise<void> {
    this.usageLoading = true;
    try {
      this.usage = await api<PlanUsage>(`/api/usage${fresh ? '?fresh=1' : ''}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) this.authed = false;
    } finally {
      this.usageLoading = false;
    }
  }

  async loadModels(): Promise<void> {
    if (this.models.length) return;
    try {
      this.models = await api<ModelOption[]>('/api/models');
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

  async archiveChat(id: string, archived: boolean): Promise<void> {
    try {
      await api(`/api/sessions/${id}`, { archived }, 'PATCH');
      await this.loadSessions();
    } catch (err) {
      this.#fail(err);
    }
  }

  async deleteChat(id: string): Promise<void> {
    await api(`/api/sessions/${id}`, undefined, 'DELETE');
    // Leave before the list refreshes, so the page never shows a chat that is gone.
    if (this.sessionId === id) location.hash = '#/new';
    await this.loadSessions();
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

  configure(model: string | null, effort: EffortLevel | null): void {
    if (this.sessionId) this.#send({ t: 'config', sessionId: this.sessionId, model, effort });
  }

  /** Saves a file in the open chat's folder so it can be attached to a message. */
  async upload(file: File): Promise<Upload | null> {
    const id = this.sessionId;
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
    if (this.authed && this.usage && Date.now() - this.usage.fetchedAt > 5 * 60_000) void this.loadUsage();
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
    this.route = parseRoute();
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
        this.meta = msg.meta;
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
      case 'usage':
        this.usage = msg.usage;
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
      case 'item':
        if (event.replaces) this.drafts = this.drafts.filter((d) => d.id !== event.replaces);
        this.items.push(event.item);
        break;
      case 'draft':
        this.drafts.push(event.draft);
        break;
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
