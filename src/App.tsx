import type { User } from 'firebase/auth';
import {
  Activity,
  Bot,
  Briefcase,
  HelpCircle,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModuleId } from '../backend/types';
import { apiGet, apiPost, formatMoney } from './api';
import { GoogleSignInScreen } from './components/GoogleSignInScreen';
import { clearAccessToken, googleSignIn, initAuth, logout } from './lib/firebase';
import { AiAssistantView } from './modules/AiAssistantView';
import { CrossStockView } from './modules/CrossStockView';
import { DataCentreView } from './modules/DataCentreView';
import { IntegrationsHubView } from './modules/IntegrationsHubView';
import { LiquidityDeskView } from './modules/LiquidityDeskView';
import { LiquidityForecastView } from './modules/LiquidityForecastView';
import { MarketOverviewView } from './modules/MarketOverviewView';
import { MarketRegimesView } from './modules/MarketRegimesView';
import { ModelEvaluationView } from './modules/ModelEvaluationView';
import { MonteCarloLabView } from './modules/MonteCarloLabView';
import { QuantitativeResearchView } from './modules/QuantitativeResearchView';
import { SettingsView } from './modules/SettingsView';
import { StochasticLabView } from './modules/StochasticLabView';
import { StockResearchView } from './modules/StockResearchView';
import { VolatilityLabView } from './modules/VolatilityLabView';
import { AlertCentreView, WatchlistView } from './modules/WatchlistAlertsViews';
import { WorkflowCentreView } from './modules/WorkflowCentreView';
import { WorkspaceHubView } from './modules/WorkspaceHubView';

const NAV_TABS: Array<{ id: ModuleId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'volatility', label: 'Vol Desk' },
  { id: 'stock', label: 'Stock Terminal' },
  { id: 'liquidity', label: 'Liquidity Desk' },
  { id: 'stochastic', label: 'Stochastic Lab' },
  { id: 'montecarlo', label: 'Monte Carlo' },
  { id: 'regimes', label: 'HMM Regimes' },
  { id: 'forecast', label: 'Stress Forecast' },
  { id: 'evaluation', label: 'Model Eval' },
  { id: 'research', label: 'Quant Research' },
  { id: 'crossstock', label: 'Cross-Stock' },
  { id: 'watchlist', label: 'Watchlists' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'integrations', label: 'Brokers & Apps' },
  { id: 'workspace', label: 'Workspace (Docs/Tasks/Gmail)' },
  { id: 'datacentre', label: 'Data & AI Scraper' },
  { id: 'workflows', label: 'Workflows' },
  { id: 'assistant', label: 'AI Assistant' },
];

