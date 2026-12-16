import { randomInt } from 'node:crypto';
import type { Item, ModelAvatar, Provider } from '../../shared/protocol.ts';
import { AVATARS, avatarInfo, catalogAvatar, type AvatarRole } from '../../shared/names.mts';

export type Casting = { role: AvatarRole; siblings?: number[]; occupied?: number[]; history?: number[] };
/** The first reply ID anchors a selection even when an agent rounds or omits timestamps.
 * Keep the existing "persona" field in preferences and on the wire. */
export type AvatarRoster = { persona: ModelAvatar; since: number; firstItem?: string }[];

function leastUsed(pool: ModelAvatar[], history: number[]): ModelAvatar[] {
  const count = new Map<number, number>();
  for (const id of history) count.set(id, (count.get(id) ?? 0) + 1);
  const lowest = Math.min(...pool.map(p => count.get(p.portrait) ?? 0));
  return pool.filter(p => (count.get(p.portrait) ?? 0) === lowest);
}

/** Keep siblings distinguishable, then favor avatars free in other chats and rarely used in past turns. */
export function selectAvatar(roster: AvatarRoster, provider: Provider, casting: Casting, since = Date.now()): ModelAvatar {
  const family = AVATARS[provider][casting.role];
  const previous = roster.findLast(entry => avatarInfo(entry.persona.portrait)?.provider === provider);
  let pool = family.filter(p => p.portrait !== previous?.persona.portrait);
  pool = leastUsed(pool, casting.siblings ?? []);
  pool = leastUsed(pool, casting.occupied ?? []);
  pool = leastUsed(pool, roster.map(entry => entry.persona.portrait));
  pool = leastUsed(pool, casting.history ?? []);
  const avatar = pool[randomInt(pool.length)]!;
  roster.push({ since, persona: avatar });
  return avatar;
}

export function isReply(item: Item): boolean {
  return item.kind === 'text' || item.kind === 'thinking' || item.kind === 'tool' || item.kind === 'plan';
}

/** Give imported transcripts avatars once, following the recorded model and agent switches. */
export function importAvatars(items: Item[], provider: Provider, selected: string | null, casting: Casting): AvatarRoster {
  const roster: AvatarRoster = [];
  let previous: string | undefined;
  let writer = items.find(item => item.kind === 'divider')?.from ?? provider;
  let previousProvider: Provider | undefined;
  for (const item of items) {
    if (item.kind === 'divider') writer = item.to;
    if (!isReply(item)) continue;
    if (writer !== previousProvider || (item.model && previous && item.model !== previous)) {
      selectAvatar(roster, writer, casting, item.ts ?? 0);
      roster.at(-1)!.firstItem = item.id;
      previous = undefined;
    }
    previousProvider = writer;
    previous = item.model ?? previous;
  }
  if (!roster.length || previousProvider !== provider || (selected && previous && selected !== previous)) selectAvatar(roster, provider, casting);
  return roster;
}

/** Older selections had no provider. Use the transcript to recover the writer
 * for each anchored selection, including in a chat that switched agents. */
export function restoreReplyAvatars(items: Item[], roster: AvatarRoster, provider: Provider, role: AvatarRole): boolean {
  const positions = new Map(items.map((item, index) => [item.id, index]));
  // Ignore selections that were changed again before they ever produced a reply.
  const selections = roster.filter(entry => entry.firstItem);
  let next = 0;
  let changed = false;
  let writer = items.find(item => item.kind === 'divider')?.from ?? provider;
  let avatar: ModelAvatar | undefined;
  for (const [index, item] of items.entries()) {
    if (item.kind === 'divider') {
      writer = item.to;
      avatar = undefined;
    }
    if (!isReply(item)) continue;
    while (next < selections.length) {
      const entry = selections[next]!;
      const start = positions.get(entry.firstItem!);
      if (start !== undefined ? index < start : (item.ts ?? 0) < entry.since) break;
      avatar = catalogAvatar(entry.persona, writer, role);
      // A missing anchor can belong to a temporarily unavailable agent.
      if (entry.persona !== avatar && start !== undefined) {
        entry.persona = avatar;
        changed = true;
      }
      next++;
    }
    item.persona = avatar;
  }
  // An unopened external chat may not have had a provider in preferences.
  const current = roster.at(-1)!;
  const active = catalogAvatar(current.persona, provider, role);
  if (current.persona !== active) {
    if (current.firstItem && positions.has(current.firstItem)) roster.push({ since: Date.now(), persona: active });
    else current.persona = active;
    changed = true;
  }
  return changed;
}
