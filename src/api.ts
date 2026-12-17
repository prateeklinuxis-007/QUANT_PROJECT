import { authFetch } from './lib/firebase';

export async function apiGet<T = any>(url: string): Promise<T> {
  const res = await authFetch(url);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export async function apiPost<T = any>(url: string, payload?: any): Promise<T> {
  const res = await authFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export async function apiPut<T = any>(url: string, payload: any): Promise<T> {
  const res = await authFetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export async function apiDelete<T = any>(url: string): Promise<T> {
  const res = await authFetch(url, { method: 'DELETE' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export function sliceByDateRange<T extends Record<string, any>>(
  rows: T[],
  range: '3M' | '6M' | '1Y' | '2Y' | 'ALL'
): T[] {
  if (range === 'ALL' || rows.length === 0) return rows;
  const counts: Record<'3M' | '6M' | '1Y' | '2Y', number> = {
    '3M': 63,
    '6M': 126,
    '1Y': 252,
    '2Y': 504,
  };
  return rows.slice(-counts[range]);
}

export function scoreColorClass(score: number): string {
  if (score >= 80) return 'text-red-400';
  if (score >= 65) return 'text-orange-400';
  if (score >= 50) return 'text-amber-400';
  if (score >= 35) return 'text-sky-400';
  return 'text-emerald-400';
}

export function currencySymbol(currency?: string | null): string {
  const c = (currency || 'INR').toUpperCase();
  if (c === 'USD') return '$';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  if (c === 'JPY') return '¥';
  return '₹';
}

export function formatMoney(val: number | null | undefined, currency?: string | null, decimals = 2): string {
  if (val == null || !Number.isFinite(val)) return '—';
  const sym = currencySymbol(currency);
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${val < 0 ? '-' : ''}${sym}${formatted}`;
}

export function downloadCsv(filename: string, rows: Record<string, any>[]): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      headers
        .map((h) => {
          const v = r[h] ?? '';
          const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
          return `"${str.replace(/"/g, '""')}"`;
        })
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
