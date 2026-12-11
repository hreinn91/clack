import { randomInt } from 'node:crypto';
import type { Item, Persona, Provider } from '../../shared/protocol.ts';
import { CAST, type CastRole } from '../../shared/names.mts';

export type Casting = { role: CastRole; siblings?: number[]; occupied?: number[]; history?: number[] };
/** One cast change. The first reply ID anchors it even when a provider rounds or omits timestamps. */
export type PersonaRoster = { persona: Persona; since: number; firstItem?: string }[];

function leastUsed(pool: Persona[], history: number[]): Persona[] {
  const count = new Map<number, number>();
  for (const id of history) count.set(id, (count.get(id) ?? 0) + 1);
  const lowest = Math.min(...pool.map(p => count.get(p.portrait) ?? 0));
  return pool.filter(p => (count.get(p.portrait) ?? 0) === lowest);
}

/** Keep siblings distinguishable, then favor characters free in other chats and rarely used in past turns. */
export function selectPersona(roster: PersonaRoster, casting: Casting, since = Date.now()): Persona {
  const previous = roster.at(-1)?.persona.portrait;
  let pool = CAST[casting.role].filter(p => p.portrait !== previous);
  pool = leastUsed(pool, casting.siblings ?? []);
  pool = leastUsed(pool, casting.occupied ?? []);
  pool = leastUsed(pool, roster.map(entry => entry.persona.portrait));
  pool = leastUsed(pool, casting.history ?? []);
  const persona = pool[randomInt(pool.length)]!;
  roster.push({ since, persona });
  return persona;
}

export function isReply(item: Item): boolean {
  return item.kind === 'text' || item.kind === 'thinking' || item.kind === 'tool' || item.kind === 'plan';
}

/** Give pre-persona transcripts a cast once, using the model switches recorded in the transcript. */
export function importPersonas(items: Item[], provider: Provider, selected: string | null, casting: Casting): PersonaRoster {
  const roster: PersonaRoster = [];
  let previous: string | undefined;
  let writer = items.find(item => item.kind === 'divider')?.from ?? provider;
  let previousProvider: Provider | undefined;
  for (const item of items) {
    if (item.kind === 'divider') writer = item.to;
    if (!isReply(item)) continue;
    if (writer !== previousProvider || (item.model && previous && item.model !== previous)) {
      selectPersona(roster, casting, item.ts ?? 0);
      roster.at(-1)!.firstItem = item.id;
      previous = undefined;
    }
    previousProvider = writer;
    previous = item.model ?? previous;
  }
  if (!roster.length || previousProvider !== provider || (selected && previous && selected !== previous)) selectPersona(roster, casting);
  return roster;
}

export function restoreReplyPersonas(items: Item[], roster: PersonaRoster): void {
  const positions = new Map(items.map((item, index) => [item.id, index]));
  // Ignore selections that were changed again before they ever produced a reply.
  const selections = roster.filter(entry => entry.firstItem);
  let next = 0;
  let persona: Persona | undefined;
  for (const [index, item] of items.entries()) {
    if (!isReply(item)) continue;
    while (next < selections.length) {
      const entry = selections[next]!;
      const start = positions.get(entry.firstItem!);
      if (start !== undefined ? index < start : (item.ts ?? 0) < entry.since) break;
      persona = entry.persona;
      next++;
    }
    item.persona = persona;
  }
}
