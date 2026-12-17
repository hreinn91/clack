import { providerName as agentName } from '../../shared/providers.mts';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type {
  ChatRef,
  ChildReport,
  CacheInfo,
  ContextDetail,
  ContextUsage,
  Draft,
  EffortLevel,
  GitDiff,
  GitStatus,
  GitSummary,
  Item,
  LogKind,
  PlanContent,
  PlanItem,
  ModelAvatar,
  Stamp,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  Provider,
  ServerMessage,
  SessionEvent,
  SessionMeta,
  SessionState,
  SessionSummary,
} from '../../shared/protocol.ts';
import { imported as importedAntigravity, metadata as antigravityMeta } from './agents/antigravity/storage.ts';
import { MAX_COMPACT_LIMIT, MIN_COMPACT_LIMIT } from '../../shared/compactLimits.mts';
import { catalogAvatar } from '../../shared/names.mts';
import { importAvatars, isReply, restoreReplyAvatars, selectAvatar, type AvatarRoster } from './avatars.ts';
import { buildHandover, stripHandover, withHandover } from './agents/handover.ts';
import { parseReports, reportsMessage, stripBrief, withBrief } from './agents/briefs.ts';
import { childEntry, forgetRelations, forkSource, noteFork, updateChild } from './family.ts';
import { antigravity } from './agents/antigravity/index.ts';
import { backend, backends } from './agents/registry.ts';
import type { AgentRun, RunHost, StoredSession, ToolItem } from './agents/types.ts';
import { allRecords, chatOf, forgetChat, isEarlierSegment, noteChat, recordOf, saveSegments, segmentsOf, startChat } from './chats.ts';
import type { Segment } from './chats.ts';
import { markStarts, planId } from './agents/types.ts';
import { addReport } from './agents/cache.ts';
import type { CacheReport } from './agents/cache.ts';
import { forgetPlans, savePlan } from './plans.ts';
import { importSnapshot, snapshotName } from './planLibrary.ts';
import { config } from './config.ts';
import { ensureFolder, existingFolder, folderLabel, gitBranch, insideDir, insideRoots, isFolder, recreateFolder, removeFolder, removeRoot } from './folders.ts';
import { gitFileDiff, gitStatus } from './git.ts';
import { log } from './log.ts';
import {
  castingFor,
  compactLimitFor,
  defaultPrefs,
  forgetSession,
  movedFolder,
  avatarsFor,
  prefsFor,
  saveCompactLimit,
  saveMovedFolder,
  saveAvatars,
  savePrefs,
  saveSessionPrefs,
} from './prefs.ts';
import { draftsBus, forgetDraft, listDrafts } from './drafts.ts';
import { markFinished, markSeen, unreadSince } from './unread.ts';
import { recordTurn } from './stats/turns.ts';
import { forgetDiagrams, keepDiagrams } from './diagrams.ts';
import type { Prefs } from './prefs.ts';

export type Listener = (msg: ServerMessage) => void;

/**
 * Emits 'sessions_changed' whenever the session list may look different, and
 * 'turn_ended' with a chat's id when its agent finishes (or stops) a reply.
 */
export const bus = new EventEmitter();

/**
 * What a chat's header shows about its relatives (see children.ts, which sets
 * it): its parent, its children and their state. Set from outside so this
 * module does not depend on the one that starts sub sessions.
 */
let familyMeta: (chatId: string) => Pick<SessionMeta, 'parent' | 'forkOf' | 'children' | 'reportsWaiting'> = () => ({});
export function provideFamilyMeta(fn: typeof familyMeta): void {
  familyMeta = fn;
}

const MODES: readonly PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPermissionMode(value: unknown): value is PermissionMode {
  return MODES.includes(value as PermissionMode);
}

/** An effort level's name; which ones a model accepts is up to its provider. */
export function isEffort(value: unknown): value is EffortLevel {
  return typeof value === 'string' && /^[a-z]{1,20}$/.test(value);
}

/** Tool inputs and outputs can be whole files; the log keeps the start of them. */
function clip(text: string, max = 2000): string {
  return text.length > max ? `${text.slice(0, max)}… (${text.length - max} more characters)` : text;
}

type FileVersion = { path: string; size: number; mtimeMs: number; ino: number };
type TranscriptVersion = FileVersion | { revision: string };

async function transcriptVersion(info?: StoredSession): Promise<TranscriptVersion | undefined> {
  return info?.revision ? { revision: info.revision } : versionOf(info?.transcriptPath);
}

async function versionOf(path?: string): Promise<FileVersion | undefined> {
  if (!path) return;
  const file = await stat(path).catch(() => undefined);
  if (file?.isFile()) return { path, size: file.size, mtimeMs: file.mtimeMs, ino: file.ino };
}

/**
 * One chat. It holds the transcript the UI shows and the agent it runs on,
 * which does the work through a provider's AgentRun. Every change is mirrored
 * to subscribers as an event, so a browser that reconnects only needs a fresh
 * snapshot to be back in sync.
 */
export class LiveSession implements RunHost {
  /** The chat's own id, which the UI uses. Each provider has its own id for its part (see `segments`). */
  readonly sessionId: string;
  /** The folder the agent works in. Changes only through `move`. */
  cwd: string;
  items: Item[];
  drafts: Draft[] = [];
  state: SessionState = 'idle';
  /** Antigravity starts in Ask before changes. Other agents start in Auto where available. */
  mode: PermissionMode = 'auto';
  provider: Provider;
  /** Chosen model and effort; null leaves the choice to the agent. */
  model: string | null;
  effort: EffortLevel | null;
  /** Where the agent compacts the conversation on its own, chosen for this chat; null leaves it to the agent. */
  compactLimit: number | null;
  /** The model the agent reports, which is how "default" gets a name. */
  activeModel: string | undefined;
  private readonly avatars: AvatarRoster;
  title: string | undefined;
  /** How full the context window was when the last turn ended. */
  context: ContextUsage | undefined;
  /** Renamed before its first message was sent. */
  namedEarly = false;
  /** The agent's conversation that has yet to be given the chat's name (it was not saved yet when asked). */
  private unnamed: { provider: Provider; sessionId: string } | undefined;
  /** The prompt cache, as of the last request. */
  cache: CacheInfo | undefined;
  lastActivity = Date.now();
  /** Reading a chat keeps its history warm without extending the agent process's lifetime. */
  lastSeen = Date.now();
  /** One local log per agent segment, in conversation order. */
  private versions: (TranscriptVersion | undefined)[] = [];
  /** When the reply being written was asked for. */
  turnStartedAt = Date.now();
  /** How the reply being written ended, for Stats: stopped or failed, when a notice says so. */
  private turnOutcome: 'done' | 'stopped' | 'failed' = 'done';

  /** How the last reply ended: finished, stopped, or failed. */
  get lastOutcome(): 'done' | 'stopped' | 'failed' {
    return this.turnOutcome;
  }

  /** The providers' conversations this chat is made of, oldest first. Empty until the agent has saved anything. */
  private segments: Segment[];
  private run: AgentRun;
  /** Uncommitted changes in the folder's repository, counted, as of the last look. */
  private gitSummary: GitSummary | undefined;
  private gitTimer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<Listener>();
  /** Permission cards waiting for an answer, by id. */
  private requests = new Map<string, PermissionRequest>();
  private tools = new Map<string, ToolItem>();
  /** After a switch: the conversation so far, sent to the new agent ahead of the next message. */
  private handover: string | undefined;
  /** Cards Clack itself shows (not the agent's): what to do with the answer, by request id. */
  private own = new Map<string, (decision: PermissionDecision, answers?: Record<string, string>) => void>();

