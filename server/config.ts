export interface ModelChoice {
  label: string;
  model: string;
  region: string;
}

const captureModel = process.env.MODEL_CAPTURE || 'gemini-3.8-flash';
const defaultCaptureThinking = captureModel.includes('flash-lite') ? 'minimal' : 'low';
const captureFastModel = process.env.MODEL_CAPTURE_FAST || 'gemini-3.5-flash-lite';
const defaultFastThinking = captureFastModel.includes('flash-lite') ? 'minimal' : 'low';

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID || '',
  bucket: process.env.GCS_BUCKET || '',
  firestoreDb: process.env.FIRESTORE_DATABASE || '(default)',
  vertex: {
    // Snapshot capture: high-accuracy OCR + adaptive translation + bounding boxes
    capture: {
      model: captureModel,
      region: process.env.REGION_CAPTURE || 'global',
      thinkingLevel: process.env.THINKING_LEVEL_CAPTURE || defaultCaptureThinking,
    },
    // Optional fast capture mode (Flash-Lite)
    captureFast: {
      model: captureFastModel,
      region: process.env.REGION_CAPTURE_FAST || 'global',
      thinkingLevel: process.env.THINKING_LEVEL_CAPTURE_FAST || defaultFastThinking,
    },
    // Lightweight TTS for one-tap Japanese pronunciation playback
    tts: {
      model: process.env.MODEL_TTS || 'gemini-3.8-flash-lite-tts',
      region: process.env.REGION_TTS || 'global',
    },
    // Live tutor (native-audio model on us-central1; global is NOT supported)
    live: [
      {
        label: 'Gemini 3.8 Live (us-central1)',
        model: process.env.MODEL_LIVE || 'gemini-3.8-live',
        region: process.env.REGION_LIVE || 'us-central1',
      },
    ] as ModelChoice[],
  },
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(','),
};

if (!config.projectId) {
  console.warn('\x1b[33m⚠️  GOOGLE_CLOUD_PROJECT not set - Vertex AI calls will fail\x1b[0m');
}
if (!config.bucket) {
  console.warn('\x1b[33m⚠️  GCS_BUCKET not set - image uploads will fail\x1b[0m');
}
