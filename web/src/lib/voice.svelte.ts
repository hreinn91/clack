import type { VoiceStatus } from '../../../shared/protocol';
import { downsample, encodeWav } from '../../../shared/wav.mts';
import { api } from './api';
import { drafts } from './drafts.svelte';
import { app } from './state.svelte';
import captureUrl from './voiceCapture.worklet.js?worker&url';

// Voice input: a message spoken instead of typed. The page records the
// microphone, and the Clack server transcribes it with whisper.cpp (see
// server/src/voice.ts), so the audio goes nowhere else. The words go into the
// message box at the cursor, to read over before sending; nothing is sent by
// itself. It works the same in every chat, whichever agent it is with.

/** A recording stops by itself after this long. */
export const MAX_SECONDS = 5 * 60;

/** The shortcut held at least this long records only while held (push to talk); a shorter press is a tap. */
const HOLD_MS = 400;

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing';

/** Puts spoken words in the message box when it shows that chat; false when it shows another. */
type Target = (chatId: string, text: string) => boolean;

class VoiceState {
  /** What the server has set up: loaded when first needed, and again after setup. */
  status = $state<VoiceStatus | null>(null);
  phase = $state<Phase>('idle');
  /** How loud the microphone is now, 0 to 1, for the button's ring. */
  level = $state(0);
  /** Seconds recorded so far. */
  elapsed = $state(0);
  /** Something to tell the person: why it did not work, or where the words went. */
  message = $state<{ text: string; error: boolean } | null>(null);
  /** The voice input settings (models, language) are open. */
  setupOpen = $state(false);
  /** The chat the recording is for. */
  chatId = $state<string | null>(null);

  /** The message boxes on screen (two, when two chats are side by side); each takes words for its own chat. */
  #targets = new Set<Target>();
  #stream: MediaStream | undefined;
  #context: AudioContext | undefined;
  #analyser: AnalyserNode | undefined;
  #chunks: Float32Array[] = [];
  #timer: ReturnType<typeof setInterval> | undefined;
  #startedAt = 0;
  #loading: Promise<VoiceStatus | null> | undefined;
  /** When the shortcut started the recording under way, to tell a hold from a tap. */
  #heldFrom = 0;

  /** Voice input is turned on for this server. */
  get enabled(): boolean {
    return app.voiceEnabled;
  }

