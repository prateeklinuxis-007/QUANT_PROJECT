import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { apiDelete, apiGet, currencySymbol, downloadCsv, formatMoney, scoreColorClass, sliceByDateRange } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface MarketOverviewViewProps {
  dateRange: '3M' | '6M' | '1Y' | '2Y' | 'ALL';
  onSelectSymbol: (symbol: string) => void;
  onNavigateModule: (mod: any) => void;
  layoutPreset: string;
  userRole?: 'admin' | 'user';
  onUniverseChanged?: () => void;
}

type OverviewPanelId =
  | 'holdings'
  | 'performance'
  | 'treemap'
  | 'alerts'
  | 'microcharts'
  | 'ranking'
  | 'scratchpad';

const PANEL_CATALOG: Array<{ id: OverviewPanelId; label: string; defaultSpan: 1 | 2 }> = [
  { id: 'holdings', label: 'Universe Liquidity & Price Table', defaultSpan: 1 },
  { id: 'performance', label: 'Market Liquidity & Vol Performance', defaultSpan: 1 },
  { id: 'treemap', label: 'Cross-Stock Market Heatmap', defaultSpan: 1 },
  { id: 'alerts', label: 'Recent Alerts & Anomalies', defaultSpan: 1 },
  { id: 'microcharts', label: 'Stock Trend Sparklines', defaultSpan: 1 },
  { id: 'ranking', label: 'Top Liquidity Stress Leaders', defaultSpan: 1 },
  { id: 'scratchpad', label: 'Research Notes Scratchpad', defaultSpan: 1 },
];

const DEFAULT_ACTIVE_PANELS: OverviewPanelId[] = [
  'holdings',
  'performance',
  'treemap',
  'alerts',
  'microcharts',
  'ranking',
];

const SparklineSvg: React.FC<{ values: number[]; positive: boolean }> = ({ values, positive }) => {
  const pts = values.length > 1 ? values : [1, 1];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(max - min, 1e-6);
  const w = 66;
  const h = 18;
  const coords = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? '#10b981' : '#ef4444';
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block overflow-visible">
      <polyline fill="none" stroke={stroke} strokeWidth="1.5" points={coords} />
    </svg>
  );
};

