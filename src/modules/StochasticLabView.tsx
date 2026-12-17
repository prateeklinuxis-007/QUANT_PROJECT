import { RefreshCw, Sparkles } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost, currencySymbol, formatMoney } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface StochasticLabViewProps {
  symbol: string;
  universe?: Array<{ symbol: string; companyName: string; currency?: string; isBenchmark: boolean }>;
  onSelectSymbol?: (sym: string) => void;
}

const MetricCard: React.FC<{ label: string; value: string; accent?: string }> = ({
  label,
  value,
  accent = 'text-slate-100',
}) => (
  <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 px-3 py-2">
    <div className="text-[11px] text-slate-400">{label}</div>
    <div className={`text-xs font-mono tabular-nums font-semibold mt-0.5 ${accent}`}>{value}</div>
  </div>
);

const DistributionMetricsStrip: React.FC<{ metrics: any; currency: string; title?: string }> = ({
  metrics,
  currency,
  title = 'Terminal Distribution Summary',
}) => {
  if (!metrics) return null;
  return (
    <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between border-b border-slate-800 pb-2 text-xs">
        <span className="text-teal-300 font-semibold">{title}</span>
        <span className="text-slate-400 font-mono tabular-nums">
          N = {metrics.nPaths} paths · Spot S₀ = {formatMoney(metrics.s0, currency)}
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        <MetricCard label="Mean Terminal" value={formatMoney(metrics.meanPrice, currency)} accent="text-amber-300" />
        <MetricCard label="Median (P50)" value={formatMoney(metrics.medianPrice, currency)} accent="text-teal-300" />
        <MetricCard label="Std Dev (S_T)" value={formatMoney(metrics.stdPrice, currency)} />
        <MetricCard label="P5 / P95 Bounds" value={`${formatMoney(metrics.p5Price, currency, 1)} / ${formatMoney(metrics.p95Price, currency, 1)}`} accent="text-sky-300" />
        <MetricCard label="95% VaR / CVaR" value={`${metrics.var95Pct}% / ${metrics.cvar95Pct}%`} accent="text-red-400" />
        <MetricCard label="99% VaR / CVaR" value={`${metrics.var99Pct}% / ${metrics.cvar99Pct}%`} accent="text-red-500" />
        <MetricCard label="P(S_T > S₀)" value={`${metrics.probAboveSpotPct}%`} accent="text-emerald-400" />
        <MetricCard label="Skew / Kurt" value={`${metrics.skewness} / ${metrics.excessKurtosis}`} accent="text-amber-300" />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse font-mono tabular-nums">
          <thead>
            <tr className="text-slate-400 border-b border-slate-800 text-right font-sans">
              <th className="text-left py-1.5">Quantile</th>
              <th>Min</th>
              <th>P5</th>
              <th>P10</th>
              <th>P25</th>
              <th>P50</th>
              <th>P75</th>
              <th>P90</th>
              <th>P95</th>
              <th>Max</th>
              <th>P(&ge;+10%)</th>
              <th>P(&le;-10%)</th>
            </tr>
          </thead>
          <tbody>
            <tr className="text-right text-slate-200">
              <td className="text-left py-1.5 text-slate-400 font-sans">Terminal ({currency})</td>
              <td className="text-red-400">{formatMoney(metrics.minPrice, currency)}</td>
              <td className="text-red-300">{formatMoney(metrics.p5Price, currency)}</td>
              <td>{formatMoney(metrics.p10Price, currency)}</td>
              <td>{formatMoney(metrics.p25Price, currency)}</td>
              <td className="text-teal-300 font-bold">{formatMoney(metrics.medianPrice, currency)}</td>
              <td>{formatMoney(metrics.p75Price, currency)}</td>
              <td>{formatMoney(metrics.p90Price, currency)}</td>
              <td className="text-emerald-300">{formatMoney(metrics.p95Price, currency)}</td>
              <td className="text-emerald-400">{formatMoney(metrics.maxPrice, currency)}</td>
              <td className="text-emerald-400">{metrics.probGain10Pct}%</td>
              <td className="text-red-400">{metrics.probLoss10Pct}%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const StochasticLabView: React.FC<StochasticLabViewProps> = ({
  symbol,
  universe = [],
  onSelectSymbol,
}) => {
  const [tab, setTab] = useState<'gbm' | 'jump' | 'heston' | 'ito' | 'empirical' | 'sde' | 'bm'>('gbm');
  const [fanMode, setFanMode] = useState<'fan_and_paths' | 'envelope' | 'paths'>('fan_and_paths');
  const [distMode, setDistMode] = useState<'histogram' | 'cdf'>('histogram');
  const [error, setError] = useState<string | null>(null);
  const [calibratedFor, setCalibratedFor] = useState<string | null>(null);

  const [stockSnap, setStockSnap] = useState<any>(null);
  const [empData, setEmpData] = useState<any>(null);
  const [ouCal, setOuCal] = useState<any>(null);

  const [bmParams, setBmParams] = useState({ nPaths: 30, nSteps: 120, horizonYears: 1, seed: 42 });
  const [bmData, setBmData] = useState<any>(null);

  const [sdePreset, setSdePreset] = useState<'liquidity_ou' | 'vol_ou' | 'price_gbm' | 'custom'>('liquidity_ou');
  const [sdeParams, setSdeParams] = useState({
    sdeType: 'ornstein_uhlenbeck' as 'arithmetic' | 'ornstein_uhlenbeck' | 'cir' | 'gbm',
    x0: 35,
    driftParam: 4.5,
    diffusionParam: 14.0,
    meanReversionLevel: 35,
    nPaths: 80,
    nSteps: 126,
    horizonYears: 0.5,
    seed: 101,
  });
  const [sdeData, setSdeData] = useState<any>(null);

  const [gbmParams, setGbmParams] = useState({
    s0: 1500,
    mu: 0.12,
    sigma: 0.24,
    horizonDays: 126,
    nPaths: 300,
    seed: 77,
  });
  const [gbmData, setGbmData] = useState<any>(null);

  const [jumpParams, setJumpParams] = useState({
    s0: 1500,
    mu: 0.12,
    sigma: 0.20,
    jumpIntensityLambda: 4.5,
    jumpMeanLog: -0.035,
    jumpStdLog: 0.055,
    horizonDays: 126,
    nPaths: 300,
    seed: 88,
  });
  const [jumpData, setJumpData] = useState<any>(null);

  const [hestonParams, setHestonParams] = useState({
    s0: 1500,
    mu: 0.12,
    v0: 0.06,
    theta: 0.055,
    kappa: 3.5,
    xi: 0.35,
    rho: -0.6,
    horizonDays: 126,
    nPaths: 250,
    seed: 99,
  });
  const [hestonData, setHestonData] = useState<any>(null);

  const currency = stockSnap?.meta?.currency || universe.find((u) => u.symbol === symbol)?.currency || 'INR';
  const cSym = currencySymbol(currency);

  const calibrateToSymbol = (stk: any, emp: any, ou: any) => {
    const latestInd = stk?.indicators?.[stk.indicators.length - 1];
    const latestClose = latestInd?.close ?? 1000;
    const empMu = emp?.muAnnual ?? 0.1;
    const empSig = Math.max(0.05, Math.min(1.0, emp?.sigmaAnnual ?? latestInd?.realisedVol20 ?? 0.24));
    const s0Fixed = Number(latestClose.toFixed(2));
    const muFixed = Number(Math.max(-0.5, Math.min(0.8, empMu)).toFixed(4));
    const sigFixed = Number(empSig.toFixed(4));

    setGbmParams((prev) => ({ ...prev, s0: s0Fixed, mu: muFixed, sigma: sigFixed }));
    setJumpParams((prev) => ({ ...prev, s0: s0Fixed, mu: muFixed, sigma: Number((sigFixed * 0.85).toFixed(4)) }));
    setHestonParams((prev) => ({
      ...prev,
      s0: s0Fixed,
      mu: muFixed,
      v0: Number((sigFixed * sigFixed).toFixed(4)),
      theta: Number((sigFixed * sigFixed).toFixed(4)),
    }));

    const curLiq = latestInd?.liquidityScore ?? 32;
    setSdePreset('liquidity_ou');
    setSdeParams((prev) => ({
      ...prev,
      sdeType: 'ornstein_uhlenbeck',
      x0: Number((ou?.latestValue ?? curLiq).toFixed(2)),
      meanReversionLevel: Number((ou?.theta ?? 32).toFixed(2)),
      driftParam: Number((ou?.kappa ?? 4.5).toFixed(3)),
      diffusionParam: Number((ou?.sigma ?? 14.0).toFixed(3)),
    }));
  };

  useEffect(() => {
    let active = true;
    setError(null);
    setCalibratedFor(null);
    Promise.all([
      apiGet(`/api/stock/${encodeURIComponent(symbol)}`),
      apiGet(`/api/stochastic/empirical/${encodeURIComponent(symbol)}`).catch(() => null),
      apiGet(`/api/stochastic/ou-calibrate/${encodeURIComponent(symbol)}?series=liquidityScore`).catch(() => null),
    ])
      .then(([stk, emp, ou]) => {
        if (!active) return;
        setStockSnap(stk);
        setEmpData(emp);
        setOuCal(ou);
        calibrateToSymbol(stk, emp, ou);
        setCalibratedFor(symbol);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message ?? `Failed to calibrate stochastic engine for ${symbol}`);
        setCalibratedFor(symbol);
      });
    return () => {
      active = false;
    };
  }, [symbol]);

  useEffect(() => {
    if (calibratedFor !== symbol) return;
    if (tab === 'gbm' || tab === 'ito') {
      apiPost('/api/stochastic/gbm', gbmParams)
        .then(setGbmData)
        .catch((err) => setError(err?.message ?? 'GBM simulation failed.'));
    }
  }, [calibratedFor, symbol, tab, gbmParams]);

  useEffect(() => {
    if (calibratedFor !== symbol) return;
    if (tab === 'bm') {
      apiPost('/api/stochastic/brownian', bmParams)
        .then(setBmData)
        .catch((err) => setError(err?.message ?? 'Brownian motion simulation failed.'));
    }
  }, [calibratedFor, symbol, tab, bmParams]);

  useEffect(() => {
    if (calibratedFor !== symbol) return;
    if (tab === 'sde') {
      apiPost('/api/stochastic/sde', sdeParams)
        .then(setSdeData)
        .catch((err) => setError(err?.message ?? 'SDE simulation failed.'));
    }
  }, [calibratedFor, symbol, tab, sdeParams]);

  useEffect(() => {
    if (calibratedFor !== symbol) return;
    if (tab === 'jump') {
      apiPost('/api/stochastic/jump-diffusion', jumpParams)
        .then(setJumpData)
        .catch((err) => setError(err?.message ?? 'Jump-diffusion simulation failed.'));
    }
  }, [calibratedFor, symbol, tab, jumpParams]);

  useEffect(() => {
    if (calibratedFor !== symbol) return;
    if (tab === 'heston') {
      apiPost('/api/stochastic/heston', hestonParams)
        .then(setHestonData)
        .catch((err) => setError(err?.message ?? 'Heston simulation failed.'));
    }
  }, [calibratedFor, symbol, tab, hestonParams]);

  const applySdePreset = async (preset: 'liquidity_ou' | 'vol_ou' | 'price_gbm') => {
    setSdePreset(preset);
    const latestInd = stockSnap?.indicators?.[stockSnap.indicators.length - 1];
    if (preset === 'liquidity_ou') {
      const cal = await apiGet(`/api/stochastic/ou-calibrate/${encodeURIComponent(symbol)}?series=liquidityScore`).catch(() => null);
      if (cal) setOuCal(cal);
      setSdeParams((p) => ({
        ...p,
        sdeType: 'ornstein_uhlenbeck',
        x0: Number((cal?.latestValue ?? latestInd?.liquidityScore ?? 32).toFixed(2)),
        meanReversionLevel: Number((cal?.theta ?? 32).toFixed(2)),
        driftParam: Number((cal?.kappa ?? 4.5).toFixed(3)),
        diffusionParam: Number((cal?.sigma ?? 14.0).toFixed(3)),
        horizonYears: 0.5,
      }));
    } else if (preset === 'vol_ou') {
      const cal = await apiGet(`/api/stochastic/ou-calibrate/${encodeURIComponent(symbol)}?series=realisedVol20`).catch(() => null);
      if (cal) setOuCal(cal);
      setSdeParams((p) => ({
        ...p,
        sdeType: 'cir',
        x0: Number((cal?.latestValue ?? ((latestInd?.realisedVol20 ?? 0.24) * 100)).toFixed(2)),
        meanReversionLevel: Number((cal?.theta ?? 24).toFixed(2)),
        driftParam: Number((cal?.kappa ?? 4.0).toFixed(3)),
        diffusionParam: Number((cal?.sigma ?? 8.0).toFixed(3)),
        horizonYears: 0.5,
      }));
    } else {
      setSdeParams((p) => ({
        ...p,
        sdeType: 'gbm',
        x0: Number((latestInd?.close ?? 1000).toFixed(2)),
        driftParam: Number((empData?.muAnnual ?? 0.12).toFixed(4)),
        diffusionParam: Number((empData?.sigmaAnnual ?? 0.25).toFixed(4)),
        meanReversionLevel: Number((latestInd?.close ?? 1000).toFixed(2)),
        horizonYears: 0.5,
      }));
    }
  };

  const latestClose = stockSnap?.indicators?.[stockSnap.indicators.length - 1]?.close;
  const garchVolLatest = stockSnap?.garchSummary?.latestCondVol;

  const buildFanTraces = (dayGrid: number[], envelopes: any, paths: number[][], s0: number, var95Price?: number) => {
    const traces: any[] = [];
    if (fanMode !== 'paths') {
      traces.push(
        {
          x: dayGrid,
          y: envelopes.p95,
          type: 'scatter',
          mode: 'lines',
          line: { width: 0 },
          showlegend: false,
          hoverinfo: 'skip',
        },
        {
          x: dayGrid,
          y: envelopes.p5,
          type: 'scatter',
          mode: 'lines',
          fill: 'tonexty',
          fillcolor: 'rgba(56, 189, 248, 0.12)',
          name: 'P5–P95 Band',
          line: { width: 1, color: 'rgba(239,68,68,0.45)', dash: 'dot' },
        },
        {
          x: dayGrid,
          y: envelopes.p75,
          type: 'scatter',
          mode: 'lines',
          line: { width: 0 },
          showlegend: false,
          hoverinfo: 'skip',
        },
        {
          x: dayGrid,
          y: envelopes.p25,
          type: 'scatter',
          mode: 'lines',
          fill: 'tonexty',
          fillcolor: 'rgba(20, 184, 166, 0.18)',
          name: 'P25–P75 IQR',
          line: { width: 1, color: 'rgba(20,184,166,0.45)', dash: 'dot' },
        }
      );
    }

    if (fanMode !== 'envelope') {
      const sampleCount = fanMode === 'paths' ? 28 : 15;
      paths.slice(0, sampleCount).forEach((p: number[]) => {
        traces.push({
          x: dayGrid,
          y: p,
          type: 'scatter',
          mode: 'lines',
          showlegend: false,
          line: { width: fanMode === 'paths' ? 1.1 : 0.85, color: fanMode === 'paths' ? 'rgba(56,189,248,0.35)' : 'rgba(148,163,184,0.22)' },
        });
      });
    }

    traces.push(
      { x: dayGrid, y: envelopes.meanPath, type: 'scatter', mode: 'lines', name: 'Sim Mean', line: { color: '#f59e0b', width: 2 } },
      { x: dayGrid, y: envelopes.p50, type: 'scatter', mode: 'lines', name: 'P50 Median', line: { color: '#14b8a6', width: 2.2 } },
      {
        x: [dayGrid[0], dayGrid[dayGrid.length - 1]],
        y: [s0, s0],
        type: 'scatter',
        mode: 'lines',
        name: `Spot S₀ (${formatMoney(s0, currency)})`,
        line: { color: '#94a3b8', width: 1, dash: 'dash' },
      }
    );
    if (var95Price != null) {
      traces.push({
        x: [dayGrid[0], dayGrid[dayGrid.length - 1]],
        y: [var95Price, var95Price],
        type: 'scatter',
        mode: 'lines',
        name: `95% VaR (${formatMoney(var95Price, currency)})`,
        line: { color: '#ef4444', width: 1.2, dash: 'dashdot' },
      });
    }
    return traces;
  };

  const buildTerminalDistTraces = (values: number[], label: string, color: string) => {
    if (distMode === 'cdf') {
      const sorted = [...values].sort((a, b) => a - b);
      return [
        {
          x: sorted,
          y: sorted.map((_, idx) => ((idx + 1) / sorted.length) * 100),
          type: 'scatter',
          mode: 'lines',
          name: 'Empirical CDF (%)',
          line: { color, width: 2 },
        },
      ];
    }
    return [{ x: values, type: 'histogram', nbinsx: 42, name: label, marker: { color } }];
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-red-300 hover:text-white">Dismiss</button>
        </div>
      )}

      {/* Sub-navigation + Calibration Header */}
      <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'gbm', label: `GBM (${symbol})` },
            { id: 'jump', label: 'Merton Jump-Diffusion' },
            { id: 'heston', label: 'Heston Stochastic Vol' },
            { id: 'ito', label: 'Itô & Quad Variation' },
            { id: 'empirical', label: `Empirical vs GBM` },
            { id: 'sde', label: 'OU & General SDE' },
            { id: 'bm', label: 'Brownian W_t' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                tab === t.id
                  ? 'bg-teal-600/20 text-teal-300 border-teal-500/40 font-medium'
                  : 'text-slate-400 hover:text-slate-200 border-slate-800 bg-slate-950/50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {universe.length > 0 && onSelectSymbol && (
            <select
              value={symbol}
              onChange={(e) => onSelectSymbol(e.target.value)}
              className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1 text-teal-300 font-medium"
            >
              {universe
                .filter((u) => !u.isBenchmark)
                .map((u) => (
                  <option key={u.symbol} value={u.symbol}>
                    {u.symbol} ({u.currency ?? 'INR'})
                  </option>
                ))}
            </select>
          )}
          <span className="text-slate-400 font-mono tabular-nums">
            Spot: <strong className="text-slate-100">{formatMoney(latestClose, currency)}</strong> · Emp μ:{' '}
            <strong className="text-sky-300">{empData ? `${(empData.muAnnual * 100).toFixed(2)}%` : '—'}</strong> · Emp σ:{' '}
            <strong className="text-amber-300">{empData ? `${(empData.sigmaAnnual * 100).toFixed(2)}%` : '—'}</strong> · GARCH:{' '}
            <strong className="text-teal-300">{garchVolLatest ? `${(garchVolLatest * 100).toFixed(2)}%` : '—'}</strong>
          </span>
          <button
            onClick={() => calibrateToSymbol(stockSnap, empData, ouCal)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-teal-500 text-teal-300"
          >
            <RefreshCw className="w-3 h-3" />
            Recalibrate {symbol}
          </button>
        </div>
      </div>

      {/* Fan Chart Display Controls */}
      {(tab === 'gbm' || tab === 'jump' || tab === 'heston') && (
        <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
          <div className="flex items-center rounded-lg border border-slate-800 bg-[#0b111b] p-0.5">
            {[
              { id: 'fan_and_paths', label: 'Fan + Paths' },
              { id: 'envelope', label: 'Envelope Only' },
              { id: 'paths', label: 'Sample Paths' },
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => setFanMode(m.id as any)}
                className={`px-2.5 py-1 rounded-md ${fanMode === m.id ? 'bg-slate-800 text-teal-300 font-medium' : 'text-slate-400'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="flex items-center rounded-lg border border-slate-800 bg-[#0b111b] p-0.5">
            <button
              onClick={() => setDistMode('histogram')}
              className={`px-2.5 py-1 rounded-md ${distMode === 'histogram' ? 'bg-slate-800 text-teal-300 font-medium' : 'text-slate-400'}`}
            >
              Histogram
            </button>
            <button
              onClick={() => setDistMode('cdf')}
              className={`px-2.5 py-1 rounded-md ${distMode === 'cdf' ? 'bg-slate-800 text-teal-300 font-medium' : 'text-slate-400'}`}
            >
              Empirical CDF
            </button>
          </div>
        </div>
      )}

      {/* GBM & Ito */}
      {(tab === 'gbm' || tab === 'ito') && gbmData && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3 grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
            <label className="block">
              <span className="text-[11px] text-slate-400">Spot S₀ ({currency})</span>
              <input type="number" step="0.5" value={gbmParams.s0} onChange={(e) => setGbmParams({ ...gbmParams, s0: Math.max(0.01, Number(e.target.value) || 1) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-slate-100" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Annual Drift μ</span>
              <input type="number" step="0.01" value={gbmParams.mu} onChange={(e) => setGbmParams({ ...gbmParams, mu: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-sky-300" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Annual Vol σ</span>
              <input type="number" step="0.01" min="0.02" value={gbmParams.sigma} onChange={(e) => setGbmParams({ ...gbmParams, sigma: Math.max(0.02, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-amber-300" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Horizon (Sessions)</span>
              <input type="number" min={5} max={504} value={gbmParams.horizonDays} onChange={(e) => setGbmParams({ ...gbmParams, horizonDays: Math.max(5, Math.min(504, Number(e.target.value) || 20)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-slate-100" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Paths (10–1000)</span>
              <input type="number" min={10} max={1000} step={25} value={gbmParams.nPaths} onChange={(e) => setGbmParams({ ...gbmParams, nPaths: Math.max(10, Math.min(1000, Number(e.target.value) || 100)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-slate-100" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Seed</span>
              <input type="number" value={gbmParams.seed} onChange={(e) => setGbmParams({ ...gbmParams, seed: Number(e.target.value) || 1 })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-slate-100" />
            </label>
          </div>

          {tab === 'gbm' ? (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <TerminalPanel
                  title={`GBM Percentile Fan — ${symbol}`}
                  subtitle={`S₀=${cSym}${gbmParams.s0}, μ=${(gbmParams.mu * 100).toFixed(2)}%, σ=${(gbmParams.sigma * 100).toFixed(2)}%`}
                >
                  <PlotlyChart
                    height={295}
                    data={buildFanTraces(
                      gbmData.dayGrid,
                      gbmData.envelopes,
                      gbmData.paths,
                      gbmParams.s0,
                      gbmData.distributionMetrics?.p5Price
                    )}
                    layout={{ xaxis: { title: 'Trading Sessions Forward' }, yaxis: { title: `Price (${currency})` } }}
                  />
                </TerminalPanel>

                <TerminalPanel
                  title={`Terminal Price Distribution (${gbmParams.horizonDays}d)`}
                  subtitle={`Median ${formatMoney(gbmData.distributionMetrics?.medianPrice, currency)} · 95% VaR ${gbmData.distributionMetrics?.var95Pct}%`}
                >
                  <PlotlyChart
                    height={295}
                    data={buildTerminalDistTraces(gbmData.finalPrices, 'S_T Distribution', '#14b8a6')}
                    layout={{
                      xaxis: { title: `Terminal Price S_T (${currency})` },
                      yaxis: { title: distMode === 'cdf' ? 'Cumulative Probability (%)' : 'Path Count' },
                      shapes:
                        distMode === 'histogram'
                          ? [
                              { type: 'line', x0: gbmParams.s0, x1: gbmParams.s0, y0: 0, y1: 1, yref: 'paper', line: { color: '#94a3b8', width: 1.5, dash: 'dash' } },
                              { type: 'line', x0: gbmData.distributionMetrics?.p5Price ?? gbmParams.s0, x1: gbmData.distributionMetrics?.p5Price ?? gbmParams.s0, y0: 0, y1: 1, yref: 'paper', line: { color: '#ef4444', width: 1.8, dash: 'dot' } },
                            ]
                          : [],
                    }}
                  />
                </TerminalPanel>
              </div>
              <DistributionMetricsStrip metrics={gbmData.distributionMetrics} currency={currency} title={`GBM Terminal Distribution Summary — ${symbol}`} />
            </>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <TerminalPanel title="Itô's Lemma Convexity Adjustment & Quadratic Variation" subtitle="Verification of -σ²/2 drift drag and [ln S, ln S]_T = σ²T">
                <div className="space-y-2.5 text-xs font-mono text-slate-300 bg-slate-950/60 p-4 rounded-lg border border-slate-800">
                  <div>1. Asset SDE: <span className="text-teal-300">dS_t = μ S_t dt + σ S_t dW_t</span></div>
                  <div>2. Log Transform: <span className="text-sky-300">d ln(S_t) = (μ - σ²/2) dt + σ dW_t</span></div>
                  <div className="pt-2 border-t border-slate-800 space-y-1.5 tabular-nums">
                    <div className="flex justify-between"><span>Arithmetic Drift μ:</span><span>{(gbmData.itoComparison.theoreticalArithmeticDrift * 100).toFixed(3)}%</span></div>
                    <div className="flex justify-between"><span>Itô Variance Drag (-σ²/2):</span><span className="text-red-400">{(gbmData.itoComparison.itoCorrectionTerm * 100).toFixed(3)}%</span></div>
                    <div className="flex justify-between"><span>Theoretical Log-Drift:</span><span className="text-teal-300">{(gbmData.itoComparison.itoLogDrift * 100).toFixed(3)}%</span></div>
                    <div className="flex justify-between"><span>Sample Annualized Log-Drift:</span><span className="text-sky-300">{(gbmData.itoComparison.empiricalAnnualizedLogDrift * 100).toFixed(3)}%</span></div>
                    <div className="flex justify-between"><span>E[S_T] Theo vs Sample Mean:</span><span>{formatMoney(gbmData.itoComparison.theoreticalExpectedFinalPrice, currency)} vs {formatMoney(gbmData.itoComparison.empiricalMeanFinalPrice, currency)}</span></div>
                    <div className="flex justify-between border-t border-slate-800 pt-1.5">
                      <span>Quadratic Variation vs σ²T:</span>
                      <span className="text-amber-300">
                        {gbmData.itoComparison.empiricalMeanQuadVarT} vs {gbmData.itoComparison.theoreticalSigmaSquaredT}
                      </span>
                    </div>
                  </div>
                </div>
              </TerminalPanel>

              <TerminalPanel title="Quadratic Variation Convergence: Σ(d ln S_t)² vs σ²t" subtitle="Pathwise accumulated log-return variance">
                <PlotlyChart
                  height={285}
                  data={[
                    ...(gbmData.qvLogPaths ?? []).slice(0, 15).map((qp: number[]) => ({
                      x: gbmData.dayGrid,
                      y: qp,
                      type: 'scatter',
                      mode: 'lines',
                      showlegend: false,
                      line: { width: 1, color: 'rgba(56,189,248,0.28)' },
                    })),
                    { x: gbmData.dayGrid, y: gbmData.qvTheoPath, type: 'scatter', mode: 'lines', name: 'Theo σ²t', line: { color: '#f59e0b', width: 2.2, dash: 'dash' } },
                    { x: gbmData.dayGrid, y: gbmData.qvEmpMeanPath, type: 'scatter', mode: 'lines', name: 'Mean Emp QV', line: { color: '#14b8a6', width: 2 } },
                  ]}
                  layout={{ xaxis: { title: 'Trading Sessions' }, yaxis: { title: 'Cumulative Quadratic Variation' } }}
                />
              </TerminalPanel>
            </div>
          )}
        </div>
      )}

      {/* Merton Jump-Diffusion */}
      {tab === 'jump' && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
            <label className="block"><span className="text-[11px] text-slate-400">Spot S₀</span><input type="number" step="0.5" value={jumpParams.s0} onChange={(e) => setJumpParams({ ...jumpParams, s0: Math.max(1, Number(e.target.value) || 1) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Drift μ</span><input type="number" step="0.01" value={jumpParams.mu} onChange={(e) => setJumpParams({ ...jumpParams, mu: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-sky-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Diff Vol σ</span><input type="number" step="0.01" min="0.02" value={jumpParams.sigma} onChange={(e) => setJumpParams({ ...jumpParams, sigma: Math.max(0.02, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-amber-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Jump λ (/yr)</span><input type="number" step="0.5" min="0" value={jumpParams.jumpIntensityLambda} onChange={(e) => setJumpParams({ ...jumpParams, jumpIntensityLambda: Math.max(0, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-red-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Mean Jump</span><input type="number" step="0.005" value={jumpParams.jumpMeanLog} onChange={(e) => setJumpParams({ ...jumpParams, jumpMeanLog: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Jump Vol</span><input type="number" step="0.005" min="0.005" value={jumpParams.jumpStdLog} onChange={(e) => setJumpParams({ ...jumpParams, jumpStdLog: Math.max(0.005, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Horizon (d)</span><input type="number" min={5} max={504} value={jumpParams.horizonDays} onChange={(e) => setJumpParams({ ...jumpParams, horizonDays: Math.max(5, Math.min(504, Number(e.target.value) || 20)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Paths</span><input type="number" min={20} max={1000} step={25} value={jumpParams.nPaths} onChange={(e) => setJumpParams({ ...jumpParams, nPaths: Math.max(20, Math.min(1000, Number(e.target.value) || 250)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
          </div>
          {jumpData && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <TerminalPanel title={`Merton Jump-Diffusion — ${symbol}`} subtitle={`Avg Jumps/Path: ${jumpData.avgJumpsPerPath} · Compensator k: ${jumpData.jumpCompensatorK}`}>
                  <PlotlyChart height={290} data={buildFanTraces(jumpData.dayGrid, jumpData.envelopes, jumpData.paths, jumpParams.s0, jumpData.distributionMetrics?.p5Price)} layout={{ xaxis: { title: 'Trading Sessions' }, yaxis: { title: `Price (${currency})` } }} />
                </TerminalPanel>
                <TerminalPanel title={`Fat-Tailed Return Distribution (${jumpParams.horizonDays}d)`} subtitle={`Skew: ${jumpData.distributionMetrics?.skewness} · Excess Kurtosis: ${jumpData.distributionMetrics?.excessKurtosis}`}>
                  <PlotlyChart height={290} data={buildTerminalDistTraces(jumpData.totalReturnsPct, 'Total Return %', '#f59e0b')} layout={{ xaxis: { title: 'Total Return (%)' }, yaxis: { title: distMode === 'cdf' ? 'Cumulative %' : 'Path Count' } }} />
                </TerminalPanel>
              </div>
              <DistributionMetricsStrip metrics={jumpData.distributionMetrics} currency={currency} title={`Merton Jump-Diffusion Summary — ${symbol}`} />
            </>
          )}
        </div>
      )}

      {/* Heston Stochastic Volatility */}
      {tab === 'heston' && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
            <label className="block"><span className="text-[11px] text-slate-400">Spot S₀</span><input type="number" step="0.5" value={hestonParams.s0} onChange={(e) => setHestonParams({ ...hestonParams, s0: Math.max(1, Number(e.target.value) || 1) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Init Var v₀</span><input type="number" step="0.005" min="0.001" value={hestonParams.v0} onChange={(e) => setHestonParams({ ...hestonParams, v0: Math.max(0.001, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-amber-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">LR Var θ</span><input type="number" step="0.005" min="0.001" value={hestonParams.theta} onChange={(e) => setHestonParams({ ...hestonParams, theta: Math.max(0.001, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-teal-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Speed κ</span><input type="number" step="0.2" min="0.1" value={hestonParams.kappa} onChange={(e) => setHestonParams({ ...hestonParams, kappa: Math.max(0.1, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Vol-of-Vol ξ</span><input type="number" step="0.05" min="0.05" value={hestonParams.xi} onChange={(e) => setHestonParams({ ...hestonParams, xi: Math.max(0.05, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-sky-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Corr ρ</span><input type="number" step="0.05" min="-0.95" max="0.95" value={hestonParams.rho} onChange={(e) => setHestonParams({ ...hestonParams, rho: Math.max(-0.95, Math.min(0.95, Number(e.target.value))) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono text-red-300" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Horizon (d)</span><input type="number" min={5} max={504} value={hestonParams.horizonDays} onChange={(e) => setHestonParams({ ...hestonParams, horizonDays: Math.max(5, Math.min(504, Number(e.target.value) || 126)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 font-mono" /></label>
            <div className="flex flex-col justify-end">
              <div className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono ${hestonData?.fellerSatisfied ? 'border-emerald-500/40 text-emerald-300 bg-emerald-950/30' : 'border-amber-500/40 text-amber-300 bg-amber-950/30'}`}>
                Feller = {hestonData?.fellerRatio ?? '—'}
              </div>
            </div>
          </div>

          {hestonData && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <TerminalPanel title={`Heston Stochastic Volatility — ${symbol}`} subtitle={`Correlation ρ=${hestonParams.rho}`}>
                  <PlotlyChart height={290} data={buildFanTraces(hestonData.dayGrid, hestonData.priceEnvelopes, hestonData.pricePaths, hestonParams.s0, hestonData.distributionMetrics?.p5Price)} layout={{ xaxis: { title: 'Trading Sessions' }, yaxis: { title: `Price (${currency})` } }} />
                </TerminalPanel>
                <TerminalPanel title="Instantaneous Volatility Paths √v_t (%)" subtitle={`Initial ${(Math.sqrt(hestonParams.v0) * 100).toFixed(1)}% · Long-Run ${(Math.sqrt(hestonParams.theta) * 100).toFixed(1)}%`}>
                  <PlotlyChart
                    height={290}
                    data={[
                      ...hestonData.volPathsPct.slice(0, 15).map((vp: number[]) => ({ x: hestonData.dayGrid, y: vp, type: 'scatter', mode: 'lines', showlegend: false, line: { width: 0.9, color: 'rgba(245,158,11,0.25)' } })),
                      { x: hestonData.dayGrid, y: hestonData.volEnvelopesPct.p95, type: 'scatter', mode: 'lines', name: 'Vol P95', line: { color: '#ef4444', dash: 'dot', width: 1.5 } },
                      { x: hestonData.dayGrid, y: hestonData.volEnvelopesPct.p50, type: 'scatter', mode: 'lines', name: 'Vol P50', line: { color: '#14b8a6', width: 2.2 } },
                      { x: hestonData.dayGrid, y: hestonData.volEnvelopesPct.p5, type: 'scatter', mode: 'lines', name: 'Vol P5', line: { color: '#10b981', dash: 'dot', width: 1.5 } },
                    ]}
                    layout={{ xaxis: { title: 'Trading Sessions' }, yaxis: { title: 'Annualised Vol (%)' } }}
                  />
                </TerminalPanel>
              </div>
              <DistributionMetricsStrip metrics={hestonData.distributionMetrics} currency={currency} title={`Heston Terminal Summary — ${symbol}`} />
            </>
          )}
        </div>
      )}

      {/* Empirical vs GBM */}
      {tab === 'empirical' && empData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            <MetricCard label="Skewness" value={String(empData.skewness)} />
            <MetricCard label="Excess Kurtosis" value={String(empData.excessKurtosis)} accent="text-amber-300" />
            <MetricCard label="Jarque-Bera" value={String(empData.jarqueBeraStat)} accent="text-red-400" />
            <MetricCard label="KS Max D" value={String(empData.ksMaxD)} accent="text-sky-300" />
            <MetricCard label="|r| > 2σ (Act/GBM)" value={`${empData.tailProb2Sigma.actual}% / ${empData.tailProb2Sigma.gbm}%`} accent="text-sky-300" />
            <MetricCard label="|r| > 3σ (Act/GBM)" value={`${empData.tailProb3Sigma.actual}% / ${empData.tailProb3Sigma.gbm}%`} accent="text-red-400" />
            <MetricCard label="1d 95% VaR" value={`${empData.oneDayVar95?.empiricalPct}% / ${empData.oneDayVar95?.gbmNormalPct}%`} accent="text-amber-300" />
            <MetricCard label="1d 95% CVaR" value={`${empData.oneDayCvar95?.empiricalPct}% / ${empData.oneDayCvar95?.gbmNormalPct}%`} accent="text-red-400" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TerminalPanel title={`Observed ${symbol} Returns vs Normal GBM`} subtitle={`Sample: ${empData.nObs} sessions`}>
              <PlotlyChart
                height={290}
                data={[
                  { x: empData.actualPctReturns, type: 'histogram', nbinsx: 45, opacity: 0.65, name: `Actual ${symbol}`, marker: { color: '#14b8a6' } },
                  { x: empData.simPctReturns, type: 'histogram', nbinsx: 45, opacity: 0.5, name: 'Simulated GBM Normal', marker: { color: '#f59e0b' } },
                ]}
                layout={{ barmode: 'overlay', xaxis: { title: 'Daily Log Return (%)' }, yaxis: { title: 'Count' } }}
              />
            </TerminalPanel>

            <TerminalPanel title={`Q-Q Tail Check — ${symbol}`} subtitle="Wing departures highlight fat tails missed by constant-vol GBM">
              <PlotlyChart
                height={290}
                data={[
                  { x: empData.qqPoints.map((p: any) => p.theoretical), y: empData.qqPoints.map((p: any) => p.empirical), type: 'scatter', mode: 'markers', name: 'Empirical vs GBM', marker: { color: '#38bdf8', size: 5 } },
                  { x: [-5, 5], y: [-5, 5], type: 'scatter', mode: 'lines', name: 'Gaussian Reference', line: { color: '#ef4444', dash: 'dash', width: 1.2 } },
                ]}
                layout={{ xaxis: { title: 'Theoretical GBM Return (%)' }, yaxis: { title: `Actual ${symbol} Return (%)` } }}
              />
            </TerminalPanel>
          </div>
        </div>
      )}

      {/* General SDE + Empirical OU Calibration */}
      {tab === 'sde' && sdeData && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-400">Calibrated Presets:</span>
                <button onClick={() => applySdePreset('liquidity_ou')} className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border ${sdePreset === 'liquidity_ou' ? 'border-teal-500 text-teal-300 bg-teal-500/10' : 'border-slate-800 text-slate-400'}`}>
                  <Sparkles className="w-3 h-3" /> {symbol} Liquidity OU
                </button>
                <button onClick={() => applySdePreset('vol_ou')} className={`px-2.5 py-1 rounded-lg border ${sdePreset === 'vol_ou' ? 'border-teal-500 text-teal-300 bg-teal-500/10' : 'border-slate-800 text-slate-400'}`}>
                  {symbol} Volatility CIR
                </button>
                <button onClick={() => applySdePreset('price_gbm')} className={`px-2.5 py-1 rounded-lg border ${sdePreset === 'price_gbm' ? 'border-teal-500 text-teal-300 bg-teal-500/10' : 'border-slate-800 text-slate-400'}`}>
                  {symbol} Price GBM
                </button>
              </div>
              {ouCal && (
                <span className="text-xs font-mono text-amber-300">
                  AR(1) OLS ({ouCal.targetSeries}): R²={ouCal.rSquared} · Half-Life={ouCal.halfLifeDays}d · θ={ouCal.theta}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              <label className="block">
                <span className="text-[11px] text-slate-400">Process Type</span>
                <select value={sdeParams.sdeType} onChange={(e) => { setSdePreset('custom'); setSdeParams({ ...sdeParams, sdeType: e.target.value as any }); }} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-slate-200">
                  <option value="ornstein_uhlenbeck">Ornstein-Uhlenbeck (Mean-Rev)</option>
                  <option value="cir">CIR Square-Root Diffusion</option>
                  <option value="arithmetic">Arithmetic Brownian</option>
                  <option value="gbm">Geometric Brownian</option>
                </select>
              </label>
              <label className="block"><span className="text-[11px] text-slate-400">Initial X₀</span><input type="number" step="0.5" value={sdeParams.x0} onChange={(e) => setSdeParams({ ...sdeParams, x0: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
              <label className="block"><span className="text-[11px] text-slate-400">Speed κ / Drift μ</span><input type="number" step="0.1" value={sdeParams.driftParam} onChange={(e) => setSdeParams({ ...sdeParams, driftParam: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-sky-300" /></label>
              <label className="block"><span className="text-[11px] text-slate-400">Diffusion σ</span><input type="number" step="0.1" value={sdeParams.diffusionParam} onChange={(e) => setSdeParams({ ...sdeParams, diffusionParam: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-amber-300" /></label>
              <label className="block"><span className="text-[11px] text-slate-400">Long-Run θ</span><input type="number" step="0.5" value={sdeParams.meanReversionLevel} onChange={(e) => setSdeParams({ ...sdeParams, meanReversionLevel: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-teal-300" /></label>
              <label className="block"><span className="text-[11px] text-slate-400">Horizon (Years)</span><input type="number" step="0.1" min={0.1} max={3} value={sdeParams.horizonYears} onChange={(e) => setSdeParams({ ...sdeParams, horizonYears: Math.max(0.1, Number(e.target.value)) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
            </div>
          </div>

          <TerminalPanel title="Euler-Maruyama SDE Envelope & Analytical Expectation" subtitle={`P5–P95 & P25–P75 across ${sdeData.stats?.nPaths} paths`}>
            <PlotlyChart
              height={310}
              data={[
                { x: sdeData.tGrid, y: sdeData.envelopes.p95, type: 'scatter', mode: 'lines', line: { width: 0 }, showlegend: false, hoverinfo: 'skip' },
                { x: sdeData.tGrid, y: sdeData.envelopes.p5, type: 'scatter', mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(56,189,248,0.12)', name: 'P5–P95', line: { width: 1, color: 'rgba(239,68,68,0.45)', dash: 'dot' } },
                { x: sdeData.tGrid, y: sdeData.envelopes.p75, type: 'scatter', mode: 'lines', line: { width: 0 }, showlegend: false, hoverinfo: 'skip' },
                { x: sdeData.tGrid, y: sdeData.envelopes.p25, type: 'scatter', mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(20,184,166,0.18)', name: 'P25–P75', line: { width: 1, color: 'rgba(20,184,166,0.45)', dash: 'dot' } },
                ...sdeData.paths.slice(0, 15).map((p: number[]) => ({
                  x: sdeData.tGrid,
                  y: p,
                  type: 'scatter',
                  mode: 'lines',
                  showlegend: false,
                  line: { width: 0.9, color: 'rgba(148,163,184,0.22)' },
                })),
                { x: sdeData.tGrid, y: sdeData.theoreticalMeanPath, type: 'scatter', mode: 'lines', name: 'Analytical E[X_t]', line: { color: '#f59e0b', width: 2, dash: 'dash' } },
                { x: sdeData.tGrid, y: sdeData.envelopes.p50, type: 'scatter', mode: 'lines', name: 'P50 Median', line: { color: '#14b8a6', width: 2.2 } },
              ]}
              layout={{ xaxis: { title: 'Time t (Years)' }, yaxis: { title: 'State Variable X_t' } }}
            />
          </TerminalPanel>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            <MetricCard label="Initial X₀" value={String(sdeData.stats?.x0)} />
            <MetricCard label="Sim Mean X_T" value={String(sdeData.stats?.meanFinal)} accent="text-amber-300" />
            <MetricCard label="Analytical E[X_T]" value={String(sdeData.stats?.theoreticalMeanFinal)} accent="text-sky-300" />
            <MetricCard label="P50 Median" value={String(sdeData.stats?.medianFinal)} accent="text-teal-300" />
            <MetricCard label="Std Dev X_T" value={String(sdeData.stats?.stdFinal)} />
            <MetricCard label="P5 / P95" value={`${sdeData.stats?.p5Final} / ${sdeData.stats?.p95Final}`} accent="text-sky-300" />
            <MetricCard label="Min / Max" value={`${sdeData.stats?.minFinal} / ${sdeData.stats?.maxFinal}`} />
            <MetricCard label="OU Half-Life" value={sdeData.stats?.halfLifeDays != null ? `${sdeData.stats.halfLifeDays} d` : 'N/A'} accent="text-emerald-400" />
          </div>
        </div>
      )}

      {/* Brownian Motion */}
      {tab === 'bm' && bmData && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <label className="block"><span className="text-[11px] text-slate-400">Sample Paths</span><input type="number" min={5} max={250} value={bmParams.nPaths} onChange={(e) => setBmParams({ ...bmParams, nPaths: Number(e.target.value) || 30 })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Time Steps</span><input type="number" min={10} max={400} value={bmParams.nSteps} onChange={(e) => setBmParams({ ...bmParams, nSteps: Number(e.target.value) || 120 })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Horizon T (Years)</span><input type="number" step="0.25" min={0.1} max={3} value={bmParams.horizonYears} onChange={(e) => setBmParams({ ...bmParams, horizonYears: Number(e.target.value) || 1 })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
            <label className="block"><span className="text-[11px] text-slate-400">Random Seed</span><input type="number" value={bmParams.seed} onChange={(e) => setBmParams({ ...bmParams, seed: Number(e.target.value) || 1 })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" /></label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <MetricCard label="dt Step" value={String(bmData.dt)} />
            <MetricCard label="Emp Mean(W_T) vs 0" value={`${bmData.terminalStats?.empiricalMean}`} accent="text-teal-300" />
            <MetricCard label="Emp Std(W_T) vs √T" value={`${bmData.terminalStats?.empiricalStd} vs ${bmData.terminalStats?.theoreticalStd}`} accent="text-amber-300" />
            <MetricCard label="Inc Std vs √dt" value={`${bmData.empiricalIncrementStd} vs ${bmData.theoreticalIncrementStd}`} accent="text-sky-300" />
            <MetricCard label="P5 / P50 / P95" value={`${bmData.terminalStats?.p5} / ${bmData.terminalStats?.p50} / ${bmData.terminalStats?.p95}`} />
            <MetricCard label="Mean QV(T) vs T" value={`${bmData.terminalStats?.meanQuadraticVariationT} vs ${bmData.terminalStats?.theoreticalQuadraticVariationT}`} accent="text-emerald-400" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TerminalPanel title="Standard Brownian Motion Paths W_t" subtitle="Continuous-time martingale trajectories E[W_t]=0">
              <PlotlyChart
                height={260}
                data={bmData.paths.map((p: number[], i: number) => ({
                  x: bmData.tGrid,
                  y: p,
                  type: 'scatter',
                  mode: 'lines',
                  showlegend: false,
                  line: { width: 1.1, color: i % 2 === 0 ? 'rgba(20,184,166,0.55)' : 'rgba(56,189,248,0.4)' },
                }))}
                layout={{ xaxis: { title: 'Time t (years)' }, yaxis: { title: 'W_t' } }}
              />
            </TerminalPanel>

            <TerminalPanel title="Variance & Quadratic Variation Scaling" subtitle="Sample Var(W_t) and Sample QV vs Theoretical t">
              <PlotlyChart
                height={260}
                data={[
                  { x: bmData.tGrid, y: bmData.theoreticalVarByTime, type: 'scatter', mode: 'lines', name: 'Theo t', line: { color: '#f59e0b', width: 2, dash: 'dash' } },
                  { x: bmData.tGrid, y: bmData.empiricalQvMeanByTime, type: 'scatter', mode: 'lines', name: 'Mean QV', line: { color: '#38bdf8', width: 2 } },
                  { x: bmData.tGrid, y: bmData.empiricalVarByTime, type: 'scatter', mode: 'lines', name: 'Sample Var(W_t)', line: { color: '#14b8a6', width: 1.8 } },
                ]}
                layout={{ xaxis: { title: 'Time t' }, yaxis: { title: 'Variance / QV' } }}
              />
            </TerminalPanel>
          </div>
        </div>
      )}
    </div>
  );
};
