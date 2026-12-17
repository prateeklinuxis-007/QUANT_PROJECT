import { RefreshCw } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost, formatMoney } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface MonteCarloLabViewProps {
  symbol: string;
}

export const MonteCarloLabView: React.FC<MonteCarloLabViewProps> = ({ symbol }) => {
  const [scenarioType, setScenarioType] = useState<'gbm' | 'garch_dynamic' | 'high_vol_stress' | 'adverse_shock' | 'jump_diffusion'>('garch_dynamic');
  const [horizonDays, setHorizonDays] = useState(20);
  const [nPaths, setNPaths] = useState(350);
  const [customS0, setCustomS0] = useState<number>(1500);
  const [driftAnnual, setDriftAnnual] = useState<number>(0.1);
  const [volAnnual, setVolAnnual] = useState<number>(0.24);
  const [shockMagnitudePct, setShockMagnitudePct] = useState(-8);
  const [jumpIntensityLambda, setJumpIntensityLambda] = useState(4.0);
  const [seed, setSeed] = useState(42);
  const [currency, setCurrency] = useState<string>('INR');
  const [calibratedReady, setCalibratedReady] = useState(false);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [fanMode, setFanMode] = useState<'fan_and_paths' | 'envelope' | 'paths'>('fan_and_paths');

  const calibrateAndLoad = () => {
    setCalibratedReady(false);
    setError(null);
    Promise.all([
      apiGet(`/api/stock/${encodeURIComponent(symbol)}`),
      apiGet(`/api/stochastic/empirical/${encodeURIComponent(symbol)}`).catch(() => null),
    ])
      .then(([stk, emp]) => {
        const latestInd = stk?.indicators?.[stk.indicators.length - 1];
        const s0 = Number((latestInd?.close ?? 1000).toFixed(2));
        const mu = Number(Math.max(-0.4, Math.min(0.6, emp?.muAnnual ?? 0.1)).toFixed(4));
        const sig = Number(Math.max(0.05, Math.min(1.0, latestInd?.realisedVol20 ?? emp?.sigmaAnnual ?? 0.24)).toFixed(4));
        setCurrency(stk?.meta?.currency || 'INR');
        setCustomS0(s0);
        setDriftAnnual(mu);
        setVolAnnual(sig);
        setCalibratedReady(true);
      })
      .catch((err) => {
        setError(err?.message ?? `Failed to calibrate Monte Carlo engine for ${symbol}`);
      });
  };

  useEffect(() => {
    calibrateAndLoad();
  }, [symbol]);

  useEffect(() => {
    if (!calibratedReady) return;
    apiPost('/api/montecarlo/run', {
      symbol,
      scenarioType,
      s0: customS0,
      horizonDays,
      nPaths,
      driftAnnual,
      volAnnual,
      shockMagnitudePct,
      jumpIntensityLambda,
      seed,
    })
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err?.message ?? 'Monte Carlo simulation failed.'));
  }, [calibratedReady, symbol, scenarioType, customS0, horizonDays, nPaths, driftAnnual, volAnnual, shockMagnitudePct, jumpIntensityLambda, seed]);

  if (error) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-sm text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={calibrateAndLoad} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-sm text-slate-400">Calibrating Monte Carlo engine for {symbol}...</div>;
  }

  const dm = data.distributionMetrics ?? {};
  const sortedRets = [...(data.simTotalReturnsPct as number[])].sort((a, b) => a - b);
  const var95Idx = Math.max(0, Math.floor(sortedRets.length * 0.05));
  const var95Pct = dm.var95Pct ?? sortedRets[var95Idx] ?? 0;
  const cvar95Pct = dm.cvar95Pct ?? 0;
  const probDrop5Pct = (sortedRets.filter((r) => r <= -5).length / Math.max(sortedRets.length, 1)) * 100;

  const fanTraces: any[] = [];
  if (fanMode !== 'paths') {
    fanTraces.push(
      { x: data.dayGrid, y: data.percentiles.p95, type: 'scatter', mode: 'lines', line: { width: 0 }, showlegend: false, hoverinfo: 'skip' },
      { x: data.dayGrid, y: data.percentiles.p5, type: 'scatter', mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(56,189,248,0.12)', name: 'P5–P95 Band', line: { color: '#ef4444', width: 1.2, dash: 'dot' } },
      { x: data.dayGrid, y: data.percentiles.p75, type: 'scatter', mode: 'lines', line: { width: 0 }, showlegend: false, hoverinfo: 'skip' },
      { x: data.dayGrid, y: data.percentiles.p25, type: 'scatter', mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(20,184,166,0.18)', name: 'P25–P75 IQR', line: { color: '#14b8a6', width: 1, dash: 'dot' } }
    );
  }
  if (fanMode !== 'envelope') {
    const count = fanMode === 'paths' ? 30 : 18;
    data.samplePaths.slice(0, count).forEach((p: number[]) => {
      fanTraces.push({
        x: data.dayGrid,
        y: p,
        type: 'scatter',
        mode: 'lines',
        showlegend: false,
        line: { width: fanMode === 'paths' ? 1.1 : 0.85, color: fanMode === 'paths' ? 'rgba(56,189,248,0.35)' : 'rgba(148,163,184,0.22)' },
      });
    });
  }
  fanTraces.push(
    { x: data.dayGrid, y: data.percentiles.meanPath, type: 'scatter', mode: 'lines', name: 'Sim Mean', line: { color: '#f59e0b', width: 1.8 } },
    { x: data.dayGrid, y: data.percentiles.p50, type: 'scatter', mode: 'lines', name: 'P50 Median', line: { color: '#14b8a6', width: 2.3 } },
    { x: [0, horizonDays], y: [customS0, customS0], type: 'scatter', mode: 'lines', name: 'Spot S₀', line: { color: '#94a3b8', width: 1, dash: 'dash' } }
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
          <span className="text-slate-100 font-semibold text-sm">
            {symbol} Monte Carlo Stress Simulation ({currency})
          </span>
          <button
            onClick={calibrateAndLoad}
            className="flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-teal-500 text-teal-300"
          >
            <RefreshCw className="w-3 h-3" />
            Recalibrate to {symbol}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2.5">
          <label className="block">
            <span className="text-[11px] text-slate-400">Engine</span>
            <select value={scenarioType} onChange={(e) => setScenarioType(e.target.value as any)} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-slate-100">
              <option value="garch_dynamic">GARCH(1,1) Dynamic</option>
              <option value="jump_diffusion">Merton Jump-Diffusion</option>
              <option value="gbm">Constant-Vol GBM</option>
              <option value="high_vol_stress">1.75x Vol Stress</option>
              <option value="adverse_shock">Adverse Day-2 Shock</option>
            </select>
          </label>
          <label className="block"><span className="text-[11px] text-slate-400">Spot S₀ ({currency})</span><input type="number" step="0.5" value={customS0} onChange={(e) => setCustomS0(Math.max(0.01, Number(e.target.value) || 1))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-slate-100" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Drift μ</span><input type="number" step="0.01" value={driftAnnual} onChange={(e) => setDriftAnnual(Number(e.target.value))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-sky-300" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Base Vol σ</span><input type="number" step="0.01" min="0.02" value={volAnnual} onChange={(e) => setVolAnnual(Math.max(0.02, Number(e.target.value)))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-amber-300" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Horizon (Days)</span><input type="number" min={5} max={252} value={horizonDays} onChange={(e) => setHorizonDays(Math.max(5, Math.min(252, Number(e.target.value) || 20)))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Paths (50–1000)</span><input type="number" min={50} max={1000} step={50} value={nPaths} onChange={(e) => setNPaths(Math.max(50, Math.min(1000, Number(e.target.value) || 250)))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Day-2 Shock (%)</span><input type="number" step="0.5" disabled={scenarioType !== 'adverse_shock'} value={shockMagnitudePct} onChange={(e) => setShockMagnitudePct(Number(e.target.value))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-red-400 disabled:opacity-40" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Jump λ (/yr)</span><input type="number" step="0.5" disabled={scenarioType !== 'jump_diffusion'} value={jumpIntensityLambda} onChange={(e) => setJumpIntensityLambda(Math.max(0, Number(e.target.value)))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-amber-300 disabled:opacity-40" /></label>
          <label className="block"><span className="text-[11px] text-slate-400">Seed</span><input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 1)} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
        </div>
      </div>

      {/* Risk Summary Strip */}
      <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-slate-800/70">
        <div className="p-3"><div className="text-[11px] text-slate-400">Start Spot</div><div className="text-xs font-mono tabular-nums font-semibold text-slate-100 mt-0.5">{formatMoney(data.assumptions.s0, currency)}</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">P5 / P95 Terminal</div><div className="text-xs font-mono tabular-nums font-semibold text-sky-300 mt-0.5">{formatMoney(dm.p5Price, currency, 1)} / {formatMoney(dm.p95Price, currency, 1)}</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">P50 Median</div><div className="text-xs font-mono tabular-nums font-semibold text-teal-300 mt-0.5">{formatMoney(dm.medianPrice, currency)}</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">95% VaR / CVaR</div><div className="text-xs font-mono tabular-nums font-semibold text-red-400 mt-0.5">{Number(var95Pct).toFixed(2)}% / {Number(cvar95Pct).toFixed(2)}%</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">99% VaR / CVaR</div><div className="text-xs font-mono tabular-nums font-semibold text-red-500 mt-0.5">{dm.var99Pct ?? '—'}% / {dm.cvar99Pct ?? '—'}%</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">P(Loss &ge; 5%)</div><div className="text-xs font-mono tabular-nums font-semibold text-amber-300 mt-0.5">{probDrop5Pct.toFixed(1)}%</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">P(&gt;S₀) / Skew</div><div className="text-xs font-mono tabular-nums font-semibold text-emerald-400 mt-0.5">{dm.probAboveSpotPct ?? '—'}% / {dm.skewness ?? '—'}</div></div>
        <div className="p-3"><div className="text-[11px] text-slate-400">Implied Liq Score</div><div className="text-xs font-mono tabular-nums font-semibold text-amber-300 mt-0.5">{data.empiricalVolLiqMapping.impliedConditionalLiquidityScore} / 100</div></div>
      </div>

      {/* Quantile Table */}
      <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3.5 overflow-x-auto text-xs font-mono tabular-nums">
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-slate-400 border-b border-slate-800 text-right font-sans">
              <th className="text-left py-1.5">Quantile Table ({currency})</th>
              <th>Min</th><th>P5</th><th>P10</th><th>P25</th><th>P50</th><th>P75</th><th>P90</th><th>P95</th><th>Max</th><th>Std Dev</th><th>P(&ge;+10%)</th><th>P(&le;-10%)</th><th>Ex.Kurt</th>
            </tr>
          </thead>
          <tbody>
            <tr className="text-right text-slate-200">
              <td className="text-left py-1.5 text-teal-300 font-sans">Horizon {horizonDays}d ({nPaths} paths)</td>
              <td className="text-red-400">{formatMoney(dm.minPrice, currency)}</td>
              <td className="text-red-300">{formatMoney(dm.p5Price, currency)}</td>
              <td>{formatMoney(dm.p10Price, currency)}</td>
              <td>{formatMoney(dm.p25Price, currency)}</td>
              <td className="text-teal-300 font-bold">{formatMoney(dm.medianPrice, currency)}</td>
              <td>{formatMoney(dm.p75Price, currency)}</td>
              <td>{formatMoney(dm.p90Price, currency)}</td>
              <td className="text-emerald-300">{formatMoney(dm.p95Price, currency)}</td>
              <td className="text-emerald-400">{formatMoney(dm.maxPrice, currency)}</td>
              <td>{formatMoney(dm.stdPrice, currency)}</td>
              <td className="text-emerald-400">{dm.probGain10Pct}%</td>
              <td className="text-red-400">{dm.probLoss10Pct}%</td>
              <td className="text-amber-300">{dm.excessKurtosis}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TerminalPanel
          title={`Simulated Price Fan — ${symbol}`}
          subtitle="P5–P95 outer band and P25–P75 interquartile confidence region"
          rightControls={
            <div className="flex items-center rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              {[
                { id: 'fan_and_paths', label: 'Fan + Paths' },
                { id: 'envelope', label: 'Envelope' },
                { id: 'paths', label: 'Paths' },
              ].map((m) => (
                <button key={m.id} onClick={() => setFanMode(m.id as any)} className={`px-2 py-0.5 rounded ${fanMode === m.id ? 'bg-slate-800 text-teal-300' : 'text-slate-400'}`}>
                  {m.label}
                </button>
              ))}
            </div>
          }
        >
          <PlotlyChart height={275} data={fanTraces} layout={{ xaxis: { title: 'Trading Sessions Forward' }, yaxis: { title: `Price (${currency})` } }} />
        </TerminalPanel>

        <TerminalPanel title={`Horizon Return Distribution (${horizonDays} Sessions)`} subtitle={`95% VaR = ${Number(var95Pct).toFixed(2)}% · 99% VaR = ${dm.var99Pct ?? '—'}%`}>
          <PlotlyChart
            height={275}
            data={[{ x: data.simTotalReturnsPct, type: 'histogram', nbinsx: 42, name: 'Sim Return (%)', marker: { color: '#38bdf8' } }]}
            layout={{
              xaxis: { title: 'Total Return (%)' },
              yaxis: { title: 'Path Frequency' },
              shapes: [
                { type: 'line', x0: var95Pct, x1: var95Pct, y0: 0, y1: 1, yref: 'paper', line: { color: '#ef4444', width: 1.8, dash: 'dash' } },
                { type: 'line', x0: 0, x1: 0, y0: 0, y1: 1, yref: 'paper', line: { color: '#94a3b8', width: 1, dash: 'dot' } },
              ],
            }}
          />
        </TerminalPanel>

        <TerminalPanel title="Terminal Volatility Across Paths" subtitle="Simulated variance dispersion at horizon">
          <PlotlyChart height={230} data={[{ x: data.finalVols, type: 'histogram', nbinsx: 25, marker: { color: '#f59e0b' } }]} layout={{ xaxis: { title: 'Terminal Vol (%)' }, yaxis: { title: 'Path Count' } }} />
        </TerminalPanel>

        <TerminalPanel title={`Volatility-to-Liquidity Sensitivity — ${symbol}`} subtitle={`OLS Slope: ${data.empiricalVolLiqMapping.slope} · R²: ${data.empiricalVolLiqMapping.rSquared}`}>
          <PlotlyChart
            height={210}
            data={[
              {
                x: data.empiricalVolLiqMapping.pairs.map((p: any) => p.volPct),
                y: data.empiricalVolLiqMapping.pairs.map((p: any) => p.liquidityScore),
                text: data.empiricalVolLiqMapping.pairs.map((p: any) => p.date),
                type: 'scatter',
                mode: 'markers',
                marker: { color: '#14b8a6', size: 5, opacity: 0.75 },
              },
            ]}
            layout={{ xaxis: { title: '20d Realised Vol (%)' }, yaxis: { title: 'Liquidity Score' } }}
          />
          <p className="text-[11px] text-amber-300/90 mt-1.5">{data.empiricalVolLiqMapping.disclaimer}</p>
        </TerminalPanel>
      </div>
    </div>
  );
};
