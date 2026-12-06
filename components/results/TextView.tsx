import React from 'react';
import { TextResult } from '../../types';
import { playJapaneseAudio } from '../../utils/tts';

export const TextView: React.FC<{ data: TextResult }> = ({ data }) => {
  const original = data.original || data.rawJapanese;

  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[var(--text)] text-base leading-relaxed whitespace-pre-wrap">{data.text}</p>
      {original && (
        <div className="flex items-start justify-between gap-2 pt-2 border-t border-white/[0.06]">
          <div className="min-w-0">
            <p className="font-jp text-secondary text-xs leading-relaxed whitespace-pre-wrap">{original}</p>
            {data.reading && <p className="font-mono text-[11px] text-primary/80 mt-0.5">{data.reading}</p>}
          </div>
          <button
            type="button"
            onClick={() => playJapaneseAudio(original)}
            aria-label="Listen in Japanese"
            className="p-1.5 rounded-full bg-white/[0.05] text-secondary hover:text-primary shrink-0 active:scale-95 transition-all"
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
