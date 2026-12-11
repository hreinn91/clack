import { randomUUID } from 'node:crypto';
import type { ChildChat, ChildPlan, ChildReport, ChildStatus, EffortLevel, PermissionMode, Provider, SessionMeta } from '../../shared/protocol.ts';
import { chatName } from '../../shared/names.mts';
import { provideFamilyTools } from './agents/clackTools.ts';
import { backend, backends } from './agents/registry.ts';
import { recordOf } from './chats.ts';
import { config } from './config.ts';
import { addChild, allChildren, childEntry, childrenOf, forkSource, updateChild, type ChildEntry } from './family.ts';
import { existingFolder, folderLabel, insideRoots } from './folders.ts';
import { bus, createSession, isEffort, isPermissionMode, liveSession, openSession, personaOf, provideFamilyMeta, runningChats } from './sessions.ts';
import type { LiveSession } from './sessions.ts';

// Sub sessions: a chat (the parent) starts other chats, each with a task in a
// folder Clack manages, to spread out work such as the same change in several
// repositories. A child is a chat like any other, listed in the sidebar, which
// the person can open and step into; it reports back with report_to_parent.
//
// - The person is asked first (Start them, Hold off, or a note back to the
//   agent), unless the parent is in Auto mode and starts only a few.
// - A child never runs in a looser mode than its parent, only in folders Clack
//   manages, and never in its parent's own folder. One chat works in a folder at
//   a time; a child waits its turn, and for a free place under the limits in
//   config.children.
// - When all of a parent's children are done, Clack passes their reports on to
//   it as a message, which starts its next turn, unless the plan's limit is
//   close: then they wait in the chat for the person to send.

/** A mistake in a tool call, explained for the agent. */
export class ChildError extends Error {}

const STRICTNESS: Record<PermissionMode, number> = { plan: 0, default: 1, acceptEdits: 2, auto: 3 };
const MODE_NAME: Record<PermissionMode, string> = { plan: 'Plan only', default: 'Ask before changes', acceptEdits: 'Accept file edits', auto: 'Auto' };
/** Waking a parent costs a turn of the plan: at most this many times a day each, then the reports wait for the person. */
const WAKES_PER_DAY = 10;

const agent = (provider: Provider) => (provider === 'codex' ? 'Codex' : 'Claude');

/** A chat's title as known now: the open chat's, or its record's. */
function titleOf(chatId: string): string | undefined {
  return liveSession(chatId)?.title ?? recordOf(chatId)?.title;
}

function refresh(chatId: string): void {
  liveSession(chatId)?.refresh();
  bus.emit('sessions_changed');
}

/** Whether a child is queued, at work, or done (and how). */
export function statusOf(chatId: string, entry: ChildEntry): ChildStatus {
  if (entry.queued) return 'queued';
  const session = liveSession(chatId);
  if (session?.state === 'running') return session.hasPending ? 'waiting' : 'working';
  if (entry.stopped) return 'stopped';
  // Not running and nothing reported: it was cut off (a restart while it worked).
  return entry.report?.status ?? 'stopped';
}

const isBusy = (chatId: string, entry: ChildEntry) => entry.queued || liveSession(chatId)?.state === 'running';

/** Reports from a parent's children not passed on yet, while there is nothing else to wait for. */
function waitingReports(parentId: string): number {
  const kids = childrenOf(parentId);
  if (!kids.length || liveSession(parentId)?.state === 'running') return 0;
  if (kids.some(([id, entry]) => isBusy(id, entry))) return 0;
  return kids.filter(([, entry]) => entry.report && !entry.delivered).length;
}

/** The chats a chat started, as its header and the Sub sessions panel list them. */
export function childChats(parentId: string): ChildChat[] {
  return childrenOf(parentId).map(([id, child]): ChildChat => {
    const session = liveSession(id);
    return {
      chatId: id,
      title: session?.title ?? child.title,
      folder: session ? folderLabel(session.cwd) : child.folder,
      provider: child.provider,
      ...(child.model ? { model: child.model } : {}),
      mode: child.mode,
      status: statusOf(id, child),
      startedAt: child.at,
      ...(child.report ? { report: child.report } : {}),
      ...(personaOf(id) ? { persona: personaOf(id)! } : {}),
    };
  });
}

