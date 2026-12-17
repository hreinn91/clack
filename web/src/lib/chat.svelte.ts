import type {
  ClientMessage,
  Draft,
  EffortLevel,
  GitChange,
  GitStatus,
  Item,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PlanUsage,
  Provider,
  ServerMessage,
  SessionEvent,
  SessionMeta,
  SessionSummary,
  Upload,
} from '../../../shared/protocol';
import { api, ApiError } from './api';
import { authorName, withEffort } from './format';
import { changesHref } from './gitChanges';

// One chat on screen, kept in sync by the snapshots and events the server
// sends for it. A page shows one, or two side by side (see AppState's panes):
// each pane has a ChatSession of its own, and the chat's components read the
// one of the pane they are in (see chatContext).

export type Pane = 'left' | 'right';

/** What a chat needs from the page around it. */
export interface ChatHost {
  /** Sends on the page's connection; false when it is down. */
  transmit(message: ClientMessage): boolean;
  readonly sessions: SessionSummary[];
  readonly models: ModelOption[];
  readonly usages: Partial<Record<Provider, PlanUsage>>;
  readonly focus: string | null;
  readonly sidebarHidden: boolean;
  readonly editorChatId: string | null;
  editorSearch: string;
  openEditor(target: string, mode: 'current' | 'beside', chat?: string): void;
  toggleSidebar(hidden?: boolean): void;
  uploadDataPath(path: string): string | undefined;
  /** A request came back 401: the page shows the sign-in form again. */
  unauthorized(): void;
  /** A chat was opened: remembered as visited, and kept listed while it is still empty. */
  opened(chat: ChatSession, items: number): void;
}

