export type TargetLang = 'pt' | 'en';

export const LANG_LABELS: Record<TargetLang, string> = {
  pt: 'Português',
  en: 'English',
};

export type TranslationFormat = 'table' | 'list' | 'keyvalue' | 'text';

interface BaseResult {
  sourceLang: 'ja';
  targetLang: TargetLang;
  title?: string;
  notes?: string;
}

export interface TableResult extends BaseResult {
  format: 'table';
  table: { headers: string[]; rows: string[][] };
}

export interface ListResult extends BaseResult {
  format: 'list';
  items: { original?: string; translation: string }[];
}

export interface KeyValueResult extends BaseResult {
  format: 'keyvalue';
  pairs: { key: string; value: string }[];
}

export interface TextResult extends BaseResult {
  format: 'text';
  text: string;
}

export type TranslationResult = TableResult | ListResult | KeyValueResult | TextResult;

export interface TranslateResponse {
  id: string;
  result: TranslationResult;
  imageUrl: string;
  createdAt?: number | null;
}

export interface HistoryItem {
  id: string;
  result: TranslationResult;
  imageUrl: string;
  createdAt?: number | null;
}

export interface LiveModelChoice {
  label: string;
  model: string;
  region: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  streaming?: boolean;
}