/** A parent chat's title, for the Sub sessions panel: as known now, or as its children were told. */
export function parentTitle(parentId: string): string {
  return titleOf(parentId) ?? childrenOf(parentId)[0]?.[1].parentTitle ?? 'Untitled';
}

provideFamilyMeta((chatId): Pick<SessionMeta, 'parent' | 'forkOf' | 'children' | 'reportsWaiting'> => {
  const out: Pick<SessionMeta, 'parent' | 'forkOf' | 'children' | 'reportsWaiting'> = {};
  const entry = childEntry(chatId);
  if (entry) {
    const persona = personaOf(entry.parent) ?? entry.parentPersona;
    out.parent = { chatId: entry.parent, title: titleOf(entry.parent) ?? entry.parentTitle, ...(persona ? { persona } : {}) };
  }
  const fork = forkSource(chatId);
  if (fork) out.forkOf = { chatId: fork.from, title: titleOf(fork.from) ?? fork.title };
  const kids = childChats(chatId);
  if (kids.length) out.children = kids;
  const waiting = waitingReports(chatId);
  if (waiting) out.reportsWaiting = waiting;
  return out;
});

// ---- starting -----------------------------------------------------------------

type Planned = ChildPlan & { cwd: string };

/** The folder a child is to work in: one Clack manages, that exists. */
async function folderFor(wanted: unknown, parent: LiveSession): Promise<string> {
  if (typeof wanted !== 'string' || !wanted.trim()) throw new ChildError('Each chat needs a folder: a folder in the sidebar, as it is written there, or its whole path.');
  let cwd: string;
  try {
    cwd = await existingFolder(wanted);
  } catch (err) {
    throw new ChildError(`${err instanceof Error ? err.message : String(err)} Sub sessions can only work in folders Clack manages (data/sessions and the folders added to it).`);
  }
  if (!insideRoots(cwd)) throw new ChildError(`${wanted} is not in a folder Clack manages.`);
  if (cwd === parent.cwd) throw new ChildError(`${wanted} is this chat's own folder: do that work here yourself, and start sub sessions only in other folders.`);
  return cwd;
}

/** The agent and model a child runs on: the one asked for, by its id or its name, or the parent's own. */
async function modelFor(wanted: unknown, parent: LiveSession): Promise<{ provider: Provider; model?: string }> {
  if (wanted === undefined || wanted === null || (typeof wanted === 'string' && !wanted.trim())) {
    return { provider: parent.provider, ...(parent.model ? { model: parent.model } : {}) };
  }
  if (typeof wanted !== 'string') throw new ChildError('A model is given by its name or id, such as "sonnet" or "gpt-6.2-sol".');
  const name = wanted.trim().toLowerCase();
  const known: string[] = [];
  for (const b of backends()) {
    const status = await b.status().catch(() => ({ available: false }));
    if (!status.available) continue;
    const models = await b.models().catch(() => []);
    const found = models.find((model) => model.value.toLowerCase() === name || model.label.toLowerCase() === name);
    if (found) return { provider: b.provider, model: found.value };
    known.push(...models.map((model) => `${model.value} (${b.name})`));
  }
  // A full id the list does not name ("claude-sonnet-5-5"): the agent it belongs to will say if it is wrong.
  if (/^claude-/.test(name) && backends().some((b) => b.provider === 'claude')) return { provider: 'claude', model: wanted.trim() };
  if (/^(gpt-|o\d|codex-)/.test(name) && backends().some((b) => b.provider === 'codex')) return { provider: 'codex', model: wanted.trim() };
  throw new ChildError(`There is no model "${wanted}" here. Models sub sessions can use: ${known.join(', ') || 'none (no agent is signed in)'}.`);
}

/** How much of a plan's current window is used, in percent; 0 when it cannot be told, or the check is off (a limit of 100). */
async function usedPercent(provider: Provider): Promise<number> {
  if (config.children.usageStop >= 100) return 0;
  const usage = await backend(provider).usage(false).catch(() => undefined);
  if (!usage?.available) return 0;
  return Math.max(0, ...usage.windows.map((window) => window.used));
}