const WORKSPACES: Array<{ key: string; code: string; label: string; module: ModuleId }> = [
  { key: 'w1', code: 'W1', label: 'Market Monitor', module: 'overview' },
  { key: 'w2', code: 'W2', label: 'Vol Desk', module: 'volatility' },
  { key: 'w3', code: 'W3', label: 'Stock Terminal', module: 'stock' },
  { key: 'w4', code: 'W4', label: 'Stochastic & SDE', module: 'stochastic' },
  { key: 'w5', code: 'W5', label: 'Monte Carlo', module: 'montecarlo' },
  { key: 'w6', code: 'W6', label: 'Brokers & Apps', module: 'integrations' },
  { key: 'w7', code: 'W7', label: 'Data & AI Scraper', module: 'datacentre' },
  { key: 'w8', code: 'W8', label: 'Docs·Tasks·Gmail', module: 'workspace' },
];

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [status, setStatus] = useState<any>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
  const [activeSymbol, setActiveSymbol] = useState<string>('RELIANCE');
  const [dateRange, setDateRange] = useState<'3M' | '6M' | '1Y' | '2Y' | 'ALL'>('1Y');
  const [layoutPreset, setLayoutPreset] = useState<'default' | 'market_monitor' | 'quant_research' | 'prediction_research'>('default');

  // Dynamic Global & NSE search + instant add
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'india' | 'global'>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [remoteMatches, setRemoteMatches] = useState<any[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [addingSym, setAddingSym] = useState<string | null>(null);
  const [liveTicker, setLiveTicker] = useState<any>(null);
  const [uiError, setUiError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, token) => {
        setAuthUser(signedInUser);
        setAccessToken(token);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setAuthUser(null);
        setAccessToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setAuthUser(result.user);
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
    } catch (err: any) {
      console.error('Google Sign-In failed:', err);
      const code = String(err?.code || '');
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthNotice(
          `Custom domain "${host}" is not yet authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains (and add "${window.location.origin}" under Google Cloud OAuth Authorized JavaScript origins).`
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthNotice('Sign-in pop-up was blocked by the browser. Allow pop-ups for this domain and try again.');
      } else {
        setAuthNotice(
          err?.message && !String(err.message).includes('popup-closed-by-user')
            ? `Sign-in failed (${code || 'auth error'}): ${err.message}`
            : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.'
        );
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setAuthUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
  };

  const handleAuthExpired = () => {
    clearAccessToken();
    setAccessToken(null);
    setNeedsAuth(true);
    setAuthNotice('Your Google Workspace session expired. Please sign in again to continue.');
  };

  const pollStatus = () => {
    apiGet('/api/status').then((res) => {
      setStatus(res);
      if (!res.ready && res.running) {
        setTimeout(pollStatus, 2000);
      }
    });
  };

  useEffect(() => {
    pollStatus();
  }, []);

  // Auto-poll live intraday market quote every 20s for active focus stock
  useEffect(() => {
    if (!status?.ready || !activeSymbol) return;
    let cancelled = false;
    const fetchLive = () => {
      apiGet(`/api/market/live-quote/${encodeURIComponent(activeSymbol)}`)
        .then((q) => {
          if (!cancelled) setLiveTicker(q);
        })
        .catch(() => {});
    };
    fetchLive();
    const timer = setInterval(fetchLive, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeSymbol, status?.ready]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Live Global + India remote lookup
  useEffect(() => {
    const q = searchQuery.trim();
    if (!searchOpen || q.length < 2) {
      setRemoteMatches([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearchingRemote(true);
      apiGet(`/api/universe/search?q=${encodeURIComponent(q)}&scope=${searchScope}`)
        .then((res) => setRemoteMatches(res.matches ?? []))
        .catch(() => setRemoteMatches([]))
        .finally(() => setSearchingRemote(false));
    }, 280);
    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen, searchScope]);

  const universe: Array<{
    symbol: string;
    yahooSymbol?: string;
    companyName: string;
    sector: string;
    exchange?: string;
    currency?: string;
    isBenchmark: boolean;
  }> = status?.universe ?? [];

  const filteredUniverse = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return universe
      .filter((u) => !u.isBenchmark)
      .filter(
        (u) =>
          !q ||
          u.symbol.toLowerCase().includes(q) ||
          u.companyName.toLowerCase().includes(q) ||
          u.sector.toLowerCase().includes(q) ||
          (u.exchange ?? '').toLowerCase().includes(q)
      );
  }, [universe, searchQuery]);

  const handleSelectSymbolAndOpen = (sym: string, targetMod: ModuleId = 'stock') => {
    setActiveSymbol(sym);
    setActiveModule(targetMod);
    setSearchOpen(false);
    setSearchQuery('');
  };

  const handleQuickAddEquity = async (match: {
    symbol: string;
    yahooSymbol: string;
    companyName: string;
    sector: string;
    exchange?: string;
    currency?: string;
  }) => {
    setAddingSym(match.symbol);
    try {
      const added = await apiPost('/api/universe/add', {
        symbol: match.symbol,
        yahooSymbol: match.yahooSymbol,
        companyName: match.companyName,
        sector: match.sector,
        exchange: match.exchange,
        currency: match.currency,
        range: '2y',
      });
      pollStatus();
      setActiveSymbol(added?.meta?.symbol ?? match.symbol);
      setSearchOpen(false);
      setSearchQuery('');
      setUiError(null);
      setRefreshKey((k) => k + 1);
    } catch (err: any) {
      setUiError(err?.message ?? 'Failed to add equity ticker');
    } finally {
      setAddingSym(null);
    }
  };

  const handlePresetSwitch = (preset: 'default' | 'market_monitor' | 'quant_research' | 'prediction_research') => {
    setLayoutPreset(preset);
    if (preset === 'market_monitor') setActiveModule('overview');
    else if (preset === 'quant_research') setActiveModule('volatility');
    else if (preset === 'prediction_research') setActiveModule('forecast');
  };

  const handleResetLayouts = () => {
    localStorage.removeItem('slit_overview_layout_v2');
    setLayoutPreset('default');
    setRefreshKey((k) => k + 1);
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#04070c] text-slate-300 flex items-center justify-center font-mono text-xs">
        Verifying session...
      </div>
    );
  }

  if (needsAuth) {
    return <GoogleSignInScreen onSignIn={handleLogin} isSigningIn={isLoggingIn} notice={authNotice} />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#04070c] text-slate-200 select-none md:select-auto">
      {/* Tier 1: Razor-Thin Terminal Command Bar */}
      <header className="h-9 border-b border-[#162231] bg-[#060a0f] px-2.5 flex items-center justify-between gap-2 sticky top-0 z-40">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setActiveModule('overview')}
            className="flex items-center gap-1.5 font-mono font-bold text-xs tracking-widest text-amber-400 whitespace-nowrap"
          >
            <span>SLIT</span>
            <span className="text-slate-600">//</span>
            <span className="text-slate-200 font-semibold">GLOBAL &amp; NSE QUANT</span>
          </button>

          <span className="hidden lg:inline-block h-3.5 w-px bg-[#162231]" />

          <select
            value={layoutPreset}
            onChange={(e) => handlePresetSwitch(e.target.value as any)}
            className="hidden sm:block bg-[#080c12] border border-[#162231] text-[10px] font-mono text-slate-300 px-1.5 py-0.5 focus:outline-none focus:border-sky-500"
            title="Workspace Layout Preset"
          >
            <option value="default">LAYOUT: DEFAULT</option>
            <option value="market_monitor">LAYOUT: MONITOR</option>
            <option value="quant_research">LAYOUT: VOL DESK</option>
            <option value="prediction_research">LAYOUT: FORECAST</option>
          </select>

          <button
            onClick={() => setRefreshKey((k) => k + 1)}
            className="hidden md:flex items-center gap-1 px-1.5 py-0.5 border border-[#162231] bg-[#080c12] hover:border-sky-500/60 text-[10px] font-mono text-slate-300"
            title="Refresh active workspace panels"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            <span>Refresh</span>
          </button>

          <button
            onClick={handleResetLayouts}
            className="hidden xl:inline-block px-1.5 py-0.5 border border-[#162231] bg-[#080c12] hover:border-amber-500/60 text-[10px] font-mono text-slate-400 hover:text-slate-200"
          >
            Reset
          </button>
        </div>

        {/* Center: Live Global + NSE Search & Auto-Ticker */}
        <div className="flex items-center gap-1.5">
          <div className="relative" ref={searchBoxRef}>
            <div className="flex items-center bg-[#04070c] border border-[#1b2b3e] px-2 py-0.5">
              <Search className="w-3 h-3 text-slate-500 mr-1.5 shrink-0" />
              <input
                type="text"
                value={searchOpen ? searchQuery : `${activeSymbol}  ·  Search ANY Global or NSE Stock...`}
                onFocus={() => {
                  setSearchOpen(true);
                  setSearchQuery('');
                }}
                onChange={(e) => {
                  setSearchOpen(true);
                  setSearchQuery(e.target.value);
                }}
                placeholder="Search GOOGL, MSFT, AAPL, TRENT, ZOMATO..."
                className="bg-transparent text-[11px] font-mono text-slate-100 w-52 sm:w-68 focus:outline-none"
              />
            </div>

            {searchOpen && (
              <div className="absolute left-0 mt-1 w-84 sm:w-[430px] bg-[#080c12] border border-[#253a54] shadow-2xl max-h-96 overflow-y-auto z-50">
                <div className="flex justify-between items-center px-2.5 py-1 border-b border-[#162231] bg-[#060a0f] text-[10px] font-mono text-slate-400">
                  <span>ACTIVE DB ({filteredUniverse.length}) · GLOBAL &amp; INDIA</span>
                  <div className="flex items-center gap-1">
                    {(['all', 'india', 'global'] as const).map((sc) => (
                      <button
                        key={sc}
                        onClick={() => setSearchScope(sc)}
                        className={`px-1.5 py-0.5 border uppercase text-[9px] ${
                          searchScope === sc
                            ? 'border-teal-500 text-teal-300 bg-teal-500/10'
                            : 'border-[#162231] text-slate-500'
                        }`}
                      >
                        {sc}
                      </button>
                    ))}
                    <button onClick={() => setSearchOpen(false)} className="hover:text-slate-100 ml-1">
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {filteredUniverse.slice(0, 10).map((u) => (
                  <button
                    key={u.symbol}
                    onClick={() => handleSelectSymbolAndOpen(u.symbol, activeModule === 'overview' ? 'stock' : activeModule)}
                    className="w-full text-left px-2.5 py-1 hover:bg-[#101a28] flex items-center justify-between text-[11px] border-b border-[#162231]/50"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-mono font-semibold text-teal-300">{u.symbol}</span>
                      <span className="ml-1.5 text-[9px] px-1 bg-[#04070c] border border-[#162231] text-slate-400">
                        {u.exchange ?? 'NSE'}·{u.currency ?? 'INR'}
                      </span>
                      <span className="text-slate-400 ml-2 truncate">{u.companyName}</span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-500 shrink-0 ml-2">{u.sector}</span>
                  </button>
                ))}

                {searchQuery.trim().length >= 2 && (
                  <div className="border-t border-[#253a54] bg-[#05090e]">
                    <div className="px-2.5 py-1 text-[10px] font-mono text-amber-400 flex items-center justify-between">
                      <span>LIVE YAHOO GLOBAL &amp; NSE DIRECTORY</span>
                      {searchingRemote && <span>Searching...</span>}
                    </div>
                    {remoteMatches
                      .filter((m) => !m.alreadyInUniverse)
                      .slice(0, 8)
                      .map((m) => (
                        <div
                          key={m.yahooSymbol}
                          className="px-2.5 py-1.5 border-b border-[#162231]/50 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-mono font-semibold text-sky-300">{m.symbol}</span>
                            <span className="ml-1.5 text-[9px] px-1 bg-[#04070c] border border-[#1b2b3e] text-amber-300">
                              {m.exchange}·{m.currency}
                            </span>
                            <span className="text-slate-400 ml-1.5 truncate">{m.companyName}</span>
                          </div>
                          <button
                            disabled={addingSym === m.symbol}
                            onClick={() => handleQuickAddEquity(m)}
                            className="flex items-center gap-1 px-2 py-0.5 bg-teal-600/80 hover:bg-teal-500 text-white font-mono text-[10px] shrink-0 disabled:opacity-50"
                          >
                            <Plus className="w-2.5 h-2.5" />
                            {addingSym === m.symbol ? 'Ingesting...' : 'Add & Compute'}
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Real-Time Auto-Polling Live Quote Pill */}
          {liveTicker && liveTicker.symbol === activeSymbol && (
            <button
              onClick={() => setActiveModule('stock')}
              title={`Live ${liveTicker.exchange} feed updated ${new Date(liveTicker.fetchedAtIso).toLocaleTimeString()}`}
              className="hidden xl:flex items-center gap-1.5 px-2 py-0.5 bg-[#04070c] border border-[#1b2b3e] text-[10px] font-mono"
            >
              <Activity className="w-2.5 h-2.5 text-emerald-400" />
              <span className="text-slate-300 font-semibold">{liveTicker.symbol}</span>
              <span className="text-slate-100 font-bold">
                {formatMoney(liveTicker.regularMarketPrice, liveTicker.currency)}
              </span>
              <span className={liveTicker.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {liveTicker.changePct >= 0 ? '+' : ''}
                {liveTicker.changePct.toFixed(2)}%
              </span>
              <span className="text-slate-500 text-[9px]">{liveTicker.marketState}</span>
            </button>
          )}

          <div className="hidden lg:flex items-center border border-[#162231] bg-[#04070c] text-[10px] font-mono">
            {(['3M', '6M', '1Y', '2Y', 'ALL'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setDateRange(r)}
                className={`px-1.5 py-0.5 whitespace-nowrap ${
                  dateRange === r ? 'bg-sky-600/30 text-sky-300 font-semibold' : 'text-slate-500 hover:text-slate-200'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Brokers + AI Scraper + User Session + Settings + Help */}
        <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400 shrink-0">
          <button
            onClick={() => setActiveModule('integrations')}
            className="hidden md:flex items-center gap-1 px-2 py-0.5 border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-300 whitespace-nowrap"
          >
            <Briefcase className="w-3 h-3" />
            <span>Brokers &amp; Apps</span>
          </button>
          <button
            onClick={() => setActiveModule('datacentre')}
            className="hidden sm:flex items-center gap-1 px-2 py-0.5 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 whitespace-nowrap"
          >
            <Bot className="w-3 h-3" />
            <span>AI Scraper</span>
          </button>
          <span className="hidden 2xl:inline text-slate-400 max-w-[130px] truncate" title={authUser?.email ?? ''}>
            {authUser?.email ?? ''}
          </span>
          <button
            onClick={handleLogout}
            className="flex items-center gap-1 px-1.5 py-0.5 border border-[#162231] bg-[#080c12] hover:border-red-500/60 text-slate-300"
            title="Sign out"
          >
            <LogOut className="w-3 h-3" />
            <span className="hidden md:inline">Sign Out</span>
          </button>
          <button onClick={() => setHelpOpen(true)} className="p-1 hover:text-teal-300" title="Research Guide">
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setActiveModule('settings')} className="p-1 hover:text-teal-300" title="Settings & Custom Weights">
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Tier 2: Crisp Single-Line Module Navigation Strip */}
      <nav className="h-7 border-b border-[#162231] bg-[#05080d] px-2 flex items-center gap-0.5 overflow-x-auto">
        {NAV_TABS.map((t) => {
          const active = activeModule === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveModule(t.id)}
              className={`px-2.5 h-full text-[11px] font-mono whitespace-nowrap border-b-2 transition-colors ${
                active
                  ? 'border-teal-400 text-teal-300 bg-[#0b131e] font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-[#090e16]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      {uiError && (
        <div className="bg-red-950/70 border-b border-red-700/60 px-3 py-1 flex items-center justify-between text-[11px] font-mono text-red-200">
          <span>{uiError}</span>
          <button onClick={() => setUiError(null)} className="text-red-300 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Full-Bleed Tiled Workspace */}
      <main className="flex-1 overflow-y-auto" key={refreshKey}>
        {!status?.ready ? (
          <div className="p-6 max-w-xl mx-auto mt-10 bg-[#080c12] border border-[#162231] text-xs space-y-2 font-mono">
            <h2 className="text-sm font-semibold text-teal-300">INITIALIZING QUANTITATIVE WORKSTATION</h2>
            <p className="text-slate-300">{status?.message ?? 'Connecting to backend...'}</p>
            {status?.error && <p className="text-red-400">{status.error}</p>}
            <p className="text-[11px] text-slate-500">
              Loading Global &amp; NSE (.NS) market observations, econometric volatility, and walk-forward stress prediction engines.
            </p>
          </div>
        ) : (
          <>
            {activeModule === 'overview' && (
              <MarketOverviewView
                dateRange={dateRange}
                onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')}
                onNavigateModule={setActiveModule}
                layoutPreset={layoutPreset}
                onUniverseChanged={() => {
                  pollStatus();
                  setRefreshKey((k) => k + 1);
                }}
              />
            )}
            {activeModule === 'liquidity' && (
              <LiquidityDeskView onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')} />
            )}
            {activeModule === 'stock' && (
              <StockResearchView
                symbol={activeSymbol}
                dateRange={dateRange}
                universe={universe}
                onSelectSymbol={setActiveSymbol}
              />
            )}
            {activeModule === 'volatility' && (
              <VolatilityLabView
                symbol={activeSymbol}
                dateRange={dateRange}
                onSelectSymbol={setActiveSymbol}
              />
            )}
            {activeModule === 'stochastic' && (
              <StochasticLabView
                symbol={activeSymbol}
                universe={universe}
                onSelectSymbol={setActiveSymbol}
              />
            )}
            {activeModule === 'forecast' && (
              <LiquidityForecastView
                symbol={activeSymbol}
                onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'forecast')}
              />
            )}
            {activeModule === 'regimes' && (
              <MarketRegimesView symbol={activeSymbol} dateRange={dateRange} />
            )}
            {activeModule === 'montecarlo' && <MonteCarloLabView symbol={activeSymbol} />}
            {activeModule === 'research' && <QuantitativeResearchView />}
            {activeModule === 'evaluation' && <ModelEvaluationView />}
            {activeModule === 'crossstock' && (
              <CrossStockView universe={universe} onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')} />
            )}
            {activeModule === 'watchlist' && (
              <WatchlistView universe={universe} onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')} />
            )}
            {activeModule === 'alerts' && (
              <AlertCentreView
                onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')}
                onNavigateModule={setActiveModule}
              />
            )}
            {activeModule === 'assistant' && (
              <AiAssistantView
                symbol={activeSymbol}
                onUniverseChanged={() => {
                  pollStatus();
                  setRefreshKey((k) => k + 1);
                }}
              />
            )}
            {activeModule === 'datacentre' && (
              <DataCentreView
                activeSymbol={activeSymbol}
                onSelectSymbol={(sym) => {
                  setActiveSymbol(sym);
                  pollStatus();
                }}
                onDataUpdated={() => {
                  pollStatus();
                  setRefreshKey((k) => k + 1);
                }}
              />
            )}
            {activeModule === 'integrations' && (
              <IntegrationsHubView
                activeSymbol={activeSymbol}
                onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')}
                onNavigateModule={setActiveModule}
                onUniverseChanged={() => {
                  pollStatus();
                  setRefreshKey((k) => k + 1);
                }}
                onAuthExpired={handleAuthExpired}
              />
            )}
            {activeModule === 'workflows' && (
              <WorkflowCentreView
                onPipelineFinished={() => {
                  pollStatus();
                  setRefreshKey((k) => k + 1);
                }}
              />
            )}
            {activeModule === 'workspace' && (
              <WorkspaceHubView
                symbol={activeSymbol}
                accessToken={accessToken}
                userEmail={authUser?.email ?? null}
                onAuthExpired={handleAuthExpired}
              />
            )}
            {activeModule === 'settings' && (
              <SettingsView
                onLayoutPresetChange={handlePresetSwitch}
                onResetLayouts={handleResetLayouts}
              />
            )}
          </>
        )}
      </main>

      {/* Bottom Reference-1 Style Workspace Strip & Telemetry */}
      <footer className="h-7 border-t border-[#162231] bg-[#05080d] px-2 flex items-center justify-between text-[10px] font-mono text-slate-500">
        <div className="flex items-center gap-0.5 overflow-x-auto">
          {WORKSPACES.map((ws) => {
            const active = activeModule === ws.module;
            return (
              <button
                key={ws.key}
                onClick={() => setActiveModule(ws.module)}
                className={`px-2 py-0.5 whitespace-nowrap flex items-center gap-1 ${
                  active ? 'bg-[#0e1a28] text-teal-300 border border-[#1d344d]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="text-amber-500/80">{ws.code}</span>
                <span>{ws.label}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden lg:flex items-center gap-3 shrink-0">
          <span>LIVE POLL: 20S</span>
          <span>LATEST EOD · {status?.latestMarketDate ?? 'Syncing'}</span>
          <span className="text-teal-300">{status?.universeCount ?? 30} EQUITIES</span>
          <span className="text-amber-300">FOCUS: {activeSymbol}</span>
        </div>
      </footer>

      {/* Methodology Help Modal */}
      {helpOpen && (
        <div className="fixed inset-0 bg-black/85 z-50 flex items-center justify-center p-4">
          <div className="bg-[#080c12] border border-[#253a54] max-w-2xl w-full p-4 space-y-3 text-xs font-mono">
            <div className="flex justify-between items-center border-b border-[#162231] pb-2">
              <h2 className="text-xs font-semibold text-teal-300 uppercase tracking-wider">
                :: STOCHASTIC LIQUIDITY INTELLIGENCE TERMINAL — GUIDE
              </h2>
              <button onClick={() => setHelpOpen(false)} className="text-slate-400 hover:text-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-300 font-sans leading-relaxed">
              Full-versatility Global &amp; Indian quantitative workstation supporting live addition of any NSE (.NS), BSE (.BO), or Global NASDAQ/NYSE equity (e.g. GOOGL, MSFT, AAPL, NVDA, TRENT), real-time 20s intraday quote polling, Stochastic Lab (GBM, Merton Jump-Diffusion, Heston Stochastic Vol, Empirical OU Calibration), Broker Portfolio Sync (Groww, Zerodha, Upstox, MS Forms), and Multi-App Integration Webhooks.
            </p>
            <ul className="list-disc pl-4 space-y-1 text-slate-400 font-sans">
              <li><strong className="text-slate-200">Add Any Global or Indian Company:</strong> Type any company name (e.g. Microsoft, Google, Trent, Zomato) in the top search bar or ask the AI Assistant to ingest and analyze it.</li>
              <li><strong className="text-slate-200">Broker &amp; App Hub:</strong> Import Groww, Zerodha, Upstox, or Microsoft Forms CSV holdings into Cloud SQL, view live portfolio P&amp;L, and dispatch alerts to n8n, Slack, Discord, Microsoft Teams, or Google Docs/Tasks/Gmail.</li>
              <li><strong className="text-slate-200">Stochastic Precision:</strong> Calibrate OU mean-reversion via OLS AR(1), inspect shaded P5/P25/P50/P75/P95 probability fans, Quadratic Variation convergence, VaR/CVaR, and Heston Feller ratios.</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
