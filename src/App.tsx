import {
  Activity,
  BarChart2,
  Bell,
  Bot,
  Briefcase,
  Cpu,
  Database,
  Eye,
  FileSpreadsheet,
  GitBranch,
  HelpCircle,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  TrendingUp,
  User as UserIcon,
  Waves,
  Workflow,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModuleId } from '../backend/types';
import { apiGet, apiPost, formatMoney } from './api';
import { GoogleSignInScreen } from './components/GoogleSignInScreen';
import {
  clearAccessToken,
  connectGoogleWorkspace,
  fetchCurrentUser,
  googleSignIn,
  logout,
  setCustomSessionToken,
  type PublicUser,
} from './lib/firebase';
import { AccountSettingsView } from './modules/AccountSettingsView';
import { AdminConsoleView } from './modules/AdminConsoleView';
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

interface NavGroup {
  group: string;
  items: Array<{ id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const BASE_NAV_GROUPS: NavGroup[] = [
  {
    group: 'Markets',
    items: [
      { id: 'overview', label: 'Market Overview', icon: LayoutDashboard },
      { id: 'stock', label: 'Stock Terminal', icon: LineChart },
      { id: 'crossstock', label: 'Cross-Stock', icon: GitBranch },
      { id: 'watchlist', label: 'Watchlists', icon: Eye },
      { id: 'alerts', label: 'Alerts', icon: Bell },
    ],
  },
  {
    group: 'Quant Analytics',
    items: [
      { id: 'volatility', label: 'Volatility Desk', icon: Waves },
      { id: 'liquidity', label: 'Liquidity Desk', icon: Activity },
      { id: 'stochastic', label: 'Stochastic Lab', icon: TrendingUp },
      { id: 'montecarlo', label: 'Monte Carlo', icon: Cpu },
      { id: 'regimes', label: 'Market Regimes', icon: BarChart2 },
      { id: 'forecast', label: 'Stress Forecast', icon: TrendingUp },
      { id: 'evaluation', label: 'Model Eval', icon: FileSpreadsheet },
      { id: 'research', label: 'Quant Research', icon: FileSpreadsheet },
    ],
  },
  {
    group: 'Portfolio & Workspace',
    items: [
      { id: 'integrations', label: 'Live Brokers & Apps', icon: Briefcase },
      { id: 'workspace', label: 'Docs & Notes', icon: FileSpreadsheet },
      { id: 'assistant', label: 'Research Assistant', icon: Bot },
    ],
  },
  {
    group: 'Data & System',
    items: [
      { id: 'datacentre', label: 'Data & Ingestion', icon: Database },
      { id: 'workflows', label: 'Workflows', icon: Workflow },
      { id: 'account', label: 'Account Settings', icon: UserIcon },
      { id: 'settings', label: 'Preferences', icon: Settings },
    ],
  },
];

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [status, setStatus] = useState<any>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
  const [activeSymbol, setActiveSymbol] = useState<string>('RELIANCE');
  const [dateRange, setDateRange] = useState<'3M' | '6M' | '1Y' | '2Y' | 'ALL'>('1Y');
  const [layoutPreset, setLayoutPreset] = useState<'default' | 'market_monitor' | 'quant_research' | 'prediction_research'>('default');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Market Search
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
    let active = true;
    fetchCurrentUser()
      .then((user) => {
        if (!active) return;
        if (user) {
          setCurrentUser(user);
          setNeedsAuth(false);
        } else {
          setCurrentUser(null);
          setNeedsAuth(true);
        }
      })
      .catch(() => {
        if (active) setNeedsAuth(true);
      })
      .finally(() => {
        if (active) setIsCheckingAuth(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setCurrentUser(result.user);
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
      if (result.user.preferredMarket === 'GLOBAL' && activeSymbol === 'RELIANCE') {
        setActiveSymbol('MSFT');
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthNotice(
          `Domain "${host}" is not authorized for Google Sign-In yet. You can sign in or register directly with your Email & Password.`
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthNotice('Sign-in pop-up was blocked by the browser. Allow pop-ups or sign in with Email & Password.');
      } else {
        setAuthNotice(
          err?.message && !String(err.message).includes('popup-closed-by-user')
            ? `Google Sign-In unavailable: ${err.message}. You can use Email & Password below.`
            : 'Google Sign-In was cancelled. You can also sign in with Email & Password.'
        );
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleConnectWorkspace = async () => {
    setIsLoggingIn(true);
    try {
      const result = await connectGoogleWorkspace();
      setCurrentUser(result.user);
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
    } catch (err: any) {
      setAuthNotice(err?.message ?? 'Could not connect Google Workspace.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleEmailAuthSuccess = (user: PublicUser, sessionToken: string | null) => {
    setCustomSessionToken(sessionToken);
    setCurrentUser(user);
    setAccessToken(null);
    setNeedsAuth(false);
    setAuthNotice(null);
    if (user.preferredMarket === 'GLOBAL' && activeSymbol === 'RELIANCE') {
      setActiveSymbol('MSFT');
    }
  };

  const handleLogout = async () => {
    await logout();
    setCurrentUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setActiveModule('overview');
  };

  const handleAuthExpired = () => {
    clearAccessToken();
    setAccessToken(null);
    setCurrentUser(null);
    setNeedsAuth(true);
    setAuthNotice('Your session has expired. Please sign in again.');
  };

  const pollStatus = () => {
    apiGet('/api/status')
      .then((res) => {
        setStatus(res);
        if (!res.ready && res.running) {
          setTimeout(pollStatus, 2000);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    pollStatus();
  }, []);

  // Poll active focus ticker quote
  useEffect(() => {
    if (!status?.ready || !activeSymbol || needsAuth) return;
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
  }, [activeSymbol, status?.ready, needsAuth]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Remote lookup across Indian & Global listings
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

  const navGroups = useMemo<NavGroup[]>(() => {
    if (currentUser?.role !== 'admin') return BASE_NAV_GROUPS;
    return [
      ...BASE_NAV_GROUPS,
      {
        group: 'Administration',
        items: [{ id: 'admin', label: 'Admin Console', icon: ShieldCheck }],
      },
    ];
  }, [currentUser?.role]);

  const activeNavTitle = useMemo(() => {
    for (const g of navGroups) {
      const found = g.items.find((it) => it.id === activeModule);
      if (found) return found.label;
    }
    return 'Market Overview';
  }, [navGroups, activeModule]);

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
      <div className="min-h-screen bg-[#090d16] text-slate-300 flex items-center justify-center text-sm">
        Loading Syantex Markets...
      </div>
    );
  }

  if (needsAuth || !currentUser) {
    return (
      <GoogleSignInScreen
        onGoogleSignIn={handleGoogleSignIn}
        onAuthSuccess={handleEmailAuthSuccess}
        isGoogleSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  const userRole = currentUser.role;
  const userName = currentUser.fullName || currentUser.displayName || currentUser.email;

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0b101b] border-r border-slate-800/90">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800/90 shrink-0">
        <button
          onClick={() => {
            setActiveModule('overview');
            setMobileMenuOpen(false);
          }}
          className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap"
        >
          Syantex Markets
        </button>
        <button
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navGroups.map((group) => (
          <div key={group.group} className="space-y-1">
            <div className="px-2.5 text-[11px] font-medium text-slate-500">
              {group.group}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-600/15 text-teal-300'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-400' : 'text-slate-500'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Sidebar Account Card */}
      <div className="p-3 border-t border-slate-800/90 space-y-2 shrink-0">
        <button
          onClick={() => {
            setActiveModule('account');
            setMobileMenuOpen(false);
          }}
          className="w-full flex items-center gap-2.5 p-2 rounded-lg hover:bg-slate-800/60 text-left transition-colors"
        >
          <div className="w-8 h-8 rounded-full bg-teal-600/20 border border-teal-500/40 flex items-center justify-center text-teal-300 font-semibold text-xs shrink-0">
            {userName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-slate-100 truncate">{userName}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {userRole === 'admin' ? 'Administrator' : 'Investor Account'}
            </div>
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#090d16] text-slate-100">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] h-full z-10">
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-Zone Top Header */}
        <header className="h-14 border-b border-slate-800/90 bg-[#0b101b] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          {/* Zone 1: Mobile Toggle + Page Context */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-800 text-slate-300 hover:text-white"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="font-display text-sm sm:text-base font-semibold text-white truncate whitespace-nowrap">
              {activeNavTitle}
            </h1>
          </div>

          {/* Zone 2: Ticker Search + Live Price + Date Range */}
          <div className="flex items-center gap-3">
            <div className="relative" ref={searchBoxRef}>
              <div className="flex items-center bg-[#090d16] border border-slate-700/80 focus-within:border-teal-500 rounded-lg px-3 py-1.5">
                <Search className="w-3.5 h-3.5 text-slate-500 mr-2 shrink-0" />
                <input
                  type="text"
                  value={searchOpen ? searchQuery : `${activeSymbol} — Search Indian or US equities...`}
                  onFocus={() => {
                    setSearchOpen(true);
                    setSearchQuery('');
                  }}
                  onChange={(e) => {
                    setSearchOpen(true);
                    setSearchQuery(e.target.value);
                  }}
                  placeholder="Search RELIANCE, TCS, MSFT, NVDA..."
                  className="bg-transparent text-xs text-slate-100 w-44 sm:w-64 focus:outline-none"
                />
              </div>

              {searchOpen && (
                <div className="absolute left-0 mt-1.5 w-80 sm:w-[420px] bg-[#0f1623] border border-slate-700 rounded-xl shadow-2xl max-h-96 overflow-y-auto z-50">
                  <div className="flex justify-between items-center px-3 py-2 border-b border-slate-800 text-[11px] text-slate-400">
                    <span>Universe ({filteredUniverse.length})</span>
                    <div className="flex items-center gap-1">
                      {(['all', 'india', 'global'] as const).map((sc) => (
                        <button
                          key={sc}
                          onClick={() => setSearchScope(sc)}
                          className={`px-2 py-0.5 rounded capitalize text-[11px] ${
                            searchScope === sc
                              ? 'bg-teal-600/20 text-teal-300 font-medium'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {sc}
                        </button>
                      ))}
                      <button onClick={() => setSearchOpen(false)} className="ml-1 hover:text-white">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {filteredUniverse.slice(0, 10).map((u) => (
                    <button
                      key={u.symbol}
                      onClick={() => handleSelectSymbolAndOpen(u.symbol, activeModule === 'overview' ? 'stock' : activeModule)}
                      className="w-full text-left px-3 py-2 hover:bg-slate-800/50 flex items-center justify-between text-xs border-b border-slate-800/50"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-semibold text-teal-300">{u.symbol}</span>
                        <span className="ml-2 text-[11px] text-slate-400">
                          {u.exchange ?? 'NSE'} · {u.currency ?? 'INR'}
                        </span>
                        <span className="text-slate-300 ml-2 truncate">{u.companyName}</span>
                      </div>
                      <span className="text-[11px] text-slate-500 shrink-0 ml-2">{u.sector}</span>
                    </button>
                  ))}

                  {searchQuery.trim().length >= 2 && (
                    <div className="border-t border-slate-700 bg-[#090d16]">
                      <div className="px-3 py-1.5 text-[11px] text-amber-300 flex items-center justify-between">
                        <span>Add New Security from Live Directory</span>
                        {searchingRemote && <span>Searching...</span>}
                      </div>
                      {remoteMatches
                        .filter((m) => !m.alreadyInUniverse)
                        .slice(0, 8)
                        .map((m) => (
                          <div
                            key={m.yahooSymbol}
                            className="px-3 py-2 border-b border-slate-800/60 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 truncate">
                              <span className="font-mono font-semibold text-sky-300">{m.symbol}</span>
                              <span className="ml-1.5 text-[11px] text-slate-400">
                                {m.exchange} · {m.currency}
                              </span>
                              <span className="text-slate-300 ml-1.5 truncate">{m.companyName}</span>
                            </div>
                            <button
                              disabled={addingSym === m.symbol}
                              onClick={() => handleQuickAddEquity(m)}
                              className="flex items-center gap-1 px-2.5 py-1 bg-teal-600 hover:bg-teal-500 text-white rounded text-[11px] font-medium shrink-0 disabled:opacity-50"
                            >
                              <Plus className="w-3 h-3" />
                              {addingSym === m.symbol ? 'Adding...' : 'Add'}
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {liveTicker && liveTicker.symbol === activeSymbol && (
              <button
                onClick={() => setActiveModule('stock')}
                className="hidden xl:flex items-center gap-2 px-3 py-1.5 bg-[#090d16] border border-slate-800 rounded-lg text-xs tabular-nums whitespace-nowrap"
              >
                <span className="font-mono font-semibold text-slate-200">{liveTicker.symbol}</span>
                <span className="font-mono font-semibold text-white">
                  {formatMoney(liveTicker.regularMarketPrice, liveTicker.currency)}
                </span>
                <span className={`font-mono ${liveTicker.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {liveTicker.changePct >= 0 ? '+' : ''}
                  {liveTicker.changePct.toFixed(2)}%
                </span>
              </button>
            )}

            <div className="hidden md:flex items-center p-0.5 bg-[#090d16] border border-slate-800 rounded-lg text-xs">
              {(['3M', '6M', '1Y', '2Y', 'ALL'] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => setDateRange(r)}
                  className={`px-2 py-1 rounded-md whitespace-nowrap transition-colors ${
                    dateRange === r ? 'bg-slate-800 text-white font-medium' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {/* Zone 3: Primary Account / Sign Out */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setHelpOpen(true)}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60"
              title="Platform Guide"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-700/80 hover:border-red-500/60 rounded-lg text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        {uiError && (
          <div className="bg-red-950/60 border-b border-red-800/70 px-6 py-2 flex items-center justify-between text-xs text-red-200">
            <span>{uiError}</span>
            <button onClick={() => setUiError(null)} className="text-red-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Active Module Content */}
        <main className="flex-1 overflow-y-auto" key={refreshKey}>
          {!status?.ready ? (
            <div className="p-6 max-w-xl mx-auto mt-12 bg-[#0f1623] border border-slate-800 rounded-xl text-xs space-y-2">
              <h2 className="text-sm font-display font-semibold text-white">
                Preparing Market Analytics
              </h2>
              <p className="text-slate-300">{status?.message ?? 'Connecting to market service...'}</p>
              {status?.error && <p className="text-red-400">{status.error}</p>}
            </div>
          ) : (
            <>
              {activeModule === 'overview' && (
                <MarketOverviewView
                  dateRange={dateRange}
                  onSelectSymbol={(sym) => handleSelectSymbolAndOpen(sym, 'stock')}
                  onNavigateModule={setActiveModule}
                  layoutPreset={layoutPreset}
                  userRole={userRole}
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
                  userRole={userRole}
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
                  userRole={userRole}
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
                  userEmail={currentUser.email}
                  onAuthExpired={handleAuthExpired}
                  onConnectGoogle={handleConnectWorkspace}
                />
              )}
              {activeModule === 'account' && (
                <AccountSettingsView
                  user={currentUser}
                  onUserUpdated={(updated) => setCurrentUser(updated)}
                />
              )}
              {activeModule === 'admin' && userRole === 'admin' && (
                <AdminConsoleView
                  onNavigateModule={setActiveModule}
                  onDataUpdated={() => {
                    pollStatus();
                    setRefreshKey((k) => k + 1);
                  }}
                />
              )}
              {activeModule === 'settings' && (
                <SettingsView
                  userRole={userRole}
                  onLayoutPresetChange={handlePresetSwitch}
                  onResetLayouts={handleResetLayouts}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Platform Help Dialog */}
      {helpOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-[#0f1623] border border-slate-700 rounded-xl max-w-xl w-full p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h2 className="text-sm font-display font-semibold text-white">
                Syantex Markets — Platform Guide
              </h2>
              <button onClick={() => setHelpOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Syantex Markets combines Indian (NSE/BSE) and US equity analytics with live broker portfolio synchronization and econometric stress modeling.
            </p>
            <ul className="list-disc pl-4 space-y-2 text-slate-400">
              <li><strong className="text-slate-200">Live Broker Connections:</strong> Go to Live Brokers &amp; Apps to store your encrypted Zerodha Kite, Upstox, Dhan HQ, Groww, Finnhub, or Alpha Vantage credentials and sync real positions and margins.</li>
              <li><strong className="text-slate-200">Chart Types &amp; Timeframes:</strong> Switch between Candlestick, OHLC, Line, and Area views in Stock Terminal, or adjust fan displays in Stochastic &amp; Monte Carlo labs.</li>
              <li><strong className="text-slate-200">Account Settings:</strong> Update your profile name, age, country, preferred market, and password from Account Settings.</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
