import React, { useEffect, useState } from 'react';
import { apiGet, formatMoney } from '../api';
import { DataTable } from '../components/DataTable';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface CrossStockViewProps {
  universe: Array<{ symbol: string; companyName: string; isBenchmark: boolean }>;
  onSelectSymbol: (sym: string) => void;
}

export const CrossStockView: React.FC<CrossStockViewProps> = ({ universe, onSelectSymbol }) => {
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>([
    'RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'LT', 'ADANIENT',
  ]);
  const [metric, setMetric] = useState<string>('liquidityScore');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    if (selectedSymbols.length < 2) return;
    setError(null);
    apiGet(`/api/crossstock?symbols=${selectedSymbols.join(',')}&metric=${metric}`)
      .then(setData)
      .catch((err: any) => setError(err?.message ?? 'Failed to load cross-stock comparison'));
  };

  useEffect(() => {
    load();
  }, [selectedSymbols, metric]);

  const toggleSymbol = (sym: string) => {
    setSelectedSymbols((prev) =>
      prev.includes(sym)
        ? prev.length > 2
          ? prev.filter((s) => s !== sym)
          : prev
        : prev.length < 10
        ? [...prev, sym]
        : prev
    );
  };

  if (error) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load cross-stock comparison: {error}</span>
        <button onClick={load} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (!data) {
    return <div className="p-4 text-xs text-slate-400">Loading cross-stock quantitative analysis...</div>;
  }

  return (
    <div className="p-3 space-y-3">
      {/* Selector Bar */}
      <div className="bg-[#101622] border border-[#1e293b] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-300 font-medium">
            Select Comparison Basket (2–10 Global / NSE Equities):
          </span>
          <div className="flex items-center gap-2">
            <span className="text-slate-400">Correlation / Time-Series Metric:</span>
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value)}
              className="bg-[#090d16] border border-[#1e293b] px-2 py-1 font-mono text-slate-200"
            >
              <option value="liquidityScore">Liquidity Condition Score</option>
              <option value="realisedVol20">Realised Volatility (20d %)</option>
              <option value="amihud">Amihud Illiquidity</option>
              <option value="relVolume20">Relative Volume (20d)</option>
              <option value="logReturn">Daily Log Return (%)</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          {universe
            .filter((u) => !u.isBenchmark)
            .map((u) => {
              const active = selectedSymbols.includes(u.symbol);
              return (
                <button
                  key={u.symbol}
                  onClick={() => toggleSymbol(u.symbol)}
                  className={`px-2 py-0.5 text-[11px] font-mono border rounded-sm ${
                    active
                      ? 'bg-teal-500/20 border-teal-500/50 text-teal-300'
                      : 'bg-[#090d16] border-[#1e293b] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {u.symbol}
                </button>
              );
            })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <TerminalPanel title={`Pairwise Correlation Matrix (${metric})`} subtitle="Trailing 120 common trading sessions">
          <PlotlyChart
            height={290}
            data={[
              {
                z: data.corrMatrix,
                x: data.symbols,
                y: data.symbols,
                text: data.corrMatrix.map((row: number[]) => row.map((v) => v.toFixed(2))),
                texttemplate: '%{text}',
                textfont: { size: 9 },
                type: 'heatmap',
                colorscale: [
                  [0, '#b91c1c'],
                  [0.5, '#0f172a'],
                  [1, '#0d9488'],
                ],
                zmin: -1,
                zmax: 1,
              },
            ]}
            layout={{ margin: { l: 82, r: 16, t: 16, b: 64 }, yaxis: { autorange: 'reversed' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="Risk vs Liquidity Scatter Across Full Universe" subtitle="20d Realised Volatility (%) vs Liquidity Score (color = 1–5d Stress Prob)">
          <PlotlyChart
            height={290}
            data={[
              {
                x: data.universeComparison.map((u: any) => u.realisedVol20Pct),
                y: data.universeComparison.map((u: any) => u.liquidityScore),
                text: data.universeComparison.map((u: any) => u.symbol),
                type: 'scatter',
                mode: 'markers+text',
                textposition: 'top center',
                textfont: { size: 9, color: '#cbd5e1' },
                marker: {
                  size: 9,
                  color: data.universeComparison.map((u: any) => (u.shortStressProb ?? 0.2) * 100),
                  colorscale: [
                    [0, '#10b981'],
                    [0.5, '#f59e0b'],
                    [1, '#ef4444'],
                  ],
                  showscale: true,
                  colorbar: { title: '1-5d %', thickness: 10 },
                },
              },
            ]}
            layout={{
              xaxis: { title: '20d Realised Volatility (%)' },
              yaxis: { title: 'Liquidity Condition Score' },
            }}
          />
        </TerminalPanel>

        <TerminalPanel title={`Multi-Stock Time-Series Comparison (${metric})`} subtitle="Trailing 120 sessions across selected basket" className="lg:col-span-2">
          <PlotlyChart
            height={260}
            data={data.symbols.map((sym: string) => ({
              x: (data.seriesBySym[sym] ?? []).map((p: any) => p.date),
              y: (data.seriesBySym[sym] ?? []).map((p: any) => p.value),
              type: 'scatter',
              mode: 'lines',
              name: sym,
              line: { width: 1.6 },
            }))}
            layout={{ yaxis: { title: metric } }}
          />
        </TerminalPanel>
      </div>

      <TerminalPanel title="Universe Cross-Stock Comparison Table" subtitle="Click any stock to open Stock Research Terminal">
        <DataTable
          rows={data.universeComparison}
          pageSize={15}
          exportFilename="cross_stock_comparison.csv"
          onRowClick={(r: any) => onSelectSymbol(r.symbol)}
          initialSortKey="liquidityScore"
          columns={[
            {
              key: 'symbol',
              label: 'Symbol',
              sortValue: (r: any) => r.symbol,
              render: (r: any) => (
                <span>
                  <span className="font-mono font-semibold text-slate-100">{r.symbol}</span>
                  <span className="ml-1.5 text-[10px] text-sky-400">{r.exchange ?? 'NSE'}</span>
                </span>
              ),
            },
            { key: 'close', label: 'Close', align: 'right', sortValue: (r: any) => r.close, render: (r: any) => formatMoney(r.close, r.currency) },
            { key: 'liquidityScore', label: 'Liq Score', align: 'right', sortValue: (r: any) => r.liquidityScore, render: (r: any) => r.liquidityScore.toFixed(1) },
            { key: 'realisedVol20Pct', label: 'RV 20d %', align: 'right', sortValue: (r: any) => r.realisedVol20Pct, render: (r: any) => `${r.realisedVol20Pct}%` },
            { key: 'garchVolPct', label: 'GARCH %', align: 'right', sortValue: (r: any) => r.garchVolPct, render: (r: any) => `${r.garchVolPct}%` },
            {
              key: 'turnoverCr',
              label: 'Turnover',
              align: 'right',
              sortValue: (r: any) => r.turnoverCr,
              render: (r: any) =>
                r.currency === 'USD'
                  ? `$${(r.turnoverCr * 10).toFixed(1)}M`
                  : `₹${r.turnoverCr.toFixed(1)}Cr`,
            },
            { key: 'shortStressProb', label: '1–5d Prob', align: 'right', sortValue: (r: any) => r.shortStressProb ?? 0, render: (r: any) => (r.shortStressProb != null ? `${(r.shortStressProb * 100).toFixed(1)}%` : '—') },
            { key: 'mediumStressProb', label: '6–20d Prob', align: 'right', sortValue: (r: any) => r.mediumStressProb ?? 0, render: (r: any) => (r.mediumStressProb != null ? `${(r.mediumStressProb * 100).toFixed(1)}%` : '—') },
          ]}
        />
      </TerminalPanel>
    </div>
  );
};