  constructor(init: { chatId: string; cwd: string; prefs: Prefs; segments: Segment[]; versions?: (TranscriptVersion | undefined)[]; items?: Item[]; title?: string; parentId?: string }) {
    this.sessionId = init.chatId;
    this.cwd = init.cwd;
    this.segments = init.segments;
    this.versions = init.versions ?? [];
    this.provider = init.segments.at(-1)?.provider ?? init.prefs.provider ?? 'claude';
    // A choice made for the other provider (before a switch) does not carry over.
    const sameProvider = (init.prefs.provider ?? 'claude') === this.provider;
    this.model = sameProvider ? init.prefs.model : null;
    this.effort = sameProvider ? init.prefs.effort : null;
    this.compactLimit = compactLimitFor(init.chatId);
    this.title = init.title;
    // A sub session keeps the mode it was started in (never looser than its parent's) across restarts.
    this.mode = childEntry(init.chatId)?.mode ?? 'auto';
    if (this.provider === 'antigravity' && this.mode === 'auto') this.mode = 'default';
    this.items = init.items ?? [];
    const stored = avatarsFor(init.chatId);
    const parent = init.parentId ?? childEntry(init.chatId)?.parent;
    this.avatars = stored ?? importAvatars(this.items, this.provider, this.model, castingFor(init.chatId, parent));
    const migrated = restoreReplyAvatars(this.items, this.avatars, this.provider, parent ? 'sidekick' : 'lead');
    for (const item of this.items) {
      if (item.kind === 'tool') this.tools.set(item.id, item);
      this.signParent(item);
    }
    if (!init.segments.length && !prefsFor(init.chatId)) saveSessionPrefs(init.chatId, init.prefs, this.avatars);
    else if (!stored || migrated) saveAvatars(init.chatId, this.avatars);
    this.run = this.makeRun();
    this.context = this.run.context;
  }

  get persona(): ModelAvatar {
    return this.avatars.at(-1)!.persona;
  }

  get chatId(): string {
    return this.sessionId;
  }

  /** A run for the chat's current provider, resuming its latest conversation when it has one. */
  private makeRun(): AgentRun {
    const last = this.segments.at(-1);
    const current = last && last.provider === this.provider ? last : undefined;
    // A chat's first Claude conversation takes the chat's own id; one started later, after a switch, a new one.
    const fresh = !current && this.provider === 'claude' && this.segments.length ? randomUUID() : undefined;
    // A mixed chat must still open and allow a switch when agy has been removed.
    // Creating the idle run does no I/O with the CLI. Sending checks availability.
    const agent = this.provider === 'antigravity' ? antigravity : backend(this.provider);
    return agent.run(this, current?.sessionId ?? fresh, current !== undefined);
  }

  get hasProcess(): boolean {
    return this.run.alive;
  }

  get hasListeners(): boolean {
    return this.listeners.size > 0;
  }

  get hasPending(): boolean {
    return this.requests.size > 0;
  }

  /** Nothing is going on that stopping the agent would cut short: no turn, question or background work. */
  get quiet(): boolean {
    return this.state !== 'running' && !this.hasPending && !this.hasBackgroundWork;
  }

  /** Background work is still going, which ends if the process is shut down. */
  get hasBackgroundWork(): boolean {
    return this.run.runningTasks > 0;
  }

  /** Some provider has saved part of this chat. */
  get savedOnDisk(): boolean {
    return this.segments.length > 0;
  }

  meta(): SessionMeta {
    return {
      sessionId: this.sessionId,
      provider: this.provider,
      cwd: this.cwd,
      folder: folderLabel(this.cwd),
      state: this.state,
      mode: this.mode,
      model: this.model,
      effort: this.effort,
      compactLimit: this.compactLimit,
      ...(this.run.compactPending ? { compactPending: true } : {}),
      activeModel: this.activeModel,
      persona: this.persona,
      title: this.title,
      context: this.context,
      ...(this.cache ? { cache: this.cache } : {}),
      folderMissing: !isFolder(this.cwd),
      gitBranch: gitBranch(this.cwd),
      tasks: this.run.tasks(),
      ...(this.gitSummary ? { gitChanges: this.gitSummary } : {}),
      ...familyMeta(this.sessionId),
    };
  }

  snapshot(): ServerMessage {
    return {
      t: 'snapshot',
      sessionId: this.sessionId,
      meta: this.meta(),
      items: this.items,
      drafts: this.drafts,
      pending: [...this.requests.values()],
    };
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
    // Someone is looking: files may have changed since the last look, here or elsewhere.
    this.lookAtGitSoon(0);
  }

  unsubscribe(listener: Listener): void {
    if (this.listeners.delete(listener) && !this.hasListeners) this.lastSeen = Date.now();
  }

  /** A live agent or another viewer owns this copy. Never replace it under them. */
  get inUse(): boolean {
    return this.hasListeners || this.hasProcess || this.state === 'running' || this.hasPending || this.hasBackgroundWork || !!this.handover;
  }

  async historyUnchanged(): Promise<boolean> {
    if (Date.now() - Math.max(this.lastActivity, this.lastSeen) >= config.idleMs) return false;
    const checks = this.segments.map(async (part, i) => {
      const before = this.versions[i];
      if (!before) return false;
      if ('revision' in before) {
        const agent = backends().find(b => b.provider === part.provider);
        const info = await agent?.find(part.sessionId).catch(() => undefined);
        return info?.revision === before.revision;
      }
      const now = await versionOf(before.path);
      return now && now.size === before.size && now.mtimeMs === before.mtimeMs && now.ino === before.ino;
    });
    return (await Promise.all(checks)).every(Boolean);
  }

  /** Only the last log changed during our turn. Earlier logs still need their original checks. */
  private async rememberTurn(): Promise<void> {
    const index = this.segments.length - 1;
    const last = this.segments[index];
    if (!last || last.provider !== this.provider) return;
    const before = this.versions[index];
    this.versions[index] = before && 'path' in before
      ? await versionOf(before.path)
      : await transcriptVersion(await backend(last.provider).find(last.sessionId));
  }

  // ---- actions from the UI -------------------------------------------------

  /**
   * Sends a message to the agent. A sub session's task comes `from` the chat
   * that started it, and a parent is passed its children's `reports`: each is
   * shown as what it is, and the agent reads it with a word on what it is.
   */
  prompt(text: string, extra: { from?: ChatRef & { title: string }; reports?: ChildReport[] } = {}): void {
    if (this.state === 'running') throw new Error(`${agentName(this.provider)} is still working. Stop it first or wait for it to finish.`);
    if (!isFolder(this.cwd)) {
      throw new Error(`This chat's folder, ${folderLabel(this.cwd)}, was deleted. Recreate it or pick another folder to continue.`);
    }
    if (this.provider === 'antigravity') backend(this.provider);
    const id = randomUUID();
    if (!this.title) {
      // A list of attached files at the end of the message is not what the chat is about.
      // (The format is described with the Upload type in the shared protocol.)
      const said = text.split('\n\nAttached files:\n')[0]!.trim() || text;
      this.title = said.length > 80 ? `${said.slice(0, 80)}…` : said;
    }
    const { from, reports } = extra;
    this.addItem({
      kind: 'user',
      id,
      text: reports ? '' : text,
      ...(from ? { from: { chatId: from.chatId, provider: from.provider, persona: from.persona, ...(from.model ? { model: from.model } : {}) } } : {}),
      ...(reports ? { reports } : {}),
      ts: Date.now(),
    });
    this.setState('running');
    this.lastActivity = Date.now();
    const message = reports ? reportsMessage(reports) : from ? withBrief(text, from) : text;
    // Just switched: the new agent reads the conversation so far first. The chat shows only what was typed.
    const said = this.handover ? withHandover(message, this.handover) : message;
    this.handover = undefined;
    this.run.prompt(id, said).catch((err: unknown) => {
      this.notice('error', err instanceof Error ? err.message : String(err));
      this.setState('idle');
    });
    bus.emit('sessions_changed');
  }

