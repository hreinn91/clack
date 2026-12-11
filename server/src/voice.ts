import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, createWriteStream, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { VoiceModel, VoiceStatus } from '../../shared/protocol.ts';
import { findCommand } from './commands.ts';
import { config } from './config.ts';
import { saveVoicePrefs, voicePrefs } from './prefs.ts';

// Voice input: a message spoken in the browser, transcribed here by
// whisper.cpp (its `whisper-cli`), so the audio never leaves this server. The
// page records the microphone and sends 16 kHz mono 16-bit WAV, which is what
// whisper.cpp reads, so nothing else (no ffmpeg) is needed. It is optional:
// off unless CLACK_VOICE_INPUT is on, and when whisper.cpp or a model is
// missing, clack runs as usual and says why voice input is not enabled.

export class VoiceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Models offered for download, from whisper.cpp's own list on Hugging Face. */
const MODELS: Omit<VoiceModel, 'installed' | 'downloading'>[] = [
  { id: 'base.en', label: 'Base, English', note: 'The fastest. Good for English.', size: 148_000_000, english: true },
  { id: 'small', label: 'Small', note: 'Any language, and more accurate.', size: 488_000_000, english: false },
  { id: 'large-v3-turbo-q5_0', label: 'Large v3 Turbo', note: 'Any language, the most accurate. Quick on Apple Silicon.', size: 574_000_000, english: false },
];

const fileOf = (id: string) => join(config.whisperDir, `ggml-${id}.bin`);
const isInstalled = (id: string) => existsSync(fileOf(id));

/** whisper.cpp's model files start with its magic number, 0x67676d6c, written little-endian. */
function isModelFile(path: string): boolean {
  const head = Buffer.alloc(4);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, head, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  return head.toString('latin1') === 'lmgg';
}

function install(): string {
  if (config.container) {
    return 'whisper.cpp is not part of the Docker image: install it in the container, or mount its whisper-cli and set CLACK_WHISPER_PATH to it.';
  }
  if (platform() === 'darwin') return 'Install it with `brew install whisper-cpp`.';
  return 'Install whisper.cpp (its whisper-cli command) from your system\'s packages or https://github.com/ggml-org/whisper.cpp, and set CLACK_WHISPER_PATH if it is not on the PATH.';
}

/** The model to transcribe with: the file CLACK_WHISPER_MODEL names, or the chosen one of those downloaded. */
function chosenModel(): { id: string; path: string } | undefined {
  if (config.whisperModel) return existsSync(config.whisperModel) ? { id: 'custom', path: config.whisperModel } : undefined;
  const wanted = voicePrefs().model;
  const installed = MODELS.filter((model) => isInstalled(model.id));
  const model = installed.find((one) => one.id === wanted) ?? installed[0];
  return model && { id: model.id, path: fileOf(model.id) };
}

/** The language to transcribe: an English-only model is always English. */
function languageFor(model: { id: string } | undefined): string {
  if (model && MODELS.find((one) => one.id === model.id)?.english) return 'en';
  return voicePrefs().language ?? 'auto';
}

// ---- downloads ----------------------------------------------------------------

const downloads = new Map<string, { received: number }>();
let downloadError: string | undefined;

/**
 * Starts downloading a model into data/whisper, one at a time. It is written
 * to a .part file first and only takes the model's name once it is whole and
 * looks like a whisper.cpp model. The first one downloaded is used.
 */
export function downloadModel(id: string): void {
  if (!config.voiceInput) throw new VoiceError('Voice input is off.', 404);
  const model = MODELS.find((one) => one.id === id);
  if (!model) throw new VoiceError('There is no such model.', 404);
  if (isInstalled(id)) return;
  if (downloads.size) throw new VoiceError('A model is downloading already. Wait for it to finish.', 409);
  mkdirSync(config.whisperDir, { recursive: true });
  const part = `${fileOf(id)}.part`;
  const progress = { received: 0 };
  downloads.set(id, progress);
  downloadError = undefined;
  const stop = new AbortController();
  // A download that stops moving for a minute is given up, so another can start.
  let last = -1;
  const watch = setInterval(() => {
    if (progress.received === last) stop.abort(new Error('the download stopped moving'));
    last = progress.received;
  }, 60_000);
  watch.unref?.();
  void (async () => {
    try {
      const response = await fetch(`${config.whisperModelsUrl}/ggml-${id}.bin`, { signal: stop.signal });
      if (!response.ok || !response.body) throw new Error(`the server answered ${response.status}`);
      const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
      body.on('data', (chunk: Buffer) => (progress.received += chunk.length));
      await pipeline(body, createWriteStream(part, { mode: 0o644 }), { signal: stop.signal });
      if (!isModelFile(part)) throw new Error('what came is not a whisper.cpp model');
      renameSync(part, fileOf(id));
      const chosen = voicePrefs().model;
      if (!chosen || !isInstalled(chosen)) saveVoicePrefs({ ...voicePrefs(), model: id });
    } catch (err) {
      rmSync(part, { force: true });
      const why = err instanceof Error ? err.message : String(err);
      downloadError = `${model.label} could not be downloaded: ${why}.`;
    } finally {
      clearInterval(watch);
      downloads.delete(id);
    }
  })();
}

export function deleteModel(id: string): void {
  if (!config.voiceInput) throw new VoiceError('Voice input is off.', 404);
  if (!MODELS.some((one) => one.id === id)) throw new VoiceError('There is no such model.', 404);
  if (downloads.has(id)) throw new VoiceError('This model is still downloading.', 409);
  rmSync(fileOf(id), { force: true });
}

