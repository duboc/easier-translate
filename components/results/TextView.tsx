import React from 'react';
import { TextResult } from '../../types';

export const TextView: React.FC<{ data: TextResult }> = ({ data }) => {
  return <p className="text-[var(--text)] text-base leading-relaxed whitespace-pre-wrap">{data.text}</p>;
};
