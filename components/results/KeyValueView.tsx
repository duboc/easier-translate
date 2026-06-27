import React from 'react';
import { KeyValueResult } from '../../types';

export const KeyValueView: React.FC<{ data: KeyValueResult }> = ({ data }) => {
  const pairs = data.pairs || [];

  return (
    <dl className="flex flex-col divide-y divide-white/[0.06]">
      {pairs.map((pair, i) => (
        <div key={i} className="py-2.5 flex gap-3 items-baseline">
          <dt className="text-secondary text-xs font-medium uppercase tracking-wide min-w-[33%] max-w-[45%] shrink-0">
            {pair.key}
          </dt>
          <dd className="text-[var(--text)] text-[15px] leading-snug flex-1">{pair.value}</dd>
        </div>
      ))}
    </dl>
  );
};
