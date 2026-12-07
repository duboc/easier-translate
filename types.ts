export type TargetLang = 'pt' | 'en';
export type CaptureSpeed = 'accurate' | 'fast';

export const LANG_LABELS: Record<TargetLang, string> = {
  pt: 'Português',
  en: 'English',
};

export type TranslationFormat = 'table' | 'list' | 'keyvalue' | 'text';

export interface DetectedRegion {
  id: string;
  japanese: string;
  reading?: string;
  translation: string;
  /** Normalized [ymin, xmin, ymax, xmax] on a 0-1000 grid */
  box_2d: [number, number, number, number];
}

export type StudyPromptKind = 'kanji' | 'grammar' | 'dialogue' | 'culture' | 'quiz';

export interface StudyVocab {
  japanese: string;
  reading?: string;
  meaning: string;
  note?: string;
}

export interface StudyPromptOption {
  label: string;
  prompt: string;
  kind: StudyPromptKind;
}

export interface StudyContext {
  scene?: string;
  register?: string;
  vocab?: StudyVocab[];
  prompts?: StudyPromptOption[];
}

interface BaseResult {
  sourceLang: 'ja';
  targetLang: TargetLang;
  title?: string;
  notes?: string;
  rawJapanese?: string;
  regions?: DetectedRegion[];
  study?: StudyContext;
}

export interface TableResult extends BaseResult {
  format: 'table';
  table: { headers: string[]; rows: string[][] };
}

export interface ListResult extends BaseResult {
  format: 'list';
  items: { original?: string; reading?: string; translation: string }[];
}

export interface KeyValueResult extends BaseResult {
  format: 'keyvalue';
  pairs: { key: string; value: string; original?: string; reading?: string }[];
}

export interface TextResult extends BaseResult {
  format: 'text';
  text: string;
  original?: string;
  reading?: string;
}

export type TranslationResult = TableResult | ListResult | KeyValueResult | TextResult;

export interface TranslateResponse {
  id: string;
  result: TranslationResult;
  imageUrl: string;
  createdAt?: number | null;
  starred?: boolean;
}

export interface HistoryItem {
  id: string;
  result: TranslationResult;
  imageUrl: string;
  createdAt?: number | null;
  starred?: boolean;
}

export interface LiveModelChoice {
  label: string;
  model: string;
  region: string;
}

export type StudyCardKind = 'breakdown' | 'grammar' | 'dialogue' | 'quiz';

export interface StudyCardItem {
  japanese: string;
  reading?: string;
  meaning: string;
  note?: string;
}

export interface ChatVisual {
  id: string;
  kind: 'cutout' | 'photo' | 'study';
  box_2d?: [number, number, number, number];
  croppedDataUrl?: string;
  photoUrl?: string;
  japanese?: string;
  reading?: string;
  meaning?: string;
  caption?: string;
  studyKind?: StudyCardKind;
  studyTitle?: string;
  studyItems?: StudyCardItem[];
}

export interface SpotlightRegion {
  id: string;
  box_2d: [number, number, number, number];
  japanese: string;
  reading?: string;
  meaning: string;
  source: 'tutor' | 'user';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  streaming?: boolean;
  visual?: ChatVisual;
}

export type TutorVoice = 'Sulafat' | 'Aoede' | 'Kore' | 'Puck';

export const TUTOR_VOICES: { id: TutorVoice; label: string }[] = [
  { id: 'Sulafat', label: 'Sulafat (Warm)' },
  { id: 'Aoede', label: 'Aoede (Breezy)' },
  { id: 'Kore', label: 'Kore (Firm)' },
  { id: 'Puck', label: 'Puck (Upbeat)' },
];
