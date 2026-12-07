import React from 'react';
import { TextResult } from '../../types';
import { playJapaneseAudio } from '../../utils/tts';

export const TextView: React.FC<{ data: TextResult }> = ({ data }) => {
  const original = data.original || data.rawJapanese;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink text-base leading-relaxed whitespace-pre-wrap max-w-[65ch]">{data.text}</p>
      {original && (
        <div className="flex items-start justify-between gap-3 pt-3 border-t border-outline-variant">
          <div className="min-w-0">
            <p className="font-jp text-secondary text-sm leading-relaxed whitespace-pre-wrap">{original}</p>
            {data.reading && <p className="font-mono text-xs text-stamp mt-1">{data.reading}</p>}
          </div>
          <button
            type="button"
            onClick={() => playJapaneseAudio(original)}
            aria-label="Listen in Japanese"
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
        </div>
      )}
    </div>
  );
};