  async interrupt(): Promise<void> {
    if (this.state !== 'running') return;
    await this.run.interrupt();
  }

  async setMode(mode: PermissionMode): Promise<void> {
    if (this.provider === 'antigravity') {
      if (mode === 'auto') throw new Error('Antigravity does not support Auto in Clack.');
      if (this.state === 'running') throw new Error('Wait for Antigravity to finish before changing permissions.');
    }
    this.mode = mode;
    if (childEntry(this.sessionId)) updateChild(this.sessionId, { mode });
    await this.run.setMode(mode);
    this.emitMeta();
  }

  /**
   * Switches model and effort, and provider before the chat has started. Takes
   * effect from the next message. `remember` makes it the choice for new chats
   * too, as a choice in the message box does; a sub session's model does not.
   */
  async configure(prefs: Prefs, remember = true): Promise<void> {
    const provider = prefs.provider ?? this.provider;
    if (this.state === 'running') throw new Error(`Wait for ${agentName(this.provider)} to finish before changing the model or effort.`);
    const switching = provider !== this.provider;
    const changingModel = switching || prefs.model !== this.model;
    if (switching) {
      // Check availability before tearing down the current agent.
      backend(provider);
      const started = this.savedOnDisk || this.items.some((item) => item.kind === 'user');
      const from = this.provider;
      const fromModel = this.activeModel ?? this.model ?? undefined;
      await this.run.settle();
      this.provider = provider;
      if (provider === 'antigravity' && this.mode !== 'plan') this.mode = 'default';
      this.model = prefs.model;
      this.effort = prefs.effort;
      this.activeModel = undefined;
      this.context = undefined;
      this.run = this.makeRun();
      if (started) {
        // The new agent starts with an empty memory: it is handed the conversation with the next message.
        this.handover = buildHandover(this.items, from, fromModel, this.cwd);
        this.addItem({
          kind: 'divider',
          id: randomUUID(),
          from,
          to: provider,
          ...(fromModel ? { fromModel } : {}),
          ...(prefs.model ? { toModel: prefs.model } : {}),
          ts: Date.now(),
        });
        this.log('notice', `Switched from ${agentName(from)} to ${agentName(provider)}`);
      }
    } else {
      await this.run.configure(prefs.model, prefs.effort);
      if (prefs.model !== this.model) {
        this.activeModel = undefined;
        if (this.provider === 'antigravity') this.context = undefined;
      }
      this.model = prefs.model;
      this.effort = prefs.effort;
    }
    if (changingModel) selectAvatar(this.avatars, provider, castingFor(this.chatId));
    const save = remember ? savePrefs : saveSessionPrefs;
    save(this.sessionId, { provider, model: prefs.model, effort: prefs.effort }, this.avatars);
    if (changingModel) {
      // The parent can be showing this sub session's card in another pane.
      const parent = childEntry(this.chatId)?.parent;
      if (parent) liveSession(parent)?.refresh();
      bus.emit('sessions_changed');
    }
    this.log('notice', `Model set to ${prefs.model ?? 'default'}, effort ${prefs.effort ?? 'default'}`);
    this.emitMeta();
  }

  resolvePermission(id: string, decision: PermissionDecision, answers?: Record<string, string>): void {
    const request = this.requests.get(id);
    if (!request) return;
    const own = this.own.get(id);
    if (own) {
      this.log('permission', `${decision === 'allow' ? 'Allowed' : answers?.note ? 'Answered' : 'Held off'}: ${request.title ?? request.toolName}`);
      this.own.delete(id);
      this.answered(id);
      own(decision, answers);
      return;
    }
    const verdict = decision === 'deny' ? 'Denied' : decision === 'always' ? 'Always allowed' : 'Allowed';
    this.log('permission', `${verdict}: ${request.toolName} ${clip(JSON.stringify(request.input), 500)}`);
    this.run.answer(id, decision, answers);
  }

  /**
   * Shows a card of Clack's own (such as the one before sub sessions are
   * started) and waits for the person's answer. A turn that ends first
   * answers it with a deny, marked abandoned.
   */
  askClack(request: PermissionRequest): Promise<{ decision: PermissionDecision; answers?: Record<string, string> }> {
    return new Promise((resolve) => {
      this.own.set(request.id, (decision, answers) => resolve({ decision, ...(answers ? { answers } : {}) }));
      this.ask(request);
    });
  }

  /** Clack's own cards still open when the turn they belong to ends: no one will act on the answer. */
  private dropOwnCards(): void {
    for (const [id, done] of [...this.own]) {
      this.own.delete(id);
      this.answered(id);
      done('deny', { abandoned: '1' });
    }
  }

  /** Sends the chat's header again: its relatives changed (a sub session started, finished or reported). */
  refresh(): void {
    this.emitMeta();
  }

  /** Stops the agent's process. The conversation stays, and the next prompt resumes it. */
  shutdown(): void {
    this.run.shutdown();
  }

  /** Stops the agent's process and waits for it to go. The next prompt starts it again. */
  async stopProcess(): Promise<void> {
    await this.run.settle();
  }

  /** Tells anyone looking at the chat that its folder was deleted. */
  folderGone(): void {
    this.emitMeta();
    this.notice('info', `The folder ${folderLabel(this.cwd)} was deleted. Recreate it or change this chat's folder to carry on.`);
  }

  /** Gives the chat a title of the person's choosing, in every provider's record of it. */
  async rename(title: string): Promise<void> {
    for (const segment of this.segments) await backend(segment.provider).rename(segment.sessionId, title);
    // Named before its first message: the agent's conversation gets the name once it is saved.
    if (!this.segments.length) this.namedEarly = true;
    this.title = title;
    noteChat(this.sessionId, { title });
    this.emitMeta();
    bus.emit('sessions_changed');
  }

  /**
   * Makes the chat work in another folder from the next message on. Nothing
   * in either folder is moved or copied: only where the agent runs changes.
   */
  async move(cwd: string): Promise<void> {
    if (this.state === 'running') throw new Error(`Wait for ${agentName(this.provider)} to finish before changing the folder.`);
    if (cwd === this.cwd) return;
    await this.run.settle();
    await this.run.relocate(cwd);
    this.cwd = cwd;
    saveMovedFolder(this.sessionId, folderLabel(cwd));
    noteChat(this.sessionId, { cwd });
    this.gitSummary = undefined;
    this.lookAtGitSoon(0);
    this.emitMeta();
    this.notice('info', `This chat now works in the folder ${folderLabel(cwd)}.`);
    bus.emit('sessions_changed');
  }

  /**
   * Looks at the folder's git repository again after a moment. Calls close together, such as one
   * per tool the agent runs, end up as a single look.
   */
  private lookAtGitSoon(delay = 1500): void {
    clearTimeout(this.gitTimer);
    this.gitTimer = setTimeout(() => void this.gitDetail().catch(() => undefined), delay);
    this.gitTimer.unref?.();
  }