  /**
   * Why this page cannot record at all, if it cannot. Browsers give the
   * microphone only to pages on https:// or localhost.
   */
  get blocked(): string {
    if (!window.isSecureContext) {
      return 'The browser allows the microphone only on https:// addresses and on localhost. Open Clack over HTTPS (or on this computer) to speak.';
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return 'This browser cannot record the microphone.';
    return '';
  }

  get busy(): boolean {
    return this.phase !== 'idle';
  }

  load(): Promise<VoiceStatus | null> {
    this.#loading ??= api<VoiceStatus>('/api/voice')
      .then((status) => (this.status = status))
      .catch(() => this.status)
      .finally(() => (this.#loading = undefined));
    return this.#loading;
  }

  /** A message box says where spoken words go; the returned function lets go again. */
  target(insert: Target): () => void {
    this.#targets.add(insert);
    return () => {
      this.#targets.delete(insert);
    };
  }

  /** The button or the shortcut: starts recording, or stops it when it runs. */
  toggle(chatId: string): void {
    if (this.phase === 'recording' || this.phase === 'starting') void this.stop();
    else if (this.phase === 'idle') void this.start(chatId);
  }

  /** The shortcut pressed: starts recording, or stops the one under way. */
  press(chatId: string): void {
    if (this.phase === 'idle') {
      this.#heldFrom = performance.now();
      void this.start(chatId);
    } else {
      this.#heldFrom = 0;
      this.toggle(chatId);
    }
  }

  /** The shortcut let go: after a hold that stops the recording; after a tap it carries on until pressed again. */
  release(): void {
    const from = this.#heldFrom;
    this.#heldFrom = 0;
    // Still waiting for the microphone (the browser may be asking): the press counts as a tap.
    if (!from || this.phase !== 'recording') return;
    if (performance.now() - from >= HOLD_MS) void this.stop();
  }

  async start(chatId: string): Promise<void> {
    if (this.phase !== 'idle' || !this.enabled) return;
    this.message = null;
    if (this.blocked) {
      this.message = { text: this.blocked, error: true };
      return;
    }
    // Made at once, while the click or key press still counts as one: some browsers (Safari) let
    // audio start only then, and answering the microphone question can take longer than that lasts.
    const context = new AudioContext();
    void context.resume().catch(() => undefined);
    if (!this.status?.available) await this.load();
    if (!this.status?.available) {
      void context.close().catch(() => undefined);
      // Not set up yet (whisper.cpp or a model missing): the settings say what is needed.
      this.setupOpen = true;
      return;
    }
    this.phase = 'starting';
    this.chatId = chatId;
    this.#context = context;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.#stream = stream;
      // Stopped while the browser was still asking for the microphone.
      if (this.phase !== 'starting') return this.#release();
      await context.audioWorklet.addModule(captureUrl);
      if (this.phase !== 'starting') return this.#release();
      const source = context.createMediaStreamSource(stream);
      const capture = new AudioWorkletNode(context, 'clack-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      capture.port.onmessage = (event: MessageEvent<Float32Array>) => this.#chunks.push(event.data);
      // Connected through silence, so the browser keeps running it.
      const mute = context.createGain();
      mute.gain.value = 0;
      source.connect(capture).connect(mute).connect(context.destination);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      this.#analyser = analyser;
      if (context.state !== 'running') await within(context.resume(), 3000, 'The browser did not let the recording start. Click the microphone again.');
      if (this.phase !== 'starting') return this.#release();
      this.#startedAt = performance.now();
      this.elapsed = 0;
      this.phase = 'recording';
      this.#timer = setInterval(() => this.#tick(), 80);
    } catch (err) {
      this.#release();
      this.phase = 'idle';
      this.chatId = null;
      this.message = { text: whyNot(err), error: true };
    }
  }

  #tick(): void {
    this.elapsed = (performance.now() - this.#startedAt) / 1000;
    if (this.elapsed >= MAX_SECONDS) {
      void this.stop();
      return;
    }
    const analyser = this.#analyser;
    if (!analyser) return;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    // Speech is quiet as numbers go: scaled up so talking fills most of the ring.
    const loud = Math.min(1, Math.sqrt(sum / samples.length) * 6);
    this.level = this.level * 0.6 + loud * 0.4;
  }

  /** Stops recording and transcribes what was said; the words go to the chat it was for. */
  async stop(): Promise<void> {
    if (this.phase === 'starting') return this.cancel();
    if (this.phase !== 'recording') return;
    const chatId = this.chatId!;
    const rate = this.#context!.sampleRate;
    const chunks = this.#chunks;
    this.#release();
    this.phase = 'transcribing';
    try {
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const samples = new Float32Array(length);
      let at = 0;
      for (const chunk of chunks) {
        samples.set(chunk, at);
        at += chunk.length;
      }
      const wav = encodeWav(downsample(samples, rate));
      const res = await fetch('/api/voice/transcribe', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav });
      const answer = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
      const text = (answer.text ?? '').trim();
      if (!text) this.message = { text: 'Nothing was heard. Check the microphone, and speak a little longer.', error: true };
      else this.#deliver(chatId, text);
    } catch (err) {
      this.message = { text: `What you said could not be transcribed: ${err instanceof Error ? err.message : String(err)}`, error: true };
      // The server's setup may have changed (whisper.cpp removed, a model deleted).
      void this.load();
    } finally {
      this.phase = 'idle';
      this.chatId = null;
    }
  }

  /** Stops recording and drops what was said. */
  cancel(): void {
    if (this.phase !== 'recording' && this.phase !== 'starting') return;
    this.#release();
    this.phase = 'idle';
    this.chatId = null;
  }

  /** Into the message box, or into the chat's draft when another chat is open now. */
  #deliver(chatId: string, text: string): void {
    for (const insert of this.#targets) if (insert(chatId, text)) return;
    const draft = drafts.get(chatId);
    const before = draft?.text ?? '';
    const joined = before && !/\s$/.test(before) ? `${before} ${text}` : before + text;
    drafts.set(chatId, joined, draft?.attached ?? [], draft?.pastes ?? [], draft?.editorFile);
    const title = app.sessions.find((chat) => chat.sessionId === chatId)?.title;
    this.message = { text: `What you said went into the message box of ${title ? `"${title}"` : 'the chat you spoke in'}.`, error: false };
  }

  #release(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#stream = undefined;
    void this.#context?.close().catch(() => undefined);
    this.#context = undefined;
    this.#analyser = undefined;
    this.#chunks = [];
    this.level = 0;
  }
}

/** A promise that settles in time, or fails with the message given. */
function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);
}

function whyNot(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The microphone was not allowed. Allow it for this site (in the address bar, or the system settings), then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found.';
  if (name === 'NotReadableError') return 'The microphone is in use by something else, or could not be opened.';
  return err instanceof Error && !(err instanceof DOMException) ? err.message : `The microphone could not be started: ${err instanceof Error ? err.message : String(err)}`;
}

export const voice = new VoiceState();
