import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { downloadCsv } from '../api';

export interface ColumnDef<T> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
  exportValue?: (row: T) => string | number | null;
}

interface DataTableProps<T> {
  rows: T[];
  columns: ColumnDef<T>[];
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  onRowClick?: (row: T) => void;
  pageSize?: number;
  exportFilename?: string;
  initialSortKey?: string;
  initialSortDir?: 'asc' | 'desc';
}

export function DataTable<T>({
  rows,
  columns,
  searchPlaceholder = 'Filter rows...',
  searchFilter,
  onRowClick,
  pageSize = 15,
  exportFilename,
  initialSortKey,
  initialSortDir = 'desc',
}: DataTableProps<T>) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(initialSortKey ?? null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialSortDir);
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    if (!query.trim()) return rows;
    const q = query.trim().toLowerCase();
    if (searchFilter) return rows.filter((r) => searchFilter(r, q));
    return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
  }, [rows, query, searchFilter]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return filtered;
    const copy = [...filtered];
    copy.sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
    return copy;
  }, [filtered, sortKey, sortDir, columns]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visible = sorted.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const handleExport = () => {
    const out = sorted.map((row) => {
      const obj: Record<string, any> = {};
      for (const c of columns) {
        obj[c.label] = c.exportValue ? c.exportValue(row) : (row as any)[c.key];
      }
      return obj;
    });
    downloadCsv(exportFilename || 'terminal_export.csv', out);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="relative flex-1 max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder={searchPlaceholder}
            className="w-full bg-[#090d16] border border-[#1e293b] text-xs text-slate-200 pl-8 pr-3 py-1.5 rounded-sm focus:outline-none focus:border-teal-500"
          />
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-400 font-mono">
          <span>{sorted.length} rows</span>
          {exportFilename && (
            <button
              onClick={handleExport}
              className="flex items-center gap-1 px-2 py-1 border border-[#1e293b] hover:border-teal-500 text-slate-300 rounded-sm whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              CSV
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto border border-[#1e293b]">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#0d131f] border-b border-[#1e293b] text-[11px] text-slate-400">
              {columns.map((col) => (
                <th
                  key={col.key}
                  onClick={() => col.sortValue && toggleSort(col.key)}
                  className={`px-2.5 py-2 font-medium whitespace-nowrap ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${col.sortValue ? 'cursor-pointer hover:text-slate-200' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    {col.label}
                    {sortKey === col.key &&
                      (sortDir === 'asc' ? <ArrowUp className="w-3 h-3 text-teal-400" /> : <ArrowDown className="w-3 h-3 text-teal-400" />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1e293b]/60 text-xs">
            {visible.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-6 text-center text-slate-500">
                  No matching records found.
                </td>
              </tr>
            ) : (
              visible.map((row, idx) => (
                <tr
                  key={idx}
                  onClick={() => onRowClick?.(row)}
                  className={`h-9 ${
                    onRowClick ? 'cursor-pointer hover:bg-[#151d2e]' : 'hover:bg-[#151d2e]/50'
                  } transition-colors`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-2.5 py-1.5 whitespace-nowrap ${
                        col.align === 'right' ? 'text-right font-mono tabular-nums' : 'text-left'
                      }`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
          <span>
            Page {safePage + 1} of {totalPages}
          </span>
          <div className="flex items-center gap-1">
            <button
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="px-2 py-1 border border-[#1e293b] disabled:opacity-40 hover:border-teal-500"
            >
              Prev
            </button>
            <button
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="px-2 py-1 border border-[#1e293b] disabled:opacity-40 hover:border-teal-500"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