// ---- status and choices -------------------------------------------------------------

export function voiceStatus(): VoiceStatus {
  const command = findCommand(config.whisperPath);
  const model = chosenModel();
  let reason: string | undefined;
  if (!config.voiceInput) reason = 'Voice input is off. Set CLACK_VOICE_INPUT=on in the server\'s .env and restart Clack to turn it on.';
  else if (!command) reason = 'Voice input is not enabled: whisper.cpp is not installed on the server.';
  else if (config.whisperModel && !model) reason = `Voice input is not enabled: CLACK_WHISPER_MODEL names a file that is not there (${config.whisperModel}).`;
  else if (!model) reason = 'Voice input is not enabled yet: download a speech model.';
  const error = downloadError;
  return {
    enabled: config.voiceInput,
    available: !reason,
    ...(reason ? { reason } : {}),
    ...(command ? { command } : {}),
    install: install(),
    models: MODELS.map((one) => ({
      ...one,
      installed: isInstalled(one.id),
      ...(downloads.has(one.id) ? { downloading: downloads.get(one.id)!.received } : {}),
    })),
    ...(model ? { model: model.id } : {}),
    ...(config.whisperModel ? { customModel: config.whisperModel } : {}),
    language: languageFor(model),
    ...(error ? { downloadError: error } : {}),
  };
}

export function setVoicePrefs(body: unknown): VoiceStatus {
  if (!config.voiceInput) throw new VoiceError('Voice input is off.', 404);
  const { model, language } = (body ?? {}) as { model?: unknown; language?: unknown };
  const next = { ...voicePrefs() };
  if (model !== undefined) {
    if (typeof model !== 'string' || !MODELS.some((one) => one.id === model)) throw new VoiceError('There is no such model.');
    if (!isInstalled(model)) throw new VoiceError('Download that model first.');
    next.model = model;
  }
  if (language !== undefined) {
    if (typeof language !== 'string' || !/^(auto|[a-z]{2,3})$/.test(language)) throw new VoiceError('The language is a code such as "en", or "auto".');
    next.language = language;
  }
  saveVoicePrefs(next);
  return voiceStatus();
}

// ---- transcribing -------------------------------------------------------------

/** The longest recording taken: 10 minutes of 16 kHz 16-bit mono, and its header. */
export const MAX_VOICE_BYTES = 10 * 60 * 16_000 * 2 + 1024;

/** The audio in a WAV file, when it is what the page sends: PCM, 16-bit, mono, 16 kHz. */
function pcmOf(wav: Buffer): Buffer {
  const bad = () => new VoiceError('The recording is not 16 kHz mono 16-bit WAV audio.');
  if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') throw bad();
  let format = false;
  for (let at = 12; at + 8 <= wav.length; ) {
    const id = wav.toString('latin1', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > wav.length) throw bad();
      const pcm = wav.readUInt16LE(body) === 1;
      const mono = wav.readUInt16LE(body + 2) === 1;
      const rate = wav.readUInt32LE(body + 4) === 16_000;
      const bits = wav.readUInt16LE(body + 14) === 16;
      if (!pcm || !mono || !rate || !bits) throw bad();
      format = true;
    } else if (id === 'data') {
      if (!format) throw bad();
      return wav.subarray(body, Math.min(wav.length, body + size));
    }
    at = body + size + (size % 2);
  }
  throw bad();
}

/** What whisper.cpp heard, without the notes it makes about silence or sound ("[BLANK_AUDIO]", "(music)"). */
export function tidyTranscript(text: string): string {
  return text
    // Only words standing on their own in brackets: "[Music]", "[ Silence ]", not "array[0]".
    .replace(/(^|\s)\[[A-Za-z _-]{1,40}\](?=\s|$|[.,!?])/g, '$1')
    .replace(/\((?:silence|music|inaudible|noise|blank[ _]audio|applause|laughs?|laughter|coughs?|sighs?)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let queue: Promise<unknown> = Promise.resolve();

/** Transcribes a recording; one at a time, so several at once do not crowd the server. */
export async function transcribe(wav: Buffer): Promise<string> {
  const status = voiceStatus();
  if (!status.enabled) throw new VoiceError(status.reason!, 404);
  if (!status.available) throw new VoiceError(status.reason!, 409);
  const pcm = pcmOf(wav);
  // Under a third of a second: a click on the button, not something said.
  if (pcm.length < 16_000 * 2 * 0.3) return '';
  const command = status.command!;
  const model = chosenModel()!;
  const language = status.language;
  const run = queue.then(() => runWhisper(command, model.path, language, wav));
  queue = run.catch(() => undefined);
  return run;
}

async function runWhisper(command: string, model: string, language: string, wav: Buffer): Promise<string> {
  const file = join(tmpdir(), `clack-voice-${randomUUID()}.wav`);
  writeFileSync(file, wav, { mode: 0o600 });
  try {
    const out = await new Promise<string>((resolve, reject) => {
      execFile(
        command,
        ['-m', model, '-f', file, '-l', language, '--no-timestamps', '--no-prints'],
        { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (!err) return resolve(stdout);
          if (err.killed) return reject(new VoiceError('Transcribing took too long. Try a shorter recording, or a smaller model.', 500));
          const why = stderr.split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? err.message;
          reject(new VoiceError(`whisper.cpp could not transcribe the recording: ${why}`, 500));
        },
      );
    });
    return tidyTranscript(out);
  } finally {
    // Nothing said is kept.
    rmSync(file, { force: true });
  }
}
