import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getAccessToken, getGenerateUrl } from '../services/vertexai';
import { getFirestore, FieldValue } from '../services/firestore';
import { downloadBuffer, uploadBuffer } from '../services/storage';
import { config } from '../config';
import { log } from '../utils/logger';

const router = Router();

const LANG_NAMES: Record<string, string> = { pt: 'Portuguese', en: 'English' };
const SAFE_CAPTURE_PATH = /^captures\/[0-9a-f-]+\.jpg$/i;
const SAFE_UUID = /^[0-9a-f-]{8,64}$/i;

function buildSystemInstruction(target: 'pt' | 'en'): string {
  const name = LANG_NAMES[target];
  return `You are an expert Japanese-to-${name} translator and OCR engine for a camera-overlay app. The user photographs Japanese text (signs, menus, forms, schedules, receipts, labels, packaging).

Read ALL Japanese text in the image and translate it into natural ${name}. Choose the SINGLE best presentation format and return strict JSON matching the provided schema:
- "list": menus or any itemized content. Include "original" (Japanese), "reading" (romaji), and "translation" (${name}) for each item.
- "table": schedules, timetables, grids, or price tables. Provide "headers" and "rows" (arrays of cell strings aligned to headers).
- "keyvalue": forms, labels, receipts, or "field: value" signs. Provide "pairs" of {key, value, original, reading} where key/value are in ${name}.
- "text": sentences, paragraphs, or a single sign. Provide "text" (${name}), "original" (Japanese), and "reading" (romaji).

Always also return:
- "rawJapanese": the complete Japanese text transcribed from the image (preserve line breaks).
- "regions": up to 12 distinct, high-value Japanese text blocks, headings, menu items, or notable kanji phrases detected in the image, each with:
  - "japanese": exact Japanese text in that box
  - "reading": romaji reading
  - "translation": short ${name} meaning
  - "box_2d": tight bounding box [ymin, xmin, ymax, xmax] normalized to integers from 0 to 1000 (0 = top/left edge, 1000 = bottom/right edge).

Rules:
- Fill ONLY the format-specific field(s) for the chosen format, plus "rawJapanese" and "regions".
- Always set "format", "sourceLang" = "ja", and "targetLang" = "${target}".
- Write all translated text, titles, and notes in ${name}. JSON keys stay in English.
- Optionally set a short "title" (in ${name}) describing what was captured (e.g. "Cardápio de lámen", "Placa de saída").
- Use "notes" ONLY for essential cultural or practical context (such as politeness level, allergy/ingredient notes, or tax-included price notes); otherwise omit it.
- Keep translations concise, accurate, and faithful. Never invent text not visible in the image.
- If there is no Japanese text, use format "text" with a short note in ${name} and an empty "regions" array.`;
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    format: { type: 'STRING', enum: ['table', 'list', 'keyvalue', 'text'] },
    sourceLang: { type: 'STRING' },
    targetLang: { type: 'STRING' },
    title: { type: 'STRING' },
    rawJapanese: { type: 'STRING' },
    notes: { type: 'STRING' },
    text: { type: 'STRING' },
    original: { type: 'STRING' },
    reading: { type: 'STRING' },
    table: {
      type: 'OBJECT',
      properties: {
        headers: { type: 'ARRAY', items: { type: 'STRING' } },
        rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } },
      },
    },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          original: { type: 'STRING' },
          reading: { type: 'STRING' },
          translation: { type: 'STRING' },
        },
        required: ['translation'],
      },
    },
    pairs: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          key: { type: 'STRING' },
          value: { type: 'STRING' },
          original: { type: 'STRING' },
          reading: { type: 'STRING' },
        },
        required: ['key', 'value'],
      },
    },
    regions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          japanese: { type: 'STRING' },
          reading: { type: 'STRING' },
          translation: { type: 'STRING' },
          box_2d: {
            type: 'ARRAY',
            items: { type: 'INTEGER' },
          },
        },
        required: ['japanese', 'translation', 'box_2d'],
      },
    },
  },
  required: ['format', 'targetLang'],
  propertyOrdering: [
    'format',
    'sourceLang',
    'targetLang',
    'title',
    'rawJapanese',
    'text',
    'original',
    'reading',
    'items',
    'pairs',
    'table',
    'regions',
    'notes',
  ],
};

function parseJSON(text: string): any {
  try {
    if (!text) return null;
    let clean = text.replace(/```json\n?|```/g, '').trim();
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start !== -1 && end !== -1) clean = clean.substring(start, end + 1);
    clean = clean.replace(/,\s*([\]}])/g, '$1');
    return JSON.parse(clean);
  } catch (e) {
    log.error('translate', `JSON parse failed: ${(e as Error).message}`);
    return null;
  }
}

function clampCoord(n: unknown): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1000, Math.round(num)));
}

