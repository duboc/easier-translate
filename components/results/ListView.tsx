import React from 'react';
import { ListResult } from '../../types';
import { playJapaneseAudio } from '../../utils/tts';

export const ListView: React.FC<{ data: ListResult }> = ({ data }) => {
  const items = data.items || [];

  return (
    <ul className="flex flex-col divide-y divide-outline-variant">
      {items.map((item, i) => (
        <li key={i} className="py-3 flex items-start justify-between gap-3">
          <div className="min-w-0 flex flex-col gap-0.5">
            <span className="text-ink text-[15px] leading-snug">{item.translation}</span>
            {item.original && <span className="font-jp text-secondary text-xs leading-snug mt-0.5">{item.original}</span>}
            {item.reading && <span className="font-mono text-xs text-stamp leading-snug">{item.reading}</span>}
          </div>
          {item.original && (
            <button
              type="button"
              onClick={() => playJapaneseAudio(item.original!)}
              aria-label={`Listen to ${item.original}`}
              className="w-10 h-10 rounded-full bg-surface-high text-secondary hover:text-primary flex items-center justify-center shrink-0 gm3-pill"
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
        </li>
      ))}
    </ul>
  );
};
