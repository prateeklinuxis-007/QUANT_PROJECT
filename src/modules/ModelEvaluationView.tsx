import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface FeatureItem {
  key: string;
  label: string;
  group: 'liquidity' | 'garch' | 'regime';
}

const DEFAULT_FEATURES: FeatureItem[] = [
  { key: 'relVolume20', label: 'Relative Volume (20d)', group: 'liquidity' },
  { key: 'abnormalVolumeZ', label: 'Abnormal Volume Z', group: 'liquidity' },
  { key: 'turnoverChange20', label: 'Turnover Change vs 20d MA', group: 'liquidity' },
  { key: 'turnoverDeterioration', label: 'Turnover Deterioration', group: 'liquidity' },
  { key: 'amihudZ', label: 'Amihud Price-Impact Z', group: 'liquidity' },
  { key: 'amihudChange', label: 'Amihud 20d Change', group: 'liquidity' },
  { key: 'activityPersistence', label: 'Contraction Persistence (5d)', group: 'liquidity' },
  { key: 'liquidityScore', label: 'Current Liquidity Score', group: 'liquidity' },
  { key: 'liquidityScoreDelta5', label: 'Liquidity Score 5d Trend', group: 'liquidity' },
  { key: 'garchVol', label: 'GARCH(1,1) Conditional Vol', group: 'garch' },
  { key: 'volShockZ', label: 'Realised Vol Shock Z', group: 'garch' },
  { key: 'rv5_rv20_ratio', label: 'Short/Med Vol Ratio (5d/20d)', group: 'garch' },
  { key: 'regimeStressProb', label: 'HMM Stress Regime Prob', group: 'regime' },
  { key: 'regimeElevatedProb', label: 'HMM Elevated Vol Prob', group: 'regime' },
  { key: 'anomalyScore', label: 'Isolation Forest Anomaly', group: 'regime' },
];

