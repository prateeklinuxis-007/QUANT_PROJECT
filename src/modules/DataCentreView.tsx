import { Bot, Globe, Newspaper, Plus, RefreshCw, Search, Trash2, Upload } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiDelete, apiGet, apiPost } from '../api';
import { DataTable } from '../components/DataTable';
import { TerminalPanel } from '../components/TerminalPanel';

interface DataCentreViewProps {
  activeSymbol?: string;
  onSelectSymbol?: (sym: string) => void;
  onDataUpdated: () => void;
  userRole?: 'admin' | 'user';
}

export const DataCentreView: React.FC<DataCentreViewProps> = ({
  activeSymbol = 'RELIANCE',
  onSelectSymbol,
  onDataUpdated,
  userRole = 'user',
}) => {
  const [data, setData] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [range, setRange] = useState<'1y' | '2y' | '5y'>('2y');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // 1. AI Autonomous Scraper
  const [aiInstruction, setAiInstruction] = useState(
    'Find Microsoft (MSFT), Alphabet (GOOGL), and Trent (TRENT), ingest 2Y daily data, compute Liquidity & GARCH models, and summarize latest news headlines.'
  );
  const [aiResult, setAiResult] = useState<any>(null);

  // 2. Live Global + India Ticker Search & Add
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'india' | 'global'>('all');
  const [searchMatches, setSearchMatches] = useState<any[]>([]);

  // 3. Manual Observation Row Form
  const [manualForm, setManualForm] = useState({
    symbol: activeSymbol,
    companyName: '',
    sector: 'Equity',
    exchange: 'NSE',
    currency: 'INR',
    date: new Date().toISOString().slice(0, 10),
    open: 1500,
    high: 1525,
    low: 1490,
    close: 1515,
    volume: 2500000,
    turnover: '',
    deliveryQty: '',
    deliveryPct: '',
  });

  // 4. Permitted Web / CSV URL Scraper + Raw CSV Paste
  const [scrapeUrl, setScrapeUrl] = useState('');
  const [scrapeResult, setScrapeResult] = useState<any>(null);
  const [rawCsvPaste, setRawCsvPaste] = useState('');

  // 5. Live Google News IN RSS
  const [newsSym, setNewsSym] = useState(activeSymbol);
  const [newsItems, setNewsItems] = useState<any[]>([]);

  const loadStatus = () => {
    setLoadError(null);
    apiGet('/api/data/status')
      .then(setData)
      .catch((err: any) => setLoadError(err?.message ?? 'Failed to load data status'));
  };

  const loadNews = (sym: string) => {
    apiGet(`/api/news/${encodeURIComponent(sym)}`)
      .then((res) => setNewsItems(res.items ?? []))
      .catch(() => setNewsItems([]));
  };

  useEffect(() => {
    loadStatus();
    loadNews(newsSym);
  }, []);

  useEffect(() => {
    setManualForm((f) => ({ ...f, symbol: activeSymbol }));
    setNewsSym(activeSymbol);
    loadNews(activeSymbol);
  }, [activeSymbol]);

  const handleRefreshUniverse = async () => {
    setBusy(true);
    setStatusMsg('Refreshing all active NSE (.NS) & NIFTY 50 securities and recomputing full pipeline...');
    try {
      const res = await apiPost('/api/data/ingest', { range });
      setStatusMsg(`Updated ${res.run.symbolsUpdated} symbols (${res.run.recordsInserted} records).`);
      loadStatus();
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAiAcquire = async (directMode = false) => {
    if (!aiInstruction.trim()) return;
    setBusy(true);
    setStatusMsg(
      directMode
        ? 'Running Direct Live Web Collector (Yahoo OHLCV + Quotes + Google News RSS + URL/CSV)...'
        : 'Acquiring, validating, and ingesting market data (with automatic live fallback if AI quota is hit)...'
    );
    try {
      const res = await apiPost('/api/data/ai-acquire', {
        instruction: aiInstruction,
        activeSymbol,
        directMode,
      });
      setAiResult(res);
      setStatusMsg(
        res.ingestedSymbols?.length
          ? `Collected & computed models for: ${res.ingestedSymbols.join(', ')}${res.mode === 'live_deterministic' ? ' (Live Collector)' : ''}`
          : res.mode === 'live_deterministic'
          ? 'Live Web Collector completed.'
          : 'Automated data collection completed.'
      );
      loadStatus();
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`Collector Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSearchEquities = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setBusy(true);
    try {
      const res = await apiGet(`/api/universe/search?q=${encodeURIComponent(searchQuery)}&scope=${searchScope}`);
      setSearchMatches(res.matches ?? []);
    } catch (err: any) {
      setStatusMsg(`Search error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAddMatch = async (m: any) => {
    setBusy(true);
    setStatusMsg(`Ingesting ${m.yahooSymbol} (${range}, ${m.exchange ?? ''} · ${m.currency ?? ''}) and computing Liquidity, GARCH & HMM...`);
    try {
      const res = await apiPost('/api/universe/add', {
        symbol: m.symbol,
        yahooSymbol: m.yahooSymbol,
        companyName: m.companyName,
        sector: m.sector,
        exchange: m.exchange,
        currency: m.currency,
        range,
      });
      setStatusMsg(`Added ${res.meta.symbol} (${res.meta.exchange}/${res.meta.currency} · ${res.recordsInserted} sessions ingested & computed).`);
      loadStatus();
      onSelectSymbol?.(res.meta.symbol);
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`Add Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveSymbol = async (sym: string) => {
    if (sym === '^NSEI') return;
    setBusy(true);
    try {
      await apiDelete(`/api/universe/${encodeURIComponent(sym)}`);
      setStatusMsg(`Removed ${sym} from active workstation database.`);
      loadStatus();
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`Remove Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(`Saving manual observation row for ${manualForm.symbol} (${manualForm.date})...`);
    try {
      const res = await apiPost('/api/data/manual', {
        symbol: manualForm.symbol,
        companyName: manualForm.companyName || undefined,
        sector: manualForm.sector || undefined,
        exchange: manualForm.exchange,
        currency: manualForm.currency,
        rows: [
          {
            date: manualForm.date,
            open: Number(manualForm.open),
            high: Number(manualForm.high),
            low: Number(manualForm.low),
            close: Number(manualForm.close),
            volume: Number(manualForm.volume),
            turnover: manualForm.turnover ? Number(manualForm.turnover) : null,
            deliveryQty: manualForm.deliveryQty ? Number(manualForm.deliveryQty) : null,
            deliveryPct: manualForm.deliveryPct ? Number(manualForm.deliveryPct) : null,
          },
        ],
      });
      setStatusMsg(`Saved ${res.recordsUpserted} manual row(s) for ${res.symbol} and recomputed Liquidity/GARCH/HMM.`);
      loadStatus();
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`Manual Entry Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleScrapeUrl = async (autoIngestCsv: boolean) => {
    if (!scrapeUrl.trim()) return;
    setBusy(true);
    setStatusMsg(`Fetching permitted URL: ${scrapeUrl}...`);
    try {
      const res = await apiPost('/api/data/scrape-url', { url: scrapeUrl, autoIngestCsv });
      setScrapeResult(res);
      if (res.ingested) {
        setStatusMsg(`Scraped CSV & ingested ${res.ingested.recordsUpserted} rows across ${res.ingested.symbolsAffected.join(', ')}.`);
        loadStatus();
        onDataUpdated();
      } else {
        setStatusMsg(`Scraped ${res.contentType} (${res.excerptText.length} chars).`);
      }
    } catch (err: any) {
      setStatusMsg(`URL Scrape Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setStatusMsg(`Parsing CSV (${file.name}) and updating market database...`);
    try {
      const csvText = await file.text();
      const res = await apiPost('/api/data/upload-bhavcopy', { csvText });
      setStatusMsg(`Upserted ${res.result.recordsUpserted} records across ${res.result.symbolsAffected.join(', ')}.`);
      loadStatus();
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`CSV Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRawCsvIngest = async () => {
    if (!rawCsvPaste.trim()) return;
    setBusy(true);
    try {
      const res = await apiPost('/api/data/upload-bhavcopy', { csvText: rawCsvPaste });
      setStatusMsg(`Ingested ${res.result.recordsUpserted} pasted CSV records across ${res.result.symbolsAffected.join(', ')}.`);
      loadStatus();
      onDataUpdated();
    } catch (err: any) {
      setStatusMsg(`CSV Paste Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load Data Centre status: {loadError}</span>
        <button onClick={loadStatus} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (!data) {
    return <div className="p-4 text-xs text-slate-400">Loading Data &amp; Acquisition Centre...</div>;
  }

  const { audit, runs } = data;

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* KPI Strip */}
      <div className="bg-[#080c12] border border-[#162231] grid grid-cols-2 md:grid-cols-6 divide-x divide-[#162231] font-mono">
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">OBSERVATIONS</div>
          <div className="text-sm font-semibold text-slate-100">{audit.totalObservations.toLocaleString()}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">DATE SPAN</div>
          <div className="text-xs font-semibold text-slate-200">{audit.earliestDate} &rarr; {audit.latestDate}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">ACTIVE SECURITIES</div>
          <div className="text-sm font-semibold text-teal-300">{audit.symbolCoverage.length}</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">EXACT TURNOVER</div>
          <div className="text-sm font-semibold text-amber-300">{audit.exactTurnoverCoveragePct}%</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">DELIVERY % COV</div>
          <div className="text-sm font-semibold text-amber-300">{audit.deliveryCoveragePct}%</div>
        </div>
        <div className="px-2.5 py-1.5">
          <div className="text-[9px] text-slate-500">LATEST STATUS</div>
          <div className="text-sm font-semibold text-emerald-400">{runs[0]?.status ?? 'ready'}</div>
        </div>
      </div>

      {/* Global Refresh & Status Bar */}
      <div className="bg-[#060a0f] border border-[#162231] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-2">
          <select value={range} onChange={(e) => setRange(e.target.value as any)} className="bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-200">
            <option value="1y">1Y EOD</option>
            <option value="2y">2Y EOD</option>
            <option value="5y">5Y EOD</option>
          </select>
          {userRole === 'admin' ? (
            <button
              onClick={handleRefreshUniverse}
              disabled={busy}
              className="flex items-center gap-1.5 px-2.5 py-1 bg-teal-600/80 hover:bg-teal-500 disabled:opacity-50 text-white font-semibold"
            >
              <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />
              Sync All Active Equities (Global & NSE)
            </button>
          ) : (
            <span className="px-2.5 py-1 border border-[#162231] text-slate-400">
              Full-universe batch refresh is restricted to Admin
            </span>
          )}
          <label className="flex items-center gap-1.5 px-2.5 py-1 border border-[#162231] hover:border-teal-500 text-slate-200 cursor-pointer">
            <Upload className="w-3 h-3" />
            Upload NSE Bhavcopy CSV
            <input type="file" accept=".csv" onChange={handleCsvUpload} disabled={busy} className="hidden" />
          </label>
        </div>
        {statusMsg && <span className="text-[11px] text-amber-300">{statusMsg}</span>}
      </div>

      {/* Row 1: AI Autonomous Data Scraper + Live Any-NSE Ticker Search & Add */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
        <TerminalPanel
          className="lg:col-span-7"
          title="Automated Web Data Collector (Live Yahoo + News RSS + Public URL/CSV)"
          rightControls={<Bot className="w-3.5 h-3.5 text-amber-400" />}
        >
          <div className="space-y-2 text-xs">
            <p className="text-[11px] text-slate-400">
              Ask for any Global (MSFT, GOOGL, NVDA, AAPL) or Indian (HAL, TRENT, ZOMATO) companies, paste a public CSV/web URL, or request live headlines. Works directly from live web feeds even when AI quota is unavailable.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <textarea
                rows={2}
                value={aiInstruction}
                onChange={(e) => setAiInstruction(e.target.value)}
                placeholder="e.g. Find Microsoft (MSFT), Alphabet (GOOGL), and HAL, ingest 2Y data, and pull recent news..."
                className="flex-1 bg-[#04070c] border border-[#162231] p-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-teal-500"
              />
              <div className="flex sm:flex-col gap-1.5 shrink-0">
                <button
                  onClick={() => handleAiAcquire(true)}
                  disabled={busy}
                  className="px-3 py-1.5 bg-teal-600/90 hover:bg-teal-500 disabled:opacity-50 text-white font-mono font-semibold text-[11px]"
                >
                  {busy ? 'Collecting...' : 'Collect Live'}
                </button>
                <button
                  onClick={() => handleAiAcquire(false)}
                  disabled={busy}
                  className="px-3 py-1.5 bg-amber-600/80 hover:bg-amber-500 disabled:opacity-50 text-white font-mono font-semibold text-[11px]"
                >
                  {busy ? 'Running...' : 'AI + Live'}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              {[
                'Ingest MSFT, GOOGL, and NVDA 2Y USD data + news',
                'Add TRENT, DIXON, and ZOMATO 2Y NSE data + news',
                'Search & ingest Indian Defence PSU stocks HAL and BEL',
              ].map((ex) => (
                <button
                  key={ex}
                  onClick={() => setAiInstruction(ex)}
                  className="px-2 py-0.5 border border-[#162231] bg-[#04070c] hover:border-amber-500/60 text-slate-400 hover:text-slate-200"
                >
                  {ex}
                </button>
              ))}
            </div>
            {aiResult && (
              <div className="border border-[#162231] bg-[#04070c] p-2.5 space-y-1.5 max-h-56 overflow-y-auto text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                  <span className="text-teal-300">
                    {aiResult.mode === 'live_deterministic' ? 'LIVE DETERMINISTIC COLLECTOR' : 'AI + LIVE TOOLS'}
                    {aiResult.toolsCalled?.length > 0 ? ` · ${aiResult.toolsCalled.map((t: any) => t.name).join(' → ')}` : ''}
                  </span>
                  {aiResult.ingestedSymbols?.length > 0 && (
                    <span className="text-emerald-400">Saved: {aiResult.ingestedSymbols.join(', ')}</span>
                  )}
                </div>
                <div className="text-slate-200 whitespace-pre-wrap leading-relaxed">{aiResult.answer}</div>
              </div>
            )}
          </div>
        </TerminalPanel>

        <TerminalPanel
          className="lg:col-span-5"
          title="Dynamic Global & NSE Search & Add Any Company"
          rightControls={<Search className="w-3.5 h-3.5 text-teal-400" />}
        >
          <div className="space-y-2 text-xs font-mono">
            <form onSubmit={handleSearchEquities} className="flex gap-1.5">
              <select
                value={searchScope}
                onChange={(e) => setSearchScope(e.target.value as any)}
                className="bg-[#04070c] border border-[#162231] px-1.5 py-1 text-[10px] text-sky-300"
              >
                <option value="all">ALL</option>
                <option value="india">INDIA</option>
                <option value="global">GLOBAL</option>
              </select>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type any company/ticker (e.g. Microsoft, Google, ZOMATO, HAL)..."
                className="flex-1 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100 focus:outline-none focus:border-teal-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-2.5 py-1 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold"
              >
                Search
              </button>
            </form>

            <div className="max-h-48 overflow-y-auto border border-[#162231] bg-[#04070c] divide-y divide-[#111b27]">
              {searchMatches.length === 0 ? (
                <div className="p-3 text-[11px] text-slate-500">
                  Search any Global (NASDAQ/NYSE e.g. MSFT, GOOGL, AAPL) or Indian listed security (.NS/.BO). No fixed universe restriction.
                </div>
              ) : (
                searchMatches.map((m) => (
                  <div key={m.yahooSymbol} className="p-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="font-semibold text-sky-300 flex items-center gap-1.5">
                        <span>{m.symbol}</span>
                        <span className="text-slate-500">({m.yahooSymbol})</span>
                        <span className="text-[9px] px-1 border border-[#1d344d] text-amber-300">{m.exchange ?? 'NSE'} · {m.currency ?? 'INR'}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{m.companyName} · {m.sector}</div>
                    </div>
                    {m.alreadyInUniverse ? (
                      <button
                        onClick={() => onSelectSymbol?.(m.symbol)}
                        className="px-2 py-0.5 border border-emerald-500/40 text-emerald-400 text-[10px] shrink-0"
                      >
                        In DB · Open
                      </button>
                    ) : (
                      <button
                        onClick={() => handleAddMatch(m)}
                        disabled={busy}
                        className="flex items-center gap-1 px-2 py-0.5 bg-teal-600/80 hover:bg-teal-500 text-white text-[10px] shrink-0"
                      >
                        <Plus className="w-2.5 h-2.5" /> Add ({range})
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </TerminalPanel>
      </div>

      {/* Row 2: Manual Observation Entry + Permitted URL/CSV Scraper + Live News RSS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
        <TerminalPanel className="lg:col-span-5" title="Manual OHLCV / Turnover / Delivery Row Entry">
          <form onSubmit={handleManualSubmit} className="space-y-2 text-[11px] font-mono">
            <div className="grid grid-cols-3 gap-1.5">
              <label className="block">
                <span className="text-[10px] text-slate-400">Symbol</span>
                <input type="text" required value={manualForm.symbol} onChange={(e) => setManualForm({ ...manualForm, symbol: e.target.value.toUpperCase() })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-teal-300" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Date (YYYY-MM-DD)</span>
                <input type="date" required value={manualForm.date} onChange={(e) => setManualForm({ ...manualForm, date: e.target.value })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Exchange / Curr</span>
                <div className="grid grid-cols-2 gap-1 mt-0.5">
                  <select
                    value={manualForm.exchange}
                    onChange={(e) => {
                      const ex = e.target.value;
                      setManualForm({ ...manualForm, exchange: ex, currency: ex === 'NSE' || ex === 'BSE' ? 'INR' : 'USD' });
                    }}
                    className="bg-[#04070c] border border-[#162231] px-1 py-1 text-[10px]"
                  >
                    <option value="NSE">NSE</option>
                    <option value="BSE">BSE</option>
                    <option value="NASDAQ">NASDAQ</option>
                    <option value="NYSE">NYSE</option>
                  </select>
                  <select
                    value={manualForm.currency}
                    onChange={(e) => setManualForm({ ...manualForm, currency: e.target.value })}
                    className="bg-[#04070c] border border-[#162231] px-1 py-1 text-[10px]"
                  >
                    <option value="INR">INR</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Sector (if new)</span>
                <input type="text" value={manualForm.sector} onChange={(e) => setManualForm({ ...manualForm, sector: e.target.value })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Open</span>
                <input type="number" step="0.01" required value={manualForm.open} onChange={(e) => setManualForm({ ...manualForm, open: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">High</span>
                <input type="number" step="0.01" required value={manualForm.high} onChange={(e) => setManualForm({ ...manualForm, high: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Low</span>
                <input type="number" step="0.01" required value={manualForm.low} onChange={(e) => setManualForm({ ...manualForm, low: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Close</span>
                <input type="number" step="0.01" required value={manualForm.close} onChange={(e) => setManualForm({ ...manualForm, close: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-slate-100" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Volume (Shares)</span>
                <input type="number" required value={manualForm.volume} onChange={(e) => setManualForm({ ...manualForm, volume: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1" />
              </label>
              <label className="block col-span-3">
                <span className="text-[10px] text-slate-400">Delivery % (Optional)</span>
                <input type="number" step="0.01" placeholder="e.g. 54.2" value={manualForm.deliveryPct} onChange={(e) => setManualForm({ ...manualForm, deliveryPct: e.target.value })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-1.5 py-1 text-amber-300" />
              </label>
            </div>
            <button type="submit" disabled={busy} className="w-full py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold">
              Upsert Observation & Recompute Models
            </button>
          </form>
        </TerminalPanel>

        <TerminalPanel
          className="lg:col-span-4"
          title="Permitted Web / CSV Scraper & Paste"
          rightControls={<Globe className="w-3.5 h-3.5 text-sky-400" />}
        >
          <div className="space-y-2 text-[11px] font-mono">
            <div className="flex gap-1.5">
              <input
                type="url"
                value={scrapeUrl}
                onChange={(e) => setScrapeUrl(e.target.value)}
                placeholder="https://... (CSV or public financial page)"
                className="flex-1 bg-[#04070c] border border-[#162231] px-2 py-1 text-slate-100"
              />
              <button onClick={() => handleScrapeUrl(true)} disabled={busy} className="px-2 py-1 bg-sky-600/80 hover:bg-sky-500 text-white">
                Scrape
              </button>
            </div>
            {scrapeResult && (
              <div className="p-1.5 bg-[#04070c] border border-[#162231] max-h-20 overflow-y-auto text-[10px] text-slate-300">
                {scrapeResult.excerptText.slice(0, 450)}
              </div>
            )}
            <textarea
              rows={3}
              value={rawCsvPaste}
              onChange={(e) => setRawCsvPaste(e.target.value)}
              placeholder="Or paste raw CSV rows (SYMBOL,DATE,OPEN,HIGH,LOW,CLOSE,VOLUME,DELIV_PER)..."
              className="w-full bg-[#04070c] border border-[#162231] p-1.5 text-[10px] text-slate-200"
            />
            <button onClick={handleRawCsvIngest} disabled={busy || !rawCsvPaste.trim()} className="w-full py-1 border border-[#1d344d] bg-[#0a1420] hover:border-teal-400 text-teal-300 disabled:opacity-40">
              Ingest Pasted CSV into Database
            </button>
          </div>
        </TerminalPanel>

        <TerminalPanel
          className="lg:col-span-3"
          title={`Live News RSS (Global & NSE) · ${newsSym}`}
          rightControls={<Newspaper className="w-3.5 h-3.5 text-amber-400" />}
        >
          <div className="flex gap-1 mb-1.5 font-mono text-[10px]">
            <input
              type="text"
              value={newsSym}
              onChange={(e) => setNewsSym(e.target.value.toUpperCase())}
              className="flex-1 bg-[#04070c] border border-[#162231] px-1.5 py-0.5 text-slate-100"
            />
            <button onClick={() => loadNews(newsSym)} className="px-2 py-0.5 bg-[#0e1a28] border border-[#1d344d] text-teal-300">
              Fetch
            </button>
          </div>
          <div className="space-y-1.5 max-h-[195px] overflow-y-auto text-[11px]">
            {newsItems.map((n, idx) => (
              <a
                key={idx}
                href={n.link}
                target="_blank"
                rel="noreferrer"
                className="block p-1.5 bg-[#04070c] border border-[#162231] hover:border-sky-500/50"
              >
                <div className="text-slate-200 leading-snug">{n.title}</div>
                <div className="text-[9px] font-mono text-slate-500 mt-0.5">
                  {n.source} · {n.pubDate?.slice(0, 16)}
                </div>
              </a>
            ))}
          </div>
        </TerminalPanel>
      </div>

      {/* Row 3: Active Universe Coverage & Validation Issues */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
        <TerminalPanel
          title="Active Database Securities & Missing Session Audit"
          subtitle={userRole === 'admin' ? 'Admin can remove any equity from the universe' : 'Market coverage overview'}
        >
          <DataTable
            rows={audit.symbolCoverage}
            pageSize={10}
            exportFilename="nse_symbol_coverage.csv"
            columns={[
              { key: 'symbol', label: 'Symbol', sortValue: (r: any) => r.symbol, render: (r: any) => <span className="font-mono font-semibold text-teal-300">{r.symbol}</span> },
              { key: 'sector', label: 'Sector', render: (r: any) => <span className="text-[10px] text-slate-400">{r.sector}</span> },
              { key: 'obsCount', label: 'Obs', align: 'right', sortValue: (r: any) => r.obsCount, render: (r: any) => r.obsCount },
              { key: 'latestDate', label: 'Latest', render: (r: any) => <span className="font-mono text-slate-400">{r.latestDate}</span> },
              { key: 'missingSessions', label: 'Missing', align: 'right', sortValue: (r: any) => r.missingSessions, render: (r: any) => <span className={r.missingSessions > 0 ? 'text-amber-400' : 'text-emerald-400'}>{r.missingSessions}</span> },
              { key: 'deliveryRows', label: 'Deliv', align: 'right', sortValue: (r: any) => r.deliveryRows, render: (r: any) => r.deliveryRows },
              {
                key: 'actions',
                label: '',
                align: 'right',
                render: (r: any) =>
                  userRole === 'admin' && r.symbol !== '^NSEI' ? (
                    <button onClick={() => handleRemoveSymbol(r.symbol)} className="text-slate-500 hover:text-red-400" title="Remove">
                      <Trash2 className="w-3 h-3" />
                    </button>
                  ) : null,
              },
            ]}
          />
        </TerminalPanel>

        <TerminalPanel title="Data Validation Log (Zero Silent Imputation)">
          <div className="space-y-1.5 max-h-[330px] overflow-y-auto text-xs font-mono">
            {audit.issues.slice(0, 20).map((iss: any, idx: number) => (
              <div key={idx} className="border border-[#162231] bg-[#04070c] p-2">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-100 font-semibold">{iss.symbol} · {iss.issueType}</span>
                  <span className={iss.severity === 'error' ? 'text-red-400' : iss.severity === 'warning' ? 'text-amber-400' : 'text-sky-400'}>
                    {iss.severity.toUpperCase()} ({iss.count})
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5 font-sans">{iss.detail}</p>
              </div>
            ))}
          </div>
        </TerminalPanel>
      </div>
    </div>
  );
};
