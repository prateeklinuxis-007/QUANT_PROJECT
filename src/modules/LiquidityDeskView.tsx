import React, { useEffect, useState } from 'react';
import { apiGet, formatMoney, scoreColorClass } from '../api';
import { ColumnDef, DataTable } from '../components/DataTable';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface LiquidityDeskViewProps {
  onSelectSymbol: (symbol: string) => void;
}

export const LiquidityDeskView: React.FC<LiquidityDeskViewProps> = ({ onSelectSymbol }) => {
  const [data, setData] = useState<any>(null);
  const [selectedRow, setSelectedRow] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLiquidity = () => {
    setError(null);
    apiGet('/api/liquidity/universe')
      .then((res) => {
        setData(res);
        if (res.securities?.length > 0) {
          const sorted = [...res.securities].sort((a, b) => b.liquidityScore - a.liquidityScore);
          setSelectedRow(sorted[0]);
        }
      })
      .catch((err) => setError(err?.message ?? 'Failed to load liquidity universe'));
  };

  useEffect(() => {
    loadLiquidity();
  }, []);

  if (error) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-sm text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={loadLiquidity} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium">Retry</button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-sm text-slate-400">Loading Liquidity Analytics...</div>;
  }

  const { methodology, securities } = data;

  const columns: ColumnDef<any>[] = [
    {
      key: 'symbol',
      label: 'Symbol',
      sortValue: (r) => r.symbol,
      render: (r) => (
        <div>
          <span className="font-mono font-semibold text-slate-100">{r.symbol}</span>
          <span className="text-[10px] text-sky-400 ml-1.5">{r.exchange ?? 'NSE'}</span>
          <span className="text-[10px] text-slate-500 ml-1">· {r.sector}</span>
        </div>
      ),
    },
    {
      key: 'close',
      label: 'Last Price',
      align: 'right',
      sortValue: (r) => r.close,
      render: (r) => formatMoney(r.close, r.currency),
    },
    {
      key: 'liquidityScore',
      label: 'Liq Score',
      align: 'right',
      sortValue: (r) => r.liquidityScore,
      render: (r) => (
        <span className={`font-semibold ${scoreColorClass(r.liquidityScore)}`}>
          {r.liquidityScore.toFixed(1)}
        </span>
      ),
    },
    {
      key: 'liquidityCategory',
      label: 'Condition',
      sortValue: (r) => r.liquidityScore,
      render: (r) => <span className={scoreColorClass(r.liquidityScore)}>{r.liquidityCategory}</span>,
    },
    {
      key: 'amihudZ',
      label: 'Amihud Z',
      align: 'right',
      sortValue: (r) => r.amihudZ ?? -99,
      render: (r) => (r.amihudZ != null ? r.amihudZ.toFixed(2) : '—'),
    },
    {
      key: 'relVolume20',
      label: 'Rel Vol (20d)',
      align: 'right',
      sortValue: (r) => r.relVolume20 ?? 0,
      render: (r) => (r.relVolume20 != null ? `${r.relVolume20.toFixed(2)}x` : '—'),
    },
    {
      key: 'turnoverChange20',
      label: 'Turn Chg 20d',
      align: 'right',
      sortValue: (r) => r.turnoverChange20 ?? 0,
      render: (r) =>
        r.turnoverChange20 != null ? (
          <span className={r.turnoverChange20 < -0.2 ? 'text-amber-400' : 'text-slate-300'}>
            {(r.turnoverChange20 * 100).toFixed(1)}%
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'realisedVol20',
      label: 'RV 20d (%)',
      align: 'right',
      sortValue: (r) => r.realisedVol20 ?? 0,
      render: (r) => (r.realisedVol20 != null ? `${(r.realisedVol20 * 100).toFixed(1)}%` : '—'),
    },
    {
      key: 'anomalyScore',
      label: 'IF Anomaly',
      align: 'right',
      sortValue: (r) => r.anomalyScore,
      render: (r) => (
        <span className={r.anomalyScore >= 0.56 ? 'text-red-400 font-semibold' : 'text-slate-400'}>
          {r.anomalyScore.toFixed(3)}
        </span>
      ),
    },
    {
      key: 'action',
      label: 'Terminal',
      render: (r) => (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onSelectSymbol(r.symbol);
          }}
          className="text-[11px] text-teal-400 hover:underline font-mono"
        >
          Inspect &rarr;
        </button>
      ),
    },
  ];

  return (
    <div className="p-3 space-y-3">
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
        <div className="xl:col-span-2">
          <TerminalPanel
            title="Global & NSE Universe Daily Liquidity Matrix"
            subtitle="Click a row to inspect indicator score attribution; click Inspect to open Stock Research"
          >
            <DataTable
              rows={securities}
              columns={columns}
              initialSortKey="liquidityScore"
              initialSortDir="desc"
              pageSize={15}
              exportFilename="nse_daily_liquidity_matrix.csv"
              onRowClick={(r) => setSelectedRow(r)}
            />
          </TerminalPanel>
        </div>

        <div className="space-y-3">
          {selectedRow && (
            <TerminalPanel
              title={`Score Attribution — ${selectedRow.symbol}`}
              subtitle={`Date: ${selectedRow.date} · Score: ${selectedRow.liquidityScore.toFixed(1)} (${selectedRow.liquidityCategory}) · ${selectedRow.liquidityPercentile}th pct`}
              rightControls={
                <button
                  onClick={() => onSelectSymbol(selectedRow.symbol)}
                  className="text-[11px] text-teal-400 hover:underline px-1.5"
                >
                  Open Stock
                </button>
              }
            >
              <PlotlyChart
                height={210}
                data={[
                  {
                    type: 'bar',
                    orientation: 'h',
                    y: selectedRow.contributions.map((c: any) => c.label),
                    x: selectedRow.contributions.map((c: any) => c.weightedImpact),
                    marker: {
                      color: selectedRow.contributions.map((c: any) =>
                        c.weightedImpact > 0 ? '#f59e0b' : '#2dd4bf'
                      ),
                    },
                  },
                ]}
                layout={{
                  margin: { l: 145, r: 16, t: 10, b: 32 },
                  xaxis: { title: 'Weighted Z-Contribution to Stress Score' },
                }}
              />
              <div className="mt-2 border-t border-[#1e293b] pt-2 text-[11px] text-slate-400 space-y-1">
                <p>
                  <strong className="text-slate-200">Turnover Note:</strong>{' '}
                  {selectedRow.turnoverIsEstimated
                    ? 'Estimated from Close × Volume (EOD OHLCV feed). Upload NSE Bhavcopy CSV in Data Centre for exact INR turnover & delivery %.'
                    : 'Exact exchange turnover & delivery data loaded.'}
                </p>
              </div>
            </TerminalPanel>
          )}

          <TerminalPanel
            title="Liquidity Framework & Limitations"
            subtitle={methodology.version}
          >
            <div className="space-y-2.5 text-xs text-slate-300">
              <p className="text-slate-400 leading-relaxed">{methodology.description}</p>
              <div>
                <h4 className="text-[11px] font-semibold text-slate-200 mb-1">Indicator Weights</h4>
                <div className="space-y-1">
                  {methodology.weights.map((w: any) => (
                    <div key={w.key} className="flex justify-between text-[11px] border-b border-[#1e293b]/50 pb-1">
                      <span className="text-slate-300">{w.label}</span>
                      <span className="font-mono text-teal-400">{(w.weight * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="text-[11px] font-semibold text-amber-300 mb-1">Methodological Caveats</h4>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-400">
                  {methodology.caveats.map((c: string, i: number) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            </div>
          </TerminalPanel>
        </div>
      </div>
    </div>
  );
};
