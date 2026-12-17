import { FileDown } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

export const QuantitativeResearchView: React.FC = () => {
  const [evals, setEvals] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const load = () => {
    setLoading(true);
    setError(null);
    apiGet('/api/evaluation?split=test')
      .then((res) => setEvals(res.evaluations ?? []))
      .catch((err: any) => setError(err?.message ?? 'Failed to load empirical ablation data'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  if (error) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load research ablations: {error}</span>
        <button onClick={load} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (loading || evals.length === 0) {
    return <div className="p-4 text-xs text-slate-400">Loading empirical research ablations...</div>;
  }

  const findEval = (h: 'short' | 'medium', m: string, fs: string) =>
    evals.find((e) => e.horizon === h && e.modelName === m && e.featureSet === fs);

  const shortLiq = findEval('short', 'gbdt_xgboost', 'liquidity_only');
  const shortGarch = findEval('short', 'gbdt_xgboost', 'liquidity_garch');
  const shortRegime = findEval('short', 'gbdt_xgboost', 'liquidity_regime');
  const shortComb = findEval('short', 'gbdt_xgboost', 'combined');
  const shortLog = findEval('short', 'regularised_logistic', 'combined');
  const shortRf = findEval('short', 'random_forest', 'combined');
  const shortBaseFreq = findEval('short', 'baseline_frequency', 'combined');
  const shortBasePers = findEval('short', 'baseline_persistence', 'combined');
  const medComb = findEval('medium', 'gbdt_xgboost', 'combined');

  const questions = [
    {
      q: '1. Does GARCH(1,1) improve prediction over liquidity-only features?',
      answer:
        shortGarch && shortLiq
          ? shortGarch.metrics.rocAuc > shortLiq.metrics.rocAuc
            ? `Yes (+${((shortGarch.metrics.rocAuc - shortLiq.metrics.rocAuc) * 100).toFixed(2)} pts ROC-AUC; PR-AUC ${shortGarch.metrics.prAuc.toFixed(3)} vs ${shortLiq.metrics.prAuc.toFixed(3)}).`
            : `Marginal or negative change on test split (ROC-AUC ${shortGarch.metrics.rocAuc.toFixed(3)} vs ${shortLiq.metrics.rocAuc.toFixed(3)}; Brier ${shortGarch.metrics.brierScore.toFixed(3)} vs ${shortLiq.metrics.brierScore.toFixed(3)}).`
          : 'Unavailable',
    },
    {
      q: '2. Do HMM regime & Isolation Forest features add predictive information?',
      answer:
        shortRegime && shortLiq
          ? `Liquidity+Regime ROC-AUC: ${shortRegime.metrics.rocAuc.toFixed(3)} (vs Liquidity-Only ${shortLiq.metrics.rocAuc.toFixed(3)}); Combined ROC-AUC: ${shortComb?.metrics.rocAuc.toFixed(3)}.`
          : 'Unavailable',
    },
    {
      q: '3. Does GBDT/XGBoost outperform Regularised Logistic Regression?',
      answer:
        shortComb && shortLog
          ? shortComb.metrics.rocAuc > shortLog.metrics.rocAuc
            ? `GBDT achieves ROC-AUC ${shortComb.metrics.rocAuc.toFixed(3)} / Brier ${shortComb.metrics.brierScore.toFixed(3)} vs Logistic ${shortLog.metrics.rocAuc.toFixed(3)} / Brier ${shortLog.metrics.brierScore.toFixed(3)}.`
            : `Logistic Regression matches or outperforms GBDT on this sample (${shortLog.metrics.rocAuc.toFixed(3)} vs ${shortComb.metrics.rocAuc.toFixed(3)}), highlighting linear feature signal.`
          : 'Unavailable',
    },
    {
      q: '4. Does Random Forest improve performance?',
      answer:
        shortRf && shortLog
          ? `Random Forest ROC-AUC: ${shortRf.metrics.rocAuc.toFixed(3)}, PR-AUC: ${shortRf.metrics.prAuc.toFixed(3)}, Brier: ${shortRf.metrics.brierScore.toFixed(3)}.`
          : 'Unavailable',
    },
    {
      q: '5. Is Short-Term (1–5d) prediction more reliable than Medium-Term (6–20d)?',
      answer:
        shortComb && medComb
          ? `Short-Term ROC-AUC ${shortComb.metrics.rocAuc.toFixed(3)} (Brier ${shortComb.metrics.brierScore.toFixed(3)}) vs Medium-Term ROC-AUC ${medComb.metrics.rocAuc.toFixed(3)} (Brier ${medComb.metrics.brierScore.toFixed(3)}).`
          : 'Unavailable',
    },
    {
      q: '6. Does the ML model outperform simple baselines?',
      answer:
        shortComb && shortBaseFreq && shortBasePers
          ? `GBDT ROC-AUC ${shortComb.metrics.rocAuc.toFixed(3)} vs Persistence Baseline ${shortBasePers.metrics.rocAuc.toFixed(3)} & Frequency Baseline ${shortBaseFreq.metrics.rocAuc.toFixed(3)}.`
          : 'Unavailable',
    },
  ];

  const downloadResearchReport = () => {
    const md = `# NSE Stochastic Liquidity Intelligence & Multi-Horizon Stress Prediction — Empirical Research Report

Generated: ${new Date().toISOString()}

## 1. Research Questions & Empirical Answers (Out-of-Sample Chronological Test Split)
${questions.map((item) => `### ${item.q}\n- **Result:** ${item.answer}\n`).join('\n')}

## 2. Full Test Evaluation Matrix
| Horizon | Model | Feature Set | ROC-AUC | PR-AUC | Brier | Precision | Recall | Base Rate |
|---|---|---|---|---|---|---|---|---|
${evals
  .map(
    (e) =>
      `| ${e.horizon} | ${e.modelName} | ${e.featureSet} | ${e.metrics.rocAuc} | ${e.metrics.prAuc} | ${e.metrics.brierScore} | ${e.metrics.precision} | ${e.metrics.recall} | ${e.metrics.baseRate} |`
  )
  .join('\n')}

## 3. Documented Limitations
- Daily EOD OHLCV data does not expose limit order-book depth, bid-ask spread, or intraday queue dynamics.
- Amihud illiquidity is a daily price-impact proxy.
- When NSE Bhavcopy CSV is not uploaded, turnover is approximated as Close * Volume and delivery percentage is unavailable.
- Feature importance reflects statistical association in the training window, not causal structure.
`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SLIT_NSE_Research_Report.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const ablationSets = ['liquidity_only', 'liquidity_garch', 'liquidity_regime', 'combined'];
  const ablationShort = ablationSets.map((fs) => findEval('short', 'gbdt_xgboost', fs));
  const ablationMed = ablationSets.map((fs) => findEval('medium', 'gbdt_xgboost', fs));

  return (
    <div className="p-3 space-y-3">
      <div className="bg-[#101622] border border-[#1e293b] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 font-display">
            Empirical Ablation & Hypothesis Testing Lab
          </h2>
          <p className="text-xs text-slate-400">
            Strictly chronological walk-forward validation with 20-session purge gap separating train, validation, and test windows.
          </p>
        </div>
        <button
          onClick={downloadResearchReport}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium rounded-sm whitespace-nowrap"
        >
          <FileDown className="w-3.5 h-3.5" />
          Download Research Report (.md)
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <TerminalPanel title="Feature-Set Ablation: ROC-AUC (GBDT Out-of-Sample)" subtitle="Comparing Liquidity-Only vs +GARCH vs +Regimes vs Combined">
          <PlotlyChart
            height={250}
            data={[
              { x: ablationSets, y: ablationShort.map((e) => e?.metrics.rocAuc ?? 0), type: 'bar', name: 'Short-Term (1–5d)', marker: { color: '#2dd4bf' } },
              { x: ablationSets, y: ablationMed.map((e) => e?.metrics.rocAuc ?? 0), type: 'bar', name: 'Medium-Term (6–20d)', marker: { color: '#38bdf8' } },
            ]}
            layout={{ barmode: 'group', yaxis: { title: 'ROC-AUC', range: [0.4, 1.0] } }}
          />
        </TerminalPanel>

        <TerminalPanel title="Empirical Answers to Core Research Questions" subtitle="Directly computed from stored test-split evaluations">
          <div className="space-y-2.5 text-xs">
            {questions.map((item) => (
              <div key={item.q} className="border-b border-[#1e293b] pb-2">
                <div className="font-semibold text-slate-200">{item.q}</div>
                <div className="text-teal-300/90 font-mono text-[11px] mt-0.5">{item.answer}</div>
              </div>
            ))}
          </div>
        </TerminalPanel>
      </div>

      <TerminalPanel title="Complete Out-of-Sample Ablation Matrix (Test Split)" subtitle="Honest reporting across all 6 model families and 4 feature sets">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1e293b] text-slate-400 text-[11px]">
                <th className="py-2 px-2">Horizon</th>
                <th className="py-2 px-2">Model Family</th>
                <th className="py-2 px-2">Feature Set</th>
                <th className="py-2 px-2 text-right">ROC-AUC</th>
                <th className="py-2 px-2 text-right">PR-AUC</th>
                <th className="py-2 px-2 text-right">Brier</th>
                <th className="py-2 px-2 text-right">Precision</th>
                <th className="py-2 px-2 text-right">Recall</th>
                <th className="py-2 px-2 text-right">F1</th>
                <th className="py-2 px-2 text-right">Base Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]/60 font-mono">
              {evals.map((e, idx) => (
                <tr key={idx} className="h-8 hover:bg-[#151d2e]">
                  <td className="px-2">{e.horizon === 'short' ? '1–5d' : '6–20d'}</td>
                  <td className="px-2 text-slate-200">{e.modelName}</td>
                  <td className="px-2 text-slate-400">{e.featureSet}</td>
                  <td className="px-2 text-right text-teal-300">{e.metrics.rocAuc.toFixed(3)}</td>
                  <td className="px-2 text-right">{e.metrics.prAuc.toFixed(3)}</td>
                  <td className="px-2 text-right">{e.metrics.brierScore.toFixed(3)}</td>
                  <td className="px-2 text-right">{(e.metrics.precision * 100).toFixed(1)}%</td>
                  <td className="px-2 text-right">{(e.metrics.recall * 100).toFixed(1)}%</td>
                  <td className="px-2 text-right">{e.metrics.f1.toFixed(3)}</td>
                  <td className="px-2 text-right text-slate-400">{(e.metrics.baseRate * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TerminalPanel>
    </div>
  );
};
