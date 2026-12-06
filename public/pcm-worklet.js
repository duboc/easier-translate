// Off-main-thread microphone downsampler (hardware sampleRate -> 16kHz Int16 PCM, 30ms chunks).
class Pcm16DownsamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSamples = 480; // 30ms at 16kHz (Gemini Live recommended 20-40ms)
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.phase = 0;
    this.lastSample = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || input.length === 0) return true;

    const ratio = sampleRate / this.targetRate;

    if (Math.abs(ratio - 1) < 0.001) {
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        this.outBuf[this.outIdx++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.outIdx >= this.chunkSamples) {
          const copy = this.outBuf.slice(0);
          this.port.postMessage(copy.buffer, [copy.buffer]);
          this.outIdx = 0;
        }
      }
    } else {
      let pos = this.phase;
      while (pos < input.length) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = idx === 0 && pos < 1 ? this.lastSample : input[Math.max(0, idx)];
        const s1 = input[Math.min(input.length - 1, idx + 1)];
        const sample = s0 + (s1 - s0) * frac;
        const clamped = Math.max(-1, Math.min(1, sample));
        this.outBuf[this.outIdx++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        if (this.outIdx >= this.chunkSamples) {
          const copy = this.outBuf.slice(0);
          this.port.postMessage(copy.buffer, [copy.buffer]);
          this.outIdx = 0;
        }
        pos += ratio;
      }
      this.phase = pos - input.length;
      this.lastSample = input[input.length - 1];
    }

    return true;
  }
}

registerProcessor('pcm16-downsampler', Pcm16DownsamplerProcessor);