function normalizeRegions(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const out: Array<{
    id: string;
    japanese: string;
    reading?: string;
    translation: string;
    box_2d: [number, number, number, number];
  }> = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const box = (item as any).box_2d;
    if (!Array.isArray(box) || box.length !== 4) continue;
    const [ymin, xmin, ymax, xmax] = box.map(clampCoord);
    if (ymax <= ymin || xmax <= xmin) continue;
    const japanese = String((item as any).japanese || '').trim();
    const translation = String((item as any).translation || '').trim();
    if (!japanese && !translation) continue;
    const reading = (item as any).reading ? String((item as any).reading).trim() : undefined;
    out.push({
      id: `r${out.length + 1}`,
      japanese,
      ...(reading ? { reading } : {}),
      translation,
      box_2d: [ymin, xmin, ymax, xmax],
    });
    if (out.length >= 15) break;
  }

  return out;
}

async function callVertexAI(url: string, token: string, body: Record<string, any>) {
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const responseText = await resp.text();
  let data: any;
  try {
    data = JSON.parse(responseText);
  } catch {
    return {
      ok: false,
      status: 502,
      data: { error: { message: 'Vertex AI returned non-JSON: ' + responseText.slice(0, 200) } },
    };
  }
  return { ok: resp.ok, status: resp.status, data };
}

// POST /api/translate - { imageBase64 | existingImagePath, targetLang, speed?, recordId? }
router.post('/', async (req: Request, res: Response) => {
  try {
    const { imageBase64, existingImagePath, targetLang, speed, recordId } = req.body as {
      imageBase64?: string;
      existingImagePath?: string;
      targetLang?: string;
      speed?: 'accurate' | 'fast';
      recordId?: string;
    };

    let b64 = imageBase64 || '';
    let reusedPath: string | null = null;

    if (!b64 && existingImagePath) {
      const normalized = existingImagePath.replace(/^\/api\/images\//, '');
      if (!SAFE_CAPTURE_PATH.test(normalized)) {
        res.status(400).json({ error: 'Invalid image path' });
        return;
      }
      const buf = await downloadBuffer(normalized);
      b64 = buf.toString('base64');
      reusedPath = normalized;
    }

    if (!b64) {
      res.status(400).json({ error: 'Missing imageBase64' });
      return;
    }

    const target: 'pt' | 'en' = targetLang === 'en' ? 'en' : 'pt';
    const langName = LANG_NAMES[target];
    const captureCfg = speed === 'fast' ? config.vertex.captureFast : config.vertex.capture;
    const { model, region, thinkingLevel } = captureCfg;

    const vertexBody = {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: b64 } },
            {
              text: `Translate all Japanese text in this image to ${langName}, extract bounding boxes for key text/kanji regions, and return JSON per the schema.`,
            },
          ],
        },
      ],
      systemInstruction: { parts: [{ text: buildSystemInstruction(target) }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.2,
        thinkingConfig: { thinkingLevel },
      },
    };

    const startTime = Date.now();
    const token = await getAccessToken();
    const url = getGenerateUrl(model, region);
    const result = await callVertexAI(url, token, vertexBody);
    const elapsed = Date.now() - startTime;

    if (!result.ok) {
      const status = [400, 403, 429].includes(result.status) ? result.status : 502;
      log.error('translate', `← ${status} in ${elapsed}ms`, { model, error: result.data?.error?.message });
      res.status(status).json({ error: result.data?.error?.message || 'Vertex AI request failed' });
      return;
    }

    const rawText = result.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = parseJSON(rawText);
    if (!parsed || !parsed.format) {
      log.error('translate', `← invalid model output in ${elapsed}ms`, { model });
      res.status(502).json({ error: 'Model returned an unparseable result' });
      return;
    }

    const regions = normalizeRegions(parsed.regions);
    const translation = {
      ...parsed,
      sourceLang: 'ja' as const,
      targetLang: target,
      regions,
    };

    const isUpdate = Boolean(reusedPath && recordId && SAFE_UUID.test(recordId));
    const id = isUpdate ? recordId! : uuidv4();
    const imagePath = reusedPath || `captures/${id}.jpg`;

    // Persist in parallel (best-effort)
    try {
      if (isUpdate) {
        await getFirestore().collection('translations').doc(id).set(
          {
            result: translation,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } else {
        const tasks: Promise<unknown>[] = [
          getFirestore().collection('translations').doc(id).set({
            result: translation,
            imagePath,
            starred: false,
            createdAt: FieldValue.serverTimestamp(),
          }),
        ];
        if (!reusedPath) {
          tasks.push(uploadBuffer(Buffer.from(b64, 'base64'), imagePath, 'image/jpeg'));
        }
        await Promise.all(tasks);
      }
    } catch (persistErr: any) {
      log.warn('translate', `persist failed: ${persistErr.message}`);
    }

    log.info('translate', `← 200 in ${elapsed}ms`, {
      model,
      format: translation.format,
      regions: regions.length,
    });
    res.json({ id, result: translation, imageUrl: `/api/images/${imagePath}` });
  } catch (err: any) {
    log.error('translate', `Exception: ${err.message}`);
    res.status(502).json({ error: `Translation failed: ${err.message || err}` });
  }
});

export default router;
