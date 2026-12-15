import { RefreshCw } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface StochasticLabViewProps {
  symbol: string;
  universe?: Array<{ symbol: string; companyName: string; isBenchmark: boolean }>;
  onSelectSymbol?: (sym: string) => void;
}

export const StochasticLabView: React.FC<StochasticLabViewProps> = ({
  symbol,
  universe = [],
  onSelectSymbol,
}) => {
  const [tab, setTab] = useState<'gbm' | 'ito' | 'empirical' | 'sde' | 'bm'>('gbm');

  // Calibrated real stock context
  const [stockSnap, setStockSnap] = useState<any>(null);
  const [empData, setEmpData] = useState<any>(null);

  // Brownian motion params
  const [bmParams, setBmParams] = useState({ nPaths: 25, nSteps: 100, horizonYears: 1, seed: 42 });
  const [bmData, setBmData] = useState<any>(null);

  // General SDE params (auto-calibrated to stock liquidity score or close price)
  const [sdePreset, setSdePreset] = useState<'liquidity_ou' | 'price_gbm' | 'custom'>('liquidity_ou');
  const [sdeParams, setSdeParams] = useState({
    sdeType: 'ornstein_uhlenbeck' as 'arithmetic' | 'ornstein_uhlenbeck' | 'cir' | 'gbm',
    x0: 35,
    driftParam: 4.5,
    diffusionParam: 14.0,
    meanReversionLevel: 35,
    nPaths: 25,
    nSteps: 126,
    horizonYears: 0.5,
    seed: 101,
  });
  const [sdeData, setSdeData] = useState<any>(null);

  // GBM & Ito params (auto-calibrated to active NSE stock!)
  const [gbmParams, setGbmParams] = useState({
    s0: 1500,
    mu: 0.12,
    sigma: 0.24,
    horizonDays: 126,
    nPaths: 250,
    seed: 77,
  });
  const [gbmData, setGbmData] = useState<any>(null);

  const calibrateToSymbol = (stk: any, emp: any) => {
    const latestInd = stk?.indicators?.[stk.indicators.length - 1];
    const latestClose = latestInd?.close ?? 1000;
    const empMu = emp?.muAnnual ?? 0.10;
    const empSig = emp?.sigmaAnnual ?? latestInd?.realisedVol20 ?? 0.24;
    setGbmParams((prev) => ({
      ...prev,
      s0: Number(latestClose.toFixed(2)),
      mu: Number(Math.max(-0.5, Math.min(0.8, empMu)).toFixed(4)),
      sigma: Number(Math.max(0.05, Math.min(1.0, empSig)).toFixed(4)),
    }));
    const curLiq = latestInd?.liquidityScore ?? 32;
    setSdePreset('liquidity_ou');
    setSdeParams((prev) => ({
      ...prev,
      sdeType: 'ornstein_uhlenbeck',
      x0: Number(curLiq.toFixed(1)),
      meanReversionLevel: 32,
      driftParam: 4.5,
      diffusionParam: 14.0,
    }));
  };

  useEffect(() => {
    Promise.all([
      apiGet(`/api/stock/${encodeURIComponent(symbol)}`).catch(() => null),
      apiGet(`/api/stochastic/empirical/${encodeURIComponent(symbol)}`).catch(() => null),
    ]).then(([stk, emp]) => {
      setStockSnap(stk);
      setEmpData(emp);
      calibrateToSymbol(stk, emp);
    });
  }, [symbol]);

  useEffect(() => {
    apiPost('/api/stochastic/brownian', bmParams).then(setBmData);
  }, [bmParams]);

  useEffect(() => {
    apiPost('/api/stochastic/sde', sdeParams).then(setSdeData);
  }, [sdeParams]);

  useEffect(() => {
    apiPost('/api/stochastic/gbm', gbmParams).then(setGbmData);
  }, [gbmParams]);

  const applySdePreset = (preset: 'liquidity_ou' | 'price_gbm' | 'custom') => {
    setSdePreset(preset);
    const latestInd = stockSnap?.indicators?.[stockSnap.indicators.length - 1];
    if (preset === 'liquidity_ou') {
      setSdeParams((p) => ({
        ...p,
        sdeType: 'ornstein_uhlenbeck',
        x0: Number((latestInd?.liquidityScore ?? 32).toFixed(1)),
        meanReversionLevel: 32,
        driftParam: 4.5,
        diffusionParam: 14.0,
        horizonYears: 0.5,
      }));
    } else if (preset === 'price_gbm') {
      setSdeParams((p) => ({
        ...p,
        sdeType: 'gbm',
        x0: Number((latestInd?.close ?? 1000).toFixed(2)),
        driftParam: Number((empData?.muAnnual ?? 0.12).toFixed(3)),
        diffusionParam: Number((empData?.sigmaAnnual ?? 0.25).toFixed(3)),
        meanReversionLevel: Number((latestInd?.close ?? 1000).toFixed(2)),
        horizonYears: 0.5,
      }));
    }
  };

  const latestClose = stockSnap?.indicators?.[stockSnap.indicators.length - 1]?.close;
  const garchVolLatest = stockSnap?.garchSummary?.latestCondVol;

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Calibrated Asset Banner + Sub-navigation */}
      <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'gbm', label: `GBM (${symbol})` },
            { id: 'ito', label: "Itô's Lemma" },
            { id: 'empirical', label: `Empirical ${symbol} vs GBM` },
            { id: 'sde', label: 'Mean-Reverting & General SDE' },
            { id: 'bm', label: 'Brownian W_t Diagnostics' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`px-2 py-1 whitespace-nowrap border ${
                tab === t.id
                  ? 'bg-[#0e1a28] text-teal-300 border-teal-500/40 font-semibold'
                  : 'text-slate-400 hover:text-slate-200 border-transparent'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          {universe.length > 0 && onSelectSymbol && (
            <select
              value={symbol}
              onChange={(e) => onSelectSymbol(e.target.value)}
              className="bg-[#04070c] border border-[#162231] px-1.5 py-0.5 text-teal-300"
            >
              {universe
                .filter((u) => !u.isBenchmark)
                .map((u) => (
                  <option key={u.symbol} value={u.symbol}>
                    {u.symbol}
                  </option>
                ))}
            </select>
          )}
          <span className="text-slate-400">
            SPOT: <strong className="text-slate-100">₹{latestClose?.toFixed(2) ?? '—'}</strong> · EMP &mu;:{' '}
            <strong className="text-sky-300">{empData ? `${(empData.muAnnual * 100).toFixed(1)}%` : '—'}</strong> · EMP &sigma;:{' '}
            <strong className="text-amber-300">{empData ? `${(empData.sigmaAnnual * 100).toFixed(1)}%` : '—'}</strong> · GARCH:{' '}
            <strong className="text-teal-300">{garchVolLatest ? `${(garchVolLatest * 100).toFixed(1)}%` : '—'}</strong>
          </span>
          <button
            onClick={() => calibrateToSymbol(stockSnap, empData)}
            className="flex items-center gap-1 px-2 py-0.5 border border-[#1d344d] bg-[#0a1420] hover:border-teal-400 text-teal-300"
            title="Reset parameters to active stock's empirical history"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            Calibrate to {symbol}
          </button>
        </div>
      </div>

      {/* GBM & Ito */}
      {(tab === 'gbm' || tab === 'ito') && gbmData && (
        <div className="space-y-1.5">
          <div className="bg-[#080c12] border border-[#162231] p-2.5 grid grid-cols-2 md:grid-cols-6 gap-2.5 text-[11px] font-mono">
            <label className="block">
              <span className="text-[10px] text-slate-400">Spot S₀ (INR)</span>
              <input
                type="number"
                step="0.5"
                value={gbmParams.s0}
                onChange={(e) => setGbmParams({ ...gbmParams, s0: Math.max(1, Number(e.target.value) || 1) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Annual Drift &mu; (dec)</span>
              <input
                type="number"
                step="0.01"
                value={gbmParams.mu}
                onChange={(e) => setGbmParams({ ...gbmParams, mu: Number(e.target.value) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-sky-300"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Annual Vol &sigma; (dec)</span>
              <input
                type="number"
                step="0.01"
                min="0.02"
                value={gbmParams.sigma}
                onChange={(e) => setGbmParams({ ...gbmParams, sigma: Math.max(0.02, Number(e.target.value)) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-amber-300"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Horizon (Sessions)</span>
              <input
                type="number"
                min={5}
                max={504}
                value={gbmParams.horizonDays}
                onChange={(e) => setGbmParams({ ...gbmParams, horizonDays: Math.max(5, Math.min(504, Number(e.target.value) || 20)) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Paths (10–1000)</span>
              <input
                type="number"
                min={10}
                max={1000}
                step={25}
                value={gbmParams.nPaths}
                onChange={(e) => setGbmParams({ ...gbmParams, nPaths: Math.max(10, Math.min(1000, Number(e.target.value) || 100)) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Seed</span>
              <input
                type="number"
                value={gbmParams.seed}
                onChange={(e) => setGbmParams({ ...gbmParams, seed: Number(e.target.value) || 1 })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100"
              />
            </label>
          </div>

          {tab === 'gbm' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
              <TerminalPanel
                title={`Geometric Brownian Motion — ${symbol} Calibration`}
                subtitle={`dS_t = μS_t dt + σS_t dW_t · S₀=₹${gbmParams.s0}, μ=${(gbmParams.mu * 100).toFixed(1)}%, σ=${(gbmParams.sigma * 100).toFixed(1)}%`}
              >
                <PlotlyChart
                  height={285}
                  data={[
                    ...gbmData.paths.slice(0, 25).map((p: number[]) => ({
                      x: gbmData.dayGrid,
                      y: p,
                      type: 'scatter',
                      mode: 'lines',
                      showlegend: false,
                      line: { width: 1, color: 'rgba(56,189,248,0.28)' },
                    })),
                    { x: gbmData.dayGrid, y: gbmData.expectedPath, type: 'scatter', mode: 'lines', name: 'Mean E[S_t] = S₀e^(μt)', line: { color: '#f59e0b', width: 2.2 } },
                    { x: gbmData.dayGrid, y: gbmData.medianPath, type: 'scatter', mode: 'lines', name: 'Median = S₀e^((μ-σ²/2)t)', line: { color: '#2dd4bf', width: 2, dash: 'dash' } },
                  ]}
                  layout={{ xaxis: { title: 'Trading Sessions Forward' }, yaxis: { title: 'Price (INR)' } }}
                />
              </TerminalPanel>

              <TerminalPanel title={`Terminal Distribution S_T (${gbmParams.horizonDays}d)`} subtitle="Log-normal price density across simulated sample paths">
                <PlotlyChart
                  height={285}
                  data={[{ x: gbmData.finalPrices, type: 'histogram', nbinsx: 40, marker: { color: '#2dd4bf' } }]}
                  layout={{ xaxis: { title: 'Terminal Price S_T (INR)' }, yaxis: { title: 'Path Frequency' } }}
                />
              </TerminalPanel>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
              <TerminalPanel title="Itô's Lemma Convexity Adjustment for ln(S_t)" subtitle="Empirical verification of -σ²/2 log-drift drag on active NSE calibration">
                <div className="space-y-2 text-[11px] font-mono text-slate-300 bg-[#04070c] p-3 border border-[#162231]">
                  <div>1. Asset SDE: <span className="text-teal-300">dS_t = μ S_t dt + σ S_t dW_t</span></div>
                  <div>2. Transform: <span className="text-sky-300">f(S) = ln(S)</span> &rarr; f&apos; = 1/S, f&apos;&apos; = -1/S²</div>
                  <div>3. Quadratic variation: <span className="text-amber-300">(dS_t)² = σ² S_t² dt</span></div>
                  <div className="p-2 bg-[#080c12] border border-teal-500/30 text-teal-300 font-semibold">
                    d ln(S_t) = (μ - σ²/2) dt + σ dW_t
                  </div>
                  <div className="pt-2 border-t border-[#162231] space-y-1">
                    <div className="flex justify-between"><span>Calibrated Arithmetic Drift &mu;:</span><span>{(gbmData.itoComparison.theoreticalArithmeticDrift * 100).toFixed(2)}%</span></div>
                    <div className="flex justify-between"><span>Itô Variance Drag (-&sigma;²/2):</span><span className="text-red-400">{(gbmData.itoComparison.itoCorrectionTerm * 100).toFixed(2)}%</span></div>
                    <div className="flex justify-between"><span>Theoretical Log-Drift (&mu; - &sigma;²/2):</span><span className="text-teal-300">{(gbmData.itoComparison.itoLogDrift * 100).toFixed(2)}%</span></div>
                    <div className="flex justify-between"><span>Simulated Sample Log-Drift:</span><span className="text-sky-300">{(gbmData.itoComparison.empiricalAnnualizedLogDrift * 100).toFixed(2)}%</span></div>
                    <div className="flex justify-between"><span>E[S_T] Theo vs Simulated Mean:</span><span>₹{gbmData.itoComparison.theoreticalExpectedFinalPrice} vs ₹{gbmData.itoComparison.empiricalMeanFinalPrice}</span></div>
                  </div>
                </div>
              </TerminalPanel>

              <TerminalPanel title="Horizon Log-Return Histogram ln(S_T / S₀)" subtitle="Centered around Itô drift (μ - σ²/2)T">
                <PlotlyChart
                  height={280}
                  data={[{ x: gbmData.logReturns.map((r: number) => r * 100), type: 'histogram', nbinsx: 35, marker: { color: '#f59e0b' } }]}
                  layout={{ xaxis: { title: 'Cumulative Log Return (%)' }, yaxis: { title: 'Path Count' } }}
                />
              </TerminalPanel>
            </div>
          )}
        </div>
      )}

      {/* Empirical vs GBM */}
      {tab === 'empirical' && empData && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-1.5 font-mono">
            <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Empirical Skewness</div>
              <div className="text-sm font-semibold text-slate-100">{empData.skewness}</div>
            </div>
            <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Excess Kurtosis (GBM=0)</div>
              <div className="text-sm font-semibold text-amber-300">{empData.excessKurtosis}</div>
            </div>
            <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">|r| &gt; 2&sigma; (Actual vs GBM)</div>
              <div className="text-sm font-semibold text-sky-300">
                {empData.tailProb2Sigma.actual}% vs {empData.tailProb2Sigma.gbm}%
              </div>
            </div>
            <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">|r| &gt; 3&sigma; (Actual vs GBM)</div>
              <div className="text-sm font-semibold text-red-400">
                {empData.tailProb3Sigma.actual}% vs {empData.tailProb3Sigma.gbm}%
              </div>
            </div>
            <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Sample Size</div>
              <div className="text-sm font-semibold text-slate-100">{empData.nObs} sessions</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
            <TerminalPanel title={`Observed ${symbol} Returns vs GBM Normal Simulation`} subtitle="Highlights sharper peak & tail departure from constant-vol GBM">
              <PlotlyChart
                height={275}
                data={[
                  { x: empData.actualPctReturns, type: 'histogram', nbinsx: 45, opacity: 0.65, name: `Actual ${symbol}`, marker: { color: '#2dd4bf' } },
                  { x: empData.simPctReturns, type: 'histogram', nbinsx: 45, opacity: 0.5, name: 'Simulated GBM Normal', marker: { color: '#f59e0b' } },
                ]}
                layout={{ barmode: 'overlay', xaxis: { title: 'Daily Log Return (%)' }, yaxis: { title: 'Count' } }}
              />
            </TerminalPanel>

            <TerminalPanel title={`Q-Q Tail Check: Actual ${symbol} vs Normal GBM`} subtitle="Non-linear wings quantify heavy-tail stress exposure missed by GBM">
              <PlotlyChart
                height={275}
                data={[
                  { x: empData.qqPoints.map((p: any) => p.theoretical), y: empData.qqPoints.map((p: any) => p.empirical), type: 'scatter', mode: 'markers', name: 'Empirical vs GBM', marker: { color: '#38bdf8', size: 5 } },
                  { x: [-5, 5], y: [-5, 5], type: 'scatter', mode: 'lines', name: '45° Gaussian Match', line: { color: '#ef4444', dash: 'dash', width: 1.2 } },
                ]}
                layout={{ xaxis: { title: 'Theoretical GBM Return (%)' }, yaxis: { title: `Actual ${symbol} Return (%)` } }}
              />
            </TerminalPanel>
          </div>
        </div>
      )}

      {/* General SDE */}
      {tab === 'sde' && sdeData && (
        <div className="space-y-1.5">
          <div className="bg-[#080c12] border border-[#162231] p-2.5 space-y-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-2 border-b border-[#162231] pb-2">
              <span className="text-slate-400">Calibrated Process Preset:</span>
              <button
                onClick={() => applySdePreset('liquidity_ou')}
                className={`px-2 py-0.5 border ${sdePreset === 'liquidity_ou' ? 'border-teal-500 text-teal-300 bg-teal-500/10' : 'border-[#162231] text-slate-400'}`}
              >
                {symbol} Mean-Reverting Liquidity Score (OU)
              </button>
              <button
                onClick={() => applySdePreset('price_gbm')}
                className={`px-2 py-0.5 border ${sdePreset === 'price_gbm' ? 'border-teal-500 text-teal-300 bg-teal-500/10' : 'border-[#162231] text-slate-400'}`}
              >
                {symbol} Price Diffusion (GBM)
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              <label className="block">
                <span className="text-[10px] text-slate-400">SDE Type</span>
                <select
                  value={sdeParams.sdeType}
                  onChange={(e) => {
                    setSdePreset('custom');
                    setSdeParams({ ...sdeParams, sdeType: e.target.value as any });
                  }}
                  className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-200"
                >
                  <option value="ornstein_uhlenbeck">Ornstein-Uhlenbeck (Mean-Rev)</option>
                  <option value="cir">CIR Square-Root Diffusion</option>
                  <option value="arithmetic">Arithmetic Brownian Motion</option>
                  <option value="gbm">Geometric Brownian Motion</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Initial State X₀</span>
                <input type="number" step="0.5" value={sdeParams.x0} onChange={(e) => setSdeParams({ ...sdeParams, x0: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Speed &kappa; / Drift &mu;</span>
                <input type="number" step="0.1" value={sdeParams.driftParam} onChange={(e) => setSdeParams({ ...sdeParams, driftParam: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Diffusion &sigma;</span>
                <input type="number" step="0.1" value={sdeParams.diffusionParam} onChange={(e) => setSdeParams({ ...sdeParams, diffusionParam: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Long-Run Target &theta;</span>
                <input type="number" step="0.5" value={sdeParams.meanReversionLevel} onChange={(e) => setSdeParams({ ...sdeParams, meanReversionLevel: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Horizon (Years)</span>
                <input type="number" step="0.1" min={0.1} max={3} value={sdeParams.horizonYears} onChange={(e) => setSdeParams({ ...sdeParams, horizonYears: Math.max(0.1, Number(e.target.value)) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
            </div>
          </div>

          <TerminalPanel
            title="Euler-Maruyama SDE Simulator: dX_t = a(X_t, t)dt + b(X_t, t)dW_t"
            subtitle="Configurable mean-reverting liquidity or asset diffusion trajectories"
          >
            <PlotlyChart
              height={315}
              data={sdeData.paths.map((p: number[]) => ({
                x: sdeData.tGrid,
                y: p,
                type: 'scatter',
                mode: 'lines',
                showlegend: false,
                line: { width: 1.2, color: 'rgba(56,189,248,0.5)' },
              }))}
              layout={{ xaxis: { title: 'Time t (Years)' }, yaxis: { title: 'State Variable X_t' } }}
            />
          </TerminalPanel>
        </div>
      )}

      {/* Brownian Motion Diagnostics */}
      {tab === 'bm' && bmData && (
        <div className="space-y-1.5">
          <div className="bg-[#080c12] border border-[#162231] p-2.5 grid grid-cols-2 md:grid-cols-4 gap-2.5 text-[11px] font-mono">
            <label className="block">
              <span className="text-[10px] text-slate-400">Sample Paths</span>
              <input type="number" min={5} max={150} value={bmParams.nPaths} onChange={(e) => setBmParams({ ...bmParams, nPaths: Number(e.target.value) || 25 })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Time Steps</span>
              <input type="number" min={10} max={252} value={bmParams.nSteps} onChange={(e) => setBmParams({ ...bmParams, nSteps: Number(e.target.value) || 100 })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Horizon T (Years)</span>
              <input type="number" step="0.25" min={0.1} max={3} value={bmParams.horizonYears} onChange={(e) => setBmParams({ ...bmParams, horizonYears: Number(e.target.value) || 1 })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Random Seed</span>
              <input type="number" value={bmParams.seed} onChange={(e) => setBmParams({ ...bmParams, seed: Number(e.target.value) || 1 })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
            </label>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
            <TerminalPanel title="Standard Brownian Motion Sample Paths W_t" subtitle="Quadratic variation E[W_t²] = t">
              <PlotlyChart
                height={240}
                data={bmData.paths.map((p: number[], i: number) => ({
                  x: bmData.tGrid,
                  y: p,
                  type: 'scatter',
                  mode: 'lines',
                  showlegend: false,
                  line: { width: 1.1, color: i % 2 === 0 ? 'rgba(45,212,191,0.55)' : 'rgba(56,189,248,0.4)' },
                }))}
                layout={{ xaxis: { title: 'Time t (years)' }, yaxis: { title: 'W_t' } }}
              />
            </TerminalPanel>

            <TerminalPanel title="Variance Scaling Verification: Empirical Var(W_t) vs t" subtitle={`ΔW Std: Emp ${bmData.empiricalIncrementStd} vs √Δt ${bmData.theoreticalIncrementStd}`}>
              <PlotlyChart
                height={240}
                data={[
                  { x: bmData.tGrid, y: bmData.theoreticalVarByTime, type: 'scatter', mode: 'lines', name: 'Theo Var = t', line: { color: '#f59e0b', width: 2, dash: 'dash' } },
                  { x: bmData.tGrid, y: bmData.empiricalVarByTime, type: 'scatter', mode: 'lines', name: 'Sample Var(W_t)', line: { color: '#2dd4bf', width: 2 } },
                  { x: bmData.tGrid, y: bmData.empiricalMeanByTime, type: 'scatter', mode: 'lines', name: 'Sample Mean', line: { color: '#94a3b8', width: 1.2 } },
                ]}
                layout={{ xaxis: { title: 'Time t' }, yaxis: { title: 'Mean / Variance' } }}
              />
            </TerminalPanel>
          </div>
        </div>
      )}
    </div>
  );
};
