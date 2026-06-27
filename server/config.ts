export interface ModelChoice {
  label: string;
  model: string;
  region: string;
}

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID || '',
  bucket: process.env.GCS_BUCKET || '',
  firestoreDb: process.env.FIRESTORE_DATABASE || '(default)',
  vertex: {
    // Snapshot capture: fast OCR + adaptive translation
    capture: {
      model: process.env.MODEL_CAPTURE || 'gemini-3.1-flash-lite',
      region: process.env.REGION_CAPTURE || 'global',
    },
    // Live translation — native-audio model on us-central1 (global is NOT supported
    // for the Live API). Text comes from output_audio_transcription; audio isn't played.
    live: [
      {
        label: 'Flash Live (us-central1)',
        model: process.env.MODEL_LIVE || 'gemini-3.1-flash-live-preview-04-2026',
        region: process.env.REGION_LIVE || 'us-central1',
      },
    ] as ModelChoice[],
  },
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(','),
};

if (!config.projectId) {
  console.warn('\x1b[33m⚠️  GOOGLE_CLOUD_PROJECT not set — Vertex AI calls will fail\x1b[0m');
}
if (!config.bucket) {
  console.warn('\x1b[33m⚠️  GCS_BUCKET not set — image uploads will fail\x1b[0m');
}
