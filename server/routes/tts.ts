import { Router, Request, Response } from 'express';
import { getAccessToken, getGenerateUrl } from '../services/vertexai';
import { config } from '../config';
import { log } from '../utils/logger';

const router = Router();

// Tiny in-memory LRU cache so replaying a kanji/phrase is instant.
const MAX_CACHE = 50;
const audioCache = new Map<string, { mimeType: string; data: Buffer }>();

function cacheSet(key: string, value: { mimeType: string; data: Buffer }) {
  if (audioCache.has(key)) audioCache.delete(key);
  audioCache.set(key, value);
  if (audioCache.size > MAX_CACHE) {
    const oldest = audioCache.keys().next().value;
    if (oldest) audioCache.delete(oldest);
  }
}

// POST /api/tts - { text, voice? } -> audio/wav bytes via gemini-3.8-flash-lite-tts
router.post('/', async (req: Request, res: Response) => {
  try {
    const { text, voice } = req.body as { text?: string; voice?: string };
    const clean = String(text || '').trim().slice(0, 400);
    if (!clean) {
      res.status(400).json({ error: 'Missing text' });
      return;
    }

    const voiceName = voice || 'Kore';
    const cacheKey = `${voiceName}:${clean}`;
    const cached = audioCache.get(cacheKey);
    if (cached) {
      res.set('Content-Type', cached.mimeType);
      res.set('Cache-Control', 'private, max-age=86400');
      res.send(cached.data);
      return;
    }

    const { model, region } = config.vertex.tts;
    const token = await getAccessToken();
    const url = getGenerateUrl(model, region);

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: clean }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      log.error('tts', `← ${resp.status}`, { error: errText.slice(0, 200) });
      res.status(502).json({ error: 'TTS generation failed' });
      return;
    }

    const data: any = await resp.json();
    const inline = data?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data)?.inlineData;
    if (!inline?.data) {
      res.status(502).json({ error: 'TTS returned no audio' });
      return;
    }

    const mimeType = inline.mimeType || 'audio/wav';
    const buf = Buffer.from(inline.data, 'base64');
    cacheSet(cacheKey, { mimeType, data: buf });

    res.set('Content-Type', mimeType);
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(buf);
  } catch (err: any) {
    log.error('tts', `Exception: ${err.message}`);
    res.status(502).json({ error: 'TTS failed' });
  }
});

export default router;
