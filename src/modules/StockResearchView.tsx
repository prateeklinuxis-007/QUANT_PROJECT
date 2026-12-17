import { Activity, Newspaper, RefreshCw, Sliders } from 'lucide-react';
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
  const [liveQuote, setLiveQuote] = useState<any>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [compareSymbol, setCompareSymbol] = useState<string>('TCS');
  const [compareData, setCompareData] = useState<any>(null);
  const [newsItems, setNewsItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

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

  useEffect(() => {
    setLoading(true);
    setCustomResult(null);
    setLiveQuote(null);
    apiGet(`/api/stock/${encodeURIComponent(symbol)}`)
      .then((res) => setData(res))
      .finally(() => setLoading(false));
    apiGet(`/api/news/${encodeURIComponent(symbol)}`)
      .then((res) => setNewsItems(res.items ?? []))
      .catch(() => setNewsItems([]));
    fetchLive();
    const timer = setInterval(fetchLive, 20000);
    return () => clearInterval(timer);
  }, [symbol]);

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
    apiPost(`/api/liquidity/${encodeURIComponent(symbol)}/custom`, {
      weights,
      baselineDays,
      lookbackDays,
    }).then(setCustomResult);
  };

  if (loading || !data) {
    return <div className="p-4 text-xs font-mono text-slate-400">Loading Stock Terminal for {symbol}...</div>;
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
  const intradayBars: any[] = liveQuote?.intradayBars ?? [];
  const turnDivisor = curr === 'INR' ? 1e7 : 1e6;
  const turnUnit = curr === 'INR' ? 'Cr' : 'M';

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Dense Top Stock Telemetry Bar */}
      <div className="bg-[#080c12] border border-[#162231] px-3 py-2 flex flex-wrap items-center justify-between gap-3 font-mono">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={symbol}
              onChange={(e) => onSelectSymbol(e.target.value)}
              className="bg-[#04070c] border border-[#1d344d] px-2 py-0.5 text-sm font-bold text-teal-300"
            >
              {universe
                .filter((u) => !u.isBenchmark)
                .map((u) => (
                  <option key={u.symbol} value={u.symbol}>
                    {u.symbol}
                  </option>
                ))}
            </select>
            <span className="text-xs text-slate-200 font-sans font-medium">{meta.companyName}</span>
            <span className="text-[10px] px-1.5 py-0.5 border border-[#1d344d] bg-[#04070c] text-sky-300">
              {exch} · {curr}
            </span>
            <span className="text-[10px] text-slate-500">{meta.sector}</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap gap-3">
            <span>
              Live Spot:{' '}
              <strong className="text-teal-300">
                {liveQuote ? formatMoney(liveQuote.regularMarketPrice, curr) : formatMoney(latestObs?.close, curr)}
              </strong>
            </span>
            <span>
              Live Chg:{' '}
              <strong className={(liveQuote?.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {liveQuote
                  ? `${liveQuote.change >= 0 ? '+' : ''}${liveQuote.change.toFixed(2)} (${liveQuote.changePct >= 0 ? '+' : ''}${liveQuote.changePct.toFixed(2)}%)`
                  : latestInd?.simpleReturn != null
                  ? `${(latestInd.simpleReturn * 100).toFixed(2)}%`
                  : '—'}
              </strong>
            </span>
            <span>EOD Close ({latestObs?.date}): <strong className="text-slate-100">{formatMoney(latestObs?.close, curr)}</strong></span>
            <span>Vol: <strong className="text-slate-200">{latestObs ? (latestObs.volume / 1e6).toFixed(2) + 'M' : '—'}</strong></span>
            <span>
              {latestObs?.turnoverIsEstimated ? 'Est. Turn' : 'Turnover'}:{' '}
              <strong className="text-slate-200">
                {latestObs ? `${sym}${(latestObs.turnover / turnDivisor).toFixed(1)} ${turnUnit}` : '—'}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px]">
          <div>
            <div className="text-[9px] text-slate-500">LIQ CONDITION</div>
            <div className={`font-semibold ${scoreColorClass(latestInd?.liquidityScore ?? 30)}`}>
              {latestInd?.liquidityScore.toFixed(1)} · {latestInd?.liquidityCategory}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-500">1–5D STRESS</div>
            <div className="text-teal-300 font-semibold">
              {latestShortPred ? `${(latestShortPred.prob * 100).toFixed(1)}%` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-500">6–20D STRESS</div>
            <div className="text-sky-300 font-semibold">
              {latestMediumPred ? `${(latestMediumPred.prob * 100).toFixed(1)}%` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-500">HMM STATE</div>
            <div className="text-slate-200">{currentRegime?.label ?? '—'}</div>
          </div>
          <button
            onClick={() => setSandboxOpen((v) => !v)}
            className={`flex items-center gap-1 px-2 py-1 border text-[10px] ${
              sandboxOpen ? 'border-amber-400 bg-amber-500/15 text-amber-300' : 'border-[#1d344d] bg-[#0a1420] text-slate-200 hover:border-teal-400'
            }`}
          >
            <Sliders className="w-3 h-3" />
            Custom Weights & Window
          </button>
        </div>
      </div>

      {/* Collapsible Custom Indicator Weights & Window Sandbox */}
      {sandboxOpen && (
        <TerminalPanel
          title={`Custom Liquidity Weights & Rolling Window Engine — ${symbol}`}
          subtitle="Test alternative indicator weights and trailing baseline/z-score windows without mutating production DB"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-[11px] font-mono items-end">
            <label className="block">
              <span className="text-[10px] text-slate-400">Amihud W</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.amihudZ} onChange={(e) => setWeights({ ...weights, amihudZ: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Turnover Det W</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.turnoverDeterioration} onChange={(e) => setWeights({ ...weights, turnoverDeterioration: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Vol Shock W</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.volShockZ} onChange={(e) => setWeights({ ...weights, volShockZ: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Abn Vol W</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.abnormalVolumeDiv} onChange={(e) => setWeights({ ...weights, abnormalVolumeDiv: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Persistence W</span>
              <input type="number" step="0.05" min={0} max={1} value={weights.activityPersistence} onChange={(e) => setWeights({ ...weights, activityPersistence: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Baseline (d)</span>
              <input type="number" min={5} max={60} value={baselineDays} onChange={(e) => setBaselineDays(Number(e.target.value))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Z Lookback (d)</span>
              <input type="number" min={30} max={252} value={lookbackDays} onChange={(e) => setLookbackDays(Number(e.target.value))} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
            </label>
            <button onClick={runCustomSandbox} className="py-1.5 px-3 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold">
              Compute Custom
            </button>
          </div>
          {customResult?.latest && (
            <div className="mt-2 pt-2 border-t border-[#162231] flex flex-wrap gap-6 text-[11px] font-mono">
              <span>Default Score: <strong className="text-slate-200">{latestInd?.liquidityScore.toFixed(1)}</strong></span>
              <span>Custom Score: <strong className={scoreColorClass(customResult.latest.liquidityScore)}>{customResult.latest.liquidityScore.toFixed(1)} ({customResult.latest.liquidityCategory})</strong></span>
              <span>Custom RelVol: <strong className="text-sky-300">{customResult.latest.relVolume20?.toFixed(2)}x</strong></span>
              <span>Custom Amihud Z: <strong className="text-amber-300">{customResult.latest.amihudZ?.toFixed(2)}</strong></span>
            </div>
          )}
        </TerminalPanel>
      )}

      {/* Live Intraday 5m Price Action & Spot Market Strip */}
      <TerminalPanel
        title={`Live Intraday 5m Market Feed — ${symbol} (${exch} · ${curr})`}
        subtitle={
          liveQuote
            ? `State: ${liveQuote.marketState} · Prev Close: ${formatMoney(liveQuote.previousClose, curr)} · Range: ${formatMoney(liveQuote.dayLow, curr)} – ${formatMoney(liveQuote.dayHigh, curr)} · Last Trade: ${liveQuote.lastTradeTimeIso ? liveQuote.lastTradeTimeIso.replace('T', ' ').slice(0, 19) + ' UTC' : 'Session Close'}`
            : 'Fetching real-time 5m market quotes (auto-polls every 20s)...'
        }
        rightControls={
          <div className="flex items-center gap-2 font-mono text-[10px]">
            <span className="flex items-center gap-1 text-emerald-400">
              <Activity className="w-3 h-3" /> 20s LIVE AUTO-POLL
            </span>
            <button
              onClick={fetchLive}
              disabled={liveLoading}
              className="flex items-center gap-1 px-2 py-0.5 border border-[#1d344d] bg-[#04070c] hover:border-teal-400 text-slate-200"
            >
              <RefreshCw className={`w-2.5 h-2.5 ${liveLoading ? 'animate-spin' : ''}`} />
              Refresh Live
            </button>
          </div>
        }
      >
        {intradayBars.length > 0 ? (
          <PlotlyChart
            height={175}
            data={[
              {
                x: intradayBars.map((b: any) => b.timeLabel),
                y: intradayBars.map((b: any) => b.close),
                type: 'scatter',
                mode: 'lines',
                name: `${symbol} 5m (${curr})`,
                fill: 'tozeroy',
                fillcolor:
                  (liveQuote?.change ?? 0) >= 0 ? 'rgba(16,185,129,0.10)' : 'rgba(239,68,68,0.10)',
                line: {
                  color: (liveQuote?.change ?? 0) >= 0 ? '#10b981' : '#ef4444',
                  width: 1.8,
                },
              },
              {
                x: intradayBars.map((b: any) => b.timeLabel),
                y: intradayBars.map(() => liveQuote?.previousClose ?? null),
                type: 'scatter',
                mode: 'lines',
                name: 'Prev Close',
                line: { color: '#64748b', width: 1, dash: 'dot' },
              },
            ]}
            layout={{
              yaxis: { title: `Intraday (${curr})` },
              margin: { l: 55, r: 16, t: 8, b: 28 },
            }}
          />
        ) : (
          <div className="py-4 text-center text-[11px] font-mono text-slate-400">
            {liveQuote
              ? `Market State: ${liveQuote.marketState} · Last Spot: ${formatMoney(liveQuote.regularMarketPrice, curr)} (Intraday 5m bars populate during live ${exch} session hours)`
              : 'Connecting to live exchange quote stream...'}
          </div>
        )}
      </TerminalPanel>

      {/* Main 10 Analytical Charts + Live News Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
        <TerminalPanel
          title="1. Price Action (OHLC Candlestick) & Volume"
          subtitle={`${obs[0]?.date ?? ''} to ${latestObs?.date ?? ''}`}
          onExportCsv={() => downloadCsv(`${symbol}_ohlcv.csv`, obs)}
        >
          <PlotlyChart
            height={255}
            data={[
              {
                x: obs.map((o: any) => o.date),
                open: obs.map((o: any) => o.open),
                high: obs.map((o: any) => o.high),
                low: obs.map((o: any) => o.low),
                close: obs.map((o: any) => o.close),
                type: 'candlestick',
                name: symbol,
                increasing: { line: { color: '#10b981' } },
                decreasing: { line: { color: '#ef4444' } },
              },
              {
                x: obs.map((o: any) => o.date),
                y: obs.map((o: any) => o.volume),
                type: 'bar',
                yaxis: 'y2',
                name: 'Volume',
                marker: { color: 'rgba(56, 189, 248, 0.25)' },
              },
            ]}
            layout={{
              xaxis: { rangeslider: { visible: false } },
              yaxis: { title: `Price (${curr})`, domain: [0.28, 1] },
              yaxis2: { title: 'Vol', domain: [0, 0.22], showgrid: false },
            }}
          />
        </TerminalPanel>

        <TerminalPanel
          title="2. Liquidity Condition Score History"
          subtitle="Composite score (0–100) + IF Anomaly Markers"
          onExportCsv={() => downloadCsv(`${symbol}_indicators.csv`, inds)}
        >
          <PlotlyChart
            height={255}
            data={[
              {
                x: dates,
                y: inds.map((d: any) => d.liquidityScore),
                type: 'scatter',
                mode: 'lines',
                name: 'Default Score',
                line: { color: '#2dd4bf', width: 2 },
              },
              ...(customResult?.recentSeries
                ? [
                    {
                      x: customResult.recentSeries.map((d: any) => d.date),
                      y: customResult.recentSeries.map((d: any) => d.liquidityScore),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Custom Weight Score',
                      line: { color: '#a855f7', width: 1.8, dash: 'dot' },
                    },
                  ]
                : []),
              {
                x: inds.filter((d: any) => d.anomalyScore >= 0.56).map((d: any) => d.date),
                y: inds.filter((d: any) => d.anomalyScore >= 0.56).map((d: any) => d.liquidityScore),
                type: 'scatter',
                mode: 'markers',
                name: 'IF Anomaly',
                marker: { color: '#ef4444', size: 6 },
              },
              {
                x: dates,
                y: dates.map(() => 50),
                type: 'scatter',
                mode: 'lines',
                name: 'Warn (50)',
                line: { color: '#f59e0b', width: 1, dash: 'dash' },
              },
            ]}
            layout={{ yaxis: { title: 'Score (0-100)', range: [0, 100] } }}
          />
        </TerminalPanel>

        <TerminalPanel title="3. Volume & Trailing Baseline" subtitle="Share volume vs baseline MA">
          <PlotlyChart
            height={215}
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
                name: 'Baseline Avg (M)',
                line: { color: '#38bdf8', width: 1.5 },
              },
            ]}
            layout={{ yaxis: { title: 'Shares (M)' } }}
          />
        </TerminalPanel>

        <TerminalPanel
          title={`4. Turnover Analysis (${curr} ${turnUnit})`}
          subtitle={latestObs?.turnoverIsEstimated ? 'Est. Turnover (Close × Vol)' : 'Exact Exchange Turnover'}
        >
          <PlotlyChart
            height={215}
            data={[
              { x: dates, y: inds.map((d: any) => d.turnover / turnDivisor), type: 'scatter', mode: 'lines', name: `Turnover (${turnUnit})`, line: { color: '#38bdf8', width: 1.5 } },
              { x: dates, y: inds.map((d: any) => (d.turnoverMa20 != null ? d.turnoverMa20 / turnDivisor : null)), type: 'scatter', mode: 'lines', name: `Baseline (${turnUnit})`, line: { color: '#94a3b8', width: 1.3, dash: 'dot' } },
            ]}
            layout={{ yaxis: { title: `${curr} ${turnUnit}` } }}
          />
        </TerminalPanel>

        <TerminalPanel title="5. Amihud Illiquidity (Price-Impact Proxy)" subtitle={`|R_t| / Turnover per ${curr} 1 Cr`}>
          <PlotlyChart
            height={215}
            data={[
              { x: dates, y: inds.map((d: any) => d.amihud), type: 'scatter', mode: 'lines', name: 'Daily Amihud', line: { color: '#64748b', width: 1 } },
              { x: dates, y: inds.map((d: any) => d.amihudMa20), type: 'scatter', mode: 'lines', name: '20d Rolling', line: { color: '#f59e0b', width: 2 } },
            ]}
            layout={{ yaxis: { title: 'Amihud / 1Cr' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="6. Relative Volume Ratio" subtitle="Surges (>2x) vs Droughts (<0.5x)">
          <PlotlyChart
            height={215}
            data={[
              { x: dates, y: inds.map((d: any) => d.relVolume20), type: 'scatter', mode: 'lines', fill: 'tozeroy', fillcolor: 'rgba(45,212,191,0.08)', name: 'Rel Vol (x)', line: { color: '#2dd4bf', width: 1.5 } },
              { x: dates, y: dates.map(() => 1.0), type: 'scatter', mode: 'lines', name: '1.0x', line: { color: '#64748b', width: 1, dash: 'dot' } },
            ]}
            layout={{ yaxis: { title: 'Ratio (x)' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="7. Realised Volatility (5d/10d/20d/60d)" subtitle="Annualised √252 log-return volatility">
          <PlotlyChart
            height={215}
            data={[
              { x: dates, y: inds.map((d: any) => (d.realisedVol5 != null ? d.realisedVol5 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV5', line: { color: '#f59e0b', width: 1.2 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol10 != null ? d.realisedVol10 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV10', line: { color: '#38bdf8', width: 1.3 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol20 != null ? d.realisedVol20 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV20', line: { color: '#2dd4bf', width: 1.8 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol60 != null ? d.realisedVol60 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV60', line: { color: '#94a3b8', width: 1.3 } },
            ]}
            layout={{ yaxis: { title: 'Vol (%)' } }}
          />
        </TerminalPanel>

        <TerminalPanel
          title="8. GARCH(1,1) Conditional Volatility"
          subtitle={garchSummary ? `ω=${garchSummary.omega.toExponential(2)} · α=${garchSummary.alpha} · β=${garchSummary.beta}` : ''}
        >
          <PlotlyChart
            height={215}
            data={[
              { x: dates, y: inds.map((d: any) => (d.garchVol != null ? d.garchVol * 100 : null)), type: 'scatter', mode: 'lines', name: 'GARCH %', line: { color: '#f59e0b', width: 2 } },
              { x: dates, y: inds.map((d: any) => (d.realisedVol20 != null ? d.realisedVol20 * 100 : null)), type: 'scatter', mode: 'lines', name: 'RV20 %', line: { color: '#38bdf8', width: 1.3, dash: 'dot' } },
            ]}
            layout={{ yaxis: { title: 'Vol (%)' } }}
          />
        </TerminalPanel>

        <TerminalPanel title="9. Delivery Participation Activity" subtitle="Populated via NSE Bhavcopy CSV or Manual Entry">
          {hasDelivery ? (
            <PlotlyChart
              height={215}
              data={[
                { x: dates, y: inds.map((d: any) => d.deliveryPct), type: 'bar', name: 'Delivery %', marker: { color: '#2dd4bf' } },
                { x: dates, y: inds.map((d: any) => d.deliveryPctMa20), type: 'scatter', mode: 'lines', name: '20d Avg %', line: { color: '#f59e0b', width: 1.5 } },
              ]}
              layout={{ yaxis: { title: 'Delivery %' } }}
            />
          ) : (
            <div className="h-[215px] flex flex-col items-center justify-center text-center px-4 border border-dashed border-[#162231] bg-[#04070c]">
              <p className="text-xs font-mono text-amber-300">Delivery % Not Included in EOD OHLCV Feed</p>
              <p className="text-[11px] text-slate-400 mt-1 max-w-md">
                Upload NSE Bhavcopy CSV or enter Delivery % manually in Data & AI Scraper to populate genuine delivery participation.
              </p>
            </div>
          )}
        </TerminalPanel>

        <TerminalPanel title="10. Return vs Relative Volume Dispersion" subtitle="Marker color = Liquidity Condition Score">
          <PlotlyChart
            height={215}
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
                  colorbar: { title: 'Liq', thickness: 9 },
                },
              },
            ]}
            layout={{ xaxis: { title: 'Rel Volume (x)' }, yaxis: { title: 'Daily Return (%)' } }}
          />
        </TerminalPanel>
      </div>

      {/* Comparison + Live Symbol News RSS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
        <TerminalPanel
          className="lg:col-span-8"
          title={`Side-by-Side Comparison — ${symbol} vs ${compareSymbol}`}
          rightControls={
            <select
              value={compareSymbol}
              onChange={(e) => setCompareSymbol(e.target.value)}
              className="bg-[#04070c] border border-[#162231] text-[10px] text-slate-200 px-1.5 py-0.5 font-mono"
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div className="md:col-span-2">
              <PlotlyChart
                height={200}
                data={[
                  { x: dates, y: inds.map((d: any) => d.liquidityScore), type: 'scatter', mode: 'lines', name: `${symbol} Liq`, line: { color: '#2dd4bf', width: 2 } },
                  { x: cmpInds.map((d: any) => d.date), y: cmpInds.map((d: any) => d.liquidityScore), type: 'scatter', mode: 'lines', name: `${compareSymbol} Liq`, line: { color: '#f59e0b', width: 2 } },
                ]}
                layout={{ yaxis: { title: 'Score', range: [0, 100] } }}
              />
            </div>
            <div className="border border-[#162231] bg-[#04070c] p-2 text-[11px] font-mono space-y-1.5">
              <div className="flex justify-between text-slate-500 border-b border-[#162231] pb-1">
                <span>Metric</span>
                <span>{symbol} / {compareSymbol}</span>
              </div>
              <div className="flex justify-between"><span>Liq Score</span><span>{latestInd?.liquidityScore.toFixed(1)} / {cmpInds[cmpInds.length - 1]?.liquidityScore.toFixed(1) ?? '—'}</span></div>
              <div className="flex justify-between"><span>RV 20d %</span><span>{((latestInd?.realisedVol20 ?? 0) * 100).toFixed(1)}% / {cmpInds[cmpInds.length - 1]?.realisedVol20 != null ? `${(cmpInds[cmpInds.length - 1].realisedVol20 * 100).toFixed(1)}%` : '—'}</span></div>
              <div className="flex justify-between"><span>GARCH %</span><span>{((latestInd?.garchVol ?? 0) * 100).toFixed(1)}% / {cmpInds[cmpInds.length - 1]?.garchVol != null ? `${(cmpInds[cmpInds.length - 1].garchVol * 100).toFixed(1)}%` : '—'}</span></div>
              <div className="flex justify-between"><span>RelVol 20d</span><span>{(latestInd?.relVolume20 ?? 1).toFixed(2)}x / {cmpInds[cmpInds.length - 1]?.relVolume20?.toFixed(2) ?? '—'}x</span></div>
              <div className="flex justify-between"><span>Amihud Z</span><span>{(latestInd?.amihudZ ?? 0).toFixed(2)} / {cmpInds[cmpInds.length - 1]?.amihudZ?.toFixed(2) ?? '—'}</span></div>
            </div>
          </div>
        </TerminalPanel>

        <TerminalPanel
          className="lg:col-span-4"
          title={`Live News RSS · ${symbol}`}
          rightControls={<Newspaper className="w-3 h-3 text-amber-400" />}
        >
          <div className="space-y-1.5 max-h-[200px] overflow-y-auto text-[11px]">
            {newsItems.length === 0 ? (
              <div className="text-slate-500 font-mono text-[10px] py-4 text-center">No recent RSS headlines cached.</div>
            ) : (
              newsItems.slice(0, 6).map((n, idx) => (
                <a
                  key={idx}
                  href={n.link}
                  target="_blank"
                  rel="noreferrer"
                  className="block p-1.5 bg-[#04070c] border border-[#162231] hover:border-sky-500/50"
                >
                  <div className="text-slate-200 leading-snug">{n.title}</div>
                  <div className="text-[9px] font-mono text-slate-500 mt-0.5">{n.source} · {n.pubDate?.slice(0, 16)}</div>
                </a>
              ))
            )}
          </div>
        </TerminalPanel>
      </div>
    </div>
  );
};
