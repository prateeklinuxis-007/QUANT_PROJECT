import { Newspaper, RefreshCw, Sliders } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost, currencySymbol, downloadCsv, formatMoney, scoreColorClass, sliceByDateRange } from '../api';
import { PlotlyChart } from '../components/PlotlyChart';
import { TerminalPanel } from '../components/TerminalPanel';

interface StockResearchViewProps {
  symbol: string;
  dateRange: '3M' | '6M' | '1Y' | '2Y' | 'ALL';
  universe: Array<{ symbol: string; companyName: string; isBenchmark: boolean }>;
  onSelectSymbol: (sym: string) => void;
}

export const StockResearchView: React.FC<StockResearchViewProps> = ({
  symbol,
  dateRange,
  universe,
  onSelectSymbol,
}) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [liveQuote, setLiveQuote] = useState<any>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [compareSymbol, setCompareSymbol] = useState<string>('TCS');
  const [compareData, setCompareData] = useState<any>(null);
  const [newsItems, setNewsItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [priceChartType, setPriceChartType] = useState<'candlestick' | 'ohlc' | 'line' | 'area'>('candlestick');

  // Custom Liquidity Indicator Weights & Rolling Window Sandbox
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [weights, setWeights] = useState({
    amihudZ: 0.30,
    turnoverDeterioration: 0.25,
    volShockZ: 0.20,
    abnormalVolumeDiv: 0.15,
    activityPersistence: 0.10,
  });
  const [baselineDays, setBaselineDays] = useState(20);
  const [lookbackDays, setLookbackDays] = useState(126);
  const [customResult, setCustomResult] = useState<any>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  const fetchLive = async () => {
    setLiveLoading(true);
    try {
      const snap = await apiGet(`/api/market/live-quote/${encodeURIComponent(symbol)}?interval=5m`);
      setLiveQuote(snap);
    } catch {
      // Keep prior quote if offline
    } finally {
      setLiveLoading(false);
    }
  };

  const loadStock = () => {
    setLoading(true);
    setError(null);
    setCustomResult(null);
    setLiveQuote(null);
    apiGet(`/api/stock/${encodeURIComponent(symbol)}`)
      .then((res) => setData(res))
      .catch((err) => setError(err?.message ?? `Failed to load research data for ${symbol}`))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadStock();
    apiGet(`/api/news/${encodeURIComponent(symbol)}`)
      .then((res) => setNewsItems(res.items ?? []))
      .catch(() => setNewsItems([]));
    fetchLive();
    const timer = setInterval(fetchLive, 25000);
    return () => clearInterval(timer);
  }, [symbol]);

  useEffect(() => {
    if (compareSymbol === symbol) {
      const alt = universe.find((u) => !u.isBenchmark && u.symbol !== symbol);
      if (alt) setCompareSymbol(alt.symbol);
    }
  }, [symbol, universe]);

  useEffect(() => {
    if (!compareSymbol || compareSymbol === symbol) {
      setCompareData(null);
      return;
    }
    apiGet(`/api/stock/${encodeURIComponent(compareSymbol)}`)
      .then((res) => setCompareData(res))
      .catch(() => setCompareData(null));
  }, [compareSymbol, symbol]);

  const runCustomSandbox = () => {
    setSandboxError(null);
    apiPost(`/api/liquidity/${encodeURIComponent(symbol)}/custom`, {
      weights,
      baselineDays,
      lookbackDays,
    })
      .then(setCustomResult)
      .catch((err) => setSandboxError(err?.message ?? 'Custom calculation failed.'));
  };

  const handleIngestMissing = async () => {
    setLoading(true);
    setError(null);
    try {
      await apiPost('/api/universe/add', { symbol, range: '2y' });
      loadStock();
    } catch (err: any) {
      setError(err?.message ?? `Failed to ingest ${symbol} from Yahoo Finance`);
      setLoading(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-slate-400">Loading equity research for {symbol}...</div>;
  }

  if (error || !data) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 text-sm text-amber-100 flex flex-wrap items-center justify-between gap-4">
          <span>{error || `Unable to load ${symbol}.`}</span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleIngestMissing}
              className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium"
            >
              Ingest {symbol} (2Y Yahoo)
            </button>
            <button
              onClick={loadStock}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { meta, observations, indicators, garchSummary, currentRegime, latestShortPred, latestMediumPred } = data;
  const obs = sliceByDateRange(observations, dateRange);
  const inds = sliceByDateRange(indicators, dateRange);
  const latestInd = inds[inds.length - 1];
  const latestObs = obs[obs.length - 1];
  const hasDelivery = inds.some((d: any) => d.deliveryPct != null);

  const dates = inds.map((d: any) => d.date);
  const cmpInds = compareData ? sliceByDateRange(compareData.indicators, dateRange) : [];
  const curr = liveQuote?.currency || meta.currency || 'INR';
  const exch = liveQuote?.exchange || meta.exchange || 'NSE';
  const sym = currencySymbol(curr);
  const intradayBars: any[] = (liveQuote?.intradayBars ?? []).filter((b: any) => Number.isFinite(b?.close));
  const turnDivisor = curr === 'INR' ? 1e7 : 1e6;
  const turnUnit = curr === 'INR' ? 'Cr' : 'M';

  const buildPriceTraces = () => {
    const xDates = obs.map((o: any) => o.date);
    const volTrace = {
      x: xDates,
      y: obs.map((o: any) => o.volume),
      type: 'bar',
      yaxis: 'y2',
      name: 'Volume',
      marker: { color: 'rgba(56, 189, 248, 0.25)' },
    };

    if (priceChartType === 'candlestick' || priceChartType === 'ohlc') {
      return [
        {
          x: xDates,
          open: obs.map((o: any) => o.open),
          high: obs.map((o: any) => o.high),
          low: obs.map((o: any) => o.low),
          close: obs.map((o: any) => o.close),
          type: priceChartType,
          name: symbol,
          increasing: { line: { color: '#10b981' } },
          decreasing: { line: { color: '#ef4444' } },
        },
        volTrace,
      ];
    }

    return [
      {
        x: xDates,
        y: obs.map((o: any) => o.close),
        type: 'scatter',
        mode: 'lines',
        name: `${symbol} Close`,
        line: { color: '#14b8a6', width: 2 },
        ...(priceChartType === 'area' ? { fill: 'tonexty', fillcolor: 'rgba(20, 184, 166, 0.12)' } : {}),
      },
      volTrace,
    ];
  };

  return (
    <div className="space-y-4">
      {/* Asset Header Summary */}
      <div className="rounded-xl bg-[#0b111b] border border-slate-800/80 p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={symbol}
              onChange={(e) => onSelectSymbol(e.target.value)}
              className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-sm font-semibold text-teal-300 focus:outline-none focus:border-teal-500"
            >
              {universe
                .filter((u) => !u.isBenchmark)
                .map((u) => (
                  <option key={u.symbol} value={u.symbol}>
                    {u.symbol}
                  </option>
                ))}
            </select>
            <h2 className="text-base font-semibold text-slate-100">{meta.companyName}</h2>
            <span className="text-xs px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700/80 text-slate-300">
              {exch} · {curr}
            </span>
            <span className="text-xs text-slate-400">{meta.sector}</span>
          </div>
          <div className="text-xs text-slate-400 mt-2 flex flex-wrap gap-4 font-mono tabular-nums">
            <span>
              Spot:{' '}
              <strong className="text-slate-100">
                {liveQuote ? formatMoney(liveQuote.regularMarketPrice, curr) : formatMoney(latestObs?.close, curr)}
              </strong>
            </span>
            <span>
              Day Change:{' '}
              <strong className={(liveQuote?.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {liveQuote
                  ? `${liveQuote.change >= 0 ? '+' : ''}${liveQuote.change.toFixed(2)} (${liveQuote.changePct >= 0 ? '+' : ''}${liveQuote.changePct.toFixed(2)}%)`
                  : latestInd?.simpleReturn != null
                  ? `${(latestInd.simpleReturn * 100).toFixed(2)}%`
                  : '—'}
              </strong>
            </span>
            <span>EOD Close ({latestObs?.date}): <strong className="text-slate-200">{formatMoney(latestObs?.close, curr)}</strong></span>
            <span>Volume: <strong className="text-slate-200">{latestObs ? (latestObs.volume / 1e6).toFixed(2) + 'M' : '—'}</strong></span>
            <span>
              {latestObs?.turnoverIsEstimated ? 'Est. Turnover' : 'Turnover'}:{' '}
              <strong className="text-slate-200">
                {latestObs ? `${sym}${(latestObs.turnover / turnDivisor).toFixed(1)} ${turnUnit}` : '—'}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div>
            <div className="text-[11px] text-slate-400">Liquidity Condition</div>
            <div className={`font-semibold font-mono tabular-nums ${scoreColorClass(latestInd?.liquidityScore ?? 30)}`}>
              {latestInd?.liquidityScore.toFixed(1)} · {latestInd?.liquidityCategory}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">1–5d Stress Risk</div>
            <div className="text-teal-300 font-semibold font-mono tabular-nums">
              {latestShortPred ? `${(latestShortPred.prob * 100).toFixed(1)}%` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">6–20d Stress Risk</div>
            <div className="text-sky-300 font-semibold font-mono tabular-nums">
              {latestMediumPred ? `${(latestMediumPred.prob * 100).toFixed(1)}%` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Market Regime</div>
            <div className="text-slate-200 font-medium">{currentRegime?.label ?? '—'}</div>
          </div>
          <button
            onClick={() => setSandboxOpen((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              sandboxOpen
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-teal-500'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Custom Indicator Weights
          </button>
        </div>
      </div>

      {sandboxOpen && (
        <TerminalPanel
          title={`Custom Liquidity Weights & Rolling Window — ${symbol}`}
          subtitle="Test alternative indicator weights without modifying stored benchmarks"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs items-end">
            <label className="block">
              <span className="text-[11px] text-slate-400">Amihud Weight</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.amihudZ} onChange={(e) => setWeights({ ...weights, amihudZ: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Turnover Det</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.turnoverDeterioration} onChange={(e) => setWeights({ ...weights, turnoverDeterioration: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Vol Shock</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.volShockZ} onChange={(e) => setWeights({ ...weights, volShockZ: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Abn Volume</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.abnormalVolumeDiv} onChange={(e) => setWeights({ ...weights, abnormalVolumeDiv: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Persistence</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.activityPersistence} onChange={(e) => setWeights({ ...weights, activityPersistence: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Baseline (d)</span>
              <input type="number" min={5} max={60} value={baselineDays} onChange={(e) => setBaselineDays(Number(e.target.value))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-400">Lookback (d)</span>
              <input type="number" min={30} max={252} value={lookbackDays} onChange={(e) => setLookbackDays(Number(e.target.value))} className="w-full mt-1 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono" />
            </label>
            <button onClick={runCustomSandbox} className="py-1.5 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-medium">
              Apply
            </button>
          </div>
          {sandboxError && <p className="mt-2 text-xs text-red-400">{sandboxError}</p>}
          {customResult?.latest && (
            <div className="mt-3 pt-3 border-t border-slate-800 flex flex-wrap gap-6 text-xs font-mono tabular-nums">
              <span>Default Score: <strong className="text-slate-200">{latestInd?.liquidityScore.toFixed(1)}</strong></span>
              <span>Custom Score: <strong className={scoreColorClass(customResult.latest.liquidityScore)}>{customResult.latest.liquidityScore.toFixed(1)} ({customResult.latest.liquidityCategory})</strong></span>
              <span>Custom RelVol: <strong className="text-sky-300">{customResult.latest.relVolume20?.toFixed(2)}x</strong></span>
              <span>Custom Amihud Z: <strong className="text-amber-300">{customResult.latest.amihudZ?.toFixed(2)}</strong></span>
            </div>
          )}
        </TerminalPanel>
      )}

      {/* Intraday 5m Price Action (Fixed Y-axis autoscale bug) */}
      <TerminalPanel
        title={`Intraday 5m Price Movement — ${symbol} (${exch} · ${curr})`}
        subtitle={
          liveQuote
            ? `Session: ${liveQuote.marketState} · Prev Close: ${formatMoney(liveQuote.previousClose, curr)} · Range: ${formatMoney(liveQuote.dayLow, curr)} – ${formatMoney(liveQuote.dayHigh, curr)}`
            : 'Fetching latest 5m exchange quote...'
        }
        rightControls={
          <button
            onClick={fetchLive}
            disabled={liveLoading}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-700 bg-slate-900 hover:border-teal-500 text-xs text-slate-200"
          >
            <RefreshCw className={`w-3 h-3 ${liveLoading ? 'animate-spin' : ''}`} />
            Refresh Quote
          </button>
        }
      >
        {intradayBars.length > 0 ? (
          <PlotlyChart
            height={190}
            data={[
              {
                x: intradayBars.map((b: any) => b.timeLabel),
                y: intradayBars.map((b: any) => b.close),
                type: 'scatter',
                mode: 'lines',
                name: `${symbol} 5m (${curr})`,
                line: {
                  color: (liveQuote?.change ?? 0) >= 0 ? '#10b981' : '#ef4444',
                  width: 2,
                },
              },
              ...(liveQuote?.previousClose != null
                ? [
                    {
                      x: intradayBars.map((b: any) => b.timeLabel),
                      y: intradayBars.map(() => liveQuote.previousClose),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Previous Close',
                      line: { color: '#64748b', width: 1.2, dash: 'dot' },
                    },
                  ]
                : []),
            ]}
            layout={{
              yaxis: { title: `Price (${curr})`, autorange: true, rangemode: 'normal' },
              margin: { l: 58, r: 16, t: 10, b: 30 },
            }}
          />
        ) : (
          <div className="py-5 text-center text-xs text-slate-400">
            {liveQuote
              ? `Session State: ${liveQuote.marketState} · Last Spot: ${formatMoney(liveQuote.regularMarketPrice, curr)} (5m bars appear during live market hours)`
              : 'Connecting to exchange quote feed...'}
          </div>
        )}
      </TerminalPanel>

      {/* Main Analytical Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TerminalPanel
          title="1. Price Action & Volume"
          subtitle={`${obs[0]?.date ?? ''} to ${latestObs?.date ?? ''}`}
          onExportCsv={() => downloadCsv(`${symbol}_ohlcv.csv`, obs)}
          rightControls={
            <div className="flex items-center rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              {(['candlestick', 'ohlc', 'line', 'area'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setPriceChartType(t)}
                  className={`px-2 py-0.5 rounded capitalize ${
                    priceChartType === t ? 'bg-teal-600/30 text-teal-300 font-medium' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          }
        >
          <PlotlyChart
            height={265}
            data={buildPriceTraces()}
            layout={{
              xaxis: { rangeslider: { visible: false } },
              yaxis: { title: `Price (${curr})`, domain: [0.28, 1], autorange: true, rangemode: 'normal' },
              yaxis2: { title: 'Vol', domain: [0, 0.22], showgrid: false, autorange: true },
            }}
          />
        </TerminalPanel>

        <TerminalPanel
          title="2. Liquidity Condition Score History"
          subtitle="Composite stress index (0–100) with Isolation Forest anomalies"
          onExportCsv={() => downloadCsv(`${symbol}_indicators.csv`, inds)}
        >
          <PlotlyChart
            height={265}
            data={[
              {
                x: dates,
                y: inds.map((d: any) => (d.isWarmup ? null : d.liquidityScore)),
                type: 'scatter',
                mode: 'lines',
                name: 'Liquidity Score',
                line: { color: '#14b8a6', width: 2 },
              },
              ...(customResult?.recentSeries
                ? [
                    {
                      x: customResult.recentSeries.map((d: any) => d.date),
                      y: customResult.recentSeries.map((d: any) => (d.isWarmup ? null : d.liquidityScore)),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Custom Weight Score',
                      line: { color: '#a855f7', width: 1.8, dash: 'dot' },
                    },
                  ]
                : []),
              {
                x: inds.filter((d: any) => !d.isWarmup && d.anomalyScore >= 0.56).map((d: any) => d.date),
                y: inds.filter((d: any) => !d.isWarmup && d.anomalyScore >= 0.56).map((d: any) => d.liquidityScore),
                type: 'scatter',
                mode: 'markers',
                name: 'Anomaly Event',
                marker: { color: '#ef4444', size: 6 },
              },
              {
                x: dates,
                y: dates.map(() => 50),
                type: 'scatter',
                mode: 'lines',
                name: 'Stress Threshold (50)',
                line: { color: '#f59e0b', width: 1, dash: 'dash' },
              },
            ]}
            layout={{ yaxis: { title: 'Score (0-100)', range: [0, 100] } }}
          />
        </TerminalPanel>

        <TerminalPanel title="3. Trading Volume & Trailing Baseline" subtitle="Daily share volume vs 20-day baseline">
          <PlotlyChart
            height={225}
            data={[
              {
                x: dates,
                y: inds.map((d: any) => d.volume / 1e6),
                type: 'bar',
                name: 'Volume (M)',
                marker: { color: inds.map((d: any) => (Math.abs(d.abnormalVolumeZ ?? 0) >= 2 ? '#f59e0b' : '#1e3a5f')) },
              },
              {
                x: dates,
                y: inds.map((d: any) => (d.volMa20 != null ? d.volMa20 / 1e6 : null)),
                type: 'scatter',
                mode: 'lines',
                name: '20d Avg (M)',
                line: { color: '#38bdf8', width: 1.6 },
              },
            ]}
            layout={{ yaxis: { title: 'Shares (M)' } }}
          />
        </TerminalPanel>

        <TerminalPanel
          title={`4. Turnover Analysis (${curr} ${turnUnit})`}
          subtitle={latestObs?.turnoverIsEstimated ? 'Estimated Turnover (Close × Volume)' : 'Reported Exchange Turnover'}
        >
          <PlotlyChart
            height={225}
            data={[
              { x: dates, y: inds.map((d: any) => d.turnover / turnDivisor), type: 'scatter', mode: 'lines', name: `Turnover (${turnUnit})`, line: { color: '#38bdf8', width: 1.6 } },
              { x: dates, y: inds.map((d: any) => (d.turnoverMa20 != null ? d.turnoverMa20 / turnDivisor : null)), type: 'scatter', mode: 'lines', name: `20d Avg (${turnUnit})`, line: { color: '#94a3b8', width: 1.3, dash: 'dot' } },
            ]}
            layout={{ yaxis: { title: `${curr} ${turnUnit}` } }}
          />
        </TerminalPanel>

        <TerminalPanel title="5. Amihud Illiquidity Ratio" subtitle={`Price-impact proxy |Return| / Turnover (${curr})`}>
          <PlotlyChart
            height={225}
            data={[
              { x: dates, y: inds.map((d: any) => d.amihud), type: 'scatter', mode: 'lines', name: 'Daily Amihud', line: { color: '#64748b', width: 1 } },
              { x: dates, y: inds.map((d: any) => d.amihudMa20), type: 'scatter', mode: 'lines', name: '20d Rolling', line: { color: '#f59e0b', width: 2 } },
            ]}
            layout={{ yaxis: { title: 'Amihud Ratio' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="6. Relative Volume Ratio" subtitle="Volume surges (>2.0x) vs liquidity droughts (<0.5x)">
          <PlotlyChart
            height={225}
            data={[
              { x: dates, y: inds.map((d: any) => d.relVolume20), type: 'scatter', mode: 'lines', fill: 'tozeroy', fillcolor: 'rgba(20,184,166,0.08)', name: 'Rel Volume (x)', line: { color: '#14b8a6', width: 1.6 } },
              { x: dates, y: dates.map(() => 1.0), type: 'scatter', mode: 'lines', name: 'Baseline (1.0x)', line: { color: '#64748b', width: 1, dash: 'dot' } },
            ]}
            layout={{ yaxis: { title: 'Ratio (x)' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="7. Realised Volatility Term Horizons" subtitle="Annualised log-return volatility across 5d / 10d / 20d / 60d">
          <PlotlyChart
            height={225}
            data={[
              { x: dates, y: inds.map((d: any) => (d.realisedVol5 != null ? d.realisedVol5 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV5', line: { color: '#f59e0b', width: 1.2 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol10 != null ? d.realisedVol10 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV10', line: { color: '#38bdf8', width: 1.3 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol20 != null ? d.realisedVol20 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV20', line: { color: '#14b8a6', width: 1.8 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol60 != null ? d.realisedVol60 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV60', line: { color: '#94a3b8', width: 1.3 } },
            ]}
            layout={{ yaxis: { title: 'Annual Vol (%)' } }}
          />
        </TerminalPanel>

        <TerminalPanel
          title="8. GARCH(1,1) Conditional Volatility"
          subtitle={garchSummary ? `ω=${garchSummary.omega.toExponential(2)} · α=${garchSummary.alpha} · β=${garchSummary.beta}` : ''}
        >
          <PlotlyChart
            height={225}
            data={[
              { x: dates, y: inds.map((d: any) => (d.garchVol != null ? d.garchVol * 100 : null)), type: 'scatter', mode: 'lines', name: 'GARCH(1,1) %', line: { color: '#f59e0b', width: 2 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol20 != null ? d.realisedVol20 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV20 %', line: { color: '#38bdf8', width: 1.3, dash: 'dot' } },
            ]}
            layout={{ yaxis: { title: 'Annual Vol (%)' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="9. Delivery Participation Activity" subtitle="Populated from NSE Bhavcopy CSV uploads">
          {hasDelivery ? (
            <PlotlyChart
              height={225}
              data={[
                { x: dates, y: inds.map((d: any) => d.deliveryPct), type: 'bar', name: 'Delivery %', marker: { color: '#14b8a6' } },
                { x: dates, y: inds.map((d: any) => d.deliveryPctMa20), type: 'scatter', mode: 'lines', name: '20d Avg %', line: { color: '#f59e0b', width: 1.5 } },
              ]}
              layout={{ yaxis: { title: 'Delivery %' } }}
            />
          ) : (
            <div className="h-[225px] flex flex-col items-center justify-center text-center px-4 rounded-lg border border-dashed border-slate-800 bg-slate-950/40">
              <p className="text-xs font-medium text-amber-300">Delivery Percentage Unavailable in Standard EOD Feed</p>
              <p className="text-xs text-slate-400 mt-1 max-w-md">
                Upload an official NSE Bhavcopy CSV in Market Data to display verified delivery percentages.
              </p>
            </div>
          )}
        </TerminalPanel>

        <TerminalPanel title="10. Daily Return vs Relative Volume Dispersion" subtitle="Colored by composite Liquidity Score">
          <PlotlyChart
            height={225}
            data={[
              {
                x: inds.map((d: any) => d.relVolume20),
                y: inds.map((d: any) => (d.simpleReturn != null ? d.simpleReturn * 100 : null)),
                text: dates,
                type: 'scatter',
                mode: 'markers',
                marker: {
                  size: 5,
                  color: inds.map((d: any) => d.liquidityScore),
                  colorscale: [[0, '#10b981'], [0.5, '#f59e0b'], [1, '#ef4444']],
                  showscale: true,
                  colorbar: { title: 'Score', thickness: 9 },
                },
              },
            ]}
            layout={{ xaxis: { title: 'Relative Volume (x)' }, yaxis: { title: 'Daily Return (%)' } }}
          />
        </TerminalPanel>
      </div>

      {/* Comparison & Live News */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <TerminalPanel
          className="lg:col-span-8"
          title={`Peer Comparison — ${symbol} vs ${compareSymbol}`}
          rightControls={
            <select
              value={compareSymbol}
              onChange={(e) => setCompareSymbol(e.target.value)}
              className="rounded-md bg-slate-950 border border-slate-700 text-xs text-slate-200 px-2 py-1"
            >
              {universe
                .filter((u) => !u.isBenchmark && u.symbol !== symbol)
                .map((u) => (
                  <option key={u.symbol} value={u.symbol}>
                    {u.symbol}
                  </option>
                ))}
            </select>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <PlotlyChart
                height={210}
                data={[
                  { x: dates, y: inds.map((d: any) => (d.isWarmup ? null : d.liquidityScore)), type: 'scatter', mode: 'lines', name: `${symbol}`, line: { color: '#14b8a6', width: 2 } },
                  { x: cmpInds.map((d: any) => d.date), y: cmpInds.map((d: any) => (d.isWarmup ? null : d.liquidityScore)), type: 'scatter', mode: 'lines', name: `${compareSymbol}`, line: { color: '#f59e0b', width: 2 } },
                ]}
                layout={{ yaxis: { title: 'Liquidity Score', range: [0, 100] } }}
              />
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs font-mono tabular-nums space-y-2">
              <div className="flex justify-between text-slate-400 border-b border-slate-800 pb-1.5 font-sans">
                <span>Metric</span>
                <span>{symbol} / {compareSymbol}</span>
              </div>
              <div className="flex justify-between"><span>Liq Score</span><span>{latestInd?.liquidityScore.toFixed(1)} / {cmpInds[cmpInds.length - 1]?.liquidityScore.toFixed(1) ?? '—'}</span></div>
              <div className="flex justify-between"><span>RV 20d</span><span>{((latestInd?.realisedVol20 ?? 0) * 100).toFixed(1)}% / {cmpInds[cmpInds.length - 1]?.realisedVol20 != null ? `${(cmpInds[cmpInds.length - 1].realisedVol20 * 100).toFixed(1)}%` : '—'}</span></div>
              <div className="flex justify-between"><span>GARCH</span><span>{((latestInd?.garchVol ?? 0) * 100).toFixed(1)}% / {cmpInds[cmpInds.length - 1]?.garchVol != null ? `${(cmpInds[cmpInds.length - 1].garchVol * 100).toFixed(1)}%` : '—'}</span></div>
              <div className="flex justify-between"><span>Rel Vol</span><span>{(latestInd?.relVolume20 ?? 1).toFixed(2)}x / {cmpInds[cmpInds.length - 1]?.relVolume20?.toFixed(2) ?? '—'}x</span></div>
              <div className="flex justify-between"><span>Amihud Z</span><span>{(latestInd?.amihudZ ?? 0).toFixed(2)} / {cmpInds[cmpInds.length - 1]?.amihudZ?.toFixed(2) ?? '—'}</span></div>
            </div>
          </div>
        </TerminalPanel>

        <TerminalPanel
          className="lg:col-span-4"
          title={`Latest Headlines · ${symbol}`}
          rightControls={<Newspaper className="w-4 h-4 text-amber-400" />}
        >
          <div className="space-y-2 max-h-[210px] overflow-y-auto text-xs">
            {newsItems.length === 0 ? (
              <div className="text-slate-400 py-6 text-center">No recent RSS headlines found.</div>
            ) : (
              newsItems.slice(0, 6).map((n, idx) => (
                <a
                  key={idx}
                  href={n.link}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-lg p-2 bg-slate-950/60 border border-slate-800/80 hover:border-teal-500/40 transition-colors"
                >
                  <div className="text-slate-200 leading-snug">{n.title}</div>
                  <div className="text-[11px] text-slate-500 mt-1">{n.source} · {n.pubDate?.slice(0, 16)}</div>
                </a>
              ))
            )}
          </div>
        </TerminalPanel>
      </div>
    </div>
  );
};
