import React, { useEffect, useMemo, useState } from 'react';
import { HistoryItem, TargetLang } from '../types';
import { t } from '../utils/i18n';

interface HistoryDrawerProps {
  isOpen: boolean;
  history: HistoryItem[];
  targetLang: TargetLang;
  onSelect: (item: HistoryItem) => void;
  onToggleStar: (item: HistoryItem) => void;
  onDelete: (item: HistoryItem) => void;
  onClose: () => void;
}

function summarize(item: HistoryItem): string {
  const r = item.result;
  if (!r) return 'Capture';
  if (r.title) return r.title;
  switch (r.format) {
    case 'text':
      return (r.text || '').slice(0, 60) || 'Text';
    case 'list':
      return r.items?.[0]?.translation || 'List';
    case 'keyvalue':
      return r.pairs?.[0]?.value || 'Details';
    case 'table':
      return r.table?.headers?.join(' · ') || 'Table';
  }
}

function searchableText(item: HistoryItem): string {
  const r = item.result;
  if (!r) return '';
  const parts = [r.title || '', r.rawJapanese || '', r.notes || '', r.study?.scene || ''];
  if (r.format === 'text') parts.push(r.text || '', r.original || '');
  if (r.format === 'list') r.items?.forEach((i) => parts.push(i.translation, i.original || ''));
  if (r.format === 'keyvalue') r.pairs?.forEach((p) => parts.push(p.key, p.value, p.original || ''));
  if (r.format === 'table') parts.push(...(r.table?.headers || []), ...(r.table?.rows?.flat() || []));
  return parts.join(' ').toLowerCase();
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  isOpen,
  history,
  targetLang,
  onSelect,
  onToggleStar,
  onDelete,
  onClose,
}) => {
  const copy = t(targetLang);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'saved'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((item) => {
      if (filter === 'saved' && !item.starred) return false;
      if (q && !searchableText(item).includes(q)) return false;
      return true;
    });
  }, [history, query, filter]);

  return (
    <>
      {/* Accessible scrim button */}
      {isOpen && (
        <button
          type="button"
          aria-label="Close history"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-canvas/70 animate-fade-in"
        />
      )}

      {/* Drawer (inert + aria-hidden when closed so Tab order and screen readers skip it) */}
      <aside
        role="dialog"
        aria-modal={isOpen}
        aria-hidden={!isOpen}
        inert={!isOpen}
        aria-label={copy.history}
        className={`fixed top-0 left-0 bottom-0 z-50 w-[88%] max-w-sm bg-surface-low border-r border-outline-variant shadow-2xl transition-transform duration-300 flex flex-col ${
          isOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none'
        }`}
      >
        <div className="pt-safe border-b border-outline-variant shrink-0">
          <div className="h-14 px-5 flex items-center justify-between">
            <div className="flex items-baseline gap-2">
              <h2 className="font-display text-xl font-medium text-ink tracking-[-0.02em]">{copy.history}</h2>
              <span className="font-mono text-xs text-secondary tabular-nums">{history.length}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close history"
              className="w-10 h-10 -mr-2 rounded-full text-secondary hover:text-ink hover:bg-surface-high flex items-center justify-center gm3-pill"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Search + GM3 Connected Segmented Filter */}
        <div className="px-4 py-3.5 flex flex-col gap-2.5 border-b border-outline-variant shrink-0">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={copy.searchHistory}
            className="w-full h-11 rounded-full bg-surface-high border border-outline-variant px-4 text-base text-ink placeholder-secondary/75 focus:border-primary"
          />
          <div className="grid grid-cols-2 gap-[2px]" role="tablist">
            {(['all', 'saved'] as const).map((tab, idx) => {
              const active = filter === tab;
              const radius = idx === 0 ? 'rounded-l-full rounded-r-md' : 'rounded-r-full rounded-l-md';
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab)}
                  className={`h-9 text-xs font-medium transition-colors ${
                    active
                      ? 'rounded-full bg-primary-container text-on-primary-container'
                      : `${radius} bg-surface-high text-secondary hover:text-ink`
                  }`}
                >
                  {tab === 'all' ? copy.all : copy.saved}
                </button>
              );
            })}
          </div>
        </div>

        {/* Open-canvas hairline rows (only mounts thumbnails while drawer is open) */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-4">
          {!isOpen ? null : history.length === 0 ? (
            <p className="text-secondary text-sm text-center mt-12 px-4 leading-relaxed">{copy.noCaptures}</p>
          ) : filtered.length === 0 ? (
            <p className="text-secondary text-sm text-center mt-12 px-4">{copy.noMatches}</p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {filtered.map((item) => {
                const isConfirming = confirmDeleteId === item.id;
                return (
                  <li key={item.id} className="py-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onSelect(item)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left group"
                    >
                      <img
                        src={item.imageUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-14 h-14 rounded-2xl object-cover bg-canvas shrink-0 border border-outline-variant"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-primary font-medium truncate">
                          {item.result?.study?.scene || copy.formats[item.result.format] || item.result.format}
                        </p>
                        <p className="text-sm text-ink group-hover:text-primary transition-colors leading-snug line-clamp-2 mt-0.5">
                          {summarize(item)}
                        </p>
                      </div>
                    </button>

                    <div className="flex flex-col items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleStar(item)}
                        aria-label="Favorite"
                        className={`w-9 h-9 rounded-full flex items-center justify-center gm3-pill ${
                          item.starred ? 'text-stamp bg-stamp-container/60' : 'text-secondary hover:text-ink'
                        }`}
                      >
                        <svg
                          className="w-4 h-4"
                          fill={item.starred ? 'currentColor' : 'none'}
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"
                          />
                        </svg>
                      </button>

                      {isConfirming ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDelete(item);
                          }}
                          className="h-8 px-2.5 rounded-full bg-error text-canvas text-xs font-semibold"
                        >
                          {copy.deleteConfirm}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label="Delete"
                          className="w-9 h-9 rounded-full text-secondary hover:text-error flex items-center justify-center gm3-pill"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                            />
                          </svg>
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </>
  );
};