/** Reads one chat to start from the tool's input, checking it against the parent. */
async function planOne(raw: unknown, parent: LiveSession, n: number): Promise<Planned> {
  if (!raw || typeof raw !== 'object') throw new ChildError(`Chat ${n} is not a { folder, title, task } object.`);
  const input = raw as Record<string, unknown>;
  const title = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  if (!title) throw new ChildError(`Chat ${n} needs a title: a few words the person will know it by.`);
  const task = typeof input.task === 'string' ? input.task.trim() : '';
  if (task.length < 20) throw new ChildError(`Chat ${n} ("${title}") needs its task written out: what to do, where, what done means, and what to report.`);
  if (task.length > 20_000) throw new ChildError(`Chat ${n} ("${title}") has a task of ${task.length} characters; keep it under 20,000.`);
  const cwd = await folderFor(input.folder, parent);
  const { provider, model } = await modelFor(input.model, parent);
  const effort = input.effort === undefined || input.effort === null || input.effort === '' ? undefined : input.effort;
  if (effort !== undefined && !isEffort(effort)) throw new ChildError(`Chat ${n} ("${title}"): "${String(effort)}" is not an effort level.`);
  const mode = input.mode === undefined || input.mode === null || input.mode === '' ? parent.mode : input.mode;
  if (!isPermissionMode(mode)) throw new ChildError(`Chat ${n} ("${title}"): the mode is one of default, acceptEdits, plan or auto.`);
  if (STRICTNESS[mode] > STRICTNESS[parent.mode]) {
    throw new ChildError(`Chat ${n} ("${title}") cannot run in ${MODE_NAME[mode]}: sub sessions never get more freedom than this chat (${MODE_NAME[parent.mode]}).`);
  }
  return { title, task, cwd, folder: folderLabel(cwd), provider, ...(model ? { model } : {}), ...(effort ? { effort: effort as EffortLevel } : {}), mode };
}

/** The name a chat goes by: its persona's now, or (for one with none yet) one from its id. */
export function nameOf(chatId: string): string {
  return personaOf(chatId)?.name ?? chatName(chatId);
}

async function startChats(parent: LiveSession, args: Record<string, unknown>): Promise<string> {
  if (childEntry(parent.sessionId)) {
    throw new ChildError('This chat was started by another chat, so it cannot start chats of its own. Do the work here, and say in your report what else should be done.');
  }
  if (parent.mode === 'plan') throw new ChildError('This chat is in Plan mode: make the plan first. Sub sessions can be started once the person has approved it.');
  const list = Array.isArray(args.chats) ? args.chats : undefined;
  if (!list?.length) throw new ChildError('Give the chats to start in "chats": a list of { folder, title, task, model?, effort?, mode? }.');
  const earlier = childrenOf(parent.sessionId);
  const limit = config.children.total;
  if (earlier.length + list.length > limit) {
    throw new ChildError(`A chat may start ${limit} sub sessions in all; this one has started ${earlier.length}. Start fewer, or do some of the work here.`);
  }
  const plans: Planned[] = [];
  for (const [i, raw] of list.entries()) plans.push(await planOne(raw, parent, i + 1));
  for (const provider of new Set(plans.map((plan) => plan.provider))) {
    const used = await usedPercent(provider);
    if (used >= config.children.usageStop) {
      throw new ChildError(`The ${agent(provider)} plan has used ${used}% of its current window, and Clack starts no sub sessions past ${config.children.usageStop}%. Do the work here, or try again when the window starts over.`);
    }
  }
  const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim().slice(0, 600) : undefined;

  // Asked first, unless an Auto chat starts only a few.
  if (!(parent.mode === 'auto' && plans.length <= config.children.autoBatch)) {
    const { decision, answers } = await parent.askClack({
      id: randomUUID(),
      toolName: 'start_chats',
      input: {},
      title: `Start ${plans.length} sub ${plans.length === 1 ? 'session' : 'sessions'}?`,
      canAlways: false,
      spawn: { chats: plans.map(({ cwd: _cwd, ...plan }) => plan), ...(reason ? { reason } : {}) },
    });
    if (answers?.abandoned) return 'No answer came before this turn ended: no chats were started.';
    if (decision !== 'allow') {
      const note = answers?.note?.trim();
      if (note) {
        return `The person has not started them yet, and says:\n\n${note}\n\nChange the plan to take this into account, then call start_chats again with the whole new plan: the person is asked again.`;
      }
      return 'The person chose to hold off: no chats were started. Do not start them again unless the person asks; carry on without them, or ask what they would like instead.';
    }
  }

  // Personas no one in the family goes by yet: the parent and its sub sessions are told apart at a glance.
  const family = [parent.sessionId, ...earlier.map(([id]) => id)].map((id) => personaOf(id)).filter((persona) => !!persona);
  const takenNames = new Set(family.map((persona) => persona.name));
  const takenPortraits = new Set(family.map((persona) => persona.portrait));
  const parentModel = parent.activeModel ?? parent.model ?? undefined;
  const made: string[] = [];
  for (const plan of plans) {
    const id = randomUUID();
    const child = createSession(plan.cwd, plan.provider, id);
    addChild(id, {
      parent: parent.sessionId,
      parentTitle: parent.title ?? 'Untitled',
      parentProvider: parent.provider,
      parentPersona: parent.persona,
      ...(parentModel ? { parentModel } : {}),
      at: Date.now(),
      title: plan.title,
      folder: plan.folder,
      task: plan.task,
      provider: plan.provider,
      ...(plan.model ? { model: plan.model } : {}),
      ...(plan.effort ? { effort: plan.effort } : {}),
      mode: plan.mode,
      queued: true,
    });
    // Its own model, without making it the person's choice for new chats.
    await child.configure({ provider: plan.provider, model: plan.model ?? null, effort: plan.effort ?? null }, false);
    await child.setMode(plan.mode);
    await child.rename(plan.title);
    child.avoidPersonas(takenNames, takenPortraits);
    takenNames.add(child.persona.name);
    takenPortraits.add(child.persona.portrait);
    made.push(id);
  }
  parent.log('notice', `Started ${made.length} sub sessions: ${made.map((id) => nameOf(id)).join(', ')}`);
  await pump();
  refresh(parent.sessionId);

  const lines = made.map((id) => {
    const entry = childEntry(id)!;
    const status = statusOf(id, entry);
    return `- ${nameOf(id)} (chat ${id}): "${entry.title}" in ${entry.folder}, ${entry.model ?? `${agent(entry.provider)}'s default model`}, ${MODE_NAME[entry.mode]}: ${status === 'queued' ? 'waits for a free place' : 'working'}`;
  });
  return [
    `Started ${made.length} sub ${made.length === 1 ? 'session' : 'sessions'}:`,
    ...lines,
    '',
    'They work on their own and report back. You need not wait: when you have nothing else to do, end your turn, and Clack',
    'passes their reports on to you in a message once all of them are done. To wait now instead, call wait_for_chats.',
    `[clack-children chat=${parent.sessionId} ids=${made.join(',')}]`,
  ].join('\n');
}