  /** What is changed and not committed in the folder's repository; null when it is not in one. */
  async gitDetail(): Promise<GitStatus | null> {
    const status = await gitStatus(this.cwd);
    const next: GitSummary | undefined = status
      ? { files: status.files, untracked: status.untracked, added: status.added, deleted: status.deleted, checkedAt: status.checkedAt }
      : undefined;
    const before = this.gitSummary;
    this.gitSummary = next;
    const same =
      before?.files === next?.files &&
      before?.untracked === next?.untracked &&
      before?.added === next?.added &&
      before?.deleted === next?.deleted;
    if (!same) this.emitMeta();
    // While someone has the chat open, files changed outside it (a terminal, an editor) show up too.
    if (status && this.listeners.size) this.lookAtGitSoon(20_000);
    return status;
  }

  /** Stops one piece of background work. The agent then reports it as stopped. */
  async stopTask(taskId: string): Promise<void> {
    this.log('notice', `Stopping background task ${taskId}`);
    await this.run.stopTask(taskId);
  }

  /** Creates this chat's folder again, empty, after it was deleted. */
  async restoreFolder(): Promise<void> {
    if (isFolder(this.cwd)) return;
    await recreateFolder(this.cwd);
    this.emitMeta();
    this.notice('info', `The folder ${folderLabel(this.cwd)} was created again. Files that were in it are not back.`);
    bus.emit('sessions_changed');
  }

  /** Ends the chat for good: stops its process and tells anyone looking at it. */
  async discard(): Promise<void> {
    this.dropOwnCards();
    for (const id of [...this.requests.keys()]) this.run.answer(id, 'deny');
    await this.run.settle();
    const gone: ServerMessage = { t: 'error', sessionId: this.sessionId, message: 'This chat was deleted.' };
    for (const listener of this.listeners) listener(gone);
    this.listeners.clear();
  }

  /** Every provider conversation this chat is made of, for listing and deleting. */
  get parts(): readonly Segment[] {
    return this.segments;
  }

  /**
   * What fills the context window. A chat without a running process may get
   * one: some providers have to be running to count.
   */
  async contextDetail(): Promise<ContextDetail> {
    this.lastActivity = Date.now();
    if (this.run.compactPending && this.quiet) await this.applyCompactLimit();
    return this.run.contextDetail();
  }

  /**
   * Where the agent compacts this chat's conversation on its own, in tokens; null leaves it to the agent.
   * The agents read it only when they start, so an agent that is running is started again with it: now
   * if nothing is going on, or else once a message is sent and nothing is.
   */
  async setCompactLimit(limit: number | null): Promise<void> {
    if (this.provider === 'antigravity') throw new Error('Antigravity manages its own context window.');
    if (limit === this.compactLimit) return;
    this.compactLimit = limit;
    saveCompactLimit(this.sessionId, limit);
    this.log('notice', `Auto-compact ${limit === null ? 'left to the agent' : `set to ${limit.toLocaleString('en-US')} tokens`}`);
    if (this.quiet) await this.applyCompactLimit();
    this.emitMeta();
  }

  private async applyCompactLimit(): Promise<void> {
    await this.run.applyCompactLimit();
    this.emitMeta();
  }

  // ---- what the agent reports (RunHost) -------------------------------------

  running(): void {
    this.lastActivity = Date.now();
    this.setState('running');
  }

  turnEnded(): void {
    this.lastActivity = Date.now();
    this.nameConversation();
    void this.rememberTurn().catch(() => undefined);
    this.dropOwnCards();
    this.setState('idle');
    bus.emit('sessions_changed');
    this.lookAtGitSoon(300);
  }

  processEnded(): void {
    this.dropOwnCards();
    for (const id of [...this.requests.keys()]) this.answered(id);
    this.clearDrafts();
    this.setState('idle');
    this.emitMeta();
    bus.emit('sessions_changed');
  }

  saved(): void {
    this.lastActivity = Date.now();
    const id = this.run.sessionId;
    if (!id) return;
    const last = this.segments.at(-1);
    if (last && last.provider === this.run.provider && last.sessionId === id) return;
    if (!prefsFor(this.sessionId)) {
      saveSessionPrefs(this.sessionId, { provider: this.provider, model: this.model, effort: this.effort });
    }
    this.segments.push({ provider: this.run.provider, sessionId: id, startedAt: Date.now(), ...(this.model ? { model: this.model } : {}) });
    saveSegments(this.sessionId, this.segments, { cwd: this.cwd, named: this.namedEarly, ...(this.title ? { title: this.title } : {}) });
    // A conversation started after a switch would be titled by its first message, the handover: it gets the chat's title.
    // So does a chat's first conversation when the chat was named before its first message.
    if ((this.segments.length > 1 || this.namedEarly) && this.title) {
      this.unnamed = { provider: this.run.provider, sessionId: id };
      this.nameConversation();
    }
    this.namedEarly = false;
  }

  /**
   * Gives the agent's new conversation the chat's name. Claude may not have
   * written the conversation to disk yet when its first reply starts, so a
   * name it refuses then is given again when the turn ends.
   */
  private nameConversation(): void {
    const target = this.unnamed;
    if (!target || !this.title) return;
    const title = this.title;
    void backend(target.provider).rename(target.sessionId, title).then(
      () => {
        if (this.unnamed === target) this.unnamed = undefined;
      },
      () => undefined,
    );
  }

  setActiveModel(model: string | undefined): void {
    if (!model || model === this.activeModel) return;
    this.activeModel = model;
    this.emitMeta();
  }

  adoptMode(mode: PermissionMode, note?: string): void {
    if (note) this.notice('info', note);
    if (mode === this.mode) return;
    this.mode = mode;
    this.emitMeta();
  }

  setContext(usage: ContextUsage): void {
    this.context = usage;
    this.emitMeta();
  }

  cacheUsed(report: CacheReport): void {
    this.cache = addReport(this.cache, this.provider, report);
    this.emitMeta();
  }

  /** The figures from the provider's log, for a chat opened after a restart; anything heard since wins. */
  restoreCache(cache: CacheInfo): void {
    if (this.cache || cache.provider !== this.provider) return;
    this.cache = cache;
    this.emitMeta();
  }

  tasksChanged(): void {
    this.emitMeta();
  }

  startDraft(kind: Draft['kind'], text: string): string {
    const draft: Draft = { id: randomUUID(), kind, text };
    this.drafts.push(draft);
    this.emit({ t: 'draft', draft });
    return draft.id;
  }

  appendDraft(id: string, text: string): void {
    const draft = this.drafts.find((d) => d.id === id);
    if (!draft || !text) return;
    draft.text += text;
    this.emit({ t: 'draft_delta', id, text });
  }

  endDraft(id: string): void {
    this.emit({ t: 'draft_end', id });
  }

  /** Removes and returns the oldest draft of a kind, once its finished content has arrived. */
  takeDraft(kind: Item['kind']): string | undefined {
    const index = this.drafts.findIndex((d) => d.kind === kind);
    if (index === -1) return undefined;
    return this.drafts.splice(index, 1)[0]!.id;
  }

  clearDrafts(): void {
    if (!this.drafts.length) return;
    this.drafts = [];
    this.emit({ t: 'drafts_clear' });
  }