/** The server refuses anything larger. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export class ChatSession {
  readonly pane: Pane;
  readonly #host: ChatHost;

  /** The chat this pane shows; null for none. */
  id = $state<string | null>(null);
  /** Mounted composer for this pane. A side panel must target its own chat. */
  referenceFile?: (path: string) => void;
  insertPlan?: (chatId: string, text: string) => string | undefined;
  meta = $state<SessionMeta | null>(null);
  items = $state<Item[]>([]);
  drafts = $state<Draft[]>([]);
  pending = $state<PermissionRequest[]>([]);
  opening = $state(false);
  /** Something about this chat to tell the person: a message that could not go out, a file too large. */
  error = $state<string | null>(null);

  /** The chat's changes in git, for the Changes chip in its header. */
  changesView = $state<'closed' | 'summary'>('closed');
  changesStatus = $state.raw<GitStatus | null>(null);
  changesScope = $state<string | null>(null);
  changesLoading = $state(false);
  changesError = $state('');
  #changesRequest = 0;

  constructor(pane: Pane, host: ChatHost) {
    this.pane = pane;
    this.#host = host;
  }

  get running(): boolean {
    return this.meta?.state === 'running';
  }

  /** The chat's agent; Claude where there is none. */
  get provider(): Provider {
    return this.meta?.provider ?? 'claude';
  }

  /** The chat's agent's plan usage, which is what the ring by the send button shows. */
  get usage(): PlanUsage | null {
    return this.#host.usages[this.provider] ?? null;
  }

  /**
   * The name the agent's next reply will be shown under, such as "Fable 5.2 High".
   * Until the agent reports the model it is running, the model picker's own
   * label stands in, then whoever replied last in this chat.
   */
  get modelName(): string {
    const meta = this.meta;
    if (meta?.activeModel) return authorName(meta.activeModel, meta.effort);
    const picked = meta?.model ? this.#host.models.find((m) => m.provider === meta.provider && m.value === meta.model)?.label : undefined;
    if (picked) return withEffort(picked, meta?.effort);
    if (this.provider === 'antigravity' && !meta?.model) {
      const first = this.#host.models.find(m => m.provider === this.provider);
      if (first) return withEffort(first.label, meta?.effort);
    }
    return authorName(meta?.model ?? undefined, meta?.effort, this.provider);
  }

  get persona() {
    return this.meta?.persona;
  }

  /**
   * The chat as the sidebar lists it, so menus and dialogs can act on it.
   * A brand-new chat is not listed until it has something in it; it is made up from what is known.
   */
  get currentChat(): SessionSummary | undefined {
    const id = this.id;
    if (!id) return undefined;
    const listed = this.#host.sessions.find((chat) => chat.sessionId === id);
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

  // ---- which chat ------------------------------------------------------------

  /** Shows another chat in this pane, or none. The server answers with the new one's snapshot. */
  show(id: string | null, again = false): void {
    if (id === this.id && !again) return;
    const before = this.id;
    this.id = id;
    this.closeChanges();
    this.meta = null;
    this.items = [];
    this.drafts = [];
    this.pending = [];
    this.error = null;
    this.opening = id !== null;
    if (before && before !== id) this.#host.transmit({ t: 'close', sessionId: before });
    if (id) this.#host.transmit({ t: 'open', sessionId: id });
  }

  /** Connected again: the same chat from a fresh snapshot (the server keeps the transcript). */
  reopen(): void {
    if (this.id) this.#host.transmit({ t: 'open', sessionId: this.id });
  }

  snapshot(msg: Extract<ServerMessage, { t: 'snapshot' }>): void {
    this.meta = msg.meta;
    this.items = msg.items;
    this.drafts = msg.drafts;
    this.pending = msg.pending;
    this.opening = false;
    this.#host.opened(this, msg.items.length);
  }

  apply(event: SessionEvent): void {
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
        const plan = this.items.find((item) => item.id === event.id);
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

  // ---- talking to the agent -----------------------------------------------------

  #send(message: ClientMessage): boolean {
    if (!this.#host.transmit(message)) {
      this.error = 'Not connected to the server. Reconnecting…';
      return false;
    }
    this.error = null;
    return true;
  }

  prompt(text: string): boolean {
    return this.id !== null && this.#send({ t: 'prompt', sessionId: this.id, text });
  }

  interrupt(): void {
    if (this.id) this.#send({ t: 'interrupt', sessionId: this.id });
  }

  decide(id: string, decision: PermissionDecision, answers?: Record<string, string>): void {
    if (this.id) this.#send({ t: 'permission', sessionId: this.id, id, decision, answers });
  }

  setMode(mode: PermissionMode): void {
    if (this.id) this.#send({ t: 'mode', sessionId: this.id, mode });
  }

  /** A model and effort for the chat; a model of the other agent moves the chat over to it. */
  configure(model: string | null, effort: EffortLevel | null, provider: Provider = this.provider): void {
    if (this.id) this.#send({ t: 'config', sessionId: this.id, provider, model, effort });
  }

  /** The chat is on screen: its finished reply leaves the Active list. */
  seen(id = this.id): void {
    if (id) this.#host.transmit({ t: 'seen', sessionId: id });
  }

  // ---- attachments -------------------------------------------------------------

  attachmentImage(path: string): string {
    const dataPath = this.#host.uploadDataPath(path);
    return dataPath
      ? `/api/files/image?path=${encodeURIComponent(dataPath)}`
      : `/api/sessions/${this.id}/image?path=${encodeURIComponent(path)}`;
  }

  /** Saves a file in the data directory so it can be attached to a message. */
  async upload(file: File, id = this.id): Promise<Upload | null> {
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
      if (res.status === 401) this.#host.unauthorized();
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `${file.name} could not be attached (${res.status}).`);
      return (await res.json()) as Upload;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  // ---- the chat's changes in git -------------------------------------------------------

  /** Reads the chat's git summary, ignoring answers to an earlier request. */
  async refreshChanges(): Promise<void> {
    const id = this.id;
    if (!id) return;
    const focus = this.#host.focus;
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
      if (err instanceof ApiError && err.status === 401) this.#host.unauthorized();
      if (request === this.#changesRequest) this.changesError = err instanceof Error ? err.message : String(err);
    } finally {
      if (request === this.#changesRequest) this.changesLoading = false;
    }
  }

  openChanges(file?: GitChange): void {
    if (!this.meta) return;
    this.closeChanges();
    this.#host.editorSearch = '';
    if (this.#host.sidebarHidden) this.#host.toggleSidebar(false);
    const target = changesHref({ folder: this.meta.cwd, file: file?.path, area: file?.area });
    if (this.#host.editorChatId) this.#host.openEditor(target, 'current');
    else this.#host.openEditor(target, 'beside', this.id ?? undefined);
  }

  closeChanges(): void {
    this.#changesRequest++;
    this.changesView = 'closed';
    this.changesStatus = null;
    this.changesError = '';
    this.changesLoading = false;
  }
}
