import { randomInt } from 'node:crypto';
import type { Item, Persona, Provider } from '../../shared/protocol.ts';

// The portrait indices are stable across releases. Each sprite sheet contributes 16 tiles.
const portraits = Array.from({ length: 32 }, (_, i) => i);
const names = [
  'Axel Riot', 'Vela Volt', 'Kiko Clash', 'Rivet Rex', 'Sora Blitz', 'Mako Rush',
  'Tala Torque', 'Juno Jolt', 'Rumi Rumble', 'Dash Vandal', 'Petra Pulse', 'Niko Nitro',
  'Inez Impact', 'Zadie Zap', 'Brass Knuckle', 'Mina Meteor', 'Sol Sprocket', 'Faye Fuse',
  'Jett Jackal', 'Ivo Iron', 'Luz Lariat', 'Dara Dynamo', 'Rocco Riff', 'Moxie Max',
  'Kira Kick', 'Ash Aftershock', 'Jin Jetstream', 'Ruby Ricochet', 'Echo Ember', 'Cora Crash',
  'Yara Crosscut', 'Tess Tempest', 'Knox Neon', 'Ren Rampart', 'Lex Lockstep', 'Mira Mayhem',
  'Romy Rocket', 'Nell Nickel', 'Cato Cinder', 'Jax Javelin',
];

/** One cast change. The first reply ID anchors it even when a provider rounds or omits timestamps. */
export type PersonaRoster = { persona: Persona; since: number; firstItem?: string }[];

function draw<T>(pool: T[], past: T[]): T {
  const counts = new Map<T, number>();
  for (const value of past) counts.set(value, (counts.get(value) ?? 0) + 1);
  const eligible = pool.filter(value => value !== past.at(-1));
  const least = Math.min(...eligible.map(value => counts.get(value) ?? 0));
  const options = eligible.filter(value => (counts.get(value) ?? 0) === least);
  return options[randomInt(options.length)]!;
}

export function selectPersona(roster: PersonaRoster, since = Date.now()): Persona {
  const persona = {
    name: draw(names, roster.map(entry => entry.persona.name)),
    portrait: draw(portraits, roster.map(entry => entry.persona.portrait)),
  };
  roster.push({ since, persona });
  return persona;
}

export function isReply(item: Item): boolean {
  return item.kind === 'text' || item.kind === 'thinking' || item.kind === 'tool' || item.kind === 'plan';
}

/** Give pre-persona transcripts a cast once, using the model switches recorded in the transcript. */
export function importPersonas(items: Item[], provider: Provider, selected: string | null): PersonaRoster {
  const roster: PersonaRoster = [];
  let previous: string | undefined;
  let writer = items.find(item => item.kind === 'divider')?.from ?? provider;
  let previousProvider: Provider | undefined;
  for (const item of items) {
    if (item.kind === 'divider') writer = item.to;
    if (!isReply(item)) continue;
    if (writer !== previousProvider || (item.model && previous && item.model !== previous)) {
      selectPersona(roster, item.ts ?? 0);
      roster.at(-1)!.firstItem = item.id;
      previous = undefined;
    }
    previousProvider = writer;
    previous = item.model ?? previous;
  }
  if (!roster.length || previousProvider !== provider || (selected && previous && selected !== previous)) selectPersona(roster);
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