  private signParent(item: Item): void {
    if (item.kind !== 'user' || !item.from) return;
    const from = item.from;
    if (!from.persona && item.ts !== undefined) {
      const ts = item.ts;
      from.persona = avatarsFor(from.chatId)?.findLast(entry => entry.since <= ts)?.persona;
    }
    if (from.persona) from.persona = catalogAvatar(from.persona, from.provider, 'lead');
  }

  addItem(item: Item, replaces?: string): void {
    this.signParent(item);
    if (isReply(item)) {
      const current = this.avatars.at(-1)!;
      const parent = 'parent' in item && item.parent ? this.tools.get(item.parent) : undefined;
      item.persona = parent?.persona ?? current.persona;
      if (!current.firstItem && item.persona === current.persona) {
        current.firstItem = item.id;
        saveAvatars(this.sessionId, this.avatars);
      }
    }
    this.items.push(item);
    if (item.kind === 'tool') this.tools.set(item.id, item);
    // Everything added here is new activity; history loaded from disk never passes through.
    if (item.kind === 'user') this.log('prompt', item.text);
    else if (item.kind === 'text') {
      this.log('response', item.text);
      // Diagrams in a reply are kept in data/diagrams/<chat>/, never in the chat's folder.
      void keepDiagrams(this.sessionId, item.text, { reply: item.id, provider: this.provider, ...(this.activeModel ?? this.model ? { model: (this.activeModel ?? this.model)! } : {}) });
    }
    else if (item.kind === 'tool') this.log('tool', `${item.name} ${clip(JSON.stringify(item.input))}`);
    else if (item.kind === 'notice') this.log('notice', item.text, item.level === 'error');
    this.emit({ t: 'item', item, ...(replaces ? { replaces } : {}) });
  }

  updateItem(item: Item): void {
    const index = this.items.findIndex((existing) => existing.id === item.id);
    if (index === -1) return this.addItem(item);
    item.persona ??= this.items[index]!.persona;
    this.items[index] = item;
    if (item.kind === 'tool') this.tools.set(item.id, item);
    this.emit({ t: 'item', item, replaces: item.id });
  }

  private turnPlan(turnId: string, stamp: Stamp): PlanItem {
    const id = planId(this.provider, turnId);
    const existing = this.items.findLast(item => item.id === id);
    return existing?.kind === 'plan' ? existing : { kind: 'plan', id, steps: [], ts: Date.now(), ...stamp };
  }

  updatePlan(turnId: string, patch: Partial<PlanContent>, stamp: Stamp = {}): PlanItem {
    const before = this.turnPlan(turnId, stamp);
    if (patch.steps) patch = { ...patch, steps: markStarts(before.steps, patch.steps, this.items.findLast((item) => item.kind !== 'plan')?.id) };
    const item = { ...before, ...patch, model: before.model ?? stamp.model ?? this.activeModel ?? this.model ?? undefined };
    this.updateItem(item);
    if (this.run.sessionId) {
      try {
        savePlan(this.provider, this.run.sessionId, item, {
          chatId: this.sessionId, chatTitle: this.title, folder: folderLabel(this.cwd),
        });
      } catch (err) {
        this.log('notice', `Could not save plan progress: ${String(err)}`, true);
      }
    }
    return item;
  }

  appendPlan(turnId: string, text: string, stamp: Stamp = {}): void {
    if (!text) return;
    const item = this.turnPlan(turnId, stamp);
    if (item.markdown === undefined) {
      this.updateItem({ ...item, markdown: text });
    } else {
      item.markdown += text;
      this.emit({ t: 'plan_delta', id: item.id, text });
    }
  }

  tool(id: string): ToolItem | undefined {
    return this.tools.get(id);
  }

  toolResult(id: string, text: string, isError: boolean): void {
    const tool = this.tools.get(id);
    if (!tool) return;
    tool.result = { text, isError };
    this.log('tool_result', `${tool.name}: ${clip(text)}`, isError);
    this.emit({ t: 'tool_result', id, text, isError });
    // Any tool may have changed files (a shell command as much as an edit), so the repository is looked at again.
    this.lookAtGitSoon();
  }

  ask(request: PermissionRequest): void {
    this.requests.set(request.id, request);
    this.emit({ t: 'permission', request });
    // The Active list shows the chat as waiting for you.
    if (this.requests.size === 1) bus.emit('sessions_changed');
  }

  answered(id: string): void {
    if (!this.requests.delete(id)) return;
    this.emit({ t: 'permission_done', id });
    if (this.requests.size === 0) bus.emit('sessions_changed');
  }

  notice(level: 'info' | 'error', text: string): void {
    if (this.state === 'running') {
      if (level === 'error') this.turnOutcome = 'failed';
      else if (text === 'Stopped.' && this.turnOutcome === 'done') this.turnOutcome = 'stopped';
    }
    this.addItem({ kind: 'notice', id: randomUUID(), level, text, ts: Date.now() });
  }

  log(kind: LogKind, text: string, error = false): void {
    log({
      sessionId: this.sessionId,
      folder: folderLabel(this.cwd),
      provider: this.provider,
      kind,
      text,
      ...(kind === 'response' && this.activeModel ? { model: this.activeModel } : {}),
      ...(error ? { error: true } : {}),
    });
  }

  filesChanged(delay?: number): void {
    this.lookAtGitSoon(delay);
  }

  /** The repository it works in is on another branch now: the branch it shows, and what is changed, are read again. */
  branchSwitched(): void {
    this.emitMeta();
    this.lookAtGitSoon(0);
  }

