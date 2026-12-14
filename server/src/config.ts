import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const tokenFile = join(homedir(), '.config', 'clack', 'token');

function loadToken(): { token: string; source: 'env' | 'file' } {
  const fromEnv = process.env.CLACK_TOKEN?.trim();
  if (fromEnv) return { token: fromEnv, source: 'env' };
  try {
    const saved = readFileSync(tokenFile, 'utf8').trim();
    if (saved) return { token: saved, source: 'file' };
  } catch {
    // No token yet: fall through and create one.
  }
  const token = randomBytes(24).toString('base64url');
  mkdirSync(dirname(tokenFile), { recursive: true, mode: 0o700 });
  writeFileSync(tokenFile, token + '\n', { mode: 0o600 });
  return { token, source: 'file' };
}

const { token, source: tokenSource } = loadToken();

// Everything Claude works on lives under data/sessions, one folder per project.
// The data directory is created on first start and is not checked in.
const dataRoot = resolve(process.env.CLACK_DATA_DIR ?? resolve(here, '../../data'));
mkdirSync(resolve(dataRoot, 'sessions'), { recursive: true });
const dataDir = realpathSync(dataRoot);

/** CLACK_URL, if it is an http(s) address: what sign-in QR codes point other devices at. */
function publicUrl(): string | undefined {
  const raw = process.env.CLACK_URL?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href.replace(/\/+$/, '');
  } catch {
    // Not an address: ignored, and said so at startup.
  }
  console.warn(`CLACK_URL is not an http(s) address, so it is ignored: ${raw}`);
  return undefined;
}

/** A whole number from the environment, at least `least`; the default when it is unset or not a number. */
function whole(value: string | undefined, fallback: number, least = 1): number {
  const n = Number(value?.trim());
  return value?.trim() && Number.isInteger(n) && n >= least ? n : fallback;
}

/**
 * The account the server runs under, as a name: "hreinn" becomes "Hreinn".
 * In a container that account is the image's own, so Docker Compose passes
 * along the name of whoever started it instead.
 */
function accountName(): string {
  try {
    const name = process.env.CLACK_HOST_USER?.trim() || (process.env.CLACK_CONTAINER ? '' : userInfo().username);
    return name ? name[0]!.toUpperCase() + name.slice(1) : 'You';
  } catch {
    return 'You';
  }
}

