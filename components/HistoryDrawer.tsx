import React from 'react';
import { HistoryItem } from '../types';

interface HistoryDrawerProps {
  isOpen: boolean;
  history: HistoryItem[];
  onSelect: (item: HistoryItem) => void;
  onClose: () => void;
}

function summarize(item: HistoryItem): string {
  const r = item.result;
  if (r.title) return r.title;
  switch (r.format) {
    case 'text':
      return r.text.slice(0, 60);
    case 'list':
      return r.items?.[0]?.translation || 'List';
    case 'keyvalue':
      return r.pairs?.[0]?.value || 'Details';
    case 'table':
      return r.table?.headers?.join(' · ') || 'Table';
  }
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({ isOpen, history, onSelect, onClose }) => {
  return (
    <>
      {/* Scrim */}
      <div
        className={`absolute inset-0 z-40 bg-black/50 transition-opacity duration-300 ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
      />

      {/* Panel */}
      <div
        className={`absolute top-0 left-0 bottom-0 z-50 w-[82%] max-w-sm bg-[var(--surface)] border-r border-white/[0.08] shadow-2xl transition-transform duration-300 flex flex-col ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="flex items-center justify-between px-5 pt-safe mt-4 pb-3 border-b border-white/[0.06]">
          <h2 className="font-serif text-lg text-[var(--text)]">History</h2>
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

        <div className="flex-1 overflow-y-auto no-scrollbar p-3">
          {history.length === 0 ? (
            <p className="text-secondary text-sm text-center mt-12 px-6">
              No captures yet. Point the camera at Japanese text and tap the shutter.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {history.map((item) => (
                <li key={item.id}>
                  <button
                    onClick={() => onSelect(item)}
                    className="w-full flex items-center gap-3 p-2 rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] transition-all active:scale-[0.99] text-left"
                  >
                    <img
                      src={item.imageUrl}
                      alt=""
                      loading="lazy"
                      className="w-14 h-14 rounded-xl object-cover bg-black shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] font-mono text-primary uppercase tracking-wide">{item.result.format}</span>
                      <p className="text-sm text-[var(--text)] leading-snug line-clamp-2">{summarize(item)}</p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
};