  resnapshot(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  // ---- plumbing -------------------------------------------------------------

  private emit(event: SessionEvent): void {
    const msg: ServerMessage = { t: 'event', sessionId: this.sessionId, event };
    for (const listener of this.listeners) listener(msg);
  }

  private emitMeta(): void {
    this.emit({ t: 'meta', meta: this.meta() });
  }

  private setState(state: SessionState): void {
    if (this.state === state) return;
    const was = this.state;
    this.state = state;
    if (state === 'running') {
      this.turnStartedAt = Date.now();
      this.turnOutcome = 'done';
    }
    // A reply is done (or stopped, or failed): it waits in the Active list until someone opens the chat.
    if (was === 'running' && state === 'idle') {
      recordTurn({
        start: this.turnStartedAt,
        end: Date.now(),
        chat: this.sessionId,
        provider: this.provider,
        ...(this.activeModel ?? this.model ? { model: (this.activeModel ?? this.model)! } : {}),
        cwd: this.cwd,
        outcome: this.turnOutcome,
      });
      markFinished(this.sessionId);
      bus.emit('sessions_changed');
      bus.emit('turn_ended', this.sessionId);
    }
    this.emitMeta();
  }

  /** The chat is on someone's screen: its finished reply has been seen. */
  seen(): void {
    if (this.state !== 'running' && markSeen(this.sessionId)) bus.emit('sessions_changed');
  }
}

// ---- registry ---------------------------------------------------------------

const live = new Map<string, LiveSession>();
const loading = new Map<string, Promise<LiveSession>>();

/** A new chat in a folder, on the agent it should start on (see startingProvider). */
export function createSession(cwd: string, provider?: Provider, chatId: string = randomUUID(), parentId?: string): LiveSession {
  const prefs = defaultPrefs(provider);
  const session = new LiveSession({ chatId, cwd, prefs, segments: [], parentId });
  live.set(chatId, session);
  // Written down at once: a chat left before its first message is still there to come back to.
  startChat(chatId, { cwd, provider: session.provider });
  return session;
}

/** How long a new chat that nothing was ever typed in is kept: after that, its record goes. */
const UNTYPED_KEPT_MS = 60 * 60_000;

/** A new chat with nothing sent yet: listed while something is typed in it. */
function isUnstarted(chatId: string): boolean {
  const record = recordOf(chatId);
  return !!record && !record.segments.length;
}

// Typing in a new chat, or clearing what was typed there, puts it on the list or takes it off.
const drafted = new Set(Object.keys(listDrafts()));
draftsBus.on('changed', (chatId: string, draft: unknown) => {
  const had = drafted.has(chatId);
  if (draft) drafted.add(chatId);
  else drafted.delete(chatId);
  if (had !== !!draft && isUnstarted(chatId)) bus.emit('sessions_changed');
});

/** The avatar at work in a chat now: the open chat's, or the one saved with it. */
export function personaOf(chatId: string): ModelAvatar | undefined {
  return liveSession(chatId)?.persona ?? avatarsFor(chatId.toLowerCase())?.at(-1)?.persona ?? avatarsFor(chatId)?.at(-1)?.persona;
}

/** A chat in memory, if it is there; nothing is read from disk. */
export function liveSession(chatId: string): LiveSession | undefined {
  return live.get(chatId.toLowerCase()) ?? live.get(chatId);
}

/** How many chats' agents are writing a reply right now. */
export function runningChats(): LiveSession[] {
  return [...live.values()].filter((session) => session.state === 'running');
}

/** A chat whose agent is at work in a folder (replying, or waiting on a question), if there is one. */
export function chatWorkingIn(dir: string): LiveSession | undefined {
  return [...live.values()].find((session) => insideDir(session.cwd, dir) && (session.state === 'running' || session.hasPending));
}

/** A repository switched branch: the chats in it show the new one. */
export function branchSwitchedIn(repo: string): void {
  for (const session of live.values()) if (insideDir(session.cwd, repo)) session.branchSwitched();
  bus.emit('sessions_changed');
}

/** Returns the session if it is already in memory, otherwise loads its transcript from disk. */
export function openSession(sessionId: string): Promise<LiveSession> {
  if (!UUID.test(sessionId)) return Promise.reject(new Error('Invalid session id'));
  const existing = live.get(sessionId);
  if (existing && (existing.inUse || !existing.savedOnDisk)) return Promise.resolve(existing);
  let pending = loading.get(sessionId);
  if (!pending) {
    pending = reopen(sessionId, existing).finally(() => loading.delete(sessionId));
    loading.set(sessionId, pending);
  }
  return pending;
}

async function reopen(id: string, existing?: LiveSession): Promise<LiveSession> {
  if (existing) {
    const unchanged = await existing.historyUnchanged();
    if (live.get(id) !== existing) throw new Error('Session no longer available');
    if (unchanged || existing.inUse) return existing;
    live.delete(id);
  }
  return loadFromDisk(id);
}

/**
 * A chat with no record of its own is one provider's conversation under its
 * own id: every chat from before Codex, and conversations started elsewhere
 * (the claude, codex or agy command) in a folder clack knows.
 */
async function plainSession(chatId: string): Promise<StoredSession | undefined> {
  for (const b of backends()) {
    const found = await b.find(chatId).catch(() => undefined);
    if (found) return found;
  }
  return undefined;
}

async function loadFromDisk(chatId: string): Promise<LiveSession> {
  // A new chat whose first message is not sent yet: nothing to read back, only where it works.
  const unstarted = recordOf(chatId);
  if (unstarted && !unstarted.segments.length) {
    if (!unstarted.cwd || !insideRoots(unstarted.cwd)) throw new Error('Session not found');
    const provider = unstarted.provider ?? 'claude';
    const session = new LiveSession({
      chatId,
      cwd: currentCwd(chatId, unstarted.cwd),
      prefs: prefsFor(chatId) ?? defaultPrefs(provider),
      segments: [],
      title: unstarted.title,
    });
    // A name it was given before the restart still goes to its conversation once that is saved.
    session.namedEarly = !!unstarted.title;
    live.set(chatId, session);
    return session;
  }
  const recorded = segmentsOf(chatId);
  const plain = recorded ? undefined : await plainSession(chatId);
  const segments: Segment[] | undefined = recorded ?? (plain && [{ provider: plain.provider, sessionId: chatId, startedAt: plain.lastModified }]);
  if (!segments?.length) throw new Error('Session not found');
  const last = segments.at(-1)!;
  const record = recordOf(chatId);
  // The provider's own record says where the chat works; clack's record stands in where the provider's list misses it.
  const current = backends().find(b => b.provider === last.provider);
  const providerSession = plain ?? await current?.find(last.sessionId).catch(() => undefined);
  const info = providerSession ??
    (record?.cwd ? { cwd: record.cwd, title: record.title } : undefined);
  // Sessions from anywhere else on this computer are treated as if they did not exist.
  if (!info?.cwd || !insideRoots(info.cwd)) throw new Error('Session not found');
  const items: Item[] = [];
  const versions: (TranscriptVersion | undefined)[] = [];
  let before: Segment | undefined;
  for (const segment of segments) {
    if (before && before.provider !== segment.provider) {
      items.push({
        kind: 'divider',
        id: `${segment.sessionId}:switch`,
        from: before.provider,
        to: segment.provider,
        ...(before.model ? { fromModel: before.model } : {}),
        ...(segment.model ? { toModel: segment.model } : {}),
        ts: segment.startedAt,
      });
    }
    // A provider that is switched off now still has its part of the chat on disk, but cannot read it back.
    let part: Item[];
    try {
      const agent = backend(segment.provider);
      const stored = segment === last ? providerSession : await agent.find(segment.sessionId);
      // Check before reading: a concurrent append must invalidate this copy on the next open.
      const version = await transcriptVersion(stored);
      part = await agent.history(segment.sessionId, stored);
      versions.push(version);
    } catch (err) {
      versions.push(undefined);
      part = [{ kind: 'notice', id: `${segment.sessionId}:missing`, level: 'error', text: `This part of the chat could not be read (${err instanceof Error ? err.message : String(err)}).` }];
    }
    for (const item of part) {
      if (item.kind === 'user') {
        // The conversation handed over at a switch is for the agent, not for reading again here.
        item.text = stripHandover(item.text).text;
        // A sub session's task from its parent, and children's reports passed on to a parent, show as what they are.
        const reports = parseReports(item.text);
        if (reports) {
          item.text = '';
          item.reports = reports;
        } else {
          const brief = stripBrief(item.text);
          if (brief.from) {
            item.text = brief.text;
            item.from = brief.from;
          }
        }
      }
      items.push(item);
    }
    before = segment;
  }
  const session = new LiveSession({
    chatId,
    cwd: currentCwd(chatId, info.cwd),
    prefs: prefsFor(chatId) ?? {
      provider: last.provider,
      model: last.provider !== 'claude' ? providerSession?.model ?? last.model ?? null : null,
      effort: providerSession?.effort ?? null,
    },
    segments: [...segments],
    versions,
    items,
    title: record?.title ?? info.title,
  });
  live.set(chatId, session);
  // How warm the cache still is: read from the provider's log in the background, so opening does not wait for it.
  void current?.cacheHistory?.(last.sessionId, providerSession?.transcriptPath)
    .then((cache) => cache && session.restoreCache(cache))
    .catch(() => undefined);
  return session;
}

/**
 * Where a saved chat works. For a chat that was moved, clack's own record
 * wins over what the transcript says, as long as that folder still exists
 * under data/sessions.
 */
function currentCwd(chatId: string, recorded: string): string {
  const moved = movedFolder(chatId);
  if (!moved) return recorded;
  const cwd = resolve(config.sessionsDir, moved);
  return insideRoots(cwd) ? cwd : recorded;
}

/** Trims a title someone typed to something that fits on a line. */
function cleanTitle(title: unknown): string {
  const clean = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  if (!clean) throw new Error('A chat needs a name.');
  return clean;
}

/**
 * A copy of a chat to take another way: each agent's part of it is copied by
 * that agent (Claude Code's forkSession, Codex's thread/fork), so the fork has
 * the whole conversation, works in the same folder on the same model, and the
 * original is left as it is. Returns the new chat's id.
 */
export async function forkChat(chatId: string): Promise<string> {
  const source = await openSession(chatId);
  if (source.state === 'running') throw new Error(`Wait for ${agentName(source.provider)} to finish before forking this chat.`);
  if (!source.parts.length) throw new Error('There is nothing in this chat to fork yet: send it a message first.');
  const title = `${source.title ?? 'Untitled'} (fork)`.slice(0, 120);
  const segments: Segment[] = [];
  for (const part of source.parts) {
    const id = await backend(part.provider).fork(part.sessionId, title);
    segments.push({ ...part, sessionId: id });
  }
  // A chat of one Claude conversation goes by that conversation's id, as every such chat does; any other gets one of its own.
  const only = segments.length === 1 && segments[0]!.provider === 'claude' ? segments[0]!.sessionId : undefined;
  const forkId = only ?? randomUUID();
  saveSegments(forkId, segments, { cwd: source.cwd, title });
  const avatars = structuredClone(avatarsFor(chatId) ?? []);
  selectAvatar(avatars, source.provider, castingFor(forkId));
  saveSessionPrefs(forkId, { provider: source.provider, model: source.model, effort: source.effort }, avatars);
  saveCompactLimit(forkId, source.compactLimit);
  // It works where the original works now, even if the conversation was started in another folder.
  saveMovedFolder(forkId, folderLabel(source.cwd));
  noteFork(forkId, chatId, source.title ?? 'Untitled');
  source.log('notice', `Forked into a new chat (${forkId})`);
  bus.emit('sessions_changed');
  return forkId;
}

export async function renameChat(sessionId: string, title: unknown): Promise<void> {
  await (await openSession(sessionId)).rename(cleanTitle(title));
}

/** Makes a chat work in a folder under data/sessions, creating the folder if the name is new. */
export async function moveChat(sessionId: string, folder: unknown): Promise<void> {
  const session = await openSession(sessionId);
  await session.move(await ensureFolder(folder, true));
}

/** A chat's own auto-compact limit, in tokens, or null to leave it to the agent. */
export async function setCompactLimit(sessionId: string, limit: unknown): Promise<void> {
  if (limit !== null && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < MIN_COMPACT_LIMIT || limit > MAX_COMPACT_LIMIT)) {
    throw new Error(`The auto-compact limit is a whole number of tokens, from ${MIN_COMPACT_LIMIT.toLocaleString('en-US')} to ${MAX_COMPACT_LIMIT.toLocaleString('en-US')}.`);
  }
  await (await openSession(sessionId)).setCompactLimit(limit);
}

