import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// Voice input without whisper.cpp: a stand-in whisper-cli says what it was
// asked and answers with set text, and a small web server stands in for the
// models on Hugging Face. The page's WAV encoding is checked against what the
// server accepts.

const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-voice-')));
const data = join(base, 'data');
mkdirSync(join(data, 'sessions'), { recursive: true });
const fake = join(base, 'whisper-cli');
const asked = join(base, 'asked.json');
writeFileSync(
  fake,
  `#!/usr/bin/env node
const { writeFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const file = args[args.indexOf('-f') + 1];
writeFileSync(${JSON.stringify(asked)}, JSON.stringify({ args, bytes: readFileSync(file).length }));
if (process.env.FAKE_WHISPER_FAIL) { process.stderr.write('whisper_init: failed to load model\\n'); process.exit(1); }
process.stdout.write(process.env.FAKE_WHISPER_OUT ?? '');
`,
);
chmodSync(fake, 0o755);
// A CommonJS script, whatever the package around it says.
writeFileSync(join(base, 'package.json'), '{"type":"commonjs"}');

process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
process.env.CLACK_VOICE_INPUT = 'on';
process.env.CLACK_WHISPER_PATH = fake;

const { config } = await import('../src/config.ts');
const { downloadModel, deleteModel, setVoicePrefs, tidyTranscript, transcribe, voiceStatus } = await import('../src/voice.ts');
const { downsample, encodeWav } = await import('../../shared/wav.mts');

// The models a stand-in for Hugging Face serves: one whole, one that is a web page instead.
const MODEL = Buffer.concat([Buffer.from('lmgg', 'latin1'), Buffer.alloc(64 * 1024, 7)]);
const hub = createServer((req, res) => {
  if (req.url === '/ggml-small.bin') res.end(MODEL);
  else if (req.url === '/ggml-large-v3-turbo-q5_0.bin') res.end('<html>Sign in to continue</html>');
  else res.writeHead(404).end();
});
await new Promise<void>((resolve) => hub.listen(0, '127.0.0.1', resolve));
config.whisperModelsUrl = `http://127.0.0.1:${(hub.address() as AddressInfo).port}`;

after(() => {
  hub.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** A second of a 440 Hz tone at 48 kHz, as the page records it, made into what it sends. */
function recording(seconds = 1): Buffer {
  const raw = new Float32Array(48_000 * seconds);
  for (let i = 0; i < raw.length; i++) raw[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48_000);
  return Buffer.from(encodeWav(downsample(raw, 48_000)));
}

const done = async () => {
  for (let i = 0; i < 200 && voiceStatus().models.some((model) => model.downloading !== undefined); i++) await new Promise((r) => setTimeout(r, 10));
};

test('the page sends 16 kHz mono 16-bit WAV', () => {
  const wav = recording();
  assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
  assert.equal(wav.toString('latin1', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt16LE(22), 1, 'one channel');
  assert.equal(wav.readUInt32LE(24), 16_000);
  assert.equal(wav.readUInt16LE(34), 16, 'bits');
  assert.equal(wav.readUInt32LE(40), 16_000 * 2, 'a second of samples');
  // Each new sample is the average of the three it stands for.
  assert.deepEqual([...downsample(new Float32Array([0, 0.3, 0.6, 0.9, 0.9, 0.9]), 48_000)].map((v) => Math.round(v * 10) / 10), [0.3, 0.9]);
});

test('turned on without a model, voice input says what is missing and transcribes nothing', async () => {
  const status = voiceStatus();
  assert.equal(status.enabled, true);
  assert.equal(status.available, false);
  assert.equal(status.command, fake);
  assert.match(status.reason!, /download a speech model/);
  await assert.rejects(transcribe(recording()), /download a speech model/);

  config.whisperPath = join(base, 'not-installed');
  assert.match(voiceStatus().reason!, /whisper\.cpp is not installed/);
  assert.ok(voiceStatus().install.length > 0);
  config.whisperPath = fake;

  config.voiceInput = false;
  assert.equal(voiceStatus().enabled, false);
  assert.match(voiceStatus().reason!, /CLACK_VOICE_INPUT=on/);
  assert.throws(() => downloadModel('small'), /off/);
  config.voiceInput = true;
});

test('a model is downloaded whole, or not at all', async () => {
  downloadModel('large-v3-turbo-q5_0');
  await done();
  let status = voiceStatus();
  assert.match(status.downloadError!, /not a whisper\.cpp model/);
  assert.equal(status.models.find((model) => model.id === 'large-v3-turbo-q5_0')!.installed, false);
  assert.deepEqual(readdirSync(join(data, 'whisper')), [], 'nothing half-downloaded is left');

  downloadModel('small');
  await done();
  status = voiceStatus();
  assert.equal(status.downloadError, undefined);
  assert.equal(status.models.find((model) => model.id === 'small')!.installed, true);
  assert.equal(status.model, 'small', 'the first model downloaded is used');
  assert.equal(status.available, true);
  assert.throws(() => downloadModel('nonsense'), /no such model/);
});

test('a recording is transcribed with the chosen model and language, and not kept', async () => {
  process.env.FAKE_WHISPER_OUT = '\n [BLANK_AUDIO]\n Fix the failing test\n in the parser. \n';
  assert.equal(await transcribe(recording()), 'Fix the failing test in the parser.');
  const run = JSON.parse(readFileSync(asked, 'utf8')) as { args: string[]; bytes: number };
  assert.equal(run.args[run.args.indexOf('-m') + 1], join(data, 'whisper', 'ggml-small.bin'));
  assert.equal(run.args[run.args.indexOf('-l') + 1], 'auto');
  assert.ok(run.args.includes('--no-timestamps'));
  assert.equal(run.bytes, 44 + 16_000 * 2);
  const audio = run.args[run.args.indexOf('-f') + 1]!;
  assert.equal(existsSync(audio), false, 'the audio file is deleted');

  setVoicePrefs({ language: 'is' });
  await transcribe(recording());
  assert.equal(JSON.parse(readFileSync(asked, 'utf8')).args.at(-3), 'is');
  assert.throws(() => setVoicePrefs({ language: 'Icelandic!' }), /code/);
  assert.throws(() => setVoicePrefs({ model: 'base.en' }), /Download that model first/);
});

test('what cannot be transcribed is refused or explained', async () => {
  await assert.rejects(transcribe(Buffer.from('not audio at all')), /16 kHz mono 16-bit WAV/);
  // A 48 kHz file is not what the page sends.
  const wrong = recording();
  wrong.writeUInt32LE(48_000, 24);
  await assert.rejects(transcribe(wrong), /16 kHz mono/);
  // Too short to have said anything: not sent to whisper.cpp at all.
  rmSync(asked, { force: true });
  assert.equal(await transcribe(Buffer.from(encodeWav(new Float32Array(1600)))), '');
  assert.equal(existsSync(asked), false);

  process.env.FAKE_WHISPER_FAIL = '1';
  await assert.rejects(transcribe(recording()), /could not transcribe the recording: whisper_init: failed to load model/);
  delete process.env.FAKE_WHISPER_FAIL;
});

test('a deleted model is no longer used', () => {
  deleteModel('small');
  const status = voiceStatus();
  assert.equal(status.available, false);
  assert.equal(status.model, undefined);
});

test("whisper's notes about sounds are left out", () => {
  assert.equal(tidyTranscript(' [Music] (silence) Hello there. [BLANK_AUDIO] (laughs)'), 'Hello there.');
  assert.equal(tidyTranscript('Use array[0] (the first one) [ Silence ]'), 'Use array[0] (the first one)');
});