// ---- the queue ------------------------------------------------------------------

let pumping: Promise<void> | undefined;
let again = false;

/**
 * Sends waiting children their tasks while there is room: under the parent's
 * and Clack's limits on chats working at once, and in a folder where no chat
 * is working.
 */
export function pump(): Promise<void> {
  if (pumping) {
    again = true;
    return pumping;
  }
  pumping = (async () => {
    do {
      again = false;
      // A failure here (a chat that cannot be read, a file that cannot be written) must not take the server down.
      await pumpOnce().catch((err: unknown) => console.warn('clack: sub sessions could not be started:', err instanceof Error ? err.message : err));
    } while (again);
  })().finally(() => (pumping = undefined));
  return pumping;
}

async function pumpOnce(): Promise<void> {
  const running = runningChats();
  let working = running.length;
  const busyFolders = new Set(running.map((session) => session.cwd));
  for (const [id, entry] of allChildren()) {
    if (!entry.queued) continue;
    if (working >= config.children.allRunning) return;
    const siblings = childrenOf(entry.parent).filter(([sibling, e]) => !e.queued && liveSession(sibling)?.state === 'running').length;
    if (siblings >= config.children.running) continue;
    const child = await openSession(id).catch(() => undefined);
    if (!child) {
      updateChild(id, { queued: undefined, stopped: true });
      continue;
    }
    if (busyFolders.has(child.cwd)) continue;
    try {
      child.prompt(entry.task, {
        from: { chatId: entry.parent, provider: entry.parentProvider, persona: entry.parentPersona, ...(entry.parentModel ? { model: entry.parentModel } : {}), title: titleOf(entry.parent) ?? entry.parentTitle },
      });
    } catch (err) {
      updateChild(id, {
        queued: undefined,
        report: { chatId: id, status: 'failed', summary: `It could not start: ${err instanceof Error ? err.message : String(err)}`, at: Date.now() },
        delivered: false,
      });
      continue;
    }
    updateChild(id, { queued: undefined });
    working++;
    busyFolders.add(child.cwd);
    refresh(entry.parent);
  }
}