/** What fills a chat's context window right now. */
export async function contextDetail(sessionId: string): Promise<ContextDetail> {
  return (await openSession(sessionId)).contextDetail();
}

/** One changed file's diff, in a chat's git repository. */
export async function gitDiff(sessionId: string, change: { path: unknown; from?: unknown; area: unknown; context?: unknown }, whole: boolean): Promise<GitDiff> {
  return gitFileDiff((await openSession(sessionId)).cwd, change, whole);
}

/** What is changed and not committed in a chat's git repository; null when it is not in one. */
export async function gitDetail(sessionId: string, focus?: string): Promise<GitStatus | null> {
  const session = await openSession(sessionId);
  // A device's folder focus must not replace the repository totals broadcast to other devices.
  return focus === undefined ? session.gitDetail() : gitStatus(session.cwd, resolve(config.sessionsDir, focus));
}

/** Stops one piece of background work in a chat. */
export async function stopTask(sessionId: string, taskId: unknown): Promise<void> {
  if (typeof taskId !== 'string' || !taskId) throw new Error('Which task?');
  await (await openSession(sessionId)).stopTask(taskId);
}

/** Creates a chat's deleted folder again, so the chat can carry on. */
export async function restoreFolder(sessionId: string): Promise<void> {
  await (await openSession(sessionId)).restoreFolder();
}

/** Puts a chat away, or takes it back out. Its conversation and files are untouched either way. */
export async function setArchived(sessionId: string, archived: boolean): Promise<void> {
  const session = await openSession(sessionId);
  if (!session.savedOnDisk) throw new Error('This chat has nothing saved yet. Delete it instead.');
  for (const part of session.parts) await backend(part.provider).setArchived(part.sessionId, archived);
  bus.emit('sessions_changed');
}

function hasImported(parts: readonly Segment[]) {
  return parts.some(part => part.provider === 'antigravity' && importedAntigravity(part.sessionId));
}

/** Deletes a chat's conversation for good, on every provider it ran on. The files in its folder stay. */
export async function deleteChat(sessionId: string): Promise<'archived' | 'deleted'> {
  const session = await openSession(sessionId);
  if (hasImported(session.parts)) {
    // Preserve every segment of a mixed chat, along with its children and artifacts.
    await setArchived(sessionId, true);
    return 'archived';
  }
  // A sub session: the chat that started it lists one fewer in its header.
  const parent = childEntry(sessionId)?.parent;
  await session.discard();
  live.delete(sessionId);
  for (const part of session.parts) {
    await importSnapshot(snapshotName(part.provider, part.sessionId), {
      chatId: sessionId, chatTitle: session.title, folder: folderLabel(session.cwd),
    });
    await backend(part.provider).remove(part.sessionId);
    forgetPlans(part.provider, part.sessionId);
  }
  forgetSession(sessionId);
  forgetChat(sessionId);
  forgetRelations(sessionId);
  forgetDraft(sessionId);
  markSeen(sessionId);
  await forgetDiagrams(sessionId);
  if (parent) liveSession(parent)?.refresh();
  bus.emit('sessions_changed');
  return 'deleted';
}

/**
 * Deletes a folder under data/sessions, with every file and folder in it, for
 * good. Not while a chat working there is busy. The chats that worked in it
 * are kept: they show as having lost their folder, which can be made again.
 */
export async function deleteFolder(name: unknown): Promise<void> {
  const path = await existingFolder(name);
  const inside = [...live.values()].filter((session) => insideDir(session.cwd, path));
  if (inside.some((session) => session.state === 'running' || session.hasPending || session.hasBackgroundWork)) {
    throw new Error('A chat in this folder is still working. Stop it or wait for it to finish first.');
  }
  // Their agents' processes would be left in a folder that is gone; they start again on the next message.
  await Promise.all(inside.map((session) => session.stopProcess()));
  await removeFolder(path);
  for (const session of inside) session.folderGone();
  bus.emit('sessions_changed');
}

/**
 * Takes a folder outside data/sessions off clack's list. Its files stay. Not
 * while a chat working there is busy. Its chats leave the sidebar, and come
 * back if the folder is added again.
 */
