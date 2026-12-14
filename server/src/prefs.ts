import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { EffortLevel, Provider } from '../../shared/protocol.ts';
import { CAST, catalogPersona } from '../../shared/names.mts';
import { selectPersona, type Casting, type PersonaRoster } from './personas.ts';
import { childEntry } from './family.ts';
import { config } from './config.ts';

/** A chat's provider, model and effort. null means "whatever the agent defaults to". Older records have no provider: Claude. */
export type Prefs = { provider?: Provider; model: string | null; effort: EffortLevel | null };

/** Voice input's choices: which whisper.cpp model, and the language spoken ('auto' to let it tell). */
export type VoicePrefs = { model?: string; language?: string };

type Stored = {
  defaults: Prefs;
  byProvider: Partial<Record<Provider, Prefs>>;
  sessions: Record<string, Prefs>;
  personas: Record<string, PersonaRoster>;
  /** Chats that were moved: the name of the folder under data/sessions each one works in now. */
  folders: Record<string, string>;
  /** Where each chat's agent compacts the conversation on its own, in tokens, for chats where one was chosen. */
  compactLimits: Record<string, number>;
  voice?: VoicePrefs;
};

const NONE: Prefs = { model: null, effort: null };

// Kept on disk so a choice survives a server restart, and so a chat that was
// dropped from memory while idle comes back with the model it was using.
function load(): Stored {
  try {
    const parsed = JSON.parse(readFileSync(config.prefsFile, 'utf8')) as Partial<Stored>;
    const defaults = parsed.defaults ?? NONE;
    return {
      defaults,
      byProvider: parsed.byProvider ?? { [defaults.provider ?? 'claude']: defaults },
      sessions: parsed.sessions ?? {},
      personas: parsed.personas ?? {},
      folders: parsed.folders ?? {},
      compactLimits: parsed.compactLimits ?? {},
      ...(parsed.voice ? { voice: parsed.voice } : {}),
    };
  } catch {
    return { defaults: NONE, byProvider: {}, sessions: {}, folders: {}, personas: {}, compactLimits: {} };
  }
}

const stored = load();

// Preserve every saved cast change and its reply anchor when replacing the old independent names and faces.
const migrated = new Set<string>();
for (const [id, roster] of Object.entries(stored.personas)) {
  if (!Array.isArray(roster)) continue;
  const role = childEntry(id) ? 'henchman' : 'villain';
  for (const entry of roster) {
    const character = catalogPersona(entry.persona, role);
    if (entry.persona !== character) {
      entry.persona = character;
      migrated.add(id);
    }
  }
}
// Two old chats could have the same portrait under different names. Keep the historical
// replies intact and cast a free character for future replies when that happens.
for (const id of migrated) {
  const roster = stored.personas[id]!;
  const casting = castingFor(id);
  const occupied = new Set(casting.occupied);
  if (occupied.has(roster.at(-1)!.persona.portrait) && CAST[casting.role].some(p => !occupied.has(p.portrait))) {
    selectPersona(roster, casting);
  }
}
if (migrated.size) write();

/** Snapshot of the cast when making a draw, including chats that are no longer in memory. */
export function castingFor(chatId: string, parent = childEntry(chatId)?.parent): Casting {
  const occupied: number[] = [];
  const siblings: number[] = [];
  const history: number[] = [];
  for (const [id, roster] of Object.entries(stored.personas)) {
    if (id === chatId || !Array.isArray(roster) || !roster.length) continue;
    const current = roster.at(-1)!.persona.portrait;
    occupied.push(current);
    if (parent && childEntry(id)?.parent === parent) siblings.push(current);
    for (const entry of roster) history.push(entry.persona.portrait);
  }
  return { role: parent ? 'henchman' : 'villain', occupied, siblings, history };
}

export function prefsFor(sessionId: string): Prefs | undefined {
  return stored.sessions[sessionId];
}

export function personasFor(sessionId: string): PersonaRoster | undefined {
  // Earlier versions stored a model-to-slot object. Rebuild its history on first open.
  const saved = stored.personas[sessionId];
  return Array.isArray(saved) && saved.length ? saved : undefined;
}

export function savePersonas(sessionId: string, roster: PersonaRoster): void {
  stored.personas[sessionId] = roster;
  write();
}

/** What a brand-new chat starts with: the most recent choice made in any chat. */
export function defaultPrefs(provider?: Provider): Prefs {
  if (!provider) return stored.defaults;
  return stored.byProvider[provider] ?? { ...NONE, provider };
}

function write(): void {
  const temp = `${config.prefsFile}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(stored, null, 2) + '\n');
  renameSync(temp, config.prefsFile);
}

export function savePrefs(sessionId: string, prefs: Prefs, personas?: PersonaRoster): void {
  stored.defaults = prefs;
  stored.byProvider[prefs.provider ?? 'claude'] = prefs;
  saveSessionPrefs(sessionId, prefs, personas);
}

/** Inheriting preferences belongs to this chat and leaves the latest explicit choice intact. */
export function saveSessionPrefs(sessionId: string, prefs: Prefs, personas?: PersonaRoster): void {
  stored.sessions[sessionId] = prefs;
  if (personas) stored.personas[sessionId] = personas;
  write();
}

export function voicePrefs(): VoicePrefs {
  return stored.voice ?? {};
}

export function saveVoicePrefs(voice: VoicePrefs): void {
  stored.voice = voice;
  write();
}

/** The folder a moved chat works in now, by name. Undefined for a chat that never moved. */
export function movedFolder(sessionId: string): string | undefined {
  return stored.folders[sessionId];
}

export function saveMovedFolder(sessionId: string, folder: string): void {
  stored.folders[sessionId] = folder;
  write();
}

/** The auto-compact limit chosen for a chat, in tokens; null leaves it to the agent. Only ever this chat's own. */
export function compactLimitFor(sessionId: string): number | null {
  return stored.compactLimits[sessionId] ?? null;
}

export function saveCompactLimit(sessionId: string, limit: number | null): void {
  if (limit === null) {
    if (!(sessionId in stored.compactLimits)) return;
    delete stored.compactLimits[sessionId];
  } else stored.compactLimits[sessionId] = limit;
  write();
}

/** Drops everything remembered about a chat that no longer exists. */
export function forgetSession(sessionId: string): void {
  const known = [stored.sessions, stored.folders, stored.personas, stored.compactLimits].some((map) => sessionId in map);
  if (!known) return;
  delete stored.personas[sessionId];
  delete stored.sessions[sessionId];
  delete stored.folders[sessionId];
  delete stored.compactLimits[sessionId];
  write();
}
