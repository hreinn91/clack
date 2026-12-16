import type { ChildChat, ChildStatus, ModelAvatar } from '../../../shared/protocol';
import { chatName } from '../../../shared/names.mts';
import { app } from './state.svelte';

/** The name a chat goes by: the avatar at work in it now (as given, or as the sidebar lists it), or one from its id. */
export function nameOf(chatId: string, persona?: ModelAvatar): string {
  const chat = app.sessions.find(c => c.sessionId === chatId);
  return persona?.name ?? chat?.persona?.name ?? chatName(chatId, chat?.parent ? 'sidekick' : 'lead', chat?.provider);
}

/** The avatar at work in a chat now, as given or as the sidebar lists it. */
export function personaOf(chatId: string, persona?: ModelAvatar): ModelAvatar | undefined {
  return persona ?? app.sessions.find((chat) => chat.sessionId === chatId)?.persona;
}

// Sub sessions as a parent shows them: how each stands, from the parent's header
// (queued, its report) and, while it works, from the sidebar's list, which
// hears first when one starts waiting for the person.

export const STATUS_LABEL: Record<ChildStatus, string> = {
  queued: 'Waiting to start',
  working: 'Working',
  waiting: 'Needs you',
  done: 'Done',
  blocked: 'Blocked',
  failed: 'Failed',
  stopped: 'Stopped',
};

/** Still to finish: waiting for a place, at work, or waiting for the person. */
export const isBusy = (status: ChildStatus) => status === 'queued' || status === 'working' || status === 'waiting';

/** How a sub session stands right now. */
export function liveStatus(child: ChildChat): ChildStatus {
  if (child.status === 'queued') return 'queued';
  const listed = app.sessions.find((chat) => chat.sessionId === child.chatId);
  if (listed?.running) return listed.activity === 'waiting' ? 'waiting' : 'working';
  // The header can lag a moment behind a reply that just ended.
  return child.status === 'working' || child.status === 'waiting' ? (child.report?.status ?? 'done') : child.status;
}

/** A parent's sub sessions in a few words: "3 working, 1 needs you, 2 done". */
export function childrenSum(children: ChildChat[]): string {
  const counts = new Map<ChildStatus, number>();
  for (const child of children) {
    const status = liveStatus(child);
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  const order: ChildStatus[] = ['waiting', 'working', 'queued', 'blocked', 'failed', 'done', 'stopped'];
  return order
    .filter((status) => counts.get(status))
    .map((status) => {
      const n = counts.get(status)!;
      return status === 'waiting' ? `${n} need${n === 1 ? 's' : ''} you` : status === 'queued' ? `${n} waiting to start` : `${n} ${STATUS_LABEL[status].toLowerCase()}`;
    })
    .join(', ');
}