export async function forgetRoot(path: unknown): Promise<void> {
  if (typeof path !== 'string') throw new Error('Which folder?');
  const inside = [...live.values()].filter((session) => insideDir(session.cwd, path));
  if (inside.some((session) => session.state === 'running' || session.hasPending || session.hasBackgroundWork)) {
    throw new Error('A chat in this folder is still working. Stop it or wait for it to finish first.');
  }
  removeRoot(path);
  await Promise.all(inside.map((session) => session.stopProcess()));
  for (const session of inside) live.delete(session.sessionId);
  bus.emit('sessions_changed');
}

export async function listSummaries(): Promise<SessionSummary[]> {
  // Each provider keeps every conversation on this computer in one place; only
  // the ones that ran in a folder clack knows belong to it.
  const lists = await Promise.all(backends().map((b) => b.list().catch((): StoredSession[] => [])));
  const seen = new Set<string>();
  const summaries: SessionSummary[] = [];
  for (const stored of lists.flat()) {
    if (!insideRoots(stored.cwd)) continue;
    // A chat that switched provider is listed once, by the conversation it carries on in.
    if (isEarlierSegment(stored.provider, stored.sessionId)) continue;
    const chatId = chatOf(stored.provider, stored.sessionId) ?? stored.sessionId;
    if (seen.has(chatId)) continue;
    seen.add(chatId);
    const open = live.get(chatId);
    const cwd = open?.cwd ?? currentCwd(chatId, stored.cwd);
    summaries.push({
      sessionId: chatId,
      provider: open?.provider ?? stored.provider,
      ...(hasImported(segmentsOf(chatId) ?? [{ provider: stored.provider, sessionId: stored.sessionId, startedAt: 0 }]) ? { imported: true } : {}),
      ...(stored.model ? { model: stored.model } : {}),
      title: recordOf(chatId)?.title ?? stored.title ?? open?.title ?? 'Untitled',
      folder: folderLabel(cwd),
      missing: !isFolder(cwd),
      ...(stored.gitBranch ? { gitBranch: stored.gitBranch } : {}),
      lastModified: stored.lastModified,
      running: open?.state === 'running',
      archived: stored.archived,
      ...activityOf(chatId, open),
      ...relationsOf(chatId, open?.provider ?? stored.provider),
    });
  }
  // A chat that switched agent, whose latest part its provider does not list (or not yet): from clack's own record.
  for (const [chatId, record] of allRecords()) {
    if (seen.has(chatId) || !record.cwd || !insideRoots(record.cwd)) continue;
    const last = record.segments.at(-1);
    if (!last) {
      // A new chat whose first message is not sent yet: on the list while something is typed in it.
      const open = live.get(chatId);
      const draft = listDrafts()[chatId];
      // A sub session waiting for its turn is listed (and kept) before its first message is sent.
      const child = childEntry(chatId);
      if (!draft && !open?.items.length && !child) {
        // Made and left without a word: its record goes after a while, unless someone is in it.
        if (!open && Date.now() - (record.createdAt ?? 0) > UNTYPED_KEPT_MS) {
          forgetSession(chatId);
          forgetChat(chatId);
        }
        continue;
      }
      seen.add(chatId);
      const cwd = open?.cwd ?? currentCwd(chatId, record.cwd);
      const provider = open?.provider ?? prefsFor(chatId)?.provider ?? record.provider ?? 'claude';
      summaries.push({
        sessionId: chatId,
        provider,
        title: open?.title ?? record.title ?? child?.title ?? 'New chat',
        folder: folderLabel(cwd),
        missing: !isFolder(cwd),
        lastModified: Math.max(draft?.at ?? 0, open?.lastActivity ?? 0, record.createdAt ?? 0),
        running: open?.state === 'running',
        archived: false,
        ...activityOf(chatId, open),
        ...relationsOf(chatId, provider),
      });
      continue;
    }
    seen.add(chatId);
    const open = live.get(chatId);
    const cwd = open?.cwd ?? record.cwd;
    summaries.push({
      sessionId: chatId,
      provider: open?.provider ?? last.provider,
      ...(hasImported(record.segments) ? { imported: true } : {}),
      ...(last.model ? { model: last.model } : {}),
      title: open?.title ?? record.title ?? 'Untitled',
      folder: folderLabel(cwd),
      missing: !isFolder(cwd),
      lastModified: open?.lastActivity ?? last.startedAt,
      running: open?.state === 'running',
      archived: last.provider === 'antigravity' && !!antigravityMeta(last.sessionId).archived,
      ...activityOf(chatId, open),
      ...relationsOf(chatId, open?.provider ?? last.provider),
    });
  }
  // A brand-new chat is not on disk until its agent has answered once.
  for (const session of live.values()) {
    if (seen.has(session.sessionId) || !session.items.length) continue;
    summaries.push({
      sessionId: session.sessionId,
      provider: session.provider,
      title: session.title ?? 'New chat',
      folder: folderLabel(session.cwd),
      lastModified: session.lastActivity,
      running: session.state === 'running',
      archived: false,
      missing: !isFolder(session.cwd),
      ...activityOf(session.sessionId, session),
      ...relationsOf(session.sessionId, session.provider),
    });
  }
  return summaries.sort((a, b) => b.lastModified - a.lastModified).slice(0, 200);
}

/** How a chat is related to others, for the sidebar: the chat that started it, or the one it was forked from. */
function relationsOf(chatId: string, provider: Provider): Pick<SessionSummary, 'parent' | 'forkOf' | 'reportsWaiting' | 'activity' | 'activityAt' | 'persona'> {
  const parent = childEntry(chatId)?.parent;
  const saved = personaOf(chatId);
  // A plain external chat's provider may only be known when its agent lists it.
  const persona = saved && catalogAvatar(saved, provider, parent ? 'sidekick' : 'lead');
  const fork = forkSource(chatId)?.from;
  const waiting = familyMeta(chatId).reportsWaiting;
  return {
    ...(parent ? { parent } : {}),
    ...(fork ? { forkOf: fork } : {}),
    ...(persona ? { persona } : {}),
    // Its sub sessions' reports wait for the person to send them: it needs them, in the Active list.
    ...(waiting ? { reportsWaiting: waiting, activity: 'waiting' as const, activityAt: Date.now() } : {}),
  };
}

/** What a chat's agent is up to, for the Active list in the sidebar. */
function activityOf(chatId: string, open: LiveSession | undefined): Pick<SessionSummary, 'activity' | 'activityAt'> {
  if (open?.state === 'running') return { activity: open.hasPending ? 'waiting' : 'working', activityAt: open.turnStartedAt };
  const at = unreadSince(chatId);
  return at === undefined ? {} : { activity: 'done', activityAt: at };
}

/** Frees idle agent processes and forgets sessions nobody is looking at. */
function reap(): void {
  const now = Date.now();
  for (const session of live.values()) {
    // Shutting the process down would end its background work too.
    if (loading.has(session.sessionId) || session.state === 'running' || session.hasPending || session.hasBackgroundWork) continue;
    if (now - session.lastActivity < config.idleMs) continue;
    if (session.hasProcess) session.shutdown();
    // A chat looked at lately is kept, so going back to it does not read its whole transcript again.
    if (!session.hasListeners && now - session.lastSeen >= config.idleMs) live.delete(session.sessionId);
  }
}

setInterval(reap, 60_000).unref();

export function shutdownAll(): void {
  for (const session of live.values()) session.shutdown();
  for (const b of backends()) b.shutdown();
}
