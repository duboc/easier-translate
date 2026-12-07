import React from 'react';
import { TableResult } from '../../types';

export const TableView: React.FC<{ data: TableResult }> = ({ data }) => {
  const { headers = [], rows = [] } = data.table || { headers: [], rows: [] };

  return (
    <div className="overflow-x-auto no-scrollbar -mx-1">
      <table className="w-full text-sm border-collapse tabular-nums">
        {headers.length > 0 && (
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th
                  key={i}
                  className="text-left font-medium text-primary text-xs px-3 py-2.5 border-b border-outline-variant whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody className="divide-y divide-outline-variant">
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className="px-3 py-2.5 text-ink align-top">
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
