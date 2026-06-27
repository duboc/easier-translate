import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getAccessToken, getGenerateUrl } from '../services/vertexai';
import { getFirestore, FieldValue } from '../services/firestore';
import { uploadBuffer } from '../services/storage';
import { config } from '../config';
import { log } from '../utils/logger';

const router = Router();

const LANG_NAMES: Record<string, string> = { pt: 'Portuguese', en: 'English' };

function buildSystemInstruction(target: 'pt' | 'en'): string {
  const name = LANG_NAMES[target];
  return `You are an expert Japanese→${name} translator for a camera-overlay app. The user photographs Japanese text (signs, menus, forms, schedules, documents, labels).

Read ALL Japanese text in the image and translate it into natural ${name}. Then choose the SINGLE best presentation format and return strict JSON matching the provided schema:
- "list": menus or any itemized content. Each item has the original Japanese ("original") and its ${name} ("translation").
- "table": schedules, timetables, grids, or price tables. Provide "headers" and "rows" (rows are arrays of cell strings aligned to headers).
- "keyvalue": forms, labels, or "field: value" style signs. Provide "pairs" of {key, value} in ${name}.
- "text": sentences, paragraphs, or a single short sign. Provide "text".

Rules:
- Fill ONLY the fields for the chosen format.
- Always set "format", "sourceLang" = "ja", and "targetLang" = "${target}".
- Provide every translated string value in ${name}. JSON keys stay in English.
- Optionally set a short "title" (in ${name}) describing what was translated (e.g. "Menu", "Train schedule").
- Use "notes" ONLY for essential cultural/contextual clarification; otherwise omit it.
- Keep translations concise and faithful.
- If there is no Japanese text, use format "text" with a short note (in ${name}) that nothing translatable was found.`;
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    format: { type: 'STRING', enum: ['table', 'list', 'keyvalue', 'text'] },
    sourceLang: { type: 'STRING' },
    targetLang: { type: 'STRING' },
    title: { type: 'STRING' },
    notes: { type: 'STRING' },
    text: { type: 'STRING' },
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
        },
        required: ['key', 'value'],
      },
    },
  },
  required: ['format', 'targetLang'],
  propertyOrdering: ['format', 'sourceLang', 'targetLang', 'title', 'text', 'items', 'pairs', 'table', 'notes'],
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
    return { ok: false, status: 502, data: { error: { message: 'Vertex AI returned non-JSON: ' + responseText.slice(0, 200) } } };
  }
  return { ok: resp.ok, status: resp.status, data };
}

// POST /api/translate — { imageBase64 } → adaptive translation, persisted to Firestore + GCS
router.post('/', async (req: Request, res: Response) => {
  try {
    const { imageBase64, targetLang } = req.body as { imageBase64?: string; targetLang?: string };
    if (!imageBase64) {
      res.status(400).json({ error: 'Missing imageBase64' });
      return;
    }
    const target: 'pt' | 'en' = targetLang === 'en' ? 'en' : 'pt';
    const langName = LANG_NAMES[target];

    const vertexBody = {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: imageBase64 } },
            { text: `Translate the Japanese in this image to ${langName} and return JSON per the schema.` },
          ],
        },
      ],
      systemInstruction: { parts: [{ text: buildSystemInstruction(target) }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.2,
        thinkingConfig: { thinkingLevel: 'minimal' },
      },
    };

    const { model, region } = config.vertex.capture;
    const startTime = Date.now();
    const token = await getAccessToken();
    const url = getGenerateUrl(model, region);
    const result = await callVertexAI(url, token, vertexBody);
    const elapsed = Date.now() - startTime;

    if (!result.ok) {
      const status = [400, 403, 429].includes(result.status) ? result.status : 502;
      log.error('translate', `← ${status} in ${elapsed}ms`, { error: result.data?.error?.message });
      res.status(status).json({ error: result.data?.error?.message || 'Vertex AI request failed' });
      return;
    }

    const rawText = result.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = parseJSON(rawText);
    if (!parsed || !parsed.format) {
      log.error('translate', `← invalid model output in ${elapsed}ms`);
      res.status(502).json({ error: 'Model returned an unparseable result' });
      return;
    }

    // Normalize: force source/target to the authoritative values
    const translation = {
      ...parsed,
      sourceLang: 'ja',
      targetLang: target,
    };

    const id = uuidv4();
    const imagePath = `captures/${id}.jpg`;

    // Persist image + record (best-effort; surface upload errors, swallow Firestore lag)
    try {
      await uploadBuffer(Buffer.from(imageBase64, 'base64'), imagePath, 'image/jpeg');
      await getFirestore().collection('translations').doc(id).set({
        result: translation,
        imagePath,
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (persistErr: any) {
      log.warn('translate', `persist failed: ${persistErr.message}`);
    }

    log.info('translate', `← 200 in ${elapsed}ms`, { format: translation.format });
    res.json({ id, result: translation, imageUrl: `/api/images/${imagePath}` });
  } catch (err: any) {
    log.error('translate', `Exception: ${err.message}`);
    res.status(502).json({ error: `Translation failed: ${err.message || err}` });
  }
});

export default router;
