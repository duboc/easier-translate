# Easier Translate

A camera-overlay Japanese translator and visual Japanese tutor (Portuguese default, English toggle).

- **Capture** (tap the shutter or upload): sends a frame to `gemini-3.8-flash` (or fast mode `gemini-3.5-flash-lite`), returning an adaptively formatted translation (`table`, `list`, `keyvalue`, or `text`), original Japanese with romaji, and normalized bounding boxes (`regions`) for key text and kanji. Captures are saved in parallel to Firestore and GCS.
- **Visual Japanese Tutor** (after a capture): opens a shared visual stage plus live voice and text chat powered by **Gemini 3.8 Live** (`gemini-3.8-live`, `us-central1`, native audio). The tutor receives the captured photo directly, calls `highlight_region` to crop and show inline kanji/image cutouts inside the chat while highlighting the photo, and calls `show_photo` to bring the full picture back into context. Users can also tap highlighted regions on the photo, replay Japanese pronunciation via `gemini-3.8-flash-lite-tts` (`/api/tts`), or send follow-up photos mid-conversation.

## Architecture

```
Browser (Vite + React 19 + Tailwind CSS v4 + AudioWorklet)
  │  POST /api/translate         ─► Express ─► Vertex AI generateContent (3.8-flash / 3.5-flash-lite) ─► Firestore + GCS
  │  GET/PATCH/DELETE /api/translations ─► Express ─► Firestore (+ GCS cleanup)
  │  GET  /api/images/captures/* ─► Express ─► GCS (direct stream, immutable cache)
  │  POST /api/tts               ─► Express ─► Vertex AI generateContent (3.8-flash-lite-tts)
  └─ WS   /ws/live               ─► Express ─► Vertex AI BidiGenerateContent (gemini-3.8-live + visual tools)
```

Authentication to Google Cloud uses Application Default Credentials (no API keys in the browser). The Live WebSocket token is minted server-side and proxied.

## Setup

1. `npm install`
2. `gcloud auth application-default login`
3. `cp .env.example .env` and fill in `GOOGLE_CLOUD_PROJECT` and `GCS_BUCKET`.
4. `npm run dev` (Express on `:3001`, Vite on `:3000`). Open http://localhost:3000

## Production

`npm run build` then `npm run start` (serves the built SPA from `dist/` and the API/WS on `PORT`). Deploy to Cloud Run + IAP with `./deploy.sh`.
