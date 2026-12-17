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
  { id: 'holdings', label: 'Universe Holdings & Liquidity', defaultSpan: 1 },
  { id: 'performance', label: 'Market Liquidity & Vol Performance', defaultSpan: 1 },
  { id: 'treemap', label: 'Cross-Stock Liquidity Treemap', defaultSpan: 1 },
  { id: 'alerts', label: 'Recent Alerts & Anomalies', defaultSpan: 1 },
  { id: 'microcharts', label: 'Stock Micro Charts', defaultSpan: 1 },
  { id: 'ranking', label: 'Ranked Stress Leaders', defaultSpan: 1 },
  { id: 'scratchpad', label: 'Research Scratchpad', defaultSpan: 1 },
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
      <polyline fill="none" stroke={stroke} strokeWidth="1.4" points={coords} />
    </svg>
  );
};

export const MarketOverviewView: React.FC<MarketOverviewViewProps> = ({
  dateRange,
  onSelectSymbol,
  onNavigateModule,
  layoutPreset,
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

  // Panel-local interactive filters
  const [holdingsFilter, setHoldingsFilter] = useState('');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [perfMetric, setPerfMetric] = useState<'score' | 'vol' | 'turnover'>('score');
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
    a.download = 'slit_overview_layout.json';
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
    return (
      <div className="p-4 text-xs font-mono text-slate-400">
        Loading NSE Quantitative Terminal Overview...
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="p-4 text-xs font-mono text-red-400 border border-red-900/40 bg-red-950/20 m-2">
        Overview load error: {error}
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

  const renderPanel = (id: OverviewPanelId) => {
    const spanClass = widePanels[id] ? 'lg:col-span-2' : '';
    const toggleSpan = () => setWidePanels((prev) => ({ ...prev, [id]: !prev[id] }));
    const removeSelf = () => setActivePanels((prev) => prev.filter((p) => p !== id));

    switch (id) {
      case 'holdings':
        return (
          <TerminalPanel
            key="holdings"
            title="Universe Liquidity & Holdings"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('holdings')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('holdings')}
            onExportCsv={() => downloadCsv('nse_universe_liquidity.csv', filteredHoldings)}
            noPadding
          >
            <div className="p-1.5 border-b border-[#162231] flex items-center gap-1.5 bg-[#060a0f]">
              <input
                type="text"
                value={holdingsFilter}
                onChange={(e) => setHoldingsFilter(e.target.value)}
                placeholder="Filter symbol or company..."
                className="flex-1 bg-[#04070c] border border-[#162231] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-sky-500"
              />
              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                className="bg-[#04070c] border border-[#162231] px-1.5 py-0.5 text-[10px] font-mono text-slate-300"
              >
                {sectors.map((s) => (
                  <option key={s} value={s}>
                    {s === 'ALL' ? 'All Sectors' : s}
                  </option>
                ))}
              </select>
            </div>
            <div className="max-h-[265px] overflow-auto">
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead className="sticky top-0 bg-[#060a0f] text-slate-400 border-b border-[#162231]">
                  <tr>
                    <th className="text-left py-1 px-2">Symbol</th>
                    <th className="text-left py-1 px-2">Company</th>
                    <th className="text-right py-1 px-2">Last</th>
                    <th className="text-right py-1 px-2">Turn Cr</th>
                    <th className="text-right py-1 px-2">Liq</th>
                    <th className="py-1 px-1"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#111b27]">
                  {filteredHoldings.map((r) => (
                    <tr
                      key={r.symbol}
                      onClick={() => onSelectSymbol(r.symbol)}
                      className="hover:bg-[#0e1724] cursor-pointer group"
                    >
                      <td className="py-1 px-2 font-semibold text-slate-100 group-hover:text-teal-300">
                        <span>{r.symbol}</span>
                        {r.currency && r.currency !== 'INR' && (
                          <span className="ml-1 text-[9px] text-sky-400 font-normal">{r.exchange ?? 'USD'}</span>
                        )}
                      </td>
                      <td className="py-1 px-2 text-slate-400 truncate max-w-[140px]">
                        {r.companyName}
                      </td>
                      <td className="py-1 px-2 text-right text-slate-200">
                        {r.close != null ? formatMoney(r.close, r.currency) : '—'}
                      </td>
                      <td className="py-1 px-2 text-right text-slate-300">
                        {r.turnoverCr != null ? r.turnoverCr.toFixed(1) : '—'}
                      </td>
                      <td className={`py-1 px-2 text-right font-semibold ${scoreColorClass(r.liquidityScore)}`}>
                        {r.liquidityScore.toFixed(1)}
                      </td>
                      <td className="py-1 px-1 text-right">
                        <button
                          onClick={(e) => handleRemoveStock(r.symbol, e)}
                          title={`Remove ${r.symbol} from universe`}
                          className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-red-400 p-0.5"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </td>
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
            title="Market Performance & Vol"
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
              <div className="flex items-center border border-[#162231] bg-[#04070c] text-[10px] font-mono">
                {(['score', 'vol', 'turnover'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setPerfMetric(m)}
                    className={`px-1.5 py-0.5 uppercase ${
                      perfMetric === m ? 'bg-amber-500/20 text-amber-300' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {m === 'score' ? 'Liq' : m === 'vol' ? 'Vol' : 'Turn'}
                  </button>
                ))}
              </div>
            }
          >
            <PlotlyChart
              height={265}
              data={
                perfMetric === 'score'
                  ? [
                      {
                        x: dates,
                        y: hist.map((d: any) => d.avgLiquidityScore),
                        type: 'scatter',
                        mode: 'lines',
                        fill: 'tozeroy',
                        fillcolor: 'rgba(245, 158, 11, 0.08)',
                        name: 'Mkt Liquidity Score',
                        line: { color: '#f59e0b', width: 2 },
                      },
                      {
                        x: dates,
                        y: dates.map(() => Number(avgHistScore.toFixed(2))),
                        type: 'scatter',
                        mode: 'lines',
                        name: `Mean (${avgHistScore.toFixed(1)})`,
                        line: { color: '#475569', width: 1, dash: 'dot' },
                      },
                    ]
                  : perfMetric === 'vol'
                  ? [
                      {
                        x: dates,
                        y: hist.map((d: any) => d.avgGarchVolPct),
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Universe GARCH (%)',
                        line: { color: '#f59e0b', width: 2 },
                      },
                      {
                        x: dates,
                        y: hist.map((d: any) => d.avgRealisedVolPct),
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Universe RV20 (%)',
                        line: { color: '#2dd4bf', width: 1.5 },
                      },
                      {
                        x: dates,
                        y: hist.map((d: any) => d.benchmarkVolPct),
                        type: 'scatter',
                        mode: 'lines',
                        name: 'NIFTY 50 RV20 (%)',
                        line: { color: '#64748b', width: 1.2, dash: 'dot' },
                      },
                    ]
                  : [
                      {
                        x: dates,
                        y: hist.map((d: any) => d.totalTurnoverCr),
                        type: 'bar',
                        name: 'Est. Turnover (Cr)',
                        marker: { color: '#0e7490' },
                      },
                    ]
              }
              layout={{
                yaxis: {
                  title:
                    perfMetric === 'score'
                      ? 'Score (0-100)'
                      : perfMetric === 'vol'
                      ? 'Annual Vol %'
                      : 'INR Cr',
                },
              }}
            />
          </TerminalPanel>
        );

      case 'treemap':
        return (
          <TerminalPanel
            key="treemap"
            title="Liquidity & Return Heatmap"
            className={spanClass}
            spanWide={!!widePanels[id]}
            onToggleSpan={toggleSpan}
            onRemove={removeSelf}
            draggable
            onDragStart={() => setDragSource('treemap')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop('treemap')}
            rightControls={
              <div className="flex items-center border border-[#162231] bg-[#04070c] text-[10px] font-mono">
                <button
                  onClick={() => setTreemapMode('stress')}
                  className={`px-1.5 py-0.5 ${treemapMode === 'stress' ? 'bg-teal-500/20 text-teal-300' : 'text-slate-500'}`}
                >
                  Stress
                </button>
                <button
                  onClick={() => setTreemapMode('return')}
                  className={`px-1.5 py-0.5 ${treemapMode === 'return' ? 'bg-teal-500/20 text-teal-300' : 'text-slate-500'}`}
                >
                  1D %
                </button>
              </div>
            }
            noPadding
          >
            <PlotlyChart
              height={295}
              onClickPoint={(pt) => {
                if (pt?.label && pt.label !== 'GLOBAL & NSE UNIVERSE') onSelectSymbol(pt.label);
              }}
              data={[
                {
                  type: 'treemap',
                  labels: ['GLOBAL & NSE UNIVERSE', ...heatmapRows.map((r) => r.symbol)],
                  parents: ['', ...heatmapRows.map(() => 'GLOBAL & NSE UNIVERSE')],
                  values: [0, ...heatmapRows.map((r) => Math.max(r.turnoverCr ?? 10, 10))],
                  text: [
                    '',
                    ...heatmapRows.map(
                      (r) =>
                        `${r.exchange ?? 'NSE'} · ${r.sector}<br>${currencySymbol(r.currency)}${r.close?.toFixed(1)} · ${r.dayReturnPct >= 0 ? '+' : ''}${r.dayReturnPct}%<br>Liq ${r.liquidityScore.toFixed(1)}`
                    ),
                  ],
                  textinfo: 'label+text',
                  textfont: { family: "'JetBrains Mono', monospace", size: 10, color: '#f8fafc' },
                  marker: {
                    colors: [
                      0,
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
                    line: { width: 1, color: '#04070c' },
                  },
                  hovertemplate: '<b>%{label}</b><br>%{text}<extra></extra>',
                },
              ]}
              layout={{ margin: { l: 4, r: 4, t: 4, b: 4 } }}
            />
          </TerminalPanel>
        );

      case 'microcharts':
        return (
          <TerminalPanel
            key="microcharts"
            title="Stock Micro Charts"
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
            <div className="max-h-[295px] overflow-auto">
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead className="sticky top-0 bg-[#060a0f] text-slate-400 border-b border-[#162231]">
                  <tr>
                    <th className="text-left py-1 px-2">Symbol</th>
                    <th className="text-center py-1 px-2">Trend</th>
                    <th className="text-right py-1 px-2">Last</th>
                    <th className="text-right py-1 px-2">1D %</th>
                    <th className="text-right py-1 px-2">Liq</th>
                    <th className="text-right py-1 px-2">RV20%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#111b27]">
                  {heatmapRows.map((r) => {
                    const closes: number[] = r.sparklineCloses ?? [r.close ?? 0];
                    const netPositive = closes.length > 1 ? closes[closes.length - 1] >= closes[0] : (r.dayReturnPct ?? 0) >= 0;
                    return (
                      <tr
                        key={r.symbol}
                        onClick={() => onSelectSymbol(r.symbol)}
                        className="hover:bg-[#0e1724] cursor-pointer"
                      >
                        <td className="py-1 px-2 font-semibold text-slate-100">
                          {r.symbol}
                          {r.currency && r.currency !== 'INR' && (
                            <span className="ml-1 text-[9px] text-sky-400 font-normal">{r.exchange ?? 'USD'}</span>
                          )}
                        </td>
                        <td className="py-1 px-2 text-center">
                          <SparklineSvg values={closes} positive={netPositive} />
                        </td>
                        <td className="py-1 px-2 text-right text-slate-200">
                          {r.close != null ? formatMoney(r.close, r.currency) : '—'}
                        </td>
                        <td className={`py-1 px-2 text-right ${(r.dayReturnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {r.dayReturnPct >= 0 ? `+${r.dayReturnPct.toFixed(2)}` : r.dayReturnPct.toFixed(2)}%
                        </td>
                        <td className={`py-1 px-2 text-right font-semibold ${scoreColorClass(r.liquidityScore)}`}>
                          {r.liquidityScore.toFixed(1)}
                        </td>
                        <td className="py-1 px-2 text-right text-slate-300">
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
                className="text-[10px] font-mono text-teal-400 hover:underline px-1"
              >
                All Alerts
              </button>
            }
            noPadding
          >
            <div className="p-1.5 border-b border-[#162231] flex items-center gap-1.5 bg-[#060a0f]">
              <select
                value={alertSeverity}
                onChange={(e) => setAlertSeverity(e.target.value as any)}
                className="bg-[#04070c] border border-[#162231] px-1.5 py-0.5 text-[10px] font-mono text-slate-300"
              >
                <option value="ALL">All</option>
                <option value="critical">CRITICAL</option>
                <option value="warning">WARNING</option>
                <option value="info">INFO</option>
              </select>
              <input
                type="text"
                value={alertFilter}
                onChange={(e) => setAlertFilter(e.target.value)}
                placeholder="Search symbol or metric..."
                className="flex-1 bg-[#04070c] border border-[#162231] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
              />
            </div>
            <div className="max-h-[260px] overflow-auto">
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead className="sticky top-0 bg-[#060a0f] text-slate-400 border-b border-[#162231]">
                  <tr>
                    <th className="text-left py-1 px-2">Date</th>
                    <th className="text-left py-1 px-2">Symbol</th>
                    <th className="text-left py-1 px-2">Level</th>
                    <th className="text-left py-1 px-2">Metric</th>
                    <th className="text-right py-1 px-2">Val / Th</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#111b27]">
                  {filteredAlerts.slice(0, 20).map((a: any) => (
                    <tr
                      key={a.id}
                      onClick={() => onSelectSymbol(a.symbol)}
                      className="hover:bg-[#0e1724] cursor-pointer"
                    >
                      <td className="py-1 px-2 text-slate-500">{a.dataDate}</td>
                      <td className="py-1 px-2 font-semibold text-slate-100">{a.symbol}</td>
                      <td
                        className={`py-1 px-2 font-semibold ${
                          a.severity === 'critical'
                            ? 'text-red-400'
                            : a.severity === 'warning'
                            ? 'text-amber-400'
                            : 'text-sky-400'
                        }`}
                      >
                        {a.severity.toUpperCase()}
                      </td>
                      <td className="py-1 px-2 text-slate-300 truncate max-w-[140px]">
                        {a.metricName}
                      </td>
                      <td className="py-1 px-2 text-right text-slate-300">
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
            title="Ranked Stress Leaders"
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
            <div className="space-y-1 max-h-[275px] overflow-y-auto">
              {rankedDeteriorating.map((item: any) => (
                <button
                  key={item.symbol}
                  onClick={() => onSelectSymbol(item.symbol)}
                  className="w-full text-left hover:bg-[#0e1724] px-1.5 py-1 transition-colors"
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-semibold text-slate-100">{item.symbol}</span>
                    <span className="text-[10px] text-slate-400">
                      AmiZ {(item.amihudZ ?? 0).toFixed(2)} · RV {(item.relVolume20 ?? 1).toFixed(2)}x ·{' '}
                      <span className={scoreColorClass(item.liquidityScore)}>
                        {item.liquidityScore.toFixed(1)}
                      </span>
                    </span>
                  </div>
                  <div className="w-full h-1 bg-[#04070c] mt-0.5">
                    <div
                      className={`h-full ${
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
              placeholder="Write intraday observations, thesis notes, or custom parameter logs (saved automatically)..."
              className="w-full h-[265px] bg-[#04070c] border border-[#162231] p-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500 resize-none"
            />
          </TerminalPanel>
        );
    }
  };

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Reference-2 Layout Action Strip */}
      <div className="bg-[#060a0f] border border-[#162231] px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
        <div className="flex items-center gap-1.5 relative">
          <span className="text-amber-500/80">::</span>
          <span className="text-slate-300 font-semibold uppercase tracking-wider">WORKSPACE CONTROLS</span>
          <div className="relative">
            <button
              onClick={() => setAddMenuOpen((v) => !v)}
              className="flex items-center gap-1 px-2 py-0.5 border border-[#1d2d40] bg-[#080c12] hover:border-teal-500 text-slate-200"
            >
              <Plus className="w-2.5 h-2.5 text-teal-400" />
              Add Panel
            </button>
            {addMenuOpen && (
              <div className="absolute left-0 mt-1 w-56 bg-[#080c12] border border-[#253a54] z-30 shadow-xl">
                {availableToAdd.length === 0 ? (
                  <div className="px-2.5 py-2 text-slate-500">All panels active</div>
                ) : (
                  availableToAdd.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setActivePanels((prev) => [...prev, p.id]);
                        setAddMenuOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 hover:bg-[#111c2b] text-slate-200 border-b border-[#162231]/50"
                    >
                      + {p.label}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <label className="flex items-center gap-1 px-2 py-0.5 border border-[#1d2d40] bg-[#080c12] hover:border-sky-500 text-slate-300 cursor-pointer">
            <Upload className="w-2.5 h-2.5" />
            Import Layout
            <input type="file" accept=".json" onChange={handleImportLayout} className="hidden" />
          </label>

          <button
            onClick={handleExportLayout}
            className="flex items-center gap-1 px-2 py-0.5 border border-[#1d2d40] bg-[#080c12] hover:border-sky-500 text-slate-300"
          >
            <Download className="w-2.5 h-2.5" />
            Export Layout
          </button>

          <button
            onClick={() => {
              setActivePanels(DEFAULT_ACTIVE_PANELS);
              setWidePanels({});
            }}
            className="flex items-center gap-1 px-2 py-0.5 border border-[#1d2d40] bg-[#080c12] hover:border-amber-500 text-slate-400 hover:text-slate-200"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            Reset Grid
          </button>
        </div>

        <span className="text-slate-500">
          Drag headers to reorder · Click any ticker or treemap tile to drill down
        </span>
      </div>

      {actionError && (
        <div className="bg-red-950/70 border border-red-800/60 px-2.5 py-1 flex items-center justify-between text-[11px] font-mono text-red-200">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="text-red-300 hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {/* Reference-2 :: MARKET SUMMARY Strip */}
      <div className="bg-[#080c12] border border-[#162231]">
        <div className="px-2.5 py-0.5 border-b border-[#162231] bg-[#060a0f] text-[10px] font-mono text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
          <span className="text-amber-500/80">::</span> MARKET LIQUIDITY SUMMARY
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-[#162231] font-mono">
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">Latest Session</div>
            <div className="text-sm font-semibold text-slate-100">{summary.latestDate ?? 'N/A'}</div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">Mkt Liquidity Score</div>
            <div className={`text-sm font-semibold ${scoreColorClass(summary.marketLiquidityScore)}`}>
              {summary.marketLiquidityScore} / 100
            </div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">Active Equities</div>
            <div className="text-sm font-semibold text-emerald-400">{summary.securitiesAnalysed} Tracked</div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">Deteriorating (&ge;50)</div>
            <div className="text-sm font-semibold text-amber-400">{summary.deterioratingCount}</div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">Abnormal Obs</div>
            <div className="text-sm font-semibold text-red-400">{summary.abnormalObservationsCount}</div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">Mkt Vol (20d Ann)</div>
            <div className="text-sm font-semibold text-slate-100">{summary.marketVolatilityPct}%</div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">1–5d Stress Prob</div>
            <div className="text-sm font-semibold text-teal-300">{summary.shortTermStressAvgPct}%</div>
          </div>
          <div className="px-3 py-1.5">
            <div className="text-[9px] text-slate-500 uppercase">6–20d Stress Prob</div>
            <div className="text-sm font-semibold text-sky-300">{summary.mediumTermStressAvgPct}%</div>
          </div>
        </div>
      </div>

      {/* Reference-2 3-Column Tiled Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-1.5">
        {activePanels.map((id) => renderPanel(id))}
      </div>
    </div>
  );
};
