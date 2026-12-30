// Passes the microphone's samples on to a worker and does nothing else: analysis here would hold up the
// sound of everything on the page. Its output stays silent, so the microphone is never heard.
const BLOCK = 512;
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK);
    this.used = 0;
    this.to = null;
    this.port.onmessage = event => { this.to = event.data; };
  }
  process([input]) {
    if (!this.to || !input.length) return true;
    const frames = input[0].length;
    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (const channel of input) sample += channel[i];
      this.block[this.used++] = sample / input.length;
      if (this.used < BLOCK) continue;
      this.to.postMessage({ end: currentFrame + i + 1, samples: this.block }, [this.block.buffer]);
      this.block = new Float32Array(BLOCK);
      this.used = 0;
    }
    return true;
  }
}
registerProcessor('mnx-capture', Capture);
