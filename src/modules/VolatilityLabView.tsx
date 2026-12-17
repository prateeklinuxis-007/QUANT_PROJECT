import { Sliders } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost, scoreColorClass, sliceByDateRange } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface VolatilityLabViewProps {
  symbol: string;
  dateRange: '3M' | '6M' | '1Y' | '2Y' | 'ALL';
  onSelectSymbol?: (sym: string) => void;
}

export const VolatilityLabView: React.FC<VolatilityLabViewProps> = ({
  symbol,
  dateRange,
  onSelectSymbol,
}) => {
  const [data, setData] = useState<any>(null);
  const [screenerRows, setScreenerRows] = useState<any[]>([]);
  const [abnObs, setAbnObs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [surfaceTab, setSurfaceTab] = useState<'surface3d' | 'dist' | 'acf' | 'qq'>('surface3d');

  // Manual GARCH & Window Override engine state
  const [customOmega, setCustomOmega] = useState<number>(0.00001);
  const [customAlpha, setCustomAlpha] = useState<number>(0.08);
  const [customBeta, setCustomBeta] = useState<number>(0.87);
  const [customWindow, setCustomWindow] = useState<number>(252);
  const [customGarchRes, setCustomGarchRes] = useState<any>(null);

  const loadVol = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet(`/api/volatility/${encodeURIComponent(symbol)}`),
      apiGet('/api/overview'),
      apiPost('/api/mcp/call', { name: 'get_abnormal_observations', arguments: { symbol, limit: 15 } }).catch(() => null),
    ])
      .then(([volRes, ovRes, abnRes]) => {
        setData(volRes);
        setScreenerRows(ovRes.heatmapRows ?? []);
        setAbnObs(abnRes?.result?.observations ?? []);
        if (volRes?.garch) {
          const w = Number(volRes.garch.omega.toFixed(7));
          const a = volRes.garch.alpha;
          const b = volRes.garch.beta;
          const win = Math.min(volRes.garch.nObs, 252);
          setCustomOmega(w);
          setCustomAlpha(a);
          setCustomBeta(b);
          setCustomWindow(win);
          apiPost(`/api/volatility/${encodeURIComponent(symbol)}/custom-garch`, {
            omega: w,
            alpha: a,
            beta: b,
            windowObs: win,
          })
            .then(setCustomGarchRes)
            .catch(() => {});
        }
      })
      .catch((err) => setError(err?.message ?? `Failed to load GARCH volatility surface for ${symbol}`))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadVol();
  }, [symbol]);

  const runCustomGarch = () => {
    apiPost(`/api/volatility/${encodeURIComponent(symbol)}/custom-garch`, {
      omega: customOmega,
      alpha: customAlpha,
      beta: customBeta,
      windowObs: customWindow,
    })
      .then(setCustomGarchRes)
      .catch((err) => setError(err?.message ?? 'Custom GARCH fit failed'));
  };

  if (loading) {
    return (
      <div className="p-6 text-sm text-slate-400">
        Loading Volatility Desk &amp; GARCH(1,1) Surface for {symbol}...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-sm text-red-200 flex items-center justify-between">
          <span>{error || `Unable to load volatility model for ${symbol}.`}</span>
          <button onClick={loadVol} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium">
            Retry
          </button>
        </div>
      </div>
    );
  }

  const { garch, termStructure, realisedTermWindows, surface, distributionStats, qqResiduals, series } = data;
  const sliced = sliceByDateRange(series, dateRange);
  const dates = sliced.map((s: any) => s.date);
  const latestGarchVol = garch.condVolAnnual[garch.condVolAnnual.length - 1] * 100;
  const latestRv20 = sliced[sliced.length - 1]?.realisedVol20Pct ?? 0;
  const termSpread =
    termStructure.length >= 2
      ? (termStructure[termStructure.length - 1].forecastVolAnnual - termStructure[0].forecastVolAnnual) * 100
      : 0;

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Reference-1 Top Cockpit Row: 3 Tiled Panes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
        {/* Left-Top: Interactive 3D Volatility Surface + Diagnostic Tabs */}
        <TerminalPanel
          className="lg:col-span-5"
          title={`${symbol} · GARCH Volatility Surface`}
          noPadding
          rightControls={
            <div className="flex items-center text-[10px] font-mono border border-[#162231] bg-[#04070c]">
              {[
                { id: 'surface3d', label: '3D Surface' },
                { id: 'dist', label: 'Return Dist' },
                { id: 'acf', label: 'Clustering ACF' },
                { id: 'qq', label: 'Resid Q-Q' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSurfaceTab(t.id as any)}
                  className={`px-1.5 py-0.5 whitespace-nowrap ${
                    surfaceTab === t.id
                      ? 'bg-teal-500/20 text-teal-300 font-semibold'
                      : 'text-slate-500 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          }
        >
          <div className="px-2.5 py-1 border-b border-[#162231] bg-[#05080d] flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>
              COND VOL <strong className="text-amber-300">{latestGarchVol.toFixed(2)}%</strong> · RV20{' '}
              <strong className="text-sky-300">{latestRv20.toFixed(2)}%</strong>
            </span>
            <span>
              UNCOND <strong className="text-slate-200">{(garch.unconditionalVolAnnual * 100).toFixed(2)}%</strong>
            </span>
          </div>

          <div className="p-1.5">
            {surfaceTab === 'surface3d' && (
              <>
                <PlotlyChart
                  height={335}
                  data={[
                    {
                      type: 'surface',
                      x: surface.horizons,
                      y: surface.windows,
                      z: surface.zMatrix,
                      colorscale: [
                        [0, '#0ea5e9'],
                        [0.35, '#10b981'],
                        [0.65, '#facc15'],
                        [1, '#ef4444'],
                      ],
                      showscale: true,
                      colorbar: { title: 'Vol %', thickness: 9, len: 0.8 },
                    },
                  ]}
                  layout={{
                    margin: { l: 0, r: 0, t: 8, b: 0 },
                    scene: {
                      xaxis: { title: 'Horizon H (d)', gridcolor: '#162231', color: '#8da2bc' },
                      yaxis: { title: 'Window W (d)', gridcolor: '#162231', color: '#8da2bc' },
                      zaxis: { title: 'Annual Vol %', gridcolor: '#162231', color: '#8da2bc' },
                      bgcolor: 'rgba(4,7,12,0.85)',
                    },
                  }}
                />
                <div className="text-[9px] font-mono text-slate-500 px-1 pt-1">
                  {surface.definition}
                </div>
              </>
            )}

            {surfaceTab === 'dist' && (
              <PlotlyChart
                height={350}
                data={[
                  {
                    x: garch.returns.map((r: number) => r * 100),
                    type: 'histogram',
                    nbinsx: 45,
                    name: 'Daily Log Returns (%)',
                    marker: { color: 'rgba(56, 189, 248, 0.7)', line: { color: '#0284c7', width: 0.5 } },
                  },
                ]}
                layout={{
                  xaxis: { title: `Daily Log Return (%) · Skew ${distributionStats.skewness} · Kurt ${distributionStats.excessKurtosis}` },
                  yaxis: { title: 'Sessions' },
                }}
              />
            )}

            {surfaceTab === 'acf' && (
              <PlotlyChart
                height={350}
                data={[
                  {
                    x: garch.sqReturnAcf.map((_: any, i: number) => `L${i + 1}`),
                    y: garch.sqReturnAcf,
                    type: 'bar',
                    name: 'Squared Return ACF',
                    marker: { color: '#f59e0b' },
                  },
                ]}
                layout={{ xaxis: { title: 'Lag (Sessions)' }, yaxis: { title: 'Autocorrelation ε²' } }}
              />
            )}

            {surfaceTab === 'qq' && (
              <PlotlyChart
                height={350}
                data={[
                  {
                    x: qqResiduals.map((q: any) => q.theoretical),
                    y: qqResiduals.map((q: any) => q.empirical),
                    type: 'scatter',
                    mode: 'markers',
                    name: 'Std Resid z_t',
                    marker: { color: '#2dd4bf', size: 5 },
                  },
                  {
                    x: [-3, 3],
                    y: [-3, 3],
                    type: 'scatter',
                    mode: 'lines',
                    name: 'N(0,1) Line',
                    line: { color: '#ef4444', width: 1, dash: 'dash' },
                  },
                ]}
                layout={{ xaxis: { title: 'Theoretical N(0,1)' }, yaxis: { title: 'Empirical z_t' } }}
              />
            )}
          </div>
        </TerminalPanel>

        {/* Center-Top: Volatility Term Structure Curve + Tenor Numeric Table */}
        <TerminalPanel
          className="lg:col-span-3"
          title="Volatility Curve"
          noPadding
        >
          <div className="px-2.5 py-1 border-b border-[#162231] bg-[#05080d] text-[10px] font-mono flex items-center justify-between">
            <span>
              STRUCTURE{' '}
              <strong className={termSpread >= 0 ? 'text-emerald-400' : 'text-amber-400'}>
                {termSpread >= 0 ? 'Contango' : 'Backwardation'}
              </strong>
            </span>
            <span className="text-slate-400">
              Spread <strong className="text-slate-200">{termSpread >= 0 ? '+' : ''}{termSpread.toFixed(2)} pts</strong>
            </span>
          </div>

          <div className="p-1.5">
            <PlotlyChart
              height={195}
              data={[
                {
                  x: termStructure.map((t: any) => `${t.horizon}D`),
                  y: termStructure.map((t: any) => Number((t.forecastVolAnnual * 100).toFixed(2))),
                  type: 'scatter',
                  mode: 'lines+markers',
                  name: 'MLE Forecast',
                  line: { color: '#10b981', width: 2 },
                  marker: { size: 5 },
                },
                ...(customGarchRes?.termStructure
                  ? [
                      {
                        x: customGarchRes.termStructure.map((t: any) => `${t.horizon}D`),
                        y: customGarchRes.termStructure.map((t: any) => Number((t.forecastVolAnnual * 100).toFixed(2))),
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Custom (ω,α,β)',
                        line: { color: '#f59e0b', width: 1.5, dash: 'dot' },
                      },
                    ]
                  : []),
              ]}
              layout={{ margin: { l: 36, r: 10, t: 16, b: 24 }, yaxis: { title: 'Vol %' } }}
            />
          </div>

          <table className="w-full text-[11px] font-mono border-t border-[#162231] border-collapse">
            <thead className="bg-[#060a0f] text-slate-400 border-b border-[#162231]">
              <tr>
                <th className="text-left py-1 px-2">Tenor</th>
                <th className="text-right py-1 px-2">GARCH %</th>
                <th className="text-right py-1 px-2">Realised %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#111b27]">
              {termStructure.map((t: any) => {
                const rvMatch = realisedTermWindows.find((r: any) => r.horizon === t.horizon);
                return (
                  <tr key={t.horizon} className="hover:bg-[#0e1724]">
                    <td className="py-1 px-2 text-slate-300">{t.horizon}D</td>
                    <td className="py-1 px-2 text-right text-amber-300 font-semibold">
                      {(t.forecastVolAnnual * 100).toFixed(2)}
                    </td>
                    <td className="py-1 px-2 text-right text-sky-300">
                      {rvMatch?.realisedVolAnnual != null
                        ? (rvMatch.realisedVolAnnual * 100).toFixed(2)
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TerminalPanel>

        {/* Right-Top: Telemetry Key Metrics Block + Historical Vol & Shock Bars */}
        <TerminalPanel
          className="lg:col-span-4"
          title={`${symbol} · Vol Telemetry & History`}
          noPadding
        >
          <table className="w-full text-[11px] font-mono border-b border-[#162231] border-collapse">
            <thead className="bg-[#060a0f] text-slate-500 border-b border-[#162231]">
              <tr>
                <th className="text-left py-1 px-2">Measure</th>
                <th className="text-right py-1 px-2">Current</th>
                <th className="text-right py-1 px-2">Spec / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#111b27]">
              <tr>
                <td className="py-0.5 px-2 text-slate-300">GARCH(1,1) Cond Vol</td>
                <td className="py-0.5 px-2 text-right text-amber-300 font-semibold">{latestGarchVol.toFixed(2)}%</td>
                <td className="py-0.5 px-2 text-right text-slate-500">{garch.converged ? 'Converged' : 'Boundary'}</td>
              </tr>
              <tr>
                <td className="py-0.5 px-2 text-slate-300">Realised Vol (20d)</td>
                <td className="py-0.5 px-2 text-right text-sky-300 font-semibold">{latestRv20.toFixed(2)}%</td>
                <td className="py-0.5 px-2 text-right text-slate-500">{garch.nObs} sessions</td>
              </tr>
              <tr>
                <td className="py-0.5 px-2 text-slate-300">Persistence (&alpha; + &beta;)</td>
                <td className="py-0.5 px-2 text-right text-teal-300 font-semibold">{garch.persistence.toFixed(4)}</td>
                <td className="py-0.5 px-2 text-right text-slate-500">
                  &alpha;={garch.alpha} · &beta;={garch.beta}
                </td>
              </tr>
              <tr>
                <td className="py-0.5 px-2 text-slate-300">Gaussian vs Student-t LL</td>
                <td className="py-0.5 px-2 text-right text-slate-200">{garch.logLikelihood}</td>
                <td className="py-0.5 px-2 text-right text-emerald-400">
                  t(&nu;={garch.studentTNu}): {garch.studentTLogLikelihood}
                </td>
              </tr>
              <tr>
                <td className="py-0.5 px-2 text-slate-300">ARCH-LM Stat (p-val)</td>
                <td className="py-0.5 px-2 text-right text-slate-200">{garch.archLmStat}</td>
                <td className="py-0.5 px-2 text-right text-slate-400">p={garch.archLmPValue}</td>
              </tr>
            </tbody>
          </table>

          <div className="p-1.5">
            <PlotlyChart
              height={230}
              data={[
                {
                  x: dates,
                  y: sliced.map((s: any) => s.garchVolPct),
                  type: 'scatter',
                  mode: 'lines',
                  name: 'GARCH %',
                  line: { color: '#f59e0b', width: 1.8 },
                },
                {
                  x: dates,
                  y: sliced.map((s: any) => s.realisedVol20Pct),
                  type: 'scatter',
                  mode: 'lines',
                  name: 'RV20 %',
                  line: { color: '#38bdf8', width: 1.4 },
                },
                {
                  x: dates,
                  y: sliced.map((s: any) => s.benchmarkVolPct),
                  type: 'scatter',
                  mode: 'lines',
                  name: 'NIFTY50',
                  line: { color: '#10b981', width: 1.1, dash: 'dot' },
                },
                {
                  x: dates,
                  y: sliced.map((s: any) => Math.abs(s.returnPct ?? 0)),
                  type: 'bar',
                  yaxis: 'y2',
                  name: '|Ret %|',
                  marker: { color: 'rgba(45, 212, 191, 0.3)' },
                },
              ]}
              layout={{
                margin: { l: 38, r: 10, t: 16, b: 24 },
                yaxis: { title: 'Vol %', domain: [0.25, 1] },
                yaxis2: { domain: [0, 0.2], showgrid: false, title: '|r|' },
              }}
            />
          </div>
        </TerminalPanel>
      </div>

      {/* Reference-1 Bottom Cockpit Row: Screener + Abnormal Flow + Manual Parameter Calibration */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
        {/* Left-Bottom: Universe Volatility & Liquidity Screener */}
        <TerminalPanel
          className="lg:col-span-5"
          title="Universe Vol & Stress Screener"
          noPadding
        >
          <div className="max-h-[250px] overflow-auto">
            <table className="w-full text-[11px] font-mono border-collapse">
              <thead className="sticky top-0 bg-[#060a0f] text-slate-400 border-b border-[#162231]">
                <tr>
                  <th className="text-left py-1 px-2">Symbol</th>
                  <th className="text-right py-1 px-2">RV20 %</th>
                  <th className="text-right py-1 px-2">GARCH %</th>
                  <th className="text-right py-1 px-2">Spread</th>
                  <th className="text-right py-1 px-2">Liq Score</th>
                  <th className="text-left py-1 px-2">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#111b27]">
                {[...screenerRows]
                  .sort((a, b) => (b.garchVolPct ?? 0) - (a.garchVolPct ?? 0))
                  .map((r) => {
                    const spread = (r.garchVolPct ?? 0) - (r.realisedVolPct ?? 0);
                    const active = r.symbol === symbol;
                    return (
                      <tr
                        key={r.symbol}
                        onClick={() => onSelectSymbol?.(r.symbol)}
                        className={`cursor-pointer ${active ? 'bg-[#0e1c2c]' : 'hover:bg-[#0e1724]'}`}
                      >
                        <td className={`py-1 px-2 font-semibold ${active ? 'text-teal-300' : 'text-slate-100'}`}>
                          {r.symbol}
                        </td>
                        <td className="py-1 px-2 text-right text-sky-300">{r.realisedVolPct?.toFixed(1) ?? '—'}</td>
                        <td className="py-1 px-2 text-right text-amber-300">{r.garchVolPct?.toFixed(1) ?? '—'}</td>
                        <td className={`py-1 px-2 text-right ${spread >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                          {spread >= 0 ? `+${spread.toFixed(1)}` : spread.toFixed(1)}
                        </td>
                        <td className={`py-1 px-2 text-right font-semibold ${scoreColorClass(r.liquidityScore)}`}>
                          {r.liquidityScore.toFixed(1)}
                        </td>
                        <td className="py-1 px-2 text-slate-400 truncate max-w-[110px]">
                          {r.liquidityCategory}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </TerminalPanel>

        {/* Center-Bottom: Abnormal Flow & Volatility Shocks */}
        <TerminalPanel
          className="lg:col-span-4"
          title={`Abnormal Flow & Shocks · ${symbol}`}
          noPadding
        >
          <div className="max-h-[250px] overflow-auto">
            <table className="w-full text-[11px] font-mono border-collapse">
              <thead className="sticky top-0 bg-[#060a0f] text-slate-400 border-b border-[#162231]">
                <tr>
                  <th className="text-left py-1 px-2">Date</th>
                  <th className="text-right py-1 px-2">Ret %</th>
                  <th className="text-right py-1 px-2">AmiZ</th>
                  <th className="text-right py-1 px-2">VolZ</th>
                  <th className="text-right py-1 px-2">IF Anom</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#111b27]">
                {abnObs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-slate-500">
                      No extreme IF anomaly sessions flagged in current window.
                    </td>
                  </tr>
                ) : (
                  abnObs.map((o) => (
                    <tr key={o.date} className="hover:bg-[#0e1724]">
                      <td className="py-1 px-2 text-slate-400">{o.date}</td>
                      <td className={`py-1 px-2 text-right ${(o.returnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {o.returnPct != null ? `${o.returnPct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="py-1 px-2 text-right text-amber-300">{o.amihudZ?.toFixed(2) ?? '—'}</td>
                      <td className="py-1 px-2 text-right text-sky-300">{o.abnormalVolumeZ?.toFixed(2) ?? '—'}</td>
                      <td className="py-1 px-2 text-right text-red-400 font-semibold">{o.anomalyScore}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </TerminalPanel>

        {/* Right-Bottom: Manual GARCH(1,1) & Custom Window Calibration Desk */}
        <TerminalPanel
          className="lg:col-span-3"
          title="Manual GARCH & Window Engine"
          rightControls={<Sliders className="w-3 h-3 text-teal-400" />}
        >
          <div className="space-y-2 text-[11px] font-mono">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="block">
                <span className="text-[10px] text-slate-400">&omega; (Omega)</span>
                <input
                  type="number"
                  step="0.000001"
                  value={customOmega}
                  onChange={(e) => setCustomOmega(Number(e.target.value))}
                  className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Window W (Obs)</span>
                <input
                  type="number"
                  min={30}
                  max={1000}
                  value={customWindow}
                  onChange={(e) => setCustomWindow(Number(e.target.value))}
                  className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">&alpha; (ARCH shock)</span>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={0.5}
                  value={customAlpha}
                  onChange={(e) => setCustomAlpha(Number(e.target.value))}
                  className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">&beta; (Decay)</span>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={0.98}
                  value={customBeta}
                  onChange={(e) => setCustomBeta(Number(e.target.value))}
                  className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100"
                />
              </label>
            </div>

            <div className="flex gap-1.5">
              <button
                onClick={runCustomGarch}
                className="flex-1 py-1 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold text-[11px]"
              >
                Evaluate Manual Fit
              </button>
              <button
                onClick={() => {
                  setCustomOmega(Number(garch.omega.toFixed(7)));
                  setCustomAlpha(garch.alpha);
                  setCustomBeta(garch.beta);
                  setCustomWindow(Math.min(garch.nObs, 252));
                }}
                className="px-2 py-1 border border-[#162231] hover:border-slate-500 text-slate-300 text-[10px]"
              >
                Reset MLE
              </button>
            </div>

            {customGarchRes && (
              <div className="border-t border-[#162231] pt-1.5 space-y-1 text-[10px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Custom &alpha;+&beta;</span>
                  <span className={customGarchRes.persistence >= 0.99 ? 'text-red-400' : 'text-amber-300'}>
                    {customGarchRes.persistence}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Custom Cond Vol</span>
                  <span className="text-teal-300">{customGarchRes.latestCondVolAnnualPct}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Custom Uncond Vol</span>
                  <span className="text-slate-200">{customGarchRes.unconditionalVolAnnualPct}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Custom vs MLE LL</span>
                  <span className="text-slate-200">
                    {customGarchRes.logLikelihood} vs {garch.logLikelihood}
                  </span>
                </div>
              </div>
            )}
          </div>
        </TerminalPanel>
      </div>
    </div>
  );
};