// Children waiting from before a restart are sent their tasks once the server is up.
setTimeout(() => void pump(), 5000).unref();

// ---- finishing and reporting back -------------------------------------------------

/** The last thing a chat's agent wrote, to stand in for a report it did not make. */
function lastReply(session: LiveSession): string {
  const text = session.items.findLast((item) => item.kind === 'text' && !item.parent);
  const said = text?.kind === 'text' ? text.text.trim() : '';
  if (!said) return '(It wrote no reply.)';
  return said.length > 6000 ? `${said.slice(0, 6000)}… (cut short)` : said;
}

bus.on('turn_ended', (chatId: string) => {
  try {
    turnEnded(chatId);
  } catch (err) {
    console.warn('clack: a sub session could not be settled:', err instanceof Error ? err.message : err);
  }
  void pump();
});

/** A chat's reply ended: a child's report stands (or its last reply stands in for one), and its parent hears when all are done. */
function turnEnded(chatId: string): void {
  const entry = childEntry(chatId);
  const session = liveSession(chatId);
  if (entry && session) {
    const reportedNow = entry.report && entry.report.at >= session.turnStartedAt;
    if (entry.stopped) {
      updateChild(chatId, {
        report: { chatId, status: 'stopped', summary: `It was stopped before it finished. Its last reply:\n\n${lastReply(session)}`, at: Date.now(), unreported: true },
        delivered: entry.delivered,
      });
    } else if (!reportedNow) {
      const outcome = session.lastOutcome;
      updateChild(chatId, {
        report: { chatId, status: outcome === 'done' ? 'done' : outcome, summary: lastReply(session), at: Date.now(), unreported: true },
        delivered: false,
      });
    }
    settle(entry.parent);
  }
  // A parent whose own turn just ended: a wait cut short, and reports it can be given now.
  if (childrenOf(chatId).length) {
    cancelWaits(chatId);
    settle(chatId);
  }
}

const wakes = new Map<string, number[]>();

/** Once none of a parent's children is busy, its agent is given their new reports. */
function settle(parentId: string): void {
  checkWaits(parentId);
  const kids = childrenOf(parentId);
  const fresh = kids.filter(([, entry]) => entry.report && !entry.delivered);
  if (!fresh.length || kids.some(([id, entry]) => isBusy(id, entry))) return refresh(parentId);
  void wake(parentId)
    .catch((err: unknown) => console.warn('clack: reports could not be passed on:', err instanceof Error ? err.message : err))
    .finally(() => refresh(parentId));
}

async function wake(parentId: string): Promise<void> {
  const parent = await openSession(parentId).catch(() => undefined);
  if (!parent || parent.state === 'running') return;
  // Close to the plan's limit, or woken often today: the reports wait in the chat for the person to send.
  const today = (wakes.get(parentId) ?? []).filter((at) => Date.now() - at < 86_400_000);
  if (today.length >= WAKES_PER_DAY || (await usedPercent(parent.provider)) >= 98) return;
  wakes.set(parentId, [...today, Date.now()]);
  deliver(parent);
}

/** Passes a parent's undelivered reports on to its agent, as a message. */
function deliver(parent: LiveSession): boolean {
  const fresh = childrenOf(parent.sessionId).filter(([, entry]) => entry.report && !entry.delivered);
  if (!fresh.length || parent.state === 'running') return false;
  const reports: ChildReport[] = fresh.map(([id, entry]) => {
    const { at: _at, ...report } = entry.report!;
    return { ...report, chatId: id, name: nameOf(id) };
  });
  for (const [id] of fresh) updateChild(id, { delivered: true });
  parent.prompt('', { reports });
  return true;
}

/** The person's Send: reports held back (near the plan's limit) go to the parent's agent now. */
export async function sendReports(parentId: string): Promise<void> {
  const parent = await openSession(parentId);
  if (parent.state === 'running') throw new Error(`Wait for ${agent(parent.provider)} to finish first.`);
  if (!deliver(parent)) throw new Error('There are no reports waiting.');
  refresh(parentId);
}

// ---- waiting -------------------------------------------------------------------------

