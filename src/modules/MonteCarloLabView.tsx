import { RefreshCw } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface MonteCarloLabViewProps {
  symbol: string;
}

export const MonteCarloLabView: React.FC<MonteCarloLabViewProps> = ({ symbol }) => {
  const [scenarioType, setScenarioType] = useState<'gbm' | 'garch_dynamic' | 'high_vol_stress' | 'adverse_shock'>('garch_dynamic');
  const [horizonDays, setHorizonDays] = useState(20);
  const [nPaths, setNPaths] = useState(300);
  const [customS0, setCustomS0] = useState<number>(1500);
  const [driftAnnual, setDriftAnnual] = useState<number>(0.10);
  const [volAnnual, setVolAnnual] = useState<number>(0.24);
  const [shockMagnitudePct, setShockMagnitudePct] = useState(-8);
  const [seed, setSeed] = useState(42);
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
      const mu = Number(Math.max(-0.4, Math.min(0.6, emp?.muAnnual ?? 0.10)).toFixed(4));
      const sig = Number(Math.max(0.05, Math.min(1.0, latestInd?.realisedVol20 ?? emp?.sigmaAnnual ?? 0.24)).toFixed(4));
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
      seed,
    }).then(setData);
  }, [calibratedReady, symbol, scenarioType, customS0, horizonDays, nPaths, driftAnnual, volAnnual, shockMagnitudePct, seed]);

  if (!data) {
    return <div className="p-4 text-xs font-mono text-slate-400">Calibrating & Running Monte Carlo Engine for {symbol}...</div>;
  }

  // Risk metrics computed strictly from real simulated paths
  const sortedRets = [...(data.simTotalReturnsPct as number[])].sort((a, b) => a - b);
  const var95Idx = Math.max(0, Math.floor(sortedRets.length * 0.05));
  const var95Pct = sortedRets[var95Idx] ?? 0;
  const tailSlice = sortedRets.slice(0, Math.max(1, var95Idx + 1));
  const cvar95Pct = tailSlice.reduce((s, v) => s + v, 0) / tailSlice.length;
  const probDrop5Pct = (sortedRets.filter((r) => r <= -5).length / Math.max(sortedRets.length, 1)) * 100;

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Manual & Calibrated Parameter Strip */}
      <div className="bg-[#080c12] border border-[#162231] p-2.5 space-y-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#162231] pb-1.5">
          <span className="text-slate-300 font-semibold uppercase tracking-wider">
            :: {symbol} MONTE CARLO ENGINE (FULL MANUAL OVERRIDE ENABLED)
          </span>
          <button
            onClick={calibrateAndLoad}
            className="flex items-center gap-1 px-2 py-0.5 border border-[#1d344d] bg-[#0a1420] hover:border-teal-400 text-teal-300 text-[10px]"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            Recalibrate to {symbol}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          <label className="block">
            <span className="text-[10px] text-slate-400">Engine</span>
            <select
              value={scenarioType}
              onChange={(e) => setScenarioType(e.target.value as any)}
              className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100"
            >
              <option value="garch_dynamic">GARCH(1,1) Dynamic</option>
              <option value="gbm">Constant-Vol GBM</option>
              <option value="high_vol_stress">1.75x Vol Stress</option>
              <option value="adverse_shock">Adverse Day-2 Shock</option>
            </select>
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-400">Spot S₀ (INR)</span>
            <input type="number" step="0.5" value={customS0} onChange={(e) => setCustomS0(Math.max(1, Number(e.target.value) || 1))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100" />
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
            <span className="text-[10px] text-slate-400">Seed</span>
            <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 1)} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
          </label>
        </div>
      </div>

      {/* Risk & Percentile Readout Strip */}
      <div className="bg-[#080c12] border border-[#162231] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-[#162231] font-mono">
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">START S₀</div>
          <div className="text-xs font-semibold text-slate-100">₹{data.assumptions.s0.toFixed(2)}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P5 TERMINAL</div>
          <div className="text-xs font-semibold text-red-400">₹{data.percentiles.p5[data.percentiles.p5.length - 1]}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P50 MEDIAN</div>
          <div className="text-xs font-semibold text-teal-300">₹{data.percentiles.p50[data.percentiles.p50.length - 1]}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P95 TERMINAL</div>
          <div className="text-xs font-semibold text-emerald-400">₹{data.percentiles.p95[data.percentiles.p95.length - 1]}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">95% VaR ({horizonDays}D)</div>
          <div className="text-xs font-semibold text-amber-400">{var95Pct.toFixed(2)}%</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">95% CVaR (ES)</div>
          <div className="text-xs font-semibold text-red-400">{cvar95Pct.toFixed(2)}%</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">P(LOSS &ge; 5%)</div>
          <div className="text-xs font-semibold text-sky-300">{probDrop5Pct.toFixed(1)}%</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">IMPLIED LIQ SCORE</div>
          <div className="text-xs font-semibold text-amber-300">
            {data.empiricalVolLiqMapping.impliedConditionalLiquidityScore} / 100
          </div>
        </div>
      </div>

      {/* 4 Tiled Simulation Panes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
        <TerminalPanel title={`Simulated Price Fan & Sample Paths — ${symbol}`} subtitle="P5 / P50 / P95 percentile envelopes">
          <PlotlyChart
            height={265}
            data={[
              ...data.samplePaths.slice(0, 25).map((p: number[]) => ({
                x: data.dayGrid,
                y: p,
                type: 'scatter',
                mode: 'lines',
                showlegend: false,
                line: { width: 0.9, color: 'rgba(100,116,139,0.25)' },
              })),
              { x: data.dayGrid, y: data.percentiles.p95, type: 'scatter', mode: 'lines', name: 'P95', line: { color: '#10b981', width: 1.5, dash: 'dot' } },
              { x: data.dayGrid, y: data.percentiles.p50, type: 'scatter', mode: 'lines', name: 'P50 Median', line: { color: '#2dd4bf', width: 2.2 } },
              { x: data.dayGrid, y: data.percentiles.p5, type: 'scatter', mode: 'lines', name: 'P5 Tail', line: { color: '#ef4444', width: 1.8, dash: 'dash' } },
            ]}
            layout={{ xaxis: { title: 'Trading Sessions Forward' }, yaxis: { title: 'Price (INR)' } }}
          />
        </TerminalPanel>

        <TerminalPanel title={`Horizon Return Distribution (${horizonDays} Sessions)`} subtitle={`95% VaR = ${var95Pct.toFixed(2)}% · 95% CVaR = ${cvar95Pct.toFixed(2)}%`}>
          <PlotlyChart
            height={265}
            data={[
              {
                x: data.simTotalReturnsPct,
                type: 'histogram',
                nbinsx: 40,
                name: 'Sim Return (%)',
                marker: { color: '#38bdf8' },
              },
            ]}
            layout={{ xaxis: { title: 'Total Return (%)' }, yaxis: { title: 'Path Frequency' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="Terminal Annualised Volatility Across Paths" subtitle="Stochastic GARCH variance dispersion at forecast horizon">
          <PlotlyChart
            height={225}
            data={[{ x: data.finalVols, type: 'histogram', nbinsx: 25, marker: { color: '#f59e0b' } }]}
            layout={{ xaxis: { title: 'Terminal Vol (%)' }, yaxis: { title: 'Path Count' } }}
          />
        </TerminalPanel>

        <TerminalPanel
          title={`Empirical Volatility-to-Liquidity Sensitivity — ${symbol}`}
          subtitle={`OLS Slope: ${data.empiricalVolLiqMapping.slope} · R²: ${data.empiricalVolLiqMapping.rSquared}`}
        >
          <PlotlyChart
            height={205}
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
