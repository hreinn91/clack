import type { ModelAvatar, Provider } from './protocol.ts';

export type AvatarRole = 'lead' | 'sidekick';

// The first 64 IDs belonged to the old, provider-independent portraits. Keep
// each sheet's start and the row-major order of its 4 × 4 portraits stable.
const portraits = new Map<number, { provider: Provider; role: AvatarRole; name: string }>();
function sheet(start: number, provider: Provider, role: AvatarRole, names: string[]): ModelAvatar[] {
  return names.map((name, slot) => {
    const portrait = start + slot;
    portraits.set(portrait, { provider, role, name });
    return { name, portrait };
  });
}

export const AVATARS = {
  claude: {
    lead: sheet(64, 'claude', 'lead', [
      'Penny Quill', 'Sahir Dawn', 'Kit Copper', 'Marigold Vale',
      'Otto Brass', 'Sienna Sparks', 'Captain Clove', 'Solstice',
      'Poppy Finch', 'Helio', 'Flint Rider', 'Hazel Hearth',
      'Rowan Reed', 'Russet', 'Ember Swift', 'Magnus Oak',
    ]),
    sidekick: sheet(80, 'claude', 'sidekick', [
      'Bramble', 'Hoot', 'Paprika', 'Sunny',
      'Biscuit', 'Toffee', 'Marmalade', 'Flicker',
      'Waffles', 'Acorn', 'Chestnut', 'Crumpet',
      'Cinder', 'Fleece', 'Honey', 'Pip',
    ]),
  },
  codex: {
    lead: sheet(96, 'codex', 'lead', [
      'Jax Vector', 'Relay', 'Ivy Circuit', 'Ronan Steel',
      'Eve Byte', 'Cipher', 'Max Patch', 'Jade Flux',
      'Bracket', 'Mina Loop', 'Silas Wire', 'Echo',
      'Dex Porter', 'Ada Core', 'Quinn Pixel', 'Orbit',
    ]),
    sidekick: sheet(112, 'codex', 'sidekick', [
      'Widget', 'Scope', 'Jumper', 'Socket',
      'Cache', 'Toggle', 'Bolt', 'Chirp',
      'Kernel', 'Glitch', 'Click', 'Shift',
      'Ram', 'Fin', 'Fetch', 'Buzz',
    ]),
  },
  antigravity: {
    lead: sheet(128, 'antigravity', 'lead', [
      'Lyra Skye', 'Orion Frost', 'Elara Moon', 'Umbra',
      'Altair', 'Nova Bloom', 'Rigel', 'Selene',
      'Prism', 'Cosmo', 'Maia Dusk', 'Vega',
      'Sirius', 'Atlas', 'Equinox', 'Cassia Comet',
    ]),
    sidekick: sheet(144, 'antigravity', 'sidekick', [
      'Twinkle', 'Draco', 'Eclipse', 'Moonbeam',
      'Nimbus', 'Dipper', 'Glimmer', 'Flurry',
      'Halo', 'Bubbles', 'Wisp', 'Snowball',
      'Aster', 'Inky', 'Cloud', 'Stardust',
    ]),
  },
};

export function avatarInfo(portrait: number) {
  return portraits.get(portrait);
}

/** Translate a saved signature, including the ones embedded in delegated tasks.
 * A fork can carry a sidekick's old replies into a main chat. */
export function catalogAvatar(avatar: ModelAvatar, provider: Provider, role: AvatarRole): ModelAvatar {
  const { portrait } = avatar;
  const known = avatarInfo(portrait);
  const oldRole = portrait >= 32 && portrait < 64 ? 'sidekick' : role;
  const originalRole = known?.name === avatar.name ? known.role : oldRole;
  const pool = AVATARS[provider][originalRole];
  const next = pool[portrait % 16] ?? pool[0]!;
  return next.portrait === portrait && next.name === avatar.name ? avatar : next;
}

/** A stable name for an older chat that has not been opened yet. */
export function chatName(chatId: string, role: AvatarRole = 'lead', provider: Provider = 'claude'): string {
  // FNV-1a over the id, case folded: ids are written in either case.
  let hash = 0x811c9dc5;
  for (const char of chatId.toLowerCase()) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  const pool = AVATARS[provider][role];
  return pool[(hash >>> 0) % pool.length]!.name;
}