type Wait = { ids: string[]; done: (text: string) => void };
const waits = new Map<string, Set<Wait>>();

/** The reports of the children waited for, passed on (and so not again in a message later). */
function reportsText(parentId: string, ids: string[]): string {
  const lines: string[] = [];
  for (const id of ids) {
    const entry = childEntry(id);
    if (!entry || entry.parent !== parentId.toLowerCase()) continue;
    const status = statusOf(id, entry);
    if (entry.report && !isBusy(id, entry)) {
      lines.push(`--- ${nameOf(id)} (chat ${id}), "${entry.title}": ${entry.report.status}${entry.report.unreported ? ' (no report: its last reply)' : ''} ---`, entry.report.summary.trim(), '');
      updateChild(id, { delivered: true });
    } else {
      lines.push(`--- ${nameOf(id)} (chat ${id}), "${entry.title}": ${status} ---`, '');
    }
  }
  return lines.join('\n').trim();
}

function checkWaits(parentId: string): void {
  for (const wait of waits.get(parentId) ?? []) {
    if (wait.ids.some((id) => {
      const entry = childEntry(id);
      return entry && isBusy(id, entry);
    })) continue;
    waits.get(parentId)!.delete(wait);
    wait.done(`All of them are done.\n\n${reportsText(parentId, wait.ids)}`);
  }
}

function cancelWaits(parentId: string): void {
  for (const wait of waits.get(parentId) ?? []) wait.done('The wait was cut short.');
  waits.delete(parentId);
}

function childIds(parentId: string, wanted: unknown): string[] {
  const kids = childrenOf(parentId);
  if (wanted === undefined || wanted === null || (Array.isArray(wanted) && !wanted.length)) return kids.map(([id]) => id);
  const names = Array.isArray(wanted) ? wanted : [wanted];
  return names.map((name) => {
    const text = String(name).trim().toLowerCase();
    const found = kids.find(([id]) => id === text || nameOf(id).toLowerCase() === text);
    if (!found) throw new ChildError(`"${String(name)}" is not a chat this chat started. Its sub sessions: ${kids.map(([id]) => `${nameOf(id)} (${id})`).join(', ') || 'none'}.`);
    return found[0];
  });
}

async function waitForChats(parent: LiveSession, args: Record<string, unknown>): Promise<string> {
  const ids = childIds(parent.sessionId, args.chats).filter((id) => childEntry(id));
  if (!ids.length) return 'This chat has not started any sub sessions.';
  const minutes = Math.min(30, Math.max(1, typeof args.minutes === 'number' ? args.minutes : 10));
  const busy = ids.filter((id) => isBusy(id, childEntry(id)!));
  if (!busy.length) return `None of them is working.\n\n${reportsText(parent.sessionId, ids)}`;
  return new Promise<string>((resolve) => {
    const wait: Wait = {
      ids,
      done: (text) => {
        clearTimeout(timer);
        resolve(text);
      },
    };
    const timer = setTimeout(() => {
      waits.get(parent.sessionId)?.delete(wait);
      const still = ids.filter((id) => isBusy(id, childEntry(id)!)).map((id) => nameOf(id));
      resolve(
        `After ${minutes} minutes, still working: ${still.join(', ')}. Call wait_for_chats again, or end your turn: Clack passes their reports on to you when all are done.\n\n${reportsText(parent.sessionId, ids)}`,
      );
    }, minutes * 60_000);
    timer.unref?.();
    const set = waits.get(parent.sessionId) ?? new Set<Wait>();
    set.add(wait);
    waits.set(parent.sessionId, set);
  });
}

// ---- following up and stopping ---------------------------------------------------

function listChildren(parent: LiveSession): string {
  const kids = childrenOf(parent.sessionId);
  if (!kids.length) return 'This chat has not started any sub sessions.';
  return kids
    .map(([id, entry]) => {
      const status = statusOf(id, entry);
      const report = entry.report && !isBusy(id, entry) ? `\n  Report${entry.report.unreported ? ' (its last reply)' : ''}: ${entry.report.summary.replace(/\s+/g, ' ').slice(0, 400)}` : '';
      return `- ${nameOf(id)} (chat ${id}): "${entry.title}" in ${entry.folder}, ${entry.model ?? agent(entry.provider)}: ${status}${report}`;
    })
    .join('\n');
}

