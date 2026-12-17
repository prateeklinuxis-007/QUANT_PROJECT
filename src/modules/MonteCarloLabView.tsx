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

  const calibrateAndLoad = () => {
    setCalibratedReady(false);
    Promise.all([
      apiGet(`/api/stock/${encodeURIComponent(symbol)}`).catch(() => null),
      apiGet(`/api/stochastic/empirical/${encodeURIComponent(symbol)}`).catch(() => null),
    ]).then(([stk, emp]) => {
      const latestInd = stk?.indicators?.[stk.indicators.length - 1];
      const s0 = Number((latestInd?.close ?? 1000).toFixed(2));
      const mu = Number(Math.max(-0.4, Math.min(0.6, emp?.muAnnual ?? 0.1)).toFixed(4));
      const sig = Number(Math.max(0.05, Math.min(1.0, latestInd?.realisedVol20 ?? emp?.sigmaAnnual ?? 0.24)).toFixed(4));
      setCurrency(stk?.meta?.currency || 'INR');
      setCustomS0(s0);
      setDriftAnnual(mu);
      setVolAnnual(sig);
      setCalibratedReady(true);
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
    }).then(setData);
  }, [calibratedReady, symbol, scenarioType, customS0, horizonDays, nPaths, driftAnnual, volAnnual, shockMagnitudePct, jumpIntensityLambda, seed]);

  if (!data) {
    return <div className="p-4 text-xs font-mono text-slate-400">Calibrating & Running Monte Carlo Engine for {symbol}...</div>;
  }

  const dm = data.distributionMetrics ?? {};
  const sortedRets = [...(data.simTotalReturnsPct as number[])].sort((a, b) => a - b);
  const var95Idx = Math.max(0, Math.floor(sortedRets.length * 0.05));
  const var95Pct = dm.var95Pct ?? sortedRets[var95Idx] ?? 0;
  const cvar95Pct = dm.cvar95Pct ?? 0;
  const probDrop5Pct = (sortedRets.filter((r) => r <= -5).length / Math.max(sortedRets.length, 1)) * 100;

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Parameter Controls */}
      <div className="bg-[#080c12] border border-[#162231] p-2.5 space-y-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#162231] pb-1.5">
          <span className="text-slate-300 font-semibold uppercase tracking-wider">
            :: {symbol} MONTE CARLO ENGINE ({currency} · FULL PARAMETER CONTROL)
          </span>
          <button
            onClick={calibrateAndLoad}
            className="flex items-center gap-1 px-2 py-0.5 border border-[#1d344d] bg-[#0a1420] hover:border-teal-400 text-teal-300 text-[10px]"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            Recalibrate to {symbol}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2">
          <label className="block">
            <span className="text-[10px] text-slate-400">Engine</span>
            <select
              value={scenarioType}
              onChange={(e) => setScenarioType(e.target.value as any)}
              className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100"
            >
              <option value="garch_dynamic">GARCH(1,1) Dynamic</option>
              <option value="jump_diffusion">Merton Jump-Diffusion</option>
              <option value="gbm">Constant-Vol GBM</option>
              <option value="high_vol_stress">1.75x Vol Stress</option>
              <option value="adverse_shock">Adverse Day-2 Shock</option>
            </select>
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Spot S₀ ({currency})</span>
            <input type="number" step="0.5" value={customS0} onChange={(e) => setCustomS0(Math.max(0.01, Number(e.target.value) || 1))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Drift &mu; (dec)</span>
            <input type="number" step="0.01" value={driftAnnual} onChange={(e) => setDriftAnnual(Number(e.target.value))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-sky-300" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Base Vol &sigma; (dec)</span>
            <input type="number" step="0.01" min="0.02" value={volAnnual} onChange={(e) => setVolAnnual(Math.max(0.02, Number(e.target.value)))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-amber-300" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Horizon (Days)</span>
            <input type="number" min={5} max={252} value={horizonDays} onChange={(e) => setHorizonDays(Math.max(5, Math.min(252, Number(e.target.value) || 20)))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Paths (50–1000)</span>
            <input type="number" min={50} max={1000} step={50} value={nPaths} onChange={(e) => setNPaths(Math.max(50, Math.min(1000, Number(e.target.value) || 250)))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Day-2 Shock (%)</span>
            <input type="number" step="0.5" disabled={scenarioType !== 'adverse_shock'} value={shockMagnitudePct} onChange={(e) => setShockMagnitudePct(Number(e.target.value))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-red-400 disabled:opacity-40" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Jump &lambda; (/yr)</span>
            <input type="number" step="0.5" disabled={scenarioType !== 'jump_diffusion'} value={jumpIntensityLambda} onChange={(e) => setJumpIntensityLambda(Math.max(0, Number(e.target.value)))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-amber-300 disabled:opacity-40" />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Seed</span>
            <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 1)} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
          </label>
        </div>
      </div>

      {/* High-Precision Risk Readout Strip */}
      <div className="bg-[#080c12] border border-[#162231] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-[#162231] font-mono">
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">START S₀</div>
          <div className="text-xs font-semibold text-slate-100">{formatMoney(data.assumptions.s0, currency)}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P5 / P95 TERMINAL</div>
          <div className="text-xs font-semibold text-sky-300">
            {formatMoney(dm.p5Price, currency, 1)} / {formatMoney(dm.p95Price, currency, 1)}
          </div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P50 MEDIAN / MEAN</div>
          <div className="text-xs font-semibold text-teal-300">
            {formatMoney(dm.medianPrice, currency)}
          </div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">95% VaR / CVaR</div>
          <div className="text-xs font-semibold text-red-400">
            {Number(var95Pct).toFixed(2)}% / {Number(cvar95Pct).toFixed(2)}%
          </div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">99% VaR / CVaR</div>
          <div className="text-xs font-semibold text-red-500">
            {dm.var99Pct ?? '—'}% / {dm.cvar99Pct ?? '—'}%
          </div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P(LOSS &ge; 5%)</div>
          <div className="text-xs font-semibold text-amber-300">{probDrop5Pct.toFixed(1)}%</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P(&gt;S₀) / SKEW</div>
          <div className="text-xs font-semibold text-emerald-400">
            {dm.probAboveSpotPct ?? '—'}% / {dm.skewness ?? '—'}
          </div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">IMPLIED LIQ SCORE</div>
          <div className="text-xs font-semibold text-amber-300">
            {data.empiricalVolLiqMapping.impliedConditionalLiquidityScore} / 100
          </div>
        </div>
      </div>

      {/* Percentile Matrix Row */}
      <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5 overflow-x-auto font-mono text-[10px]">
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-slate-500 border-b border-[#162231] text-right">
              <th className="text-left py-1">Quantile Table ({currency})</th>
              <th>Min</th>
              <th>P5</th>
              <th>P10</th>
              <th>P25</th>
              <th>P50</th>
              <th>P75</th>
              <th>P90</th>
              <th>P95</th>
              <th>Max</th>
              <th>Std Dev</th>
              <th>P(&ge;+10%)</th>
              <th>P(&le;-10%)</th>
              <th>Ex.Kurt</th>
            </tr>
          </thead>
          <tbody>
            <tr className="text-right text-slate-200">
              <td className="text-left py-1 text-teal-300">Horizon {horizonDays}d ({nPaths} paths)</td>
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

      {/* 4 Tiled Simulation Panes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
        <TerminalPanel title={`Simulated Price Fan & Shaded Bands — ${symbol}`} subtitle="Shaded P5–P95 outer & P25–P75 IQR confidence bands">
          <PlotlyChart
            height={270}
            data={[
              { x: data.dayGrid, y: data.percentiles.p95, type: 'scatter', mode: 'lines', line: { width: 0 }, showlegend: false, hoverinfo: 'skip' },
              { x: data.dayGrid, y: data.percentiles.p5, type: 'scatter', mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(56,189,248,0.12)', name: 'P5–P95 Band', line: { color: '#ef4444', width: 1.2, dash: 'dot' } },
              { x: data.dayGrid, y: data.percentiles.p75, type: 'scatter', mode: 'lines', line: { width: 0 }, showlegend: false, hoverinfo: 'skip' },
              { x: data.dayGrid, y: data.percentiles.p25, type: 'scatter', mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(45,212,191,0.18)', name: 'P25–P75 IQR', line: { color: '#2dd4bf', width: 1, dash: 'dot' } },
              ...data.samplePaths.slice(0, 18).map((p: number[]) => ({
                x: data.dayGrid,
                y: p,
                type: 'scatter',
                mode: 'lines',
                showlegend: false,
                line: { width: 0.85, color: 'rgba(148,163,184,0.22)' },
              })),
              { x: data.dayGrid, y: data.percentiles.meanPath, type: 'scatter', mode: 'lines', name: 'Sim Mean', line: { color: '#f59e0b', width: 1.8 } },
              { x: data.dayGrid, y: data.percentiles.p50, type: 'scatter', mode: 'lines', name: 'P50 Median', line: { color: '#2dd4bf', width: 2.3 } },
              { x: [0, horizonDays], y: [customS0, customS0], type: 'scatter', mode: 'lines', name: 'Spot S₀', line: { color: '#94a3b8', width: 1, dash: 'dash' } },
            ]}
            layout={{ xaxis: { title: 'Trading Sessions Forward' }, yaxis: { title: `Price (${currency})` } }}
          />
        </TerminalPanel>

        <TerminalPanel title={`Horizon Return Distribution (${horizonDays} Sessions)`} subtitle={`95% VaR = ${Number(var95Pct).toFixed(2)}% · 99% VaR = ${dm.var99Pct ?? '—'}%`}>
          <PlotlyChart
            height={270}
            data={[
              {
                x: data.simTotalReturnsPct,
                type: 'histogram',
                nbinsx: 42,
                name: 'Sim Return (%)',
                marker: { color: '#38bdf8' },
              },
            ]}
            layout={{
              xaxis: { title: 'Total Return (%)' },
              yaxis: { title: 'Path Frequency' },
              shapes: [
                {
                  type: 'line',
                  x0: var95Pct,
                  x1: var95Pct,
                  y0: 0,
                  y1: 1,
                  yref: 'paper',
                  line: { color: '#ef4444', width: 1.8, dash: 'dash' },
                },
                {
                  type: 'line',
                  x0: 0,
                  x1: 0,
                  y0: 0,
                  y1: 1,
                  yref: 'paper',
                  line: { color: '#94a3b8', width: 1, dash: 'dot' },
                },
              ],
            }}
          />
        </TerminalPanel>

        <TerminalPanel title="Terminal Annualised Volatility Across Paths" subtitle="Stochastic variance dispersion at forecast horizon">
          <PlotlyChart
            height={220}
            data={[{ x: data.finalVols, type: 'histogram', nbinsx: 25, marker: { color: '#f59e0b' } }]}
            layout={{ xaxis: { title: 'Terminal Vol (%)' }, yaxis: { title: 'Path Count' } }}
          />
        </TerminalPanel>

        <TerminalPanel
          title={`Empirical Volatility-to-Liquidity Sensitivity — ${symbol}`}
          subtitle={`OLS Slope: ${data.empiricalVolLiqMapping.slope} · R²: ${data.empiricalVolLiqMapping.rSquared}`}
        >
          <PlotlyChart
            height={200}
            data={[
              {
                x: data.empiricalVolLiqMapping.pairs.map((p: any) => p.volPct),
                y: data.empiricalVolLiqMapping.pairs.map((p: any) => p.liquidityScore),
                text: data.empiricalVolLiqMapping.pairs.map((p: any) => p.date),
                type: 'scatter',
                mode: 'markers',
                marker: { color: '#2dd4bf', size: 5, opacity: 0.75 },
              },
            ]}
            layout={{
              xaxis: { title: 'Historical 20d Realised Vol (%)' },
              yaxis: { title: 'Observed Liquidity Score' },
            }}
          />
          <p className="text-[10px] font-mono text-amber-300/90 mt-1">
            {data.empiricalVolLiqMapping.disclaimer}
          </p>
        </TerminalPanel>
      </div>
    </div>
  );
};
