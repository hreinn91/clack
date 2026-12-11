// Runs in the browser's audio thread while voice input records: collects what
// the microphone hears and passes it to the page in small chunks (see voice.svelte.ts).
// Its output is silence; it is connected only so the browser keeps running it.

const CHUNK = 2048;

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.parts = [];
    this.size = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      this.parts.push(channel.slice());
      this.size += channel.length;
    }
    if (this.size >= CHUNK) {
      const chunk = new Float32Array(this.size);
      let at = 0;
      for (const part of this.parts) {
        chunk.set(part, at);
        at += part.length;
      }
      this.port.postMessage(chunk, [chunk.buffer]);
      this.parts = [];
      this.size = 0;
    }
    return true;
  }
}

registerProcessor('clack-capture', Capture);
