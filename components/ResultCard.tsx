import React from 'react';
import { TranslationResult } from '../types';
import { TableView } from './results/TableView';
import { ListView } from './results/ListView';
import { KeyValueView } from './results/KeyValueView';
import { TextView } from './results/TextView';

interface ResultCardProps {
  result: TranslationResult;
  onClose: () => void;
  onAsk: () => void;
}

const FORMAT_LABEL: Record<TranslationResult['format'], string> = {
  table: 'Table',
  list: 'List',
  keyvalue: 'Details',
  text: 'Text',
};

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

export const ResultCard: React.FC<ResultCardProps> = ({ result, onClose, onAsk }) => {
  return (
    <div className="warm-glass rounded-3xl p-5 pointer-events-auto animate-slide-up max-h-[60vh] flex flex-col shadow-2xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <span className="text-[10px] font-mono text-primary uppercase tracking-widest">
            {FORMAT_LABEL[result.format]} · 日本語 → {result.targetLang.toUpperCase()}
          </span>
          {result.title && (
            <h2 className="font-serif text-lg text-[var(--text)] leading-tight truncate mt-0.5">{result.title}</h2>
          )}
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 p-2 rounded-full bg-white/[0.06] text-secondary hover:text-[var(--text)] active:scale-95 transition-all"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Body — scrolls if tall */}
      <div className="overflow-y-auto no-scrollbar flex-1">{renderBody(result)}</div>

      {/* Notes */}
      {result.notes && (
        <p className="mt-3 pt-3 border-t border-white/[0.06] text-xs text-secondary leading-relaxed">
          {result.notes}
        </p>
      )}

      {/* Ask / discuss */}
      <button
        onClick={onAsk}
        className="mt-4 w-full flex items-center justify-center gap-2 py-3 rounded-full bg-primary text-onPrimary text-sm font-medium active:scale-[0.99] transition-all shadow-lg shadow-primary/10"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
        </svg>
        Ask about this
      </button>
    </div>
  );
};