export const MarketOverviewView: React.FC<MarketOverviewViewProps> = ({
  dateRange,
  onSelectSymbol,
  onNavigateModule,
  layoutPreset,
  userRole = 'user',
  onUniverseChanged,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activePanels, setActivePanels] = useState<OverviewPanelId[]>(() => {
    try {
      const raw = localStorage.getItem('slit_overview_layout_v2');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.activePanels)) return parsed.activePanels;
      }
    } catch {}
    return DEFAULT_ACTIVE_PANELS;
  });

  const [widePanels, setWidePanels] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('slit_overview_layout_v2');
      if (raw) return JSON.parse(raw).widePanels ?? {};
    } catch {}
    return {};
  });

  const [dragSource, setDragSource] = useState<OverviewPanelId | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const [holdingsFilter, setHoldingsFilter] = useState('');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [perfMetric, setPerfMetric] = useState<'score' | 'vol' | 'turnover'>('score');
  const [perfChartStyle, setPerfChartStyle] = useState<'area' | 'line' | 'bar'>('area');
  const [alertFilter, setAlertFilter] = useState('');
  const [alertSeverity, setAlertSeverity] = useState<'ALL' | 'critical' | 'warning' | 'info'>('ALL');
  const [treemapMode, setTreemapMode] = useState<'stress' | 'return'>('stress');
  const [scratchText, setScratchText] = useState<string>(() => localStorage.getItem('slit_scratchpad') ?? '');

  const loadOverview = () => {
    setLoading(true);
    apiGet('/api/overview')
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadOverview();
  }, []);

  useEffect(() => {
    localStorage.setItem('slit_overview_layout_v2', JSON.stringify({ activePanels, widePanels }));
  }, [activePanels, widePanels]);

  useEffect(() => {
    if (layoutPreset === 'market_monitor') {
      setActivePanels(['microcharts', 'treemap', 'performance', 'holdings', 'alerts', 'ranking']);
    } else if (layoutPreset === 'quant_research') {
      setActivePanels(['performance', 'treemap', 'ranking', 'holdings', 'microcharts', 'alerts']);
    }
  }, [layoutPreset]);

  const handleDrop = (targetId: OverviewPanelId) => {
    if (!dragSource || dragSource === targetId) return;
    const next = [...activePanels];
    const fromIdx = next.indexOf(dragSource);
    const toIdx = next.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    next.splice(fromIdx, 1);
    next.splice(toIdx, 0, dragSource);
    setActivePanels(next);
    setDragSource(null);
  };

  const handleExportLayout = () => {
    const blob = new Blob([JSON.stringify({ activePanels, widePanels }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'syantex_overview_layout.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportLayout = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (Array.isArray(parsed.activePanels)) setActivePanels(parsed.activePanels);
      if (parsed.widePanels) setWidePanels(parsed.widePanels);
      setActionError(null);
    } catch {
      setActionError('Invalid layout JSON file.');
    }
  };

  const handleRemoveStock = async (sym: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await apiDelete(`/api/universe/${encodeURIComponent(sym)}`);
      setActionError(null);
      loadOverview();
      onUniverseChanged?.();
    } catch (err: any) {
      setActionError(err?.message ?? 'Failed to remove symbol');
    }
  };

  const heatmapRows: any[] = data?.heatmapRows ?? [];
  const sectors = useMemo(
    () => ['ALL', ...Array.from(new Set(heatmapRows.map((r) => r.sector).filter(Boolean))).sort()],
    [heatmapRows]
  );

  const filteredHoldings = useMemo(() => {
    const q = holdingsFilter.trim().toLowerCase();
    return heatmapRows
      .filter((r) => sectorFilter === 'ALL' || r.sector === sectorFilter)
      .filter(
        (r) =>
          !q ||
          r.symbol.toLowerCase().includes(q) ||
          (r.companyName ?? '').toLowerCase().includes(q) ||
          (r.sector ?? '').toLowerCase().includes(q)
      );
  }, [heatmapRows, holdingsFilter, sectorFilter]);

  if (loading) {
    return <div className="p-6 text-sm text-slate-400">Loading market overview...</div>;
  }

  if (error || !data) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-sm text-red-200 flex items-center justify-between gap-4">
          <span>Unable to load market overview: {error}</span>
          <button
            onClick={loadOverview}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const { summary, marketHistory, rankedDeteriorating, alerts } = data;
  const hist = sliceByDateRange(marketHistory, dateRange);
  const dates = hist.map((d: any) => d.date);
  const avgHistScore =
    hist.reduce((s: number, d: any) => s + d.avgLiquidityScore, 0) / Math.max(hist.length, 1);

  const filteredAlerts = (alerts ?? [])
    .filter((a: any) => alertSeverity === 'ALL' || a.severity === alertSeverity)
    .filter(
      (a: any) =>
        !alertFilter.trim() ||
        a.symbol.toLowerCase().includes(alertFilter.toLowerCase()) ||
        a.explanation.toLowerCase().includes(alertFilter.toLowerCase())
    );

  const availableToAdd = PANEL_CATALOG.filter((p) => !activePanels.includes(p.id));

  const formatRowTurnover = (r: any) => {
    if (r.turnoverCr == null) return '—';
    if (r.currency === 'USD') {
      // r.turnoverCr is turnover / 1e7 -> convert to Millions USD (x 10)
      return `$${(r.turnoverCr * 10).toFixed(1)}M`;
    }
    return `₹${r.turnoverCr.toFixed(1)}Cr`;
  };

  const hasMixedCurrencies = new Set(heatmapRows.map((r) => r.currency ?? 'INR')).size > 1;
  const treemapWeight = (r: any) =>
    hasMixedCurrencies ? Math.max(r.liquidityScore ?? 20, 20) : Math.max(r.turnoverCr ?? 10, 10);
  const totalTreemapWeight = heatmapRows.reduce((s, r) => s + treemapWeight(r), 0);

  const buildPerfData = () => {
    if (perfMetric === 'score') {
      const y = hist.map((d: any) => d.avgLiquidityScore);
      const meanLine = {
        x: dates,
        y: dates.map(() => Number(avgHistScore.toFixed(2))),
        type: 'scatter',
        mode: 'lines',
        name: `Mean (${avgHistScore.toFixed(1)})`,
        line: { color: '#64748b', width: 1.2, dash: 'dot' },
      };
      if (perfChartStyle === 'bar') {
        return [{ x: dates, y, type: 'bar', name: 'Market Liquidity Score', marker: { color: '#f59e0b' } }, meanLine];
      }
      return [
        {
          x: dates,
          y,
          type: 'scatter',
          mode: 'lines',
          ...(perfChartStyle === 'area' ? { fill: 'tozeroy', fillcolor: 'rgba(245, 158, 11, 0.1)' } : {}),
          name: 'Market Liquidity Score',
          line: { color: '#f59e0b', width: 2 },
        },
        meanLine,
      ];
    }

    if (perfMetric === 'vol') {
      const traceType = perfChartStyle === 'bar' ? 'bar' : 'scatter';
      return [
        {
          x: dates,
          y: hist.map((d: any) => d.avgGarchVolPct),
          type: traceType,
          mode: 'lines',
          name: 'Universe GARCH (%)',
          ...(perfChartStyle === 'area' ? { fill: 'tozeroy', fillcolor: 'rgba(245, 158, 11, 0.08)' } : {}),
          line: { color: '#f59e0b', width: 2 },
          marker: { color: '#f59e0b' },
        },
        {
          x: dates,
          y: hist.map((d: any) => d.avgRealisedVolPct),
          type: traceType,
          mode: 'lines',
          name: 'Universe RV20 (%)',
          line: { color: '#14b8a6', width: 1.6 },
          marker: { color: '#14b8a6' },
        },
        {
          x: dates,
          y: hist.map((d: any) => d.benchmarkVolPct),
          type: 'scatter',
          mode: 'lines',
          name: 'NIFTY 50 RV20 (%)',
          line: { color: '#64748b', width: 1.2, dash: 'dot' },
        },
      ];
    }

    const turnY = hist.map((d: any) => d.totalTurnoverCr);
    if (perfChartStyle === 'line' || perfChartStyle === 'area') {
      return [
        {
          x: dates,
          y: turnY,
          type: 'scatter',
          mode: 'lines',
          ...(perfChartStyle === 'area' ? { fill: 'tozeroy', fillcolor: 'rgba(56, 189, 248, 0.12)' } : {}),
          name: 'Aggregate Turnover',
          line: { color: '#38bdf8', width: 2 },
        },
      ];
    }
    return [
      {
        x: dates,
        y: turnY,
        type: 'bar',
        name: 'Aggregate Turnover',
        marker: { color: '#0ea5e9' },
      },
    ];
  };

  const renderPanel = (id: OverviewPanelId) => {
    const spanClass = widePanels[id] ? 'lg:col-span-2' : '';
    const toggleSpan = () => setWidePanels((prev) => ({ ...prev, [id]: !prev[id] }));
    const removeSelf = () => setActivePanels((prev) => prev.filter((p) => p !== id));

    switch (id) {
      case 'holdings':
        return (
          <TerminalPanel
            key="holdings"
            title="Tracked Equities & Liquidity"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('holdings')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('holdings')}
            onExportCsv={() => downloadCsv('syantex_universe_liquidity.csv', filteredHoldings)}
            noPadding
          >
            <div className="p-2.5 border-b border-slate-800/80 flex items-center gap-2 bg-slate-950/40">
              <input
                type="text"
                value={holdingsFilter}
                onChange={(e) => setHoldingsFilter(e.target.value)}
                placeholder="Filter symbol or company..."
                className="flex-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-teal-500"
              />
              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs text-slate-300"
              >
                {sectors.map((s) => (
                  <option key={s} value={s}>
                    {s === 'ALL' ? 'All Sectors' : s}
                  </option>
                ))}
              </select>
            </div>
            <div className="max-h-[275px] overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-[#0b111b] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="text-left py-2 px-3 font-medium">Symbol</th>
                    <th className="text-left py-2 px-3 font-medium">Company</th>
                    <th className="text-right py-2 px-3 font-medium">Last</th>
                    <th className="text-right py-2 px-3 font-medium">Turnover</th>
                    <th className="text-right py-2 px-3 font-medium">Liq Score</th>
                    {userRole === 'admin' && <th className="py-2 px-2"></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                  {filteredHoldings.map((r) => (
                    <tr
                      key={r.symbol}
                      onClick={() => onSelectSymbol(r.symbol)}
                      className="hover:bg-slate-800/40 cursor-pointer group"
                    >
                      <td className="py-2 px-3 font-semibold text-slate-100 group-hover:text-teal-300">
                        <span>{r.symbol}</span>
                        {r.currency && r.currency !== 'INR' && (
                          <span className="ml-1.5 text-[10px] text-sky-400 font-normal">{r.exchange ?? 'USD'}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-sans text-slate-400 truncate max-w-[140px]">
                        {r.companyName}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-200">
                        {r.close != null ? formatMoney(r.close, r.currency) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-300">
                        {formatRowTurnover(r)}
                      </td>
                      <td className={`py-2 px-3 text-right font-semibold ${scoreColorClass(r.liquidityScore)}`}>
                        {r.liquidityScore.toFixed(1)}
                      </td>
                      {userRole === 'admin' && (
                        <td className="py-2 px-2 text-right">
                          <button
                            onClick={(e) => handleRemoveStock(r.symbol, e)}
                            title={`Remove ${r.symbol}`}
                            className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-red-400 p-1"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TerminalPanel>
        );

      case 'performance':
        return (
          <TerminalPanel
            key="performance"
            title="Market Performance & Volatility"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('performance')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('performance')}
            onExportCsv={() => downloadCsv('market_performance.csv', hist)}
            rightControls={
              <div className="flex items-center gap-1.5">
                <div className="flex items-center rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  {(['area', 'line', 'bar'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setPerfChartStyle(t)}
                      className={`px-1.5 py-0.5 rounded capitalize ${
                        perfChartStyle === t ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="flex items-center rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  {(['score', 'vol', 'turnover'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setPerfMetric(m)}
                      className={`px-2 py-0.5 rounded ${
                        perfMetric === m ? 'bg-teal-600/30 text-teal-300 font-medium' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m === 'score' ? 'Score' : m === 'vol' ? 'Vol' : 'Volume'}
                    </button>
                  ))}
                </div>
              </div>
            }
          >
            <PlotlyChart
              height={275}
              data={buildPerfData()}
              layout={{
                yaxis: {
                  title:
                    perfMetric === 'score'
                      ? 'Liquidity Score (0-100)'
                      : perfMetric === 'vol'
                      ? 'Annual Vol %'
                      : 'Aggregate Turnover Index',
                },
              }}
            />
          </TerminalPanel>
        );

      case 'treemap':
        return (
          <TerminalPanel
            key="treemap"
            title="Market Liquidity & Return Heatmap"
            subtitle={
              hasMixedCurrencies
                ? 'Sized by currency-neutral Liquidity Score (mixed INR/USD universe)'
                : 'Sized by daily turnover (INR Cr)'
            }
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('treemap')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('treemap')}
            rightControls={
              <div className="flex items-center rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                <button
                  onClick={() => setTreemapMode('stress')}
                  className={`px-2 py-0.5 rounded ${treemapMode === 'stress' ? 'bg-teal-600/30 text-teal-300 font-medium' : 'text-slate-400'}`}
                >
                  Stress Score
                </button>
                <button
                  onClick={() => setTreemapMode('return')}
                  className={`px-2 py-0.5 rounded ${treemapMode === 'return' ? 'bg-teal-600/30 text-teal-300 font-medium' : 'text-slate-400'}`}
                >
                  1D Return
                </button>
              </div>
            }
            noPadding
          >
            <PlotlyChart
              height={305}
              onClickPoint={(pt) => {
                if (pt?.label && pt.label !== 'MARKET UNIVERSE') onSelectSymbol(pt.label);
              }}
              data={[
                {
                  type: 'treemap',
                  branchvalues: 'total',
                  labels: ['MARKET UNIVERSE', ...heatmapRows.map((r) => r.symbol)],
                  parents: ['', ...heatmapRows.map(() => 'MARKET UNIVERSE')],
                  values: [totalTreemapWeight, ...heatmapRows.map((r) => treemapWeight(r))],
                  text: [
                    '',
                    ...heatmapRows.map(
                      (r) =>
                        `${r.exchange ?? 'NSE'} · ${r.sector}<br>${currencySymbol(r.currency)}${r.close?.toFixed(1)} · ${r.dayReturnPct >= 0 ? '+' : ''}${r.dayReturnPct}%<br>Liq ${r.liquidityScore.toFixed(1)}`
                    ),
                  ],
                  textinfo: 'label+text',
                  textfont: { family: "'DM Sans', sans-serif", size: 11, color: '#f8fafc' },
                  marker: {
                    colors: [
                      treemapMode === 'stress' ? 35 : 0,
                      ...heatmapRows.map((r) =>
                        treemapMode === 'stress' ? r.liquidityScore : r.dayReturnPct ?? 0
                      ),
                    ],
                    colorscale:
                      treemapMode === 'stress'
                        ? [
                            [0, '#059669'],
                            [0.45, '#1e293b'],
                            [1, '#dc2626'],
                          ]
                        : [
                            [0, '#dc2626'],
                            [0.5, '#1e293b'],
                            [1, '#16a34a'],
                          ],
                    cmin: treemapMode === 'stress' ? 15 : -3.5,
                    cmax: treemapMode === 'stress' ? 80 : 3.5,
                    line: { width: 1.5, color: '#0b111b' },
                  },
                  hovertemplate: '<b>%{label}</b><br>%{text}<extra></extra>',
                },
              ]}
              layout={{ margin: { l: 6, r: 6, t: 6, b: 6 } }}
            />
          </TerminalPanel>
        );

      case 'microcharts':
        return (
          <TerminalPanel
            key="microcharts"
            title="Trend Sparklines"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('microcharts')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('microcharts')}
            noPadding
          >
            <div className="max-h-[305px] overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-[#0b111b] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="text-left py-2 px-3 font-medium">Symbol</th>
                    <th className="text-center py-2 px-2 font-medium">Trend</th>
                    <th className="text-right py-2 px-3 font-medium">Last</th>
                    <th className="text-right py-2 px-3 font-medium">1D %</th>
                    <th className="text-right py-2 px-3 font-medium">Score</th>
                    <th className="text-right py-2 px-3 font-medium">Vol %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                  {heatmapRows.map((r) => {
                    const closes: number[] = r.sparklineCloses ?? [r.close ?? 0];
                    const netPositive = closes.length > 1 ? closes[closes.length - 1] >= closes[0] : (r.dayReturnPct ?? 0) >= 0;
                    return (
                      <tr
                        key={r.symbol}
                        onClick={() => onSelectSymbol(r.symbol)}
                        className="hover:bg-slate-800/40 cursor-pointer"
                      >
                        <td className="py-2 px-3 font-semibold text-slate-100">
                          {r.symbol}
                          {r.currency && r.currency !== 'INR' && (
                            <span className="ml-1.5 text-[10px] text-sky-400 font-normal">{r.exchange ?? 'USD'}</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center">
                          <SparklineSvg values={closes} positive={netPositive} />
                        </td>
                        <td className="py-2 px-3 text-right text-slate-200">
                          {r.close != null ? formatMoney(r.close, r.currency) : '—'}
                        </td>
                        <td className={`py-2 px-3 text-right ${(r.dayReturnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {r.dayReturnPct >= 0 ? `+${r.dayReturnPct.toFixed(2)}` : r.dayReturnPct.toFixed(2)}%
                        </td>
                        <td className={`py-2 px-3 text-right font-semibold ${scoreColorClass(r.liquidityScore)}`}>
                          {r.liquidityScore.toFixed(1)}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-300">
                          {r.realisedVolPct != null ? r.realisedVolPct.toFixed(1) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </TerminalPanel>
        );

      case 'alerts':
        return (
          <TerminalPanel
            key="alerts"
            title="Recent Alerts & Anomalies"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('alerts')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('alerts')}
            rightControls={
              <button
                onClick={() => onNavigateModule('alerts')}
                className="text-xs text-teal-400 hover:underline px-1"
              >
                View all
              </button>
            }
            noPadding
          >
            <div className="p-2.5 border-b border-slate-800/80 flex items-center gap-2 bg-slate-950/40">
              <select
                value={alertSeverity}
                onChange={(e) => setAlertSeverity(e.target.value as any)}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs text-slate-300"
              >
                <option value="ALL">All Levels</option>
                <option value="critical">Critical</option>
                <option value="warning">Warning</option>
                <option value="info">Info</option>
              </select>
              <input
                type="text"
                value={alertFilter}
                onChange={(e) => setAlertFilter(e.target.value)}
                placeholder="Search symbol or metric..."
                className="flex-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-teal-500"
              />
            </div>
            <div className="max-h-[265px] overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-[#0b111b] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="text-left py-2 px-3 font-medium">Date</th>
                    <th className="text-left py-2 px-3 font-medium">Symbol</th>
                    <th className="text-left py-2 px-3 font-medium">Severity</th>
                    <th className="text-left py-2 px-3 font-medium">Metric</th>
                    <th className="text-right py-2 px-3 font-medium">Val / Th</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                  {filteredAlerts.slice(0, 20).map((a: any) => (
                    <tr
                      key={a.id}
                      onClick={() => onSelectSymbol(a.symbol)}
                      className="hover:bg-slate-800/40 cursor-pointer"
                    >
                      <td className="py-2 px-3 text-slate-400">{a.dataDate}</td>
                      <td className="py-2 px-3 font-semibold text-slate-100">{a.symbol}</td>
                      <td
                        className={`py-2 px-3 font-semibold ${
                          a.severity === 'critical'
                            ? 'text-red-400'
                            : a.severity === 'warning'
                            ? 'text-amber-400'
                            : 'text-sky-400'
                        }`}
                      >
                        {a.severity.toUpperCase()}
                      </td>
                      <td className="py-2 px-3 font-sans text-slate-300 truncate max-w-[140px]">
                        {a.metricName}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-300">
                        {a.metricValue}/{a.threshold}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TerminalPanel>
        );

      case 'ranking':
        return (
          <TerminalPanel
            key="ranking"
            title="Highest Liquidity Stress Leaders"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('ranking')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('ranking')}
            onExportCsv={() => downloadCsv('ranked_stress_leaders.csv', rankedDeteriorating)}
          >
            <div className="space-y-2 max-h-[275px] overflow-y-auto">
              {rankedDeteriorating.map((item: any) => (
                <button
                  key={item.symbol}
                  onClick={() => onSelectSymbol(item.symbol)}
                  className="w-full text-left rounded-lg hover:bg-slate-800/50 px-2.5 py-2 transition-colors"
                >
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="font-semibold text-slate-100">{item.symbol}</span>
                    <span className="text-xs text-slate-400">
                      AmiZ {(item.amihudZ ?? 0).toFixed(2)} · RV {(item.relVolume20 ?? 1).toFixed(2)}x ·{' '}
                      <span className={scoreColorClass(item.liquidityScore)}>
                        {item.liquidityScore.toFixed(1)}
                      </span>
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-900 mt-1.5 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        item.liquidityScore >= 65
                          ? 'bg-red-500'
                          : item.liquidityScore >= 50
                          ? 'bg-amber-500'
                          : 'bg-teal-500'
                      }`}
                      style={{ width: `${Math.min(100, item.liquidityScore)}%` }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </TerminalPanel>
        );

      case 'scratchpad':
        return (
          <TerminalPanel
            key="scratchpad"
            title="Research Scratchpad"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('scratchpad')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('scratchpad')}
          >
            <textarea
              value={scratchText}
              onChange={(e) => {
                setScratchText(e.target.value);
                localStorage.setItem('slit_scratchpad', e.target.value);
              }}
              placeholder="Capture market observations or strategy parameters..."
              className="w-full h-[265px] rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs text-slate-200 focus:outline-none focus:border-teal-500 resize-none"
            />
          </TerminalPanel>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Market Summary Strip */}
      <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-slate-800/70">
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">Latest Session</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-slate-100 mt-1">{summary.latestDate ?? 'N/A'}</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">Liquidity Index</div>
            <div className={`text-sm font-mono tabular-nums font-semibold mt-1 ${scoreColorClass(summary.marketLiquidityScore)}`}>
              {summary.marketLiquidityScore} / 100
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">Tracked Equities</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-emerald-400 mt-1">{summary.securitiesAnalysed}</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">Elevated Stress</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-amber-400 mt-1">{summary.deterioratingCount}</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">Anomalies</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-red-400 mt-1">{summary.abnormalObservationsCount}</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">20d Volatility</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-slate-100 mt-1">{summary.marketVolatilityPct}%</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">1–5d Stress Avg</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-teal-300 mt-1">{summary.shortTermStressAvgPct}%</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">6–20d Stress Avg</div>
            <div className="text-sm font-mono tabular-nums font-semibold text-sky-300 mt-1">{summary.mediumTermStressAvgPct}%</div>
          </div>
        </div>
      </div>

      {/* Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 relative">
          <div className="relative">
            <button
              onClick={() => setAddMenuOpen((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0b111b] hover:border-teal-500 text-slate-200 font-medium"
            >
              <Plus className="w-3.5 h-3.5 text-teal-400" />
              Add Widget
            </button>
            {addMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-64 rounded-xl bg-[#0f172a] border border-slate-700 z-30 shadow-2xl overflow-hidden">
                {availableToAdd.length === 0 ? (
                  <div className="px-3 py-2.5 text-slate-400">All widgets are visible</div>
                ) : (
                  availableToAdd.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setActivePanels((prev) => [...prev, p.id]);
                        setAddMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-slate-800 text-slate-200 border-b border-slate-800/60 last:border-0"
                    >
                      + {p.label}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0b111b] hover:border-slate-500 text-slate-300 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            Import Layout
            <input type="file" accept=".json" onChange={handleImportLayout} className="hidden" />
          </label>

          <button
            onClick={handleExportLayout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0b111b] hover:border-slate-500 text-slate-300"
          >
            <Download className="w-3.5 h-3.5" />
            Export Layout
          </button>

          <button
            onClick={() => {
              setActivePanels(DEFAULT_ACTIVE_PANELS);
              setWidePanels({});
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0b111b] hover:border-amber-500 text-slate-400 hover:text-slate-200"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Layout
          </button>
        </div>

        <span className="text-slate-500">
          Drag widget headers to rearrange · Click any equity to inspect
        </span>
      </div>

      {actionError && (
        <div className="rounded-lg bg-red-950/60 border border-red-800/60 px-3 py-2 flex items-center justify-between text-xs text-red-200">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="text-red-300 hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {activePanels.map((id) => renderPanel(id))}
      </div>
    </div>
  );
};
