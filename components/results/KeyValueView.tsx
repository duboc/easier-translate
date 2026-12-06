import React from 'react';
import { KeyValueResult } from '../../types';
import { playJapaneseAudio } from '../../utils/tts';

export const KeyValueView: React.FC<{ data: KeyValueResult }> = ({ data }) => {
  const pairs = data.pairs || [];

  return (
    <dl className="flex flex-col divide-y divide-white/[0.06]">
      {pairs.map((pair, i) => (
        <div key={i} className="py-2.5 flex gap-3 items-start">
          <dt className="text-secondary text-xs font-medium uppercase tracking-wide min-w-[32%] max-w-[42%] shrink-0 pt-0.5">
            {pair.key}
          </dt>
          <dd className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[var(--text)] text-[15px] leading-snug">{pair.value}</p>
                {pair.original && (
                  <p className="font-jp text-secondary text-xs leading-snug mt-0.5">{pair.original}</p>
                )}
                {pair.reading && (
                  <p className="font-mono text-[11px] text-primary/75 mt-0.5">{pair.reading}</p>
                )}
              </div>
              {pair.original && (
                <button
                  type="button"
                  onClick={() => playJapaneseAudio(pair.original!)}
                  aria-label={`Listen to ${pair.original}`}
                  className="p-1.5 rounded-full bg-white/[0.05] text-secondary hover:text-primary shrink-0 active:scale-95 transition-all"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"
                    />
                  </svg>
                </button>
              )}
            </div>
          </dd>
        </div>
      ))}
    </dl>
  );
};