async function sendToChat(parent: LiveSession, args: Record<string, unknown>): Promise<string> {
  if (typeof args.chat !== 'string' || !args.chat.trim()) throw new ChildError('Which chat? Give its name or id in "chat".');
  const [id] = childIds(parent.sessionId, args.chat);
  if (!id) throw new ChildError('Which chat? Give its name or id in "chat".');
  const message = typeof args.message === 'string' ? args.message.trim() : '';
  if (!message) throw new ChildError('Give the message to send in "message".');
  const entry = childEntry(id)!;
  if (isBusy(id, entry)) throw new ChildError(`${nameOf(id)} is still at work (or waiting to start); send it a message once it is done.`);
  const child = await openSession(id);
  if (runningChats().some((session) => session.cwd === child.cwd)) throw new ChildError(`Another chat is working in ${folderLabel(child.cwd)} right now; try again when it is done.`);
  updateChild(id, { stopped: undefined, delivered: undefined });
  child.prompt(message, {
    from: { chatId: parent.sessionId, provider: parent.provider, persona: parent.persona, ...(parent.activeModel ?? parent.model ? { model: (parent.activeModel ?? parent.model)! } : {}), title: parent.title ?? 'Untitled' },
  });
  refresh(parent.sessionId);
  return `Sent to ${nameOf(id)}. It works on it and reports back; its report is passed on to you like the others.`;
}

/** Stops sub sessions: queued ones are not started, working ones are stopped. `byParent` when the agent asked for it. */
export async function stopChildren(parentId: string, wanted?: unknown, byParent = false): Promise<string[]> {
  const ids = childIds(parentId, wanted);
  const stopped: string[] = [];
  for (const id of ids) {
    const entry = childEntry(id);
    if (!entry) continue;
    if (entry.queued) {
      updateChild(id, {
        queued: undefined,
        stopped: true,
        report: { chatId: id, status: 'stopped', summary: `It was stopped before it started${byParent ? '' : ', by the person'}.`, at: Date.now() },
        // The agent that stopped it knows; one the person stopped is passed on with the others.
        delivered: byParent,
      });
      stopped.push(id);
    } else if (liveSession(id)?.state === 'running') {
      // Its report (that it was stopped) is passed on only when the person stopped it; the agent that did knows.
      updateChild(id, { stopped: true, delivered: byParent });
      await liveSession(id)!.interrupt();
      stopped.push(id);
    }
  }
  settle(parentId);
  void pump();
  return stopped;
}

// ---- report_to_parent ----------------------------------------------------------------

function reportToParent(child: LiveSession, args: Record<string, unknown>): string {
  const entry = childEntry(child.sessionId);
  if (!entry) throw new ChildError('This chat was not started by another chat: there is no parent to report to. Answer the person instead.');
  const status = args.status;
  if (status !== 'done' && status !== 'blocked' && status !== 'failed') throw new ChildError('The status is done, blocked (you need something you do not have) or failed.');
  const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
  if (!summary) throw new ChildError('Write the report in "summary": what you did, what you found, what changed, and what is left.');
  updateChild(child.sessionId, { report: { chatId: child.sessionId, status, summary: summary.slice(0, 20_000), at: Date.now() }, delivered: false });
  refresh(entry.parent);
  return `Reported to ${nameOf(entry.parent)} ("${titleOf(entry.parent) ?? entry.parentTitle}"). End your turn now: your report is passed on once you are done.`;
}

// ---- the tools ---------------------------------------------------------------------------

/** Runs one of the tools for sub sessions, for the chat that called it. */
export async function runFamilyTool(chatId: string, name: string, args: Record<string, unknown>): Promise<string> {
  const session = await openSession(chatId);
  switch (name) {
    case 'start_chats':
      return startChats(session, args);
    case 'list_child_chats':
      return listChildren(session);
    case 'wait_for_chats':
      return waitForChats(session, args);
    case 'send_to_chat':
      return sendToChat(session, args);
    case 'stop_chats': {
      const stopped = await stopChildren(chatId, args.chats, true);
      return stopped.length ? `Stopped: ${stopped.map((id) => nameOf(id)).join(', ')}.` : 'None of them was working or waiting to start.';
    }
    case 'report_to_parent':
      return reportToParent(session, args);
    default:
      throw new ChildError(`Clack has no tool called ${name}.`);
  }
}

provideFamilyTools(runFamilyTool);