export const ModelEvaluationView: React.FC = () => {
  const [split, setSplit] = useState<'test' | 'validation'>('test');
  const [horizon, setHorizon] = useState<'short' | 'medium'>('short');
  const [modelName, setModelName] = useState<string>('gbdt_xgboost');
  const [featureSet, setFeatureSet] = useState<string>('combined');
  const [allEvals, setAllEvals] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Custom ML Lab state (pure on-demand training & chronological out-of-sample testing)
  const [featuresCatalog, setFeaturesCatalog] = useState<FeatureItem[]>(DEFAULT_FEATURES);
  const [universeSymbols, setUniverseSymbols] = useState<string[]>([]);
  const [labOpen, setLabOpen] = useState<boolean>(true);
  const [labScope, setLabScope] = useState<string>('universe');
  const [labModel, setLabModel] = useState<string>('gbdt_xgboost');
  const [labForwardDays, setLabForwardDays] = useState<number>(5);
  const [labTrainRatio, setLabTrainRatio] = useState<number>(0.65);
  const [labPurgeDays, setLabPurgeDays] = useState<number>(5);
  const [labThreshold, setLabThreshold] = useState<string>('');
  const [labL2, setLabL2] = useState<number>(0.08);
  const [labTrees, setLabTrees] = useState<number>(28);
  const [labDepth, setLabDepth] = useState<number>(3);
  const [labLr, setLabLr] = useState<number>(0.14);
  const [labFeatures, setLabFeatures] = useState<string[]>(DEFAULT_FEATURES.map((f) => f.key));
  const [labRunning, setLabRunning] = useState<boolean>(false);
  const [labError, setLabError] = useState<string | null>(null);
  const [labResult, setLabResult] = useState<any>(null);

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

  useEffect(() => {
    apiGet('/api/ml/features')
      .then((res) => {
        if (Array.isArray(res.features) && res.features.length > 0) {
          setFeaturesCatalog(res.features);
        }
      })
      .catch(() => undefined);
    apiGet('/api/status')
      .then((res) => {
        const syms = (res.universe ?? [])
          .filter((u: any) => !u.isBenchmark)
          .map((u: any) => u.symbol);
        setUniverseSymbols(syms);
      })
      .catch(() => undefined);
  }, []);

  const toggleFeature = (key: string) => {
    setLabFeatures((prev) =>
      prev.includes(key) ? (prev.length > 1 ? prev.filter((k) => k !== key) : prev) : [...prev, key]
    );
  };

  const applyFeaturePreset = (preset: 'all' | 'liquidity' | 'liq_garch' | 'liq_regime') => {
    if (preset === 'all') setLabFeatures(featuresCatalog.map((f) => f.key));
    else if (preset === 'liquidity') setLabFeatures(featuresCatalog.filter((f) => f.group === 'liquidity').map((f) => f.key));
    else if (preset === 'liq_garch') setLabFeatures(featuresCatalog.filter((f) => f.group !== 'regime').map((f) => f.key));
    else setLabFeatures(featuresCatalog.filter((f) => f.group !== 'garch').map((f) => f.key));
  };

  const runCustomLab = async () => {
    setLabRunning(true);
    setLabError(null);
    try {
      const payload: Record<string, any> = {
        scope: labScope,
        modelName: labModel,
        featureKeys: labFeatures,
        forwardDays: labForwardDays,
        trainRatio: labTrainRatio,
        purgeDays: labPurgeDays,
        l2Lambda: labL2,
        nTrees: labTrees,
        maxDepth: labDepth,
        learningRate: labLr,
      };
      if (labThreshold.trim() !== '') {
        payload.threshold = Number(labThreshold);
      }
      const res = await apiPost('/api/ml/custom-test', payload);
      setLabResult(res);
    } catch (err: any) {
      setLabError(err?.message ?? 'Custom ML experiment failed');
    } finally {
      setLabRunning(false);
    }
  };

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
      {/* Custom ML Training & Testing Lab */}
      <TerminalPanel
        title="Custom ML Model Lab — Train & Out-of-Sample Test (Pure TypeScript Engine)"
        subtitle="Configure symbol or full universe, model family, horizon, split, purge gap, threshold, hyperparameters & feature subset — zero look-ahead, zero fake stats"
        rightControls={
          <button
            onClick={() => setLabOpen((o) => !o)}
            className="text-[11px] font-mono px-2 py-0.5 border border-[#1e293b] text-slate-300 hover:border-teal-500"
          >
            {labOpen ? 'Collapse' : 'Open Lab'}
          </button>
        }
      >
        {labOpen && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2 font-mono">
              <label className="block">
                <span className="text-[10px] text-slate-400">Scope</span>
                <select value={labScope} onChange={(e) => setLabScope(e.target.value)} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-200">
                  <option value="universe">All Universe Stocks</option>
                  {universeSymbols.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] text-slate-400">ML Model</span>
                <select value={labModel} onChange={(e) => setLabModel(e.target.value)} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-200">
                  <option value="gbdt_xgboost">GBDT / XGBoost-Style</option>
                  <option value="random_forest">Random Forest</option>
                  <option value="regularised_logistic">Regularised Logistic (L2)</option>
                  <option value="logistic_regression">Logistic Regression</option>
                  <option value="baseline_persistence">Baseline: Persistence</option>
                  <option value="baseline_frequency">Baseline: Base Rate</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] text-slate-400">Forward Days</span>
                <input type="number" min={1} max={30} value={labForwardDays} onChange={(e) => setLabForwardDays(Math.max(1, Math.min(30, Number(e.target.value) || 5)))} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-100" />
              </label>

              <label className="block">
                <span className="text-[10px] text-slate-400">Train Split ({Math.round(labTrainRatio * 100)}%)</span>
                <input type="number" step="0.05" min={0.4} max={0.85} value={labTrainRatio} onChange={(e) => setLabTrainRatio(Math.max(0.4, Math.min(0.85, Number(e.target.value) || 0.65)))} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-100" />
              </label>

              <label className="block">
                <span className="text-[10px] text-slate-400">Purge Gap (d)</span>
                <input type="number" min={0} max={40} value={labPurgeDays} onChange={(e) => setLabPurgeDays(Math.max(0, Math.min(40, Number(e.target.value) || 0)))} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-100" />
              </label>

              <label className="block">
                <span className="text-[10px] text-slate-400">Threshold (auto if blank)</span>
                <input type="number" step="0.05" min={0.05} max={0.95} placeholder="Auto" value={labThreshold} onChange={(e) => setLabThreshold(e.target.value)} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-100" />
              </label>

              {(labModel === 'logistic_regression' || labModel === 'regularised_logistic') ? (
                <label className="block col-span-2">
                  <span className="text-[10px] text-slate-400">L2 Regularization (λ)</span>
                  <input type="number" step="0.01" min={0.0001} max={2} value={labL2} onChange={(e) => setLabL2(Number(e.target.value) || 0.01)} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-100" />
                </label>
              ) : (labModel === 'random_forest' || labModel === 'gbdt_xgboost') ? (
                <>
                  <label className="block">
                    <span className="text-[10px] text-slate-400">Trees / Rounds</span>
                    <input type="number" min={5} max={80} value={labTrees} onChange={(e) => setLabTrees(Math.max(5, Math.min(80, Number(e.target.value) || 28)))} className="w-full mt-0.5 bg-[#090d16] border border-[#1e293b] px-2 py-1 text-slate-100" />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-400">Depth {labModel === 'gbdt_xgboost' ? `/ LR (${labLr})` : ''}</span>
                    <div className="flex gap-1 mt-0.5">
                      <input type="number" min={2} max={6} value={labDepth} onChange={(e) => setLabDepth(Math.max(2, Math.min(6, Number(e.target.value) || 3)))} className="w-full bg-[#090d16] border border-[#1e293b] px-1.5 py-1 text-slate-100" />
                      {labModel === 'gbdt_xgboost' && (
                        <input type="number" step="0.02" min={0.01} max={0.5} value={labLr} onChange={(e) => setLabLr(Number(e.target.value) || 0.14)} className="w-full bg-[#090d16] border border-[#1e293b] px-1.5 py-1 text-slate-100" />
                      )}
                    </div>
                  </label>
                </>
              ) : (
                <div className="col-span-2 flex items-end pb-1 text-[10px] text-slate-400">
                  Reference baseline (no tuning hyperparameters).
                </div>
              )}
            </div>

            {/* Feature selector */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">
                  Features ({labFeatures.length}/{featuresCatalog.length} selected)
                </span>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                  <button type="button" onClick={() => applyFeaturePreset('all')} className="px-2 py-0.5 border border-[#1e293b] hover:border-teal-500 text-slate-300">All (15)</button>
                  <button type="button" onClick={() => applyFeaturePreset('liquidity')} className="px-2 py-0.5 border border-[#1e293b] hover:border-teal-500 text-slate-300">Liquidity Only</button>
                  <button type="button" onClick={() => applyFeaturePreset('liq_garch')} className="px-2 py-0.5 border border-[#1e293b] hover:border-teal-500 text-slate-300">Liq + GARCH</button>
                  <button type="button" onClick={() => applyFeaturePreset('liq_regime')} className="px-2 py-0.5 border border-[#1e293b] hover:border-teal-500 text-slate-300">Liq + Regime</button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {featuresCatalog.map((f) => {
                  const active = labFeatures.includes(f.key);
                  return (
                    <button
                      type="button"
                      key={f.key}
                      onClick={() => toggleFeature(f.key)}
                      className={`px-2 py-1 text-[10px] font-mono border transition-colors ${
                        active
                          ? 'bg-teal-500/20 border-teal-500/60 text-teal-200'
                          : 'bg-[#090d16] border-[#1e293b] text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={runCustomLab}
                disabled={labRunning}
                className="px-4 py-1.5 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-semibold text-xs rounded-sm"
              >
                {labRunning ? 'Training & Testing...' : 'Run Custom ML Backtest'}
              </button>
              <span className="text-[11px] text-slate-400">
                Runs strictly on historical observations in your DB without overwriting saved models.
              </span>
              {labError && <span className="text-[11px] text-red-400">{labError}</span>}
            </div>

            {labResult && (
              <div className="border border-[#1e293b] bg-[#090d16] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-teal-300 font-semibold">
                    Result: {labResult.config.modelName} on {labResult.config.scope} · +{labResult.config.forwardDays}d · Threshold {(labResult.config.threshold * 100).toFixed(0)}%
                  </span>
                  <span className="text-slate-400">
                    Train: {labResult.splits.trainSamples} rows ({labResult.splits.trainDateRange[0]} → {labResult.splits.trainDateRange[1]}) · Test: {labResult.splits.testSamples} rows ({labResult.splits.testDateRange[0]} → {labResult.splits.testDateRange[1]})
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-5 xl:grid-cols-10 gap-2">
                  {[
                    { label: 'ROC-AUC', val: labResult.metrics.rocAuc.toFixed(3), sub: `vs ${labResult.baselineMetrics.rocAuc.toFixed(3)} base` },
                    { label: 'PR-AUC', val: labResult.metrics.prAuc.toFixed(3), sub: `vs ${(labResult.metrics.baseRate).toFixed(3)} rate` },
                    { label: 'Brier', val: labResult.metrics.brierScore.toFixed(3), sub: `vs ${labResult.baselineMetrics.brierScore.toFixed(3)} base` },
                    { label: 'Log-Loss', val: (labResult.metrics.logLoss ?? 0).toFixed(3), sub: `vs ${(labResult.baselineMetrics.logLoss ?? 0).toFixed(3)}` },
                    { label: 'Accuracy', val: `${((labResult.metrics.accuracy ?? 0) * 100).toFixed(1)}%`, sub: `N=${labResult.metrics.nSamples}` },
                    { label: 'MCC', val: (labResult.metrics.mcc ?? 0).toFixed(3), sub: '[-1..+1]' },
                    { label: 'Precision', val: `${(labResult.metrics.precision * 100).toFixed(1)}%`, sub: `TP=${labResult.confusionMatrix.tp}` },
                    { label: 'Recall', val: `${(labResult.metrics.recall * 100).toFixed(1)}%`, sub: `FN=${labResult.confusionMatrix.fn}` },
                    { label: 'F1-Score', val: labResult.metrics.f1.toFixed(3), sub: `FP=${labResult.confusionMatrix.fp}` },
                    { label: 'ECE', val: labResult.metrics.calibrationError.toFixed(3), sub: `TN=${labResult.confusionMatrix.tn}` },
                  ].map((k) => (
                    <div key={k.label} className="bg-[#101622] border border-[#1e293b] px-2 py-1.5">
                      <div className="text-[10px] text-slate-400">{k.label}</div>
                      <div className="text-sm font-mono font-semibold text-slate-100">{k.val}</div>
                      <div className="text-[9px] font-mono text-slate-500">{k.sub}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <PlotlyChart
                    height={210}
                    data={[
                      { x: labResult.rocCurve.map((p: any) => p.fpr), y: labResult.rocCurve.map((p: any) => p.tpr), type: 'scatter', mode: 'lines', name: `Custom ROC (${labResult.metrics.rocAuc.toFixed(3)})`, line: { color: '#2dd4bf', width: 2 } },
                      { x: [0, 1], y: [0, 1], type: 'scatter', mode: 'lines', name: 'Random', line: { color: '#64748b', dash: 'dot', width: 1 } },
                    ]}
                    layout={{ title: { text: 'Custom Test ROC Curve', font: { size: 11, color: '#cbd5e1' } }, xaxis: { title: 'FPR', range: [0, 1] }, yaxis: { title: 'TPR', range: [0, 1] } }}
                  />
                  <PlotlyChart
                    height={210}
                    data={[
                      {
                        type: 'bar',
                        orientation: 'h',
                        y: [...labResult.featureImportance].slice(0, 10).reverse().map((f: any) => f.label),
                        x: [...labResult.featureImportance].slice(0, 10).reverse().map((f: any) => f.importance),
                        marker: { color: '#38bdf8' },
                      },
                    ]}
                    layout={{ title: { text: 'Top Feature Importance', font: { size: 11, color: '#cbd5e1' } }, margin: { l: 170, r: 16, t: 28, b: 28 }, xaxis: { title: 'Weight / Gain' } }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </TerminalPanel>

      {/* Precomputed Evaluation Controls */}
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
          { label: 'Accuracy / MCC', val: m.accuracy != null ? `${(m.accuracy * 100).toFixed(1)}% / ${(m.mcc ?? 0).toFixed(2)}` : `${(m.falsePositiveRate * 100).toFixed(1)}% FPR` },
          { label: 'ECE / Base Rate', val: `${m.calibrationError.toFixed(3)} / ${(m.baseRate * 100).toFixed(1)}%` },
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
