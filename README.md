# Easier Translate

A blazingly fast, Google-Translate-style **camera overlay** that translates **Japanese → English**.

- **Capture** (tap the shutter): a frame is sent to `gemini-3.1-flash-lite`, which returns an **adaptively formatted** translation — a table, a list, key/value pairs, or plain text, chosen to fit the content. The capture + result are saved to Firestore and the image to a GCS bucket (no sign-in).
- **Ask about this** (after a capture): open a **live voice + text conversation** about the detected text — ask what it means, the grammar, pronunciation, or how to reply. Powered by **Gemini Live** (`gemini-3.1-flash-live-preview-04-2026`, us-central1, native audio); you can talk via mic or type, and answers are spoken aloud and shown as text (transcribed).

## Architecture

```
Browser (Vite + React 19)
  │  POST /api/translate        ─► Express ─► Vertex AI generateContent (flash-lite)  ─► Firestore + GCS
  │  GET  /api/translations     ─► Express ─► Firestore
  │  GET  /api/images/captures/*─► Express ─► GCS (streamed/proxied, no signed URLs)
  └─ WS   /ws/live              ─► Express ─► Vertex AI BidiGenerateContent (Gemini Live conversation)
```

Authentication to Google Cloud uses **Application Default Credentials** — no API keys in the browser. The Live WebSocket access token is minted server-side and the connection is proxied.

## Setup

1. `npm install`
2. `gcloud auth application-default login`
3. `cp .env.example .env` and fill in `GOOGLE_CLOUD_PROJECT` and `GCS_BUCKET` (the bucket and Firestore database must already exist).
4. `npm run dev` — Express on `:3001`, Vite on `:3000`. Open http://localhost:3000

## Production

`npm run build` then `npm run start` (serves the built SPA from `dist/` and the API/WS on `PORT`).

## Configuration

All models and regions are env-configurable — see `.env.example`.
