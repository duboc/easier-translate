// Synchronous PCM audio helpers for the Gemini Live conversation.

export interface AudioBlob {
  data: string; // base64
  mimeType: string;
}

export interface PcmByteCarry {
  byte: number | null;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Synchronously decode raw little-endian 16-bit PCM into an AudioBuffer.
 * Preserves any odd trailing byte in `carry` across chunks and returns null
 * if fewer than 2 bytes are available (preventing 0-frame createBuffer errors).
 */
export function decodePcm16ToAudioBuffer(
  raw: Uint8Array,
  ctx: AudioContext,
  sampleRate = 24000,
  carry?: PcmByteCarry
): AudioBuffer | null {
  let bytes = raw;
  if (carry && carry.byte !== null) {
    const combined = new Uint8Array(raw.byteLength + 1);
    combined[0] = carry.byte;
    combined.set(raw, 1);
    carry.byte = null;
    bytes = combined;
  }

  if (bytes.byteLength < 2) {
    if (carry && bytes.byteLength === 1) carry.byte = bytes[0];
    return null;
  }

  const usableBytes = bytes.byteLength - (bytes.byteLength % 2);
  if (carry && bytes.byteLength % 2 === 1) {
    carry.byte = bytes[bytes.byteLength - 1];
  }

  const frameCount = usableBytes / 2;
  if (frameCount <= 0) return null;

  const buffer = ctx.createBuffer(1, frameCount, sampleRate);
  const channel = buffer.getChannelData(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, usableBytes);
  for (let i = 0; i < frameCount; i++) {
    channel[i] = view.getInt16(i * 2, true) / 32768;
  }
  return buffer;
}

// Fallback downsampler for browsers without AudioWorklet support.
export function createPcmBlob(data: Float32Array, inputSampleRate = 16000): AudioBlob {
  const targetRate = 16000;
  let int16: Int16Array;

  if (Math.abs(inputSampleRate - targetRate) < 10) {
    int16 = new Int16Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const s = Math.max(-1, Math.min(1, data[i]));
      int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  } else {
    const ratio = inputSampleRate / targetRate;
    const outLen = Math.max(1, Math.floor(data.length / ratio));
    int16 = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = data[idx] ?? 0;
      const s1 = data[Math.min(data.length - 1, idx + 1)] ?? s0;
      const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  }

  return {
    data: arrayBufferToBase64(int16.buffer as ArrayBuffer),
    mimeType: 'audio/pcm;rate=16000',
  };
}