export const config = {
  port: Number(process.env.CLACK_PORT ?? 4317),
  /** Listen on this computer unless a network address is explicitly configured. */
  host: process.env.CLACK_HOST?.trim() || '127.0.0.1',
  dataDir,
  /** The only place chats can run: each one works in a folder directly under this. */
  sessionsDir: join(dataDir, 'sessions'),
  /** Notes: one markdown file each, a note's sub-notes in a folder of the same name beside it. */
  notesDir: join(dataDir, 'notes'),
  promptsDir: join(dataDir, 'prompts'),
  /** Folders outside data/sessions that chats may work in too, added from the UI. */
  rootsFile: join(dataDir, 'roots.json'),
  /** Whether folders outside data/sessions can be browsed and added. On unless CLACK_OUTSIDE_FOLDERS says otherwise. */
  outsideFolders: !/^(0|off|false|no)$/i.test(process.env.CLACK_OUTSIDE_FOLDERS?.trim() ?? ''),
  /** Model and effort choices, remembered per chat. */
  prefsFile: join(dataDir, 'preferences.json'),
  /** Skills that come with clack, handed to each agent: a Claude Code plugin whose skills folder Codex reads too. */
  pluginDir: resolve(here, '../plugin'),
  /** What was typed in each chat's message box and not sent yet. */
  draftsFile: join(dataDir, 'drafts.json'),
  /** Chats with a finished reply nobody has opened yet. */
  unreadFile: join(dataDir, 'unread.json'),
  /**
   * The signed-in browsers, by a hash of each one's cookie. Kept with this
   * server's data, so a second server on the same computer (another checkout,
   * the tests) has a list of its own.
   */
  devicesFile: join(dataDir, 'devices.json'),
  /**
   * Codex as a second agent. Listed unless off; where the codex command is not
   * installed it shows as not available. (auto and on mean the same.)
   */
  codex: ((): 'auto' | 'on' | 'off' => {
    const value = process.env.CLACK_CODEX?.trim().toLowerCase() ?? '';
    if (/^(0|off|false|no)$/.test(value)) return 'off';
    if (/^(1|on|true|yes)$/.test(value)) return 'on';
    return 'auto';
  })(),
  /** Antigravity is discovered on PATH. 'on' also shows setup help when missing. */
  antigravity: ((): 'auto' | 'on' | 'off' => {
    const value = process.env.CLACK_ANTIGRAVITY?.trim() ?? '';
    if (/^(0|off|false|no)$/i.test(value)) return 'off';
    if (/^(1|on|true|yes)$/i.test(value)) return 'on';
    return 'auto';
  })(),
  antigravityPath: process.env.CLACK_ANTIGRAVITY_PATH?.trim() || 'agy',
  /** The codex command; found on the PATH unless CLACK_CODEX_PATH says where. */
  codexPath: process.env.CLACK_CODEX_PATH?.trim() || 'codex',
  /**
   * Speaking a message instead of typing it, transcribed on this server by
   * whisper.cpp (see voice.ts). Off unless CLACK_VOICE_INPUT is on. When it is
   * on but whisper.cpp or a model is missing, clack runs as usual and the
   * microphone says why voice input is not enabled.
   */
  voiceInput: /^(1|on|true|yes)$/i.test(process.env.CLACK_VOICE_INPUT?.trim() ?? ''),
  /** The whisper.cpp command; found on the PATH unless CLACK_WHISPER_PATH says where. */
  whisperPath: process.env.CLACK_WHISPER_PATH?.trim() || 'whisper-cli',
  /** A model file to use instead of the ones downloaded from the UI into data/whisper. */
  whisperModel: process.env.CLACK_WHISPER_MODEL?.trim() || undefined,
  /** Where models are downloaded from. Only the tests point it elsewhere. */
  whisperModelsUrl: (process.env.CLACK_WHISPER_MODELS_URL?.trim() || 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main').replace(/\/+$/, ''),
  /** Downloaded whisper.cpp models. */
  whisperDir: join(dataDir, 'whisper'),
  /** Optional path to a `claude` binary; the SDK's bundled one is used otherwise. */
  claudePath: process.env.CLACK_CLAUDE_PATH || undefined,
  /** An idle Claude Code process is shut down after this long; the chat resumes on the next prompt. */
  idleMs: Number(process.env.CLACK_IDLE_MINUTES ?? 20) * 60_000,
  /**
   * How far a chat may go in starting sub sessions (see children.ts): how many
   * of its children work at once, how many it may start in all, how many
   * chats work at once in all of Clack, how many it may start at once in Auto
   * mode without asking, and the plan usage (percent of the current window)
   * past which none are started.
   */
  children: {
    running: whole(process.env.CLACK_CHILD_CHATS_RUNNING, 4),
    total: whole(process.env.CLACK_CHILD_CHATS_TOTAL, 12),
    allRunning: whole(process.env.CLACK_CHATS_RUNNING, 8),
    autoBatch: whole(process.env.CLACK_CHILD_CHATS_AUTO, 3, 0),
    usageStop: whole(process.env.CLACK_CHILD_CHATS_USAGE, 85),
  },
  /** Whether the UI may open shells on this computer. On unless CLACK_TERMINAL says otherwise. */
  terminal: !/^(0|off|false|no)$/i.test(process.env.CLACK_TERMINAL?.trim() ?? ''),
  /** The name the person's own messages are shown under. */
  userName: process.env.CLACK_USER_NAME?.trim() || accountName(),
  /** True in the Docker image, where addresses and ports seen from inside are not the ones people use. */
  container: !!process.env.CLACK_CONTAINER,
  /** Where other devices reach this server, for sign-in QR codes. Worked out from the network when unset. */
  publicUrl: publicUrl(),
  webDist: resolve(here, '../../web/dist'),
  token,
  tokenSource,
};
