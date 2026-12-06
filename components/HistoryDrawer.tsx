import React, { useMemo, useState } from 'react';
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
  const parts = [r.title || '', r.rawJapanese || '', r.notes || ''];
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
      {/* Scrim */}
      <div
        className={`absolute inset-0 z-40 bg-black/55 transition-opacity duration-300 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />

      {/* Panel */}
      <div
        className={`absolute top-0 left-0 bottom-0 z-50 w-[86%] max-w-sm bg-[var(--surface)] border-r border-white/[0.08] shadow-2xl transition-transform duration-300 flex flex-col ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-5 pt-safe mt-4 pb-3 border-b border-white/[0.06]">
          <h2 className="font-serif text-lg text-[var(--text)]">{copy.history}</h2>
          <button
            onClick={onClose}
            aria-label="Close history"
            className="p-2 rounded-full text-secondary hover:text-[var(--text)] active:scale-95 transition-all"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Search + All/Saved filter */}
        <div className="px-3 pt-3 pb-2 flex flex-col gap-2 border-b border-white/[0.06]">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={copy.searchHistory}
            className="w-full rounded-full bg-[var(--surface-variant)] border border-white/[0.08] px-3.5 py-2 text-base text-[var(--text)] placeholder-secondary/50 focus:outline-none focus:border-primary/40"
          />
          <div className="flex gap-1.5">
            {(['all', 'saved'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`flex-1 py-1.5 rounded-full text-xs font-medium transition-all ${
                  filter === tab
                    ? 'bg-primary text-onPrimary'
                    : 'bg-[var(--surface-variant)] text-secondary hover:text-[var(--text)]'
                }`}
              >
                {tab === 'all' ? copy.all : copy.saved}
              </button>
            ))}
          </div>
        </div>

        {/* Only mount thumbnails while drawer is open to prevent startup image fetch storms */}
        <div className="flex-1 overflow-y-auto no-scrollbar p-3">
          {!isOpen ? null : history.length === 0 ? (
            <p className="text-secondary text-sm text-center mt-12 px-6">{copy.noCaptures}</p>
          ) : filtered.length === 0 ? (
            <p className="text-secondary text-sm text-center mt-12 px-6">{copy.noMatches}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {filtered.map((item) => {
                const isConfirming = confirmDeleteId === item.id;
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-2 p-2 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] transition-all"
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(item)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left"
                    >
                      <img
                        src={item.imageUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-14 h-14 rounded-xl object-cover bg-black shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-mono text-primary uppercase tracking-wide">
                          {copy.formats[item.result.format] || item.result.format}
                        </span>
                        <p className="text-sm text-[var(--text)] leading-snug line-clamp-2">{summarize(item)}</p>
                      </div>
                    </button>

                    <div className="flex flex-col items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleStar(item)}
                        aria-label="Favorite"
                        className={`p-1.5 rounded-full transition-colors ${
                          item.starred ? 'text-gYellow' : 'text-secondary/50 hover:text-[var(--text)]'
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
                          className="px-2 py-0.5 rounded-full bg-error text-white text-[10px] font-medium"
                        >
                          {copy.deleteConfirm}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label="Delete"
                          className="p-1.5 rounded-full text-secondary/50 hover:text-error transition-colors"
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
      </div>
    </>
  );
};
