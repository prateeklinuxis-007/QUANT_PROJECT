import React, { useEffect, useState } from 'react';
import { apiGet } from '../api';
import { DataTable } from '../components/DataTable';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface LiquidityForecastViewProps {
  symbol: string;
  onSelectSymbol: (sym: string) => void;
}

export const LiquidityForecastView: React.FC<LiquidityForecastViewProps> = ({
  symbol,
  onSelectSymbol,
}) => {
  const [horizon, setHorizon] = useState<'short' | 'medium'>('short');
  const [modelName, setModelName] = useState<string>('gbdt_xgboost');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const loadForecast = () => {
    setError(null);
    apiGet(`/api/forecast?horizon=${horizon}&model=${modelName}&symbol=${encodeURIComponent(symbol)}`)
      .then(setData)
      .catch((err) => setError(err?.message ?? 'Failed to load liquidity forecast'));
  };

  useEffect(() => {
    loadForecast();
  }, [horizon, modelName, symbol]);

  if (error) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-sm text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={loadForecast} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium">Retry</button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-sm text-slate-400">Loading Liquidity Stress Forecast...</div>;
  }

  const { latestPrediction, symbolTimeline, crossStock, evaluation } = data;
  const threshold = latestPrediction?.threshold ?? 0.35;
  const baseRate = latestPrediction?.baseRate ?? evaluation?.metrics?.baseRate ?? 0.15;

  const falseWarnings = symbolTimeline.filter(
    (p: any) => p.actualLabel === 0 && p.predictedLabel === 1
  );
  const missedEvents = symbolTimeline.filter(
    (p: any) => p.actualLabel === 1 && p.predictedLabel === 0
  );

  return (
    <div className="p-3 space-y-3">
      {/* Horizon & Model Selector */}
      <div className="bg-[#101622] border border-[#1e293b] px-3 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setHorizon('short')}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm ${
              horizon === 'short'
                ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Short-Term Desk (Next 1–5 Trading Sessions)
          </button>
          <button
            onClick={() => setHorizon('medium')}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm ${
              horizon === 'medium'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Medium-Term Desk (Next 6–20 Trading Sessions)
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-400">Model Family:</span>
          <select
            value={modelName}
            onChange={(e) => setModelName(e.target.value)}
            className="bg-[#090d16] border border-[#1e293b] px-2 py-1 font-mono text-slate-200"
          >
            <option value="gbdt_xgboost">GBDT / XGBoost-Style</option>
            <option value="random_forest">Random Forest</option>
            <option value="regularised_logistic">Regularised Logistic (L2)</option>
            <option value="logistic_regression">Logistic Regression</option>
            <option value="baseline_persistence">Baseline: Persistence</option>
            <option value="baseline_frequency">Baseline: Base Rate</option>
          </select>
          <span className="hidden xl:inline text-[10px] text-slate-500">
            (Tune models in Model Eval → Custom ML Lab)
          </span>
        </div>
      </div>

      {/* Probability & Calibration Context Strip (Never presents probability as certainty) */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <div className="bg-[#101622] border border-[#1e293b] px-3 py-2">
          <div className="text-[11px] text-slate-400">{symbol} Stress Probability</div>
          <div className="text-base font-mono font-bold text-teal-300 mt-0.5">
            {latestPrediction ? `${(latestPrediction.prob * 100).toFixed(1)}%` : '—'}
          </div>
        </div>
        <div className="bg-[#101622] border border-[#1e293b] px-3 py-2">
          <div className="text-[11px] text-slate-400">Training Base Rate</div>
          <div className="text-sm font-mono font-semibold text-slate-200 mt-0.5">
            {(baseRate * 100).toFixed(1)}%
          </div>
        </div>
        <div className="bg-[#101622] border border-[#1e293b] px-3 py-2">
          <div className="text-[11px] text-slate-400">Decision Threshold</div>
          <div className="text-sm font-mono font-semibold text-amber-300 mt-0.5">
            {(threshold * 100).toFixed(1)}%
          </div>
        </div>
        <div className="bg-[#101622] border border-[#1e293b] px-3 py-2">
          <div className="text-[11px] text-slate-400">Out-of-Sample ROC-AUC</div>
          <div className="text-sm font-mono font-semibold text-slate-100 mt-0.5">
            {evaluation?.metrics?.rocAuc?.toFixed(3) ?? '—'}
          </div>
        </div>
        <div className="bg-[#101622] border border-[#1e293b] px-3 py-2">
          <div className="text-[11px] text-slate-400">Brier Score / ECE</div>
          <div className="text-sm font-mono font-semibold text-slate-100 mt-0.5">
            {evaluation?.metrics?.brierScore?.toFixed(3) ?? '—'} / {evaluation?.metrics?.calibrationError?.toFixed(3) ?? '—'}
          </div>
        </div>
        <div className="bg-[#101622] border border-[#1e293b] px-3 py-2">
          <div className="text-[11px] text-slate-400">Latest Date / Version</div>
          <div className="text-[11px] font-mono text-slate-300 mt-0.5 truncate">
            {latestPrediction?.date ?? '—'} · {horizon === 'short' ? '1–5d' : '6–20d'}
          </div>
        </div>
      </div>

      {/* Target Definition Notice */}
      <div className="bg-[#0d131f] border border-[#1e293b] px-3 py-2 text-[11px] text-slate-300">
        <strong className="text-teal-300">
          {horizon === 'short' ? 'Short-Term Target (t+1..t+5):' : 'Medium-Term Target (t+6..t+20):'}
        </strong>{' '}
        {horizon === 'short'
          ? 'Acute stress event defined by future Amihud Z >= Q85_train OR simultaneous turnover drop <= Q15_train with volatility shock >= Q80_train. Thresholds frozen strictly from chronological training split.'
          : 'Sustained deterioration event defined by >=5 of 15 sessions in [t+6..t+20] exceeding Q80_train Liquidity Score OR >=20% average turnover contraction alongside elevated Amihud >= Q80_train.'}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Historical Probability vs Actual Events */}
        <TerminalPanel
          title={`${symbol} Predicted Stress Probability vs Observed Events`}
          subtitle={`Out-of-sample test & live periods · False warnings: ${falseWarnings.length} · Missed events: ${missedEvents.length}`}
        >
          <PlotlyChart
            height={250}
            data={[
              {
                x: symbolTimeline.map((p: any) => p.date),
                y: symbolTimeline.map((p: any) => p.prob * 100),
                type: 'scatter',
                mode: 'lines',
                name: 'Predicted Stress Prob (%)',
                line: { color: '#2dd4bf', width: 2 },
              },
              {
                x: symbolTimeline.filter((p: any) => p.actualLabel === 1).map((p: any) => p.date),
                y: symbolTimeline.filter((p: any) => p.actualLabel === 1).map((p: any) => p.prob * 100),
                type: 'scatter',
                mode: 'markers',
                name: 'Observed Stress Event (y=1)',
                marker: { color: '#ef4444', size: 7, symbol: 'diamond' },
              },
              {
                x: symbolTimeline.map((p: any) => p.date),
                y: symbolTimeline.map(() => threshold * 100),
                type: 'scatter',
                mode: 'lines',
                name: 'Alert Threshold',
                line: { color: '#f59e0b', width: 1, dash: 'dash' },
              },
            ]}
            layout={{ yaxis: { title: 'Probability (%)', range: [0, 100] } }}
          />
        </TerminalPanel>

        {/* Signed Feature Contributions for Latest Prediction */}
        <TerminalPanel
          title={`Local Feature Contributions — ${symbol} (${latestPrediction?.date ?? ''})`}
          subtitle="Positive values increase estimated stress risk; negative values reduce it (association, not causation)"
        >
          {latestPrediction ? (
            <PlotlyChart
              height={250}
              data={[
                {
                  type: 'bar',
                  orientation: 'h',
                  y: latestPrediction.contributions.map((c: any) => c.label),
                  x: latestPrediction.contributions.map((c: any) => c.contribution),
                  marker: {
                    color: latestPrediction.contributions.map((c: any) =>
                      c.contribution >= 0 ? '#ef4444' : '#10b981'
                    ),
                  },
                },
              ]}
              layout={{
                margin: { l: 175, r: 16, t: 10, b: 32 },
                xaxis: { title: 'Log-Odds / Tree Path Contribution' },
              }}
            />
          ) : (
            <div className="text-xs text-slate-500 p-4">No latest prediction available.</div>
          )}
        </TerminalPanel>

        {/* Cross-Stock Predicted Stress Ranking */}
        <TerminalPanel
          title={`Cross-Stock ${horizon === 'short' ? '1–5d' : '6–20d'} Stress Probability Ranking`}
          subtitle="Click any security to inspect its research terminal"
        >
          <DataTable
            rows={crossStock}
            pageSize={10}
            exportFilename={`forecast_${horizon}_cross_stock.csv`}
            onRowClick={(r: any) => onSelectSymbol(r.symbol)}
            columns={[
              { key: 'symbol', label: 'Symbol', sortValue: (r: any) => r.symbol, render: (r: any) => <span className="font-mono font-semibold text-slate-100">{r.symbol}</span> },
              { key: 'date', label: 'Date', render: (r: any) => <span className="font-mono text-slate-400">{r.date}</span> },
              {
                key: 'prob',
                label: 'Stress Prob',
                align: 'right',
                sortValue: (r: any) => r.prob,
                render: (r: any) => (
                  <span className={r.prob >= r.threshold ? 'text-red-400 font-semibold' : 'text-teal-300'}>
                    {(r.prob * 100).toFixed(1)}%
                  </span>
                ),
              },
              {
                key: 'topDriver',
                label: 'Primary Risk Driver',
                render: (r: any) => (
                  <span className="text-[11px] text-slate-300">
                    {r.contributions?.[0]?.label ?? '—'}
                  </span>
                ),
              },
            ]}
          />
        </TerminalPanel>

        {/* Calibration + PR Curve + Confusion Matrix */}
        {evaluation && (
          <TerminalPanel
            title="Test-Set Reliability: Calibration & Precision-Recall"
            subtitle={`TP=${evaluation.confusionMatrix.tp} · FP=${evaluation.confusionMatrix.fp} · FN=${evaluation.confusionMatrix.fn} · TN=${evaluation.confusionMatrix.tn}`}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <PlotlyChart
                height={230}
                data={[
                  {
                    x: evaluation.calibrationCurve.map((c: any) => c.meanPredicted),
                    y: evaluation.calibrationCurve.map((c: any) => c.observedFreq),
                    type: 'scatter',
                    mode: 'lines+markers',
                    name: 'Observed Freq',
                    line: { color: '#2dd4bf', width: 2 },
                  },
                  {
                    x: [0, 1],
                    y: [0, 1],
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Perfect Calibration',
                    line: { color: '#64748b', dash: 'dot', width: 1 },
                  },
                ]}
                layout={{ xaxis: { title: 'Mean Pred Prob' }, yaxis: { title: 'Observed Freq' } }}
              />
              <PlotlyChart
                height={230}
                data={[
                  {
                    x: evaluation.prCurve.map((c: any) => c.recall),
                    y: evaluation.prCurve.map((c: any) => c.precision),
                    type: 'scatter',
                    mode: 'lines',
                    name: `PR-AUC ${evaluation.metrics.prAuc.toFixed(3)}`,
                    line: { color: '#f59e0b', width: 2 },
                  },
                ]}
                layout={{ xaxis: { title: 'Recall', range: [0, 1] }, yaxis: { title: 'Precision', range: [0, 1] } }}
              />
            </div>
          </TerminalPanel>
        )}
      </div>
    </div>
  );
};
