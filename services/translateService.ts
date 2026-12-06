import { apiDelete, apiGet, apiPatch, apiPost } from './apiClient';
import { CaptureSpeed, HistoryItem, LiveModelChoice, TargetLang, TranslateResponse } from '../types';

export async function translateCapture(
  imageBase64: string,
  targetLang: TargetLang,
  speed: CaptureSpeed = 'accurate'
): Promise<TranslateResponse> {
  return apiPost<TranslateResponse>('/api/translate', { imageBase64, targetLang, speed });
}

export async function retranslateCapture(
  existingImagePath: string,
  targetLang: TargetLang,
  speed: CaptureSpeed = 'accurate',
  recordId?: string
): Promise<TranslateResponse> {
  return apiPost<TranslateResponse>('/api/translate', {
    existingImagePath,
    targetLang,
    speed,
    recordId,
  });
}

export async function loadHistory(limit = 50): Promise<HistoryItem[]> {
  const data = await apiGet<{ translations: HistoryItem[] }>(`/api/translations?limit=${limit}`);
  return data.translations || [];
}

export async function toggleHistoryStar(id: string, starred: boolean): Promise<{ id: string; starred: boolean }> {
  return apiPatch(`/api/translations/${encodeURIComponent(id)}`, { starred });
}

export async function deleteHistoryItem(id: string): Promise<{ id: string; deleted: boolean }> {
  return apiDelete(`/api/translations/${encodeURIComponent(id)}`);
}

export async function loadLiveModels(): Promise<LiveModelChoice[]> {
  const data = await apiGet<{ models: LiveModelChoice[] }>('/api/live-models');
  return data.models || [];
}
