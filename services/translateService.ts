import { apiGet, apiPost } from './apiClient';
import { HistoryItem, LiveModelChoice, TranslateResponse } from '../types';

// Snapshot capture → adaptive translation, persisted server-side.
export async function translateCapture(imageBase64: string): Promise<TranslateResponse> {
  return apiPost<TranslateResponse>('/api/translate', { imageBase64 });
}

export async function loadHistory(limit = 50): Promise<HistoryItem[]> {
  const data = await apiGet<{ translations: HistoryItem[] }>(`/api/translations?limit=${limit}`);
  return data.translations || [];
}

export async function loadLiveModels(): Promise<LiveModelChoice[]> {
  const data = await apiGet<{ models: LiveModelChoice[] }>('/api/live-models');
  return data.models || [];
}
