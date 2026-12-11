import type { Persona } from './protocol.ts';

export type CastRole = 'villain' | 'henchman';

// Each group of 16 follows its sprite sheet, left to right, then top to bottom.
// Keep existing indices stable when adding characters.
const villains = [
  'Lord Nightmantle', 'Hexwick the Crooked', 'Nobody Underneath', 'Grin Reaper',
  'Doctor Overthink', 'Auntie Hex', 'Empress Quasar', 'Killjoy Deluxe',
  'Count Stillwalking', 'Baron Bogbottom', 'Queen Rimebone', 'Baron Ticktock',
  'Admiral Ink', 'Cinder Regent', 'Madame Last Encore', 'His Tiny Majesty',
  'The Spiral Sage', 'Countess Overdue', 'Duchess Deadbolt', 'Madame Mothlight',
  'Duke Jackwick', 'Lady Undertow', 'Lord Glassjaw', 'Panthera Glitch',
  'The Last Conductor', 'Pharaoh Dustwake', 'Captain Chainlight', 'Professor Sourglass',
  'Dolly Dread', 'Grand Sporelock', 'Queen Needlewake', 'Prior Eclipse',
];
const henchmen = [
  'Brick Smallhat', 'Grom Redtusk', 'Fusejaw', 'Maulga Ironsnout',
  'Squint McLookout', 'Lug Oneblink', 'Officer Offshift', 'Skid Snarl',
  'Velvet Chops', 'Pip Sewersneak', 'Hardhat Basalt', 'Click Manykeys',
  'Bones Bellhop', 'Clerk Cinderslip', 'Deep Sixpence', 'Thump Backbeat',
  'Bolt Bucket', 'Sergeant Tusk', 'Sprocket Slink', 'Chef Knuckle',
  'Gloop Spikes', 'Parcelwrap', 'Bosun Beef', 'Latch Toad',
  'Chisel Chin', 'Shell Shockley', 'Goldtooth Ledger', 'Stump Grumble',
  'Zip Ventfoot', 'Borga Suplex', 'Pale Parker', 'Stitch Eightlegs',
];

const curiosities = [
  'Dame Wickspite', 'The Bathysnatcher', 'King Crease', 'Baron Kickback',
  'Maestro Mandrake', 'Madame Offhook', 'Hocus Hare', 'Vesper Vitrage',
  'Lady Siegecoil', 'The Moon Thief', 'The Frogistrate', 'Velvet Stampede',
  'Dean Brineshell', 'The Final Footnote', 'Lady Downpour', 'Chef Ganache',
];

// Append new groups in atlas order. Saved replies address portraits across both roles.
const groups = [
  { role: 'villain', names: villains },
  { role: 'henchman', names: henchmen },
  { role: 'villain', names: curiosities },
] as const;
export const PERSONA_NAMES: string[] = [];
export const CAST: Record<CastRole, Persona[]> = { villain: [], henchman: [] };
for (const { role, names } of groups) {
  for (const name of names) {
    CAST[role].push({ name, portrait: PERSONA_NAMES.length });
    PERSONA_NAMES.push(name);
  }
}

/** Translate a saved fighter portrait into its replacement, including signatures embedded in delegated tasks. */
export function catalogPersona(persona: Persona, role: CastRole): Persona {
  if (PERSONA_NAMES[persona.portrait] === persona.name) return persona;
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
