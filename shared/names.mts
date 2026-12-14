import type { Persona } from './protocol.ts';

export type CastRole = 'villain' | 'henchman';

// Each group of 16 follows its sprite sheet, left to right, then top to bottom.
// Keep existing indices stable when adding characters.
const villains = [
  'Emperor Vex', 'Duchess Permafrost', 'Gala Guffaw', 'The Hollow Hand',
  'Dr. Cerebellum', 'Countess Vena', 'Admiral Undertow', 'The Gilded Jackal',
  'Mother Malice', 'Calder Maw', 'Circuit Queen', 'Vesper Fourfold',
  'The Thornivore', 'Baron Blackmail', 'Empress Redline', 'Major Meltdown',
  'King Clawdius', 'Queen Aspira', 'Lord Tombwinter', 'The All-Seeing Bruise',
  'Aria Alibi', 'Mr. Moonstruck', 'Dame Nightclaw', 'Professor Flashpoint',
  'Don Finelli', 'The Cold Remains', 'Doctor Miasma', 'Lady Hellhorn',
  'Channel Zero', 'Prince Lampsbane', 'Lord Sludgeworth', 'Count Halfpenny',
];
const henchmen = [
  'Ruckus Redcrest', 'Knuckles Malone', 'Snickerfang', 'Unit Lockjaw',
  'Nimble Nix', 'Deadball Dan', 'Piston Pork', 'Riot Ruby',
  'Hazmat Hal', 'Slush Tusk', 'Wink the Imp', 'Mortar Mike',
  'Ratchet Rat', 'Four-Eye Floyd', 'Deputy Dust', 'Coach Chomp',
  'Catburglar Kip', 'Grease Gob', 'Chef Cleavertooth', 'Peep Tank',
  'Dry Gulch Slim', 'Violet Violence', 'Inky the Clerk', 'Tiny Iceberg',
  'Stinger Sid', 'Bogs McGee', 'Mugsy Muzzle', 'Loose Ends',
  'Scarlet Shroud', 'Baitlight', 'Sergeant Shutter', 'Jack Overtime',
];

// Append new groups in atlas order. Saved replies address portraits across both roles.
const groups = [
  { role: 'villain', names: villains },
  { role: 'henchman', names: henchmen },
] as const;
export const PERSONA_NAMES: string[] = [];
export const CAST: Record<CastRole, Persona[]> = { villain: [], henchman: [] };
for (const { role, names } of groups) {
  for (const name of names) {
    CAST[role].push({ name, portrait: PERSONA_NAMES.length });
    PERSONA_NAMES.push(name);
  }
}

/** Translate a retired portrait into its replacement, including signatures embedded in delegated tasks. */
export function catalogPersona(persona: Persona, role: CastRole): Persona {
  if (PERSONA_NAMES[persona.portrait] === persona.name) return persona;
  // A fork can carry a henchman's past replies into a main chat. Slots 32–63 always belong to the crew.
  const crew = CAST.henchman[persona.portrait - villains.length];
  if (crew) return crew;
  const legacyCount = role === 'villain' ? villains.length : henchmen.length;
  return CAST[role][persona.portrait % legacyCount] ?? CAST[role][0]!;
}

/**
 * A name for a chat that has no persona yet (one not opened since personas
 * came along), from its id: the same id always gives the same name.
 */
export function chatName(chatId: string, role: CastRole = 'villain'): string {
  // FNV-1a over the id, case folded: ids are written in either case.
  let hash = 0x811c9dc5;
  for (const char of chatId.toLowerCase()) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  const originalNames = role === 'villain' ? villains : henchmen;
  return originalNames[(hash >>> 0) % originalNames.length]!;
}
