import React from 'react';
import { TableResult } from '../../types';

export const TableView: React.FC<{ data: TableResult }> = ({ data }) => {
  const { headers = [], rows = [] } = data.table || { headers: [], rows: [] };

  return (
    <div className="overflow-x-auto no-scrollbar -mx-1">
      <table className="w-full text-sm border-collapse">
        {headers.length > 0 && (
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th
                  key={i}
                  className="text-left font-medium text-primary px-3 py-2 border-b border-primary/20 whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-white/[0.06]">
              {row.map((cell, c) => (
                <td key={c} className="px-3 py-2 text-[var(--text)] align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
