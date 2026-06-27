import React from 'react';
import { ListResult } from '../../types';

export const ListView: React.FC<{ data: ListResult }> = ({ data }) => {
  const items = data.items || [];

  return (
    <ul className="flex flex-col divide-y divide-white/[0.06]">
      {items.map((item, i) => (
        <li key={i} className="py-2.5 flex flex-col gap-0.5">
          <span className="text-[var(--text)] text-[15px] leading-snug">{item.translation}</span>
          {item.original && (
            <span className="font-jp text-secondary text-xs leading-snug">{item.original}</span>
          )}
        </li>
      ))}
    </ul>
  );
};
