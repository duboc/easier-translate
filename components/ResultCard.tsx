import React, { useMemo, useState } from 'react';
import { StudyPromptKind, StudyPromptOption, TargetLang, TranslationResult } from '../types';
import { TableView } from './results/TableView';
import { ListView } from './results/ListView';
import { KeyValueView } from './results/KeyValueView';
import { TextView } from './results/TextView';
import { resolveStudyContext } from '../utils/studyContext';
import { t } from '../utils/i18n';
import { playJapaneseAudio } from '../utils/tts';
import { unlockOutputAudio } from '../hooks/useConversation';

const KIND_DOT: Record<StudyPromptKind, string> = {
  kanji: 'bg-stamp',
  grammar: 'bg-primary',
  dialogue: 'bg-success',
  culture: 'bg-error',
  quiz: 'bg-primary',
};

interface ResultCardProps {
  result: TranslationResult;
  targetLang: TargetLang;
  starred?: boolean;
  isFlipping?: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onToggleStar?: () => void;
  onFlipLang?: () => void;
  onClose: () => void;
  onAsk: (studyOption?: StudyPromptOption) => void;
}

function renderBody(result: TranslationResult) {
  switch (result.format) {
    case 'table':
      return <TableView data={result} />;
    case 'list':
      return <ListView data={result} />;
    case 'keyvalue':
      return <KeyValueView data={result} />;
    case 'text':
      return <TextView data={result} />;
  }
}

function formatPlainText(result: TranslationResult): string {
  const lines: string[] = [];
  if (result.title) lines.push(result.title);
  switch (result.format) {
    case 'text':
      lines.push(result.text);
      if (result.original) lines.push(result.original);
      break;
    case 'list':
      result.items?.forEach((i) => lines.push(i.original ? `${i.translation} (${i.original})` : i.translation));
      break;
    case 'keyvalue':
      result.pairs?.forEach((p) => lines.push(`${p.key}: ${p.value}`));
      break;
    case 'table':
      if (result.table?.headers?.length) lines.push(result.table.headers.join(' | '));
      result.table?.rows?.forEach((row) => lines.push(row.join(' | ')));
      break;
  }
  if (result.rawJapanese && result.format !== 'text') {
    lines.push('', result.rawJapanese);
  }
  return lines.join('\n').trim();
}

export const ResultCard: React.FC<ResultCardProps> = ({
  result,
  targetLang,
  starred,
  isFlipping,
  isCollapsed,
  onToggleCollapse,
  onToggleStar,
  onFlipLang,
  onClose,
  onAsk,
}) => {
  const copy = t(targetLang);
  const [copied, setCopied] = useState(false);
  const studyContext = useMemo(() => resolveStudyContext(result, targetLang), [result, targetLang]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatPlainText(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  if (isCollapsed) {
    return (
      <div className="tonal-sheet rounded-[24px] px-4 py-3 pointer-events-auto flex items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
        >
          <svg className="w-4 h-4 text-primary shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
          </svg>
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink truncate">{result.title || copy.showCard}</p>
            <p className="text-xs text-secondary truncate">
              {copy.formats[result.format]} · 日本語 → {result.targetLang.toUpperCase()}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            unlockOutputAudio();
            onAsk();
          }}
          className="h-10 px-4 bg-primary text-onPrimary text-xs font-semibold shrink-0 gm3-pill"
        >
          {copy.askAboutThis}
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="w-10 h-10 rounded-full bg-surface-high text-secondary hover:text-ink flex items-center justify-center shrink-0 gm3-pill"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <div className="tonal-sheet rounded-[28px] p-4 sm:p-5 pointer-events-auto animate-slide-up max-h-[64vh] flex flex-col">
      {/* Peek handle (full 40px touch target) */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={copy.peekPhoto}
        className="mx-auto -mt-3 mb-1 h-10 px-10 flex items-center justify-center group shrink-0"
      >
        <span className="w-9 h-1 rounded-full bg-outline/60 group-hover:bg-primary/80 transition-colors" />
      </button>

      {/* Utility row: scene meta + compact actions, keeping title full-width below */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-xs text-primary font-medium flex items-center gap-1.5 min-w-0 truncate">
          <span className="truncate">{studyContext.scene}</span>
          <span className="text-secondary-dim shrink-0">·</span>
          <span className="font-mono text-secondary shrink-0">日本語 → {result.targetLang.toUpperCase()}</span>
        </p>

        {/* Compact action bar (within 4 secondary actions) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleStar && (
            <button
              type="button"
              onClick={onToggleStar}
              aria-label="Favorite"
              className={`w-10 h-10 rounded-full flex items-center justify-center gm3-pill ${
                starred ? 'bg-stamp-container text-stamp' : 'bg-surface-high text-secondary hover:text-ink'
              }`}
            >
              <svg className="w-4 h-4" fill={starred ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"
                />
              </svg>
            </button>
          )}

          {result.rawJapanese && (
            <button
              type="button"
              onClick={() => playJapaneseAudio(result.rawJapanese!)}
              aria-label={copy.listenJp}
              className="w-10 h-10 rounded-full bg-surface-high text-secondary hover:text-primary flex items-center justify-center gm3-pill"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"
                />
              </svg>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? copy.copied : copy.copy}
            className={`w-10 h-10 rounded-full flex items-center justify-center gm3-pill ${
              copied ? 'bg-success-container text-success' : 'bg-surface-high text-secondary hover:text-ink'
            }`}
          >
            {copied ? (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                />
              </svg>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-full bg-surface-high text-secondary hover:text-ink flex items-center justify-center gm3-pill"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Full-width Newsreader display title */}
      {result.title && (
        <h2 className="font-display text-xl font-medium text-ink tracking-[-0.02em] leading-snug line-clamp-2 mb-3">
          {result.title}
        </h2>
      )}

      {/* Body - scrolls if tall */}
      <div className="overflow-y-auto no-scrollbar flex-1">{renderBody(result)}</div>

      {/* Notes */}
      {result.notes && (
        <p className="mt-3 pt-3 border-t border-outline-variant text-xs text-secondary leading-relaxed">
          {result.notes}
        </p>
      )}

      {/* Quick context-tailored study shortcuts straight into tutor chat */}
      {studyContext.prompts.length > 0 && (
        <div className="mt-3.5 pt-3 border-t border-outline-variant flex gap-2 overflow-x-auto no-scrollbar">
          {studyContext.prompts.slice(0, 3).map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => {
                unlockOutputAudio();
                onAsk(opt);
              }}
              className="h-9 px-3 text-xs font-medium whitespace-nowrap bg-surface-high hover:bg-surface-highest text-ink flex items-center gap-1.5 shrink-0 gm3-pill"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${KIND_DOT[opt.kind]}`} />
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Footer CTA row (single filled primary CTA + tonal secondary action) */}
      <div className="mt-3.5 flex items-center gap-2">
        {onFlipLang && (
          <button
            type="button"
            disabled={isFlipping}
            onClick={onFlipLang}
            className="h-12 px-4 bg-surface-high hover:bg-surface-highest text-xs font-mono text-secondary hover:text-ink disabled:opacity-40 shrink-0 gm3-pill"
          >
            {isFlipping ? '...' : copy.flipLang}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            unlockOutputAudio();
            onAsk();
          }}
          className="flex-1 h-12 flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark text-onPrimary text-sm font-semibold gm3-pill"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
            />
          </svg>
          {copy.askAboutThis}
        </button>
      </div>
    </div>
  );
};
