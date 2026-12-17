import React, { useEffect, useState } from 'react';
import { apiGet } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

export const ModelEvaluationView: React.FC = () => {
  const [split, setSplit] = useState<'test' | 'validation'>('test');
  const [horizon, setHorizon] = useState<'short' | 'medium'>('short');
  const [modelName, setModelName] = useState<string>('gbdt_xgboost');
  const [featureSet, setFeatureSet] = useState<string>('combined');
  const [allEvals, setAllEvals] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const load = () => {
    setLoading(true);
    setError(null);
    apiGet(`/api/evaluation?split=${split}`)
      .then((res) => setAllEvals(res.evaluations ?? []))
      .catch((err: any) => setError(err?.message ?? 'Failed to load model evaluation metrics'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [split]);

  const filteredByHorizon = allEvals.filter((e) => e.horizon === horizon);
  const selected =
    filteredByHorizon.find((e) => e.modelName === modelName && e.featureSet === featureSet) ??
    filteredByHorizon.find((e) => e.modelName === modelName) ??
    filteredByHorizon[0];

  if (error) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load evaluation metrics: {error}</span>
        <button onClick={load} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (loading || !selected) {
    return <div className="p-4 text-xs text-slate-400">Loading chronological model evaluation...</div>;
  }

  const m = selected.metrics;
  const combinedModels = filteredByHorizon.filter((e) => e.featureSet === 'combined');

  return (
    <div className="p-3 space-y-3">
      {/* Controls */}
      <div className="bg-[#101622] border border-[#1e293b] px-3 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex border border-[#1e293b]">
            <button onClick={() => setSplit('test')} className={`px-2.5 py-1 ${split === 'test' ? 'bg-teal-500/20 text-teal-300' : 'text-slate-400'}`}>
              Strict Out-of-Sample Test
            </button>
            <button onClick={() => setSplit('validation')} className={`px-2.5 py-1 ${split === 'validation' ? 'bg-teal-500/20 text-teal-300' : 'text-slate-400'}`}>
              Validation Split
            </button>
          </div>
          <div className="flex border border-[#1e293b]">
            <button onClick={() => setHorizon('short')} className={`px-2.5 py-1 ${horizon === 'short' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'}`}>
              1–5d Horizon
            </button>
            <button onClick={() => setHorizon('medium')} className={`px-2.5 py-1 ${horizon === 'medium' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'}`}>
              6–20d Horizon
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono">
          <select value={modelName} onChange={(e) => setModelName(e.target.value)} className="bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-200">
            <option value="gbdt_xgboost">GBDT / XGBoost-Style</option>
            <option value="random_forest">Random Forest</option>
            <option value="regularised_logistic">Regularised Logistic (L2)</option>
            <option value="logistic_regression">Logistic Regression</option>
            <option value="baseline_persistence">Baseline: Liquidity Persistence</option>
            <option value="baseline_frequency">Baseline: Historical Base Rate</option>
          </select>
          <select value={featureSet} onChange={(e) => setFeatureSet(e.target.value)} className="bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-200">
            <option value="combined">Combined (Liq + GARCH + Regime)</option>
            <option value="liquidity_garch">Liquidity + GARCH</option>
            <option value="liquidity_regime">Liquidity + Regime</option>
            <option value="liquidity_only">Liquidity Only</option>
          </select>
        </div>
      </div>

      {/* Classification Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
        {[
          { label: 'ROC-AUC', val: m.rocAuc.toFixed(3) },
          { label: 'PR-AUC', val: m.prAuc.toFixed(3) },
          { label: 'Brier Score', val: m.brierScore.toFixed(3) },
          { label: 'Precision', val: (m.precision * 100).toFixed(1) + '%' },
          { label: 'Recall', val: (m.recall * 100).toFixed(1) + '%' },
          { label: 'F1-Score', val: m.f1.toFixed(3) },
          { label: 'False Pos Rate', val: (m.falsePositiveRate * 100).toFixed(1) + '%' },
          { label: 'Calib ECE / Base', val: `${m.calibrationError.toFixed(3)} / ${(m.baseRate * 100).toFixed(1)}%` },
        ].map((item) => (
          <div key={item.label} className="bg-[#101622] border border-[#1e293b] px-3 py-2">
            <div className="text-[11px] text-slate-400">{item.label}</div>
            <div className="text-sm font-mono font-semibold text-slate-100 mt-0.5">{item.val}</div>
          </div>
        ))}
      </div>

      {/* Honest Warning if AUC is modest */}
      {m.rocAuc < 0.62 && (
        <div className="bg-amber-950/30 border border-amber-800/50 px-3 py-2 text-xs text-amber-200">
          <strong>Honest Diagnostic Notice:</strong> Out-of-sample ROC-AUC ({m.rocAuc.toFixed(3)}) indicates modest discriminative separation on {split} observations (N={m.nSamples}, positives={m.nPositives}). Model outputs should be treated as noisy probabilistic signals rather than deterministic forecasts.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* 1. ROC Curve */}
        <TerminalPanel title={`ROC Curve — ${selected.modelName} (${selected.featureSet})`} subtitle={`ROC-AUC = ${m.rocAuc.toFixed(3)} vs 0.500 random baseline`}>
          <PlotlyChart
            height={240}
            data={[
              { x: selected.rocCurve.map((p: any) => p.fpr), y: selected.rocCurve.map((p: any) => p.tpr), type: 'scatter', mode: 'lines', name: `ROC (${m.rocAuc.toFixed(3)})`, line: { color: '#2dd4bf', width: 2.2 } },
              { x: [0, 1], y: [0, 1], type: 'scatter', mode: 'lines', name: 'Random (0.500)', line: { color: '#64748b', dash: 'dot', width: 1 } },
            ]}
            layout={{ xaxis: { title: 'False Positive Rate', range: [0, 1] }, yaxis: { title: 'True Positive Rate', range: [0, 1] } }}
          />
        </TerminalPanel>

        {/* 2. Precision-Recall Curve */}
        <TerminalPanel title="Precision-Recall Curve" subtitle={`PR-AUC = ${m.prAuc.toFixed(3)} vs Base Rate ${(m.baseRate * 100).toFixed(1)}%`}>
          <PlotlyChart
            height={240}
            data={[
              { x: selected.prCurve.map((p: any) => p.recall), y: selected.prCurve.map((p: any) => p.precision), type: 'scatter', mode: 'lines', name: `PR (${m.prAuc.toFixed(3)})`, line: { color: '#f59e0b', width: 2.2 } },
              { x: [0, 1], y: [m.baseRate, m.baseRate], type: 'scatter', mode: 'lines', name: 'Base Rate', line: { color: '#64748b', dash: 'dot', width: 1 } },
            ]}
            layout={{ xaxis: { title: 'Recall', range: [0, 1] }, yaxis: { title: 'Precision', range: [0, 1] } }}
          />
        </TerminalPanel>

        {/* 3. Calibration Curve */}
        <TerminalPanel title="Reliability / Calibration Curve" subtitle={`Expected Calibration Error (ECE) = ${m.calibrationError.toFixed(4)}`}>
          <PlotlyChart
            height={240}
            data={[
              { x: selected.calibrationCurve.map((c: any) => c.meanPredicted), y: selected.calibrationCurve.map((c: any) => c.observedFreq), type: 'scatter', mode: 'lines+markers', name: 'Model Calibration', line: { color: '#38bdf8', width: 2 } },
              { x: [0, 1], y: [0, 1], type: 'scatter', mode: 'lines', name: 'Ideal Diagonal', line: { color: '#64748b', dash: 'dot', width: 1 } },
            ]}
            layout={{ xaxis: { title: 'Mean Predicted Probability' }, yaxis: { title: 'Observed Event Frequency' } }}
          />
        </TerminalPanel>

        {/* 4. Confusion Matrix + Predicted Probability Histogram */}
        <TerminalPanel title="Predicted Probability Distribution & Confusion Matrix" subtitle={`TP=${selected.confusionMatrix.tp} · FP=${selected.confusionMatrix.fp} · FN=${selected.confusionMatrix.fn} · TN=${selected.confusionMatrix.tn}`}>
          <PlotlyChart
            height={240}
            data={[
              { x: selected.probHistogram.map((b: any) => `${Math.round(b.binStart * 100)}–${Math.round(b.binEnd * 100)}%`), y: selected.probHistogram.map((b: any) => b.countNeg), type: 'bar', name: 'Non-Stress (y=0)', marker: { color: '#1e3a5f' } },
              { x: selected.probHistogram.map((b: any) => `${Math.round(b.binStart * 100)}–${Math.round(b.binEnd * 100)}%`), y: selected.probHistogram.map((b: any) => b.countPos), type: 'bar', name: 'Stress Event (y=1)', marker: { color: '#ef4444' } },
            ]}
            layout={{ barmode: 'stack', xaxis: { title: 'Predicted Probability Bin' }, yaxis: { title: 'Observation Count' } }}
          />
        </TerminalPanel>

        {/* 5. Feature Importance */}
        <TerminalPanel title="Global Feature Importance Ranking" subtitle="Relative split gain / standardized weight magnitude (does not imply causality)">
          <PlotlyChart
            height={260}
            data={[
              {
                type: 'bar',
                orientation: 'h',
                y: [...selected.featureImportance].reverse().map((f: any) => f.label),
                x: [...selected.featureImportance].reverse().map((f: any) => f.importance),
                marker: { color: '#2dd4bf' },
              },
            ]}
            layout={{ margin: { l: 175, r: 16, t: 10, b: 32 }, xaxis: { title: 'Relative Importance' } }}
          />
        </TerminalPanel>

        {/* 6. Model Comparison Chart */}
        <TerminalPanel title={`Model Family Comparison (${horizon === 'short' ? '1–5d' : '6–20d'} · Combined Features)`} subtitle="Out-of-sample ROC-AUC and PR-AUC vs Baselines">
          <PlotlyChart
            height={260}
            data={[
              { x: combinedModels.map((e) => e.modelName), y: combinedModels.map((e) => e.metrics.rocAuc), type: 'bar', name: 'ROC-AUC', marker: { color: '#2dd4bf' } },
              { x: combinedModels.map((e) => e.modelName), y: combinedModels.map((e) => e.metrics.prAuc), type: 'bar', name: 'PR-AUC', marker: { color: '#f59e0b' } },
            ]}
            layout={{ barmode: 'group', yaxis: { title: 'AUC Score', range: [0, 1] } }}
          />
        </TerminalPanel>

        {/* 7. Performance Across Historical Quarters */}
        <TerminalPanel title="Chronological Period Stability" subtitle="Out-of-sample Precision, Recall & Event Base Rate by Quarter" className="lg:col-span-2">
          <PlotlyChart
            height={220}
            data={[
              { x: selected.periodPerformance.map((p: any) => p.period), y: selected.periodPerformance.map((p: any) => p.precision), type: 'scatter', mode: 'lines+markers', name: 'Precision', line: { color: '#2dd4bf', width: 2 } },
              { x: selected.periodPerformance.map((p: any) => p.period), y: selected.periodPerformance.map((p: any) => p.recall), type: 'scatter', mode: 'lines+markers', name: 'Recall', line: { color: '#f59e0b', width: 2 } },
              { x: selected.periodPerformance.map((p: any) => p.period), y: selected.periodPerformance.map((p: any) => p.positiveRate), type: 'bar', name: 'Stress Event Rate', marker: { color: 'rgba(239,68,68,0.35)' } },
            ]}
            layout={{ yaxis: { title: 'Rate / Metric (0–1)', range: [0, 1] } }}
          />
        </TerminalPanel>
      </div>
    </div>
  );
};
