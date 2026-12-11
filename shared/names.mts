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

export const PERSONA_NAMES = [...villains, ...henchmen];
export const CAST: Record<CastRole, Persona[]> = {
  villain: villains.map((name, portrait) => ({ name, portrait })),
  henchman: henchmen.map((name, i) => ({ name, portrait: villains.length + i })),
};

/** Translate a saved fighter portrait into its replacement, including signatures embedded in delegated tasks. */
export function catalogPersona(persona: Persona, role: CastRole): Persona {
  if (PERSONA_NAMES[persona.portrait] === persona.name) return persona;
  return CAST[role][persona.portrait % CAST[role].length] ?? CAST[role][0]!;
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
  return CAST[role][(hash >>> 0) % CAST[role].length]!.name;
}
