import { GoogleAuth } from 'google-auth-library';
import { config } from '../config';

const auth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

let cachedClient: Awaited<ReturnType<typeof auth.getClient>> | null = null;

async function getClient() {
  if (!cachedClient) {
    cachedClient = await auth.getClient();
  }
  return cachedClient;
}

export async function getAccessToken(): Promise<string> {
  const client = await getClient();
  const tokenResponse = await client.getAccessToken();
  if (!tokenResponse.token) {
    throw new Error('Failed to obtain access token');
  }
  return tokenResponse.token;
}

// global → aiplatform.googleapis.com ; regional → {region}-aiplatform.googleapis.com
function hostForRegion(region: string): string {
  return region === 'global' ? 'aiplatform.googleapis.com' : `${region}-aiplatform.googleapis.com`;
}

export function getGenerateUrl(model: string, region: string): string {
  return `https://${hostForRegion(region)}/v1/projects/${config.projectId}/locations/${region}/publishers/google/models/${model}:generateContent`;
}

export function getLiveWebSocketUrl(region: string): string {
  return `wss://${hostForRegion(region)}/ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`;
}

// Build a full Vertex model resource path from a short model name.
export function resolveModelPath(model: string, region: string): string {
  if (model.startsWith('projects/')) return model;
  return `projects/${config.projectId}/locations/${region}/publishers/google/models/${model}`;
}
