import React, { useEffect, useState } from 'react';
import { apiGet, sliceByDateRange } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface MarketRegimesViewProps {
  symbol: string;
  dateRange: '3M' | '6M' | '1Y' | '2Y' | 'ALL';
}

export const MarketRegimesView: React.FC<MarketRegimesViewProps> = ({ symbol, dateRange }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    setData(null);
    apiGet(`/api/regimes/${encodeURIComponent(symbol)}`)
      .then(setData)
      .catch((err: any) => setError(err?.message ?? 'Failed to load regime model'));
  };

  useEffect(() => {
    load();
  }, [symbol]);

  if (error) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load regime analysis for {symbol}: {error}</span>
        <button onClick={load} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (!data) {
    return <div className="p-4 text-xs text-slate-400">Fitting 3-state Gaussian HMM for {symbol}...</div>;
  }

  const combined = data.dates.map((date: string, i: number) => ({
    date,
    state: data.states[i],
    p0: data.stateProbs[i][0] ?? 0,
    p1: data.stateProbs[i][1] ?? 0,
    p2: data.stateProbs[i][2] ?? 0,
  }));
  const sliced = sliceByDateRange(combined, dateRange);
  const dates = sliced.map((r: any) => r.date);

  return (
    <div className="p-3 space-y-3">
      <div className="bg-[#0d131f] border border-[#1e293b] px-3 py-2 text-[11px] text-slate-300">
        <strong className="text-amber-300">Statistical Classification Notice:</strong> Hidden Markov Model states are inferred unsupervised from |Return|, 20d Realised Vol, log(Amihud), and Relative Volume. Interpretive labels are assigned only after inspecting empirical state averages below.
      </div>

      {/* State Characteristics Table */}
      <TerminalPanel title={`Inferred Regime Characteristics — ${symbol}`} subtitle="Empirical state averages computed prior to interpretive naming">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1e293b] text-slate-400 text-[11px]">
                <th className="py-2 px-2">Inferred State</th>
                <th className="py-2 px-2 text-right">Sessions</th>
                <th className="py-2 px-2 text-right">Share</th>
                <th className="py-2 px-2 text-right">Mean Vol (%)</th>
                <th className="py-2 px-2 text-right">Mean Amihud</th>
                <th className="py-2 px-2 text-right">Mean Rel Vol</th>
                <th className="py-2 px-2 text-right">Mean Liq Score</th>
                <th className="py-2 px-2 text-right">Avg Run (d)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]/60 font-mono">
              {data.stateStats.map((st: any) => (
                <tr key={st.stateIndex} className="h-9">
                  <td className="px-2 font-sans font-medium text-slate-100">{st.label}</td>
                  <td className="px-2 text-right">{st.count}</td>
                  <td className="px-2 text-right">{st.sharePct}%</td>
                  <td className="px-2 text-right">{st.meanVolAnnual}%</td>
                  <td className="px-2 text-right">{st.meanAmihud}</td>
                  <td className="px-2 text-right">{st.meanRelVol}x</td>
                  <td className="px-2 text-right text-teal-300">{st.meanLiquidityScore}</td>
                  <td className="px-2 text-right">{st.avgDurationSessions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TerminalPanel>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <TerminalPanel title="Posterior Regime Probability Timeline" subtitle="Forward-Backward state probabilities P(S_t = k | Observations)">
          <PlotlyChart
            height={250}
            data={[
              { x: dates, y: sliced.map((r: any) => r.p0), stackgroup: 'one', name: 'Regime 0 (Normal)', line: { color: '#10b981', width: 0.5 }, fillcolor: 'rgba(16,185,129,0.55)' },
              { x: dates, y: sliced.map((r: any) => r.p1), stackgroup: 'one', name: 'Regime 1 (Elevated Vol)', line: { color: '#f59e0b', width: 0.5 }, fillcolor: 'rgba(245,158,11,0.55)' },
              { x: dates, y: sliced.map((r: any) => r.p2), stackgroup: 'one', name: 'Regime 2 (High Stress)', line: { color: '#ef4444', width: 0.5 }, fillcolor: 'rgba(239,68,68,0.65)' },
            ]}
            layout={{ yaxis: { title: 'State Probability', range: [0, 1] } }}
          />
        </TerminalPanel>

        <TerminalPanel title="HMM Transition Probability Matrix" subtitle="Row = Current State t, Column = Next Session State t+1">
          <PlotlyChart
            height={250}
            data={[
              {
                z: data.transitionMatrix,
                x: ['To Regime 0', 'To Regime 1', 'To Regime 2'],
                y: ['From Regime 0', 'From Regime 1', 'From Regime 2'],
                text: data.transitionMatrix.map((row: number[]) => row.map((v) => v.toFixed(3))),
                texttemplate: '%{text}',
                type: 'heatmap',
                colorscale: [
                  [0, '#0f172a'],
                  [1, '#0d9488'],
                ],
                showscale: false,
              },
            ]}
            layout={{ margin: { l: 100, r: 20, t: 16, b: 36 }, yaxis: { autorange: 'reversed' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="Regime Duration Distribution (Sessions per Episode)" subtitle="Run-length histogram across inferred statistical regimes">
          <PlotlyChart
            height={230}
            data={[
              { x: data.durationsByState[0] ?? [], type: 'histogram', name: 'Regime 0', opacity: 0.7, marker: { color: '#10b981' } },
              { x: data.durationsByState[1] ?? [], type: 'histogram', name: 'Regime 1', opacity: 0.7, marker: { color: '#f59e0b' } },
              { x: data.durationsByState[2] ?? [], type: 'histogram', name: 'Regime 2', opacity: 0.7, marker: { color: '#ef4444' } },
            ]}
            layout={{ barmode: 'overlay', xaxis: { title: 'Episode Duration (Trading Sessions)' }, yaxis: { title: 'Episode Count' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="Regime-Wise ML Stress Prediction Performance (Test Split)" subtitle="ROC-AUC & Brier Score across inferred market regimes">
          <div className="space-y-2 text-xs">
            {(data.regimeWisePredictionPerf ?? []).map((ev: any) => (
              <div key={ev.horizon} className="border border-[#1e293b] p-2 bg-[#090d16]">
                <div className="font-semibold text-teal-300 mb-1">
                  {ev.horizon === 'short' ? 'Short-Term (1–5d)' : 'Medium-Term (6–20d)'} · {ev.modelName}
                </div>
                <table className="w-full text-[11px] font-mono">
                  <thead>
                    <tr className="text-slate-400 border-b border-[#1e293b]">
                      <th className="text-left py-1">Regime</th>
                      <th className="text-right">N</th>
                      <th className="text-right">Event Rate</th>
                      <th className="text-right">ROC-AUC</th>
                      <th className="text-right">Brier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ev.regimePerformance.map((rp: any) => (
                      <tr key={rp.regimeLabel} className="border-b border-[#1e293b]/40">
                        <td className="py-1 font-sans text-slate-200">{rp.regimeLabel}</td>
                        <td className="text-right">{rp.nSamples}</td>
                        <td className="text-right">{(rp.positiveRate * 100).toFixed(1)}%</td>
                        <td className="text-right">{rp.rocAuc.toFixed(3)}</td>
                        <td className="text-right">{rp.brier.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </TerminalPanel>
      </div>
    </div>
  );
};
