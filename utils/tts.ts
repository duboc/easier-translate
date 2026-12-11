import { isIapAuthFailure, markSessionHealthy, notifySessionExpired } from '../services/iapSession';

// Lightweight Japanese pronunciation playback via /api/tts with Web Speech fallback.

let activeAudio: HTMLAudioElement | null = null;
const blobUrlCache = new Map<string, string>();

export function stopJapaneseAudio() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function playJapaneseAudio(text: string): Promise<void> {
  const clean = text.trim();
  if (!clean) return;

  stopJapaneseAudio();

  try {
    let url = blobUrlCache.get(clean);
    if (!url) {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        credentials: 'include',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ text: clean }),
      });
      if (isIapAuthFailure(resp)) {
        notifySessionExpired();
        throw new Error('IAP session expired');
      }
      if (!resp.ok) throw new Error(`TTS HTTP ${resp.status}`);
      markSessionHealthy();
      const blob = await resp.blob();
      url = URL.createObjectURL(blob);
      blobUrlCache.set(clean, url);
    }

    const audio = new Audio(url);
    activeAudio = audio;
    await audio.play();
  } catch {
    // Graceful browser fallback when offline or if TTS fails
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'ja-JP';
      utter.rate = 0.92;
      window.speechSynthesis.speak(utter);
    }
  }
}
