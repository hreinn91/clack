// The names personas go by: the agent at work in a chat is drawn a name and a
// portrait when the chat starts and again whenever its model changes (see
// server/src/personas.ts). Original arcade-fighter style names.

export const PERSONA_NAMES = [
  'Axel Riot', 'Vela Volt', 'Kiko Clash', 'Rivet Rex', 'Sora Blitz', 'Mako Rush',
  'Tala Torque', 'Juno Jolt', 'Rumi Rumble', 'Dash Vandal', 'Petra Pulse', 'Niko Nitro',
  'Inez Impact', 'Zadie Zap', 'Brass Knuckle', 'Mina Meteor', 'Sol Sprocket', 'Faye Fuse',
  'Jett Jackal', 'Ivo Iron', 'Luz Lariat', 'Dara Dynamo', 'Rocco Riff', 'Moxie Max',
  'Kira Kick', 'Ash Aftershock', 'Jin Jetstream', 'Ruby Ricochet', 'Echo Ember', 'Cora Crash',
  'Yara Crosscut', 'Tess Tempest', 'Knox Neon', 'Ren Rampart', 'Lex Lockstep', 'Mira Mayhem',
  'Romy Rocket', 'Nell Nickel', 'Cato Cinder', 'Jax Javelin',
];

/**
 * A name for a chat that has no persona yet (one not opened since personas
 * came along), from its id: the same id always gives the same name.
 */
export function chatName(chatId: string): string {
  // FNV-1a over the id, case folded: ids are written in either case.
  let hash = 0x811c9dc5;
  for (const char of chatId.toLowerCase()) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return PERSONA_NAMES[(hash >>> 0) % PERSONA_NAMES.length]!;
}
