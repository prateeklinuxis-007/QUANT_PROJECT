import { Plus, Trash2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiDelete, apiGet, apiPost, apiPut, scoreColorClass } from '../api';
import { DataTable } from '../components/DataTable';
import { TerminalPanel } from '../components/TerminalPanel';

interface WatchlistViewProps {
  universe: Array<{ symbol: string; companyName: string; isBenchmark: boolean }>;
  onSelectSymbol: (sym: string) => void;
}

export const WatchlistView: React.FC<WatchlistViewProps> = ({ universe, onSelectSymbol }) => {
  const [lists, setLists] = useState<any[]>([]);
  const [newName, setNewName] = useState('');
  const [addSymbolMap, setAddSymbolMap] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    apiGet('/api/watchlists')
      .then(setLists)
      .catch((err: any) => setError(err?.message ?? 'Failed to load watchlists'));
  };

  useEffect(() => {
    load();
  }, []);

  const createList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      await apiPost('/api/watchlists', { name: newName.trim(), symbols: ['RELIANCE', 'TCS'] });
      setNewName('');
      load();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to create watchlist');
    }
  };

  const addSymbol = async (wl: any) => {
    const sym = addSymbolMap[wl.id] || 'INFY';
    if (wl.symbols.includes(sym)) return;
    try {
      await apiPut(`/api/watchlists/${wl.id}`, { symbols: [...wl.symbols, sym] });
      load();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to add symbol');
    }
  };

  const removeSymbol = async (wl: any, sym: string) => {
    try {
      await apiPut(`/api/watchlists/${wl.id}`, { symbols: wl.symbols.filter((s: string) => s !== sym) });
      load();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to remove symbol');
    }
  };

  const deleteList = async (id: string) => {
    try {
      await apiDelete(`/api/watchlists/${id}`);
      load();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to delete watchlist');
    }
  };

  return (
    <div className="p-3 space-y-3">
      {error && (
        <div className="p-3 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={load} className="px-2.5 py-1 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs">
            Retry
          </button>
        </div>
      )}
      <form onSubmit={createList} className="bg-[#101622] border border-[#1e293b] px-3 py-2 flex items-center gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New research watchlist name..."
          className="bg-[#090d16] border border-[#1e293b] text-xs px-3 py-1.5 text-slate-200 flex-1 max-w-sm"
        />
        <button type="submit" className="flex items-center gap-1 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium rounded-sm">
          <Plus className="w-3.5 h-3.5" />
          Create Watchlist
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {lists.map((wl) => (
          <TerminalPanel
            key={wl.id}
            title={wl.name}
            subtitle={wl.description || `${wl.symbols.length} tracked securities`}
            rightControls={
              <button onClick={() => deleteList(wl.id)} className="p-1 text-slate-400 hover:text-red-400" title="Delete watchlist">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            }
          >
            <div className="flex items-center gap-2 mb-2">
              <select
                value={addSymbolMap[wl.id] || 'INFY'}
                onChange={(e) => setAddSymbolMap({ ...addSymbolMap, [wl.id]: e.target.value })}
                className="bg-[#090d16] border border-[#1e293b] text-xs px-2 py-1 font-mono text-slate-200"
              >
                {universe.filter((u) => !u.isBenchmark).map((u) => (
                  <option key={u.symbol} value={u.symbol}>{u.symbol}</option>
                ))}
              </select>
              <button onClick={() => addSymbol(wl)} className="px-2.5 py-1 border border-[#1e293b] hover:border-teal-500 text-xs text-slate-200">
                + Add Security
              </button>
            </div>

            <div className="overflow-x-auto border border-[#1e293b]">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#0d131f] border-b border-[#1e293b] text-[11px] text-slate-400">
                    <th className="py-1.5 px-2 text-left">Symbol</th>
                    <th className="py-1.5 px-2 text-right">Close</th>
                    <th className="py-1.5 px-2 text-right">Liq Score</th>
                    <th className="py-1.5 px-2 text-right">1–5d Stress</th>
                    <th className="py-1.5 px-2 text-right">6–20d Stress</th>
                    <th className="py-1.5 px-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e293b]/60 font-mono">
                  {wl.items.map((item: any) => (
                    <tr key={item.symbol} className="h-8 hover:bg-[#151d2e]">
                      <td className="px-2">
                        <button onClick={() => onSelectSymbol(item.symbol)} className="text-teal-300 hover:underline font-semibold">
                          {item.symbol}
                        </button>
                      </td>
                      <td className="px-2 text-right">{item.indicator ? item.indicator.close.toFixed(2) : '—'}</td>
                      <td className={`px-2 text-right ${scoreColorClass(item.indicator?.liquidityScore ?? 30)}`}>
                        {item.indicator ? `${item.indicator.liquidityScore.toFixed(1)}` : '—'}
                      </td>
                      <td className="px-2 text-right">{item.shortPred ? `${(item.shortPred.prob * 100).toFixed(1)}%` : '—'}</td>
                      <td className="px-2 text-right">{item.mediumPred ? `${(item.mediumPred.prob * 100).toFixed(1)}%` : '—'}</td>
                      <td className="px-2 text-right">
                        <button onClick={() => removeSymbol(wl, item.symbol)} className="text-slate-500 hover:text-red-400">
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TerminalPanel>
        ))}
      </div>
    </div>
  );
};

interface AlertCentreViewProps {
  onSelectSymbol: (sym: string) => void;
  onNavigateModule: (mod: any) => void;
}

export const AlertCentreView: React.FC<AlertCentreViewProps> = ({
  onSelectSymbol,
  onNavigateModule,
}) => {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    apiGet('/api/alerts')
      .then(setAlerts)
      .catch((err: any) => setError(err?.message ?? 'Failed to load alerts'));
  };

  useEffect(() => {
    load();
  }, []);

  const acknowledge = async (id: string) => {
    try {
      await apiPost(`/api/alerts/${encodeURIComponent(id)}/ack`);
      load();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to acknowledge alert');
    }
  };

  const recompute = async () => {
    try {
      const res = await apiPost('/api/alerts/recompute');
      setAlerts(res);
    } catch (err: any) {
      setError(err?.message ?? 'Failed to re-evaluate alert rules');
    }
  };

  const filtered = severityFilter === 'all' ? alerts : alerts.filter((a) => a.severity === severityFilter);

  return (
    <div className="p-3 space-y-3">
      {error && (
        <div className="p-3 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={load} className="px-2.5 py-1 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs">
            Retry
          </button>
        </div>
      )}
      <div className="bg-[#101622] border border-[#1e293b] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          {['all', 'critical', 'warning', 'info'].map((sev) => (
            <button
              key={sev}
              onClick={() => setSeverityFilter(sev)}
              className={`px-2.5 py-1 capitalize border rounded-sm ${
                severityFilter === sev
                  ? 'bg-teal-500/20 border-teal-500/40 text-teal-300'
                  : 'border-[#1e293b] text-slate-400'
              }`}
            >
              {sev}
            </button>
          ))}
        </div>
        <button onClick={recompute} className="px-3 py-1 border border-[#1e293b] hover:border-teal-500 text-slate-200 font-mono">
          Re-evaluate Rules
        </button>
      </div>

      <TerminalPanel title="Rule-Based & Model-Triggered Alert Ledger" subtitle="Every alert references exact stored observations, thresholds, and source dates">
        <DataTable
          rows={filtered}
          pageSize={15}
          exportFilename="slit_alerts_log.csv"
          columns={[
            {
              key: 'severity',
              label: 'Severity',
              sortValue: (r: any) => r.severity,
              render: (r: any) => (
                <span className={r.severity === 'critical' ? 'text-red-400 font-semibold' : r.severity === 'warning' ? 'text-amber-400' : 'text-sky-400'}>
                  {r.severity.toUpperCase()}
                </span>
              ),
            },
            {
              key: 'symbol',
              label: 'Security',
              sortValue: (r: any) => r.symbol,
              render: (r: any) => (
                <button onClick={() => onSelectSymbol(r.symbol)} className="font-mono font-semibold text-teal-300 hover:underline">
                  {r.symbol}
                </button>
              ),
            },
            { key: 'dataDate', label: 'Data Date', sortValue: (r: any) => r.dataDate, render: (r: any) => <span className="font-mono">{r.dataDate}</span> },
            { key: 'metricName', label: 'Metric', render: (r: any) => r.metricName },
            { key: 'metricValue', label: 'Value / Thresh', align: 'right', render: (r: any) => `${r.metricValue} / ${r.threshold}` },
            { key: 'explanation', label: 'Explanation', render: (r: any) => <span className="text-slate-300 whitespace-normal">{r.explanation}</span> },
            {
              key: 'action',
              label: 'Screen / Ack',
              render: (r: any) => (
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <button
                    onClick={() => {
                      onSelectSymbol(r.symbol);
                      onNavigateModule(r.targetModule);
                    }}
                    className="text-sky-400 hover:underline"
                  >
                    Open
                  </button>
                  {!r.acknowledged ? (
                    <button onClick={() => acknowledge(r.id)} className="text-slate-400 hover:text-emerald-400">
                      Ack
                    </button>
                  ) : (
                    <span className="text-slate-600">Acked</span>
                  )}
                </div>
              ),
            },
          ]}
        />
      </TerminalPanel>
    </div>
  );
};
