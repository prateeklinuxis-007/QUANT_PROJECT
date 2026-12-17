import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CheckCircle2,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { ModuleId } from '../../backend/types';
import { formatMoney } from '../api';
import { authFetch } from '../lib/firebase';

interface Props {
  activeSymbol: string;
  onSelectSymbol: (sym: string) => void;
  onNavigateModule: (mod: ModuleId) => void;
  onUniverseChanged: () => void;
  onAuthExpired: () => void;
}

type BrokerKeyId = 'zerodha' | 'upstox' | 'dhan' | 'groww' | 'finnhub' | 'alphavantage';

interface BrokerCardMeta {
  id: BrokerKeyId;
  name: string;
  category: 'Indian Broker' | 'Market Data Feed';
  subtitle: string;
  fields: Array<{ key: string; label: string; placeholder: string; secret?: boolean }>;
}

const BROKER_CARDS: BrokerCardMeta[] = [
  {
    id: 'zerodha',
    name: 'Zerodha Kite Connect',
    category: 'Indian Broker',
    subtitle: 'Live equity holdings, day/net positions & available cash margins via Kite API v3.',
    fields: [
      { key: 'apiKey', label: 'Kite API Key', placeholder: 'Your Kite app api_key' },
      { key: 'accessToken', label: 'Kite Access Token', placeholder: 'Daily session access_token', secret: true },
    ],
  },
  {
    id: 'upstox',
    name: 'Upstox v2 API',
    category: 'Indian Broker',
    subtitle: 'Live demat holdings, intraday/MTF positions, funds & profile via Upstox v2.',
    fields: [
      { key: 'accessToken', label: 'Upstox Access Token', placeholder: 'Bearer access token from Upstox developer console', secret: true },
    ],
  },
  {
    id: 'dhan',
    name: 'Dhan HQ v2',
    category: 'Indian Broker',
    subtitle: 'Live equity holdings, open positions & fund limits via Dhan HQ v2.',
    fields: [
      { key: 'clientId', label: 'Dhan Client ID', placeholder: 'Your 10-digit Dhan client ID' },
      { key: 'accessToken', label: 'Dhan Access Token', placeholder: 'Dhan API JWT access token', secret: true },
    ],
  },
  {
    id: 'groww',
    name: 'Groww Trade API',
    category: 'Indian Broker',
    subtitle: 'Live equity holdings, positions & margin balance via Groww OpenAPI.',
    fields: [
      { key: 'accessToken', label: 'Groww Access Token', placeholder: 'Groww API access token', secret: true },
    ],
  },
  {
    id: 'finnhub',
    name: 'Finnhub Market Feed',
    category: 'Market Data Feed',
    subtitle: 'Verify your personal Finnhub token for real-time US equity quote checks.',
    fields: [
      { key: 'apiKey', label: 'Finnhub API Key', placeholder: 'Your Finnhub token', secret: true },
    ],
  },
  {
    id: 'alphavantage',
    name: 'Alpha Vantage Feed',
    category: 'Market Data Feed',
    subtitle: 'Verify your personal Alpha Vantage key for global market quote checks.',
    fields: [
      { key: 'apiKey', label: 'Alpha Vantage API Key', placeholder: 'Your Alpha Vantage key', secret: true },
    ],
  },
];

export const IntegrationsHubView: React.FC<Props> = ({
  activeSymbol,
  onSelectSymbol,
  onNavigateModule,
  onUniverseChanged,
  onAuthExpired,
}) => {
  const [subTab, setSubTab] = useState<'brokers' | 'portfolio' | 'microsoft' | 'webhooks' | 'adapters'>('brokers');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Per-broker API form inputs (never prefilled with fake keys)
  const [credInputs, setCredInputs] = useState<Record<BrokerKeyId, Record<string, string>>>({
    zerodha: { apiKey: '', accessToken: '' },
    upstox: { accessToken: '' },
    dhan: { clientId: '', accessToken: '' },
    groww: { accessToken: '' },
    finnhub: { apiKey: '' },
    alphavantage: { apiKey: '' },
  });

  // Zerodha Request Token -> Access Token Exchange helper
  const [showKiteExchange, setShowKiteExchange] = useState(false);
  const [kiteExchange, setKiteExchange] = useState({ apiKey: '', apiSecret: '', requestToken: '' });

  // Live snapshot returned from the most recent live broker sync
  const [liveSnapshot, setLiveSnapshot] = useState<{
    broker: string;
    profile?: any;
    margins?: any;
    positions?: any[];
    marketFeedCheck?: any;
  } | null>(null);

  // CSV Import State (clean empty by default — zero dummy data)
  const [importBroker, setImportBroker] = useState<'groww' | 'zerodha' | 'upstox' | 'dhan' | 'ms_forms'>('zerodha');
  const [csvText, setCsvText] = useState('');
  const [replaceSameBroker, setReplaceSameBroker] = useState(false);
  const [autoIngestMissing, setAutoIngestMissing] = useState(true);

  // Manual Holding Form State
  const [mBroker, setMBroker] = useState<'groww' | 'zerodha' | 'upstox' | 'dhan' | 'ms_forms' | 'manual'>('zerodha');
  const [mSymbol, setMSymbol] = useState('');
  const [mExchange, setMExchange] = useState('NSE');
  const [mCurrency, setMCurrency] = useState('INR');
  const [mQty, setMQty] = useState('');
  const [mAvgCost, setMAvgCost] = useState('');
  const [mNotes, setMNotes] = useState('');

  // Webhook Form State
  const [hookType, setHookType] = useState<'n8n' | 'slack' | 'discord' | 'msteams' | 'ms_forms' | 'webhook'>('n8n');
  const [hookLabel, setHookLabel] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [hookScope, setHookScope] = useState('alerts_and_summary');

  const cloudFetch = async (url: string, options: RequestInit = {}) => {
    const res = await authFetch(url, options);
    if (res.status === 401) {
      onAuthExpired();
      throw new Error('Session expired. Please sign in again.');
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
    return json;
  };

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await cloudFetch('/api/integrations/overview');
      setData(res);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to load integrations hub' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleSaveBrokerCreds = async (broker: BrokerKeyId) => {
    const fields = credInputs[broker];
    setBusyKey(`save_${broker}`);
    setMsg(null);
    try {
      await cloudFetch('/api/integrations/credentials', {
        method: 'POST',
        body: JSON.stringify({
          broker,
          accountLabel: `${broker.toUpperCase()} Live`,
          secrets: fields,
        }),
      });
      setCredInputs((prev) => ({
        ...prev,
        [broker]: Object.fromEntries(Object.keys(prev[broker]).map((k) => [k, ''])),
      }));
      setMsg({
        type: 'ok',
        text: `${broker.toUpperCase()} credentials encrypted and saved. Click "Sync Live Data" to verify and fetch real data.`,
      });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to save credentials' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleZerodhaTokenExchange = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('kite_exchange');
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/zerodha/exchange-token', {
        method: 'POST',
        body: JSON.stringify(kiteExchange),
      });
      setKiteExchange({ apiKey: '', apiSecret: '', requestToken: '' });
      setShowKiteExchange(false);
      setMsg({
        type: 'ok',
        text: `Zerodha Kite session generated for ${res.userName || res.userId}. You can now click "Sync Live Data".`,
      });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Zerodha token exchange failed' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncLiveBroker = async (broker: BrokerKeyId) => {
    setBusyKey(`sync_${broker}`);
    setMsg(null);
    try {
      const res = await cloudFetch(`/api/integrations/sync-live/${broker}`, { method: 'POST' });
      if (res.marketFeedCheck) {
        setLiveSnapshot({ broker, marketFeedCheck: res.marketFeedCheck });
        setMsg({ type: 'ok', text: res.message || `${broker.toUpperCase()} live feed verified.` });
      } else {
        setLiveSnapshot({
          broker,
          profile: res.profile,
          margins: res.margins,
          positions: res.positions,
        });
        setMsg({
          type: 'ok',
          text: `Live sync complete from ${broker.toUpperCase()}: ${res.syncedHoldingsCount} holdings and ${(res.positions ?? []).length} open positions fetched.`,
        });
      }
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Live broker sync failed' });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteBrokerCred = async (broker: BrokerKeyId) => {
    setBusyKey(`del_${broker}`);
    setMsg(null);
    try {
      await cloudFetch(`/api/integrations/credentials/${broker}`, { method: 'DELETE' });
      if (liveSnapshot?.broker === broker) setLiveSnapshot(null);
      setMsg({ type: 'ok', text: `Removed saved ${broker.toUpperCase()} credentials.` });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to remove credentials' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportCsv = async () => {
    if (!csvText.trim()) {
      setMsg({ type: 'err', text: 'Paste or upload a real broker CSV statement first.' });
      return;
    }
    setBusyKey('csv_import');
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/holdings/import-csv', {
        method: 'POST',
        body: JSON.stringify({
          broker: importBroker,
          csvText,
          replaceSameBroker,
          autoIngestMissing,
        }),
      });
      const extra =
        res.ingestedIntoSlit?.length > 0
          ? ` Auto-ingested into market engine: ${res.ingestedIntoSlit.join(', ')}.`
          : '';
      setMsg({
        type: 'ok',
        text: `Imported ${res.importedCount} ${importBroker.toUpperCase()} holdings.${extra}`,
      });
      setCsvText('');
      await loadOverview();
      if (res.ingestedIntoSlit?.length > 0) onUniverseChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'CSV import failed' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddManualHolding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mSymbol.trim() || !mQty) return;
    setBusyKey('manual_add');
    setMsg(null);
    try {
      await cloudFetch('/api/integrations/holdings/add', {
        method: 'POST',
        body: JSON.stringify({
          broker: mBroker,
          symbol: mSymbol,
          exchange: mExchange,
          currency: mCurrency,
          quantity: Number(mQty),
          avgCost: Number(mAvgCost || 0),
          notes: mNotes,
        }),
      });
      setMsg({ type: 'ok', text: `Saved ${mSymbol.toUpperCase()} position (${mBroker.toUpperCase()}).` });
      setMSymbol('');
      setMQty('');
      setMAvgCost('');
      setMNotes('');
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to save position' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteHolding = async (id: number) => {
    setBusyKey(`del_h_${id}`);
    try {
      await cloudFetch(`/api/integrations/holdings/${id}`, { method: 'DELETE' });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to delete holding' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickAddGlobalBasket = async (symbols: string[]) => {
    setBusyKey('quick_global');
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/ms-stocks/quick-add', {
        method: 'POST',
        body: JSON.stringify({ symbols }),
      });
      setMsg({
        type: 'ok',
        text: `Ingested live quotes & quant analytics for: ${(res.symbolsReady ?? []).join(', ')}.`,
      });
      onUniverseChanged();
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Quick add failed' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('hook_add');
    setMsg(null);
    try {
      await cloudFetch('/api/integrations/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          appType: hookType,
          label: hookLabel,
          endpointUrl: hookUrl,
          eventScope: hookScope,
        }),
      });
      setHookLabel('');
      setHookUrl('');
      setMsg({ type: 'ok', text: `Registered ${hookType.toUpperCase()} webhook channel.` });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to add webhook' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestWebhook = async (id: number) => {
    setBusyKey(`hook_test_${id}`);
    setMsg(null);
    try {
      const res = await cloudFetch(`/api/integrations/webhooks/${id}/test`, { method: 'POST' });
      setMsg({
        type: res.ok ? 'ok' : 'err',
        text: `Webhook responded HTTP ${res.statusCode}${res.responseExcerpt ? `: ${res.responseExcerpt}` : ''}`,
      });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Webhook test failed' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteWebhook = async (id: number) => {
    setBusyKey(`hook_del_${id}`);
    try {
      await cloudFetch(`/api/integrations/webhooks/${id}`, { method: 'DELETE' });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to remove webhook' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleBroadcastAlerts = async () => {
    setBusyKey('broadcast');
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/alerts/broadcast', { method: 'POST' });
      const okCount = (res.deliveries ?? []).filter((d: any) => d.ok).length;
      setMsg({
        type: 'ok',
        text: `Dispatched live liquidity digest to ${okCount}/${(res.deliveries ?? []).length} connected channels.`,
      });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Broadcast failed' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCsvText(reader.result);
    };
    reader.readAsText(file);
  };

  const holdings: any[] = data?.holdings ?? [];
  const currencySummaries: any[] = data?.currencySummaries ?? [];
  const webhooks: any[] = data?.webhooks ?? [];
  const connectors: any[] = data?.connectors ?? [];
  const savedCreds: any[] = data?.savedCredentials ?? [];
  const missingFromSlit: string[] = data?.missingFromSlit ?? [];
  const credMap = new Map(savedCreds.map((c) => [c.broker, c]));

  return (
    <div className="p-4 sm:p-5 space-y-5 max-w-[1600px] mx-auto">
      {/* Header & Navigation */}
      <div className="bg-[#0f1623] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-display font-bold text-white flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-teal-400" />
            <span>Live Broker Integrations &amp; Portfolio Sync</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Connect your personal Zerodha Kite, Upstox, Dhan HQ, Groww, Finnhub, or Alpha Vantage API credentials for live account &amp; holdings synchronization.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#090d16] border border-slate-800 rounded-lg">
          {([
            { id: 'brokers', label: 'Live Broker APIs' },
            { id: 'portfolio', label: `Holdings & CSV (${holdings.length})` },
            { id: 'microsoft', label: 'US Tech & Excel' },
            { id: 'webhooks', label: `Webhooks (${webhooks.length})` },
            { id: 'adapters', label: 'Connectors' },
          ] as const).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
          <button
            onClick={loadOverview}
            disabled={loading || busyKey !== null}
            className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white flex items-center gap-1.5 rounded-md hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`px-4 py-3 rounded-lg border flex items-center justify-between text-xs ${
            msg.type === 'ok'
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/40 border-red-700/60 text-red-200'
          }`}
        >
          <span>{msg.text}</span>
          <button onClick={() => setMsg(null)} className="underline ml-4 shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Portfolio Valuation KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {currencySummaries.length === 0 ? (
          <div className="sm:col-span-2 bg-[#0f1623] border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400">Live Portfolio Valuation</div>
            <div className="text-base font-semibold text-slate-200 mt-1">No holdings synced yet</div>
            <div className="text-xs text-slate-500 mt-1">
              Save a live broker API key below or import your broker CSV to view real-time portfolio risk.
            </div>
          </div>
        ) : (
          currencySummaries.map((cs) => (
            <div key={cs.currency} className="bg-[#0f1623] border border-slate-800 rounded-lg p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Live Portfolio ({cs.currency})</span>
                <span className="text-teal-300 tabular-nums">{cs.positions} positions</span>
              </div>
              <div className="text-xl font-mono font-bold text-white mt-1 tabular-nums">
                {formatMoney(cs.totalValue, cs.currency)}
              </div>
              <div className="text-xs mt-1 flex items-center gap-2 tabular-nums">
                <span className="text-slate-400">Cost: {formatMoney(cs.totalInvested, cs.currency)}</span>
                <span className={cs.totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                  {cs.totalPnl >= 0 ? '+' : ''}
                  {formatMoney(cs.totalPnl, cs.currency)} ({cs.totalPnlPct >= 0 ? '+' : ''}
                  {cs.totalPnlPct}%)
                </span>
              </div>
            </div>
          ))
        )}

        <div className="bg-[#0f1623] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Portfolio Liquidity Risk</div>
          <div className="text-xl font-mono font-bold text-amber-300 mt-1 tabular-nums">
            {data?.avgPortfolioLiquidityScore != null ? `${data.avgPortfolioLiquidityScore} / 100` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">Mean liquidity stress across synced equities</div>
        </div>

        <div className="bg-[#0f1623] border border-slate-800 rounded-lg p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-400">Quant Analytics Coverage</div>
            <div className="text-xs text-slate-200 mt-1">
              {holdings.length === 0
                ? 'Waiting for synced positions'
                : missingFromSlit.length === 0
                ? 'All portfolio holdings covered'
                : `${missingFromSlit.length} symbols ready to ingest`}
            </div>
          </div>
          {missingFromSlit.length > 0 && (
            <button
              disabled={busyKey !== null}
              onClick={() => handleQuickAddGlobalBasket(missingFromSlit.map((s) => s.replace(/\.NS$/i, '')))}
              className="mt-2 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium rounded-md"
            >
              Ingest Missing ({missingFromSlit.length})
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: LIVE BROKER API CREDENTIALS & REAL-TIME ACCOUNT SYNC */}
      {subTab === 'brokers' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {BROKER_CARDS.map((card) => {
              const saved = credMap.get(card.id);
              const isConnected = saved?.lastSyncStatus === 'connected';
              const hasError = saved?.lastSyncStatus === 'error';

              return (
                <div key={card.id} className="bg-[#0f1623] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-teal-400 font-medium">{card.category}</div>
                        <h3 className="text-sm font-display font-semibold text-white">{card.name}</h3>
                      </div>
                      <div className="text-xs shrink-0">
                        {isConnected ? (
                          <span className="flex items-center gap-1 text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                          </span>
                        ) : hasError ? (
                          <span className="flex items-center gap-1 text-red-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" /> Error
                          </span>
                        ) : saved ? (
                          <span className="flex items-center gap-1 text-sky-400 font-medium">
                            <KeyRound className="w-3.5 h-3.5" /> Key Saved
                          </span>
                        ) : (
                          <span className="text-slate-500">Not connected</span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-400 leading-relaxed">{card.subtitle}</p>

                    {saved && (
                      <div className="bg-[#090d16] border border-slate-800/80 rounded-lg px-3 py-2 text-xs space-y-1">
                        <div className="flex items-center justify-between text-slate-300">
                          <span>Stored Key:</span>
                          <span className="font-mono text-teal-300">{saved.maskedPreview}</span>
                        </div>
                        {saved.lastSyncedAt && (
                          <div className="text-[11px] text-slate-500">
                            Last sync: {new Date(saved.lastSyncedAt).toLocaleString()}
                          </div>
                        )}
                        {saved.lastError && (
                          <div className="text-[11px] text-red-300 break-words">{saved.lastError}</div>
                        )}
                      </div>
                    )}

                    <div className="space-y-2 pt-1">
                      {card.fields.map((f) => (
                        <label key={f.key} className="block">
                          <span className="text-[11px] font-medium text-slate-300">{f.label}</span>
                          <input
                            type={f.secret ? 'password' : 'text'}
                            value={credInputs[card.id]?.[f.key] ?? ''}
                            onChange={(e) =>
                              setCredInputs((prev) => ({
                                ...prev,
                                [card.id]: { ...prev[card.id], [f.key]: e.target.value },
                              }))
                            }
                            placeholder={saved ? `Enter new ${f.label} to rotate` : f.placeholder}
                            className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>

                    {card.id === 'zerodha' && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setShowKiteExchange((v) => !v)}
                          className="text-[11px] text-sky-400 hover:text-sky-300 underline"
                        >
                          {showKiteExchange
                            ? 'Hide Kite Request Token Exchange'
                            : 'Have a request_token? Exchange via API Secret'}
                        </button>
                        {showKiteExchange && (
                          <form onSubmit={handleZerodhaTokenExchange} className="mt-2 p-2.5 bg-[#090d16] border border-slate-800 rounded-lg space-y-2">
                            <input
                              type="text"
                              required
                              placeholder="Kite API Key"
                              value={kiteExchange.apiKey}
                              onChange={(e) => setKiteExchange({ ...kiteExchange, apiKey: e.target.value })}
                              className="w-full bg-[#0f1623] border border-slate-700 rounded px-2.5 py-1 text-xs font-mono text-white"
                            />
                            <input
                              type="password"
                              required
                              placeholder="Kite API Secret"
                              value={kiteExchange.apiSecret}
                              onChange={(e) => setKiteExchange({ ...kiteExchange, apiSecret: e.target.value })}
                              className="w-full bg-[#0f1623] border border-slate-700 rounded px-2.5 py-1 text-xs font-mono text-white"
                            />
                            <input
                              type="text"
                              required
                              placeholder="Redirect request_token"
                              value={kiteExchange.requestToken}
                              onChange={(e) => setKiteExchange({ ...kiteExchange, requestToken: e.target.value })}
                              className="w-full bg-[#0f1623] border border-slate-700 rounded px-2.5 py-1 text-xs font-mono text-white"
                            />
                            <button
                              type="submit"
                              disabled={busyKey === 'kite_exchange'}
                              className="w-full py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium rounded"
                            >
                              {busyKey === 'kite_exchange' ? 'Exchanging...' : 'Generate & Save Kite Session'}
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleSaveBrokerCreds(card.id)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-medium rounded-lg"
                    >
                      {busyKey === `save_${card.id}` ? 'Saving...' : 'Save Credentials'}
                    </button>
                    {saved && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleSyncLiveBroker(card.id)}
                        className="px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold rounded-lg"
                      >
                        {busyKey === `sync_${card.id}`
                          ? 'Syncing...'
                          : card.category === 'Market Data Feed'
                          ? 'Verify Live Feed'
                          : 'Sync Live Data'}
                      </button>
                    )}
                    {saved && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleDeleteBrokerCred(card.id)}
                        className="ml-auto p-1.5 text-slate-400 hover:text-red-400"
                        title="Remove saved credentials"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live Telemetry Panel returned directly from Broker API */}
          {liveSnapshot && (
            <div className="bg-[#0f1623] border border-teal-500/40 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-display font-semibold text-white">
                    Live Response from {liveSnapshot.broker.toUpperCase()}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Real-time data retrieved directly from your connected broker API.
                  </p>
                </div>
                <button onClick={() => setLiveSnapshot(null)} className="text-xs text-slate-400 hover:text-white underline">
                  Close Preview
                </button>
              </div>

              {liveSnapshot.marketFeedCheck ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <div className="text-slate-400">Sample Ticker</div>
                    <div className="font-mono font-semibold text-white mt-0.5">{liveSnapshot.marketFeedCheck.sampleSymbol}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Live Price</div>
                    <div className="font-mono font-semibold text-emerald-400 mt-0.5 tabular-nums">
                      ${Number(liveSnapshot.marketFeedCheck.price ?? 0).toFixed(2)}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <div className="text-slate-400">Feed Verification</div>
                    <div className="text-slate-200 mt-0.5">{liveSnapshot.marketFeedCheck.note}</div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                  <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5 space-y-1.5">
                    <div className="font-semibold text-slate-200">Account Profile</div>
                    <pre className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap overflow-x-auto max-h-44">
                      {JSON.stringify(liveSnapshot.profile ?? { status: 'Connected' }, null, 2)}
                    </pre>
                  </div>
                  <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5 space-y-1.5">
                    <div className="font-semibold text-slate-200">Available Funds &amp; Margins</div>
                    <pre className="text-[11px] font-mono text-teal-300 whitespace-pre-wrap overflow-x-auto max-h-44">
                      {JSON.stringify(liveSnapshot.margins ?? { note: 'No margin breakdown returned' }, null, 2)}
                    </pre>
                  </div>
                  <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5 space-y-1.5">
                    <div className="font-semibold text-slate-200">
                      Open Positions ({(liveSnapshot.positions ?? []).length})
                    </div>
                    {(!liveSnapshot.positions || liveSnapshot.positions.length === 0) ? (
                      <div className="text-slate-500 py-2">No active intraday/derivatives positions.</div>
                    ) : (
                      <div className="space-y-1.5 max-h-44 overflow-y-auto">
                        {liveSnapshot.positions.map((p: any, idx: number) => (
                          <div key={idx} className="flex items-center justify-between border-b border-slate-800/70 pb-1 font-mono">
                            <span className="text-white">{p.symbol} ({p.exchange})</span>
                            <span>Qty: {p.quantity}</span>
                            <span className={p.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {p.pnl >= 0 ? '+' : ''}{Number(p.pnl ?? 0).toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: HOLDINGS TABLE, CSV STATEMENT IMPORT & MANUAL ENTRY */}
      {subTab === 'portfolio' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-5 space-y-4">
            <div className="bg-[#0f1623] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="text-xs font-display font-semibold text-white flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-teal-400" />
                  Import Broker Statement CSV
                </span>
                <button
                  type="button"
                  onClick={() => setCsvText('Stock Name,Symbol,Exchange,Quantity,Avg Buy Price\n')}
                  className="text-[11px] text-sky-400 hover:underline"
                >
                  Insert Header Format
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-slate-400">Broker Source</span>
                  <select
                    value={importBroker}
                    onChange={(e) => setImportBroker(e.target.value as any)}
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="zerodha">Zerodha Kite Console</option>
                    <option value="upstox">Upstox Holdings</option>
                    <option value="dhan">Dhan HQ Holdings</option>
                    <option value="groww">Groww Holdings</option>
                    <option value="ms_forms">Excel / Forms CSV</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400">Upload CSV File</span>
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={handleFileUpload}
                    className="mt-1 w-full text-[11px] text-slate-300 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-700 file:bg-[#090d16] file:text-teal-300"
                  />
                </label>
              </div>

              <textarea
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                rows={5}
                placeholder="Paste your real exported CSV statement rows here (or upload a CSV file above)..."
                className="w-full bg-[#090d16] border border-slate-700 rounded-lg p-2.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-teal-500"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoIngestMissing}
                    onChange={(e) => setAutoIngestMissing(e.target.checked)}
                  />
                  <span>Auto-ingest new symbols into analytics</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceSameBroker}
                    onChange={(e) => setReplaceSameBroker(e.target.checked)}
                  />
                  <span>Replace existing {importBroker.toUpperCase()} rows</span>
                </label>
              </div>

              <button
                disabled={busyKey !== null || !csvText.trim()}
                onClick={handleImportCsv}
                className="w-full py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-semibold rounded-lg"
              >
                {busyKey === 'csv_import' ? 'Importing...' : `Import ${importBroker.toUpperCase()} CSV`}
              </button>
            </div>

            <form onSubmit={handleAddManualHolding} className="bg-[#0f1623] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="text-xs font-display font-semibold text-white border-b border-slate-800 pb-2 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-sky-400" />
                <span>Add Position Manually</span>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-slate-400">Broker</span>
                  <select
                    value={mBroker}
                    onChange={(e) => setMBroker(e.target.value as any)}
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  >
                    <option value="zerodha">Zerodha</option>
                    <option value="upstox">Upstox</option>
                    <option value="dhan">Dhan</option>
                    <option value="groww">Groww</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400">Ticker</span>
                  <input
                    required
                    value={mSymbol}
                    onChange={(e) => setMSymbol(e.target.value.toUpperCase())}
                    placeholder="RELIANCE / MSFT"
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400">Exchange</span>
                  <select
                    value={`${mExchange}:${mCurrency}`}
                    onChange={(e) => {
                      const [ex, cc] = e.target.value.split(':');
                      setMExchange(ex);
                      setMCurrency(cc);
                    }}
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  >
                    <option value="NSE:INR">NSE (INR)</option>
                    <option value="BSE:INR">BSE (INR)</option>
                    <option value="NASDAQ:USD">NASDAQ (USD)</option>
                    <option value="NYSE:USD">NYSE (USD)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400">Quantity</span>
                  <input
                    type="number"
                    step="any"
                    required
                    value={mQty}
                    onChange={(e) => setMQty(e.target.value)}
                    placeholder="10"
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400">Avg Cost ({mCurrency})</span>
                  <input
                    type="number"
                    step="any"
                    value={mAvgCost}
                    onChange={(e) => setMAvgCost(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400">Note</span>
                  <input
                    value={mNotes}
                    onChange={(e) => setMNotes(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-medium rounded-lg"
              >
                Save Position
              </button>
            </form>
          </div>

          <div className="xl:col-span-7 bg-[#0f1623] border border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3">
              <span className="text-xs font-display font-semibold text-white">
                Valued Portfolio Holdings ({holdings.length})
              </span>
              <span className="text-[11px] text-slate-400">
                Real-time market quotes &amp; liquidity stress overlay
              </span>
            </div>

            {holdings.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <div className="text-sm font-medium text-slate-300">Your portfolio is empty</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Connect Zerodha Kite, Upstox, Dhan HQ, or Groww under Live Broker APIs to sync your actual demat holdings, or import a statement CSV on the left.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800 text-left">
                      <th className="py-2 pr-2 font-medium">Symbol</th>
                      <th className="py-2 px-2 font-medium">Broker</th>
                      <th className="py-2 px-2 text-right font-medium">Qty</th>
                      <th className="py-2 px-2 text-right font-medium">Live Price</th>
                      <th className="py-2 px-2 text-right font-medium">1D %</th>
                      <th className="py-2 px-2 text-right font-medium">Value</th>
                      <th className="py-2 px-2 text-right font-medium">Unreal. P&amp;L</th>
                      <th className="py-2 px-2 text-right font-medium">Liq Score</th>
                      <th className="py-2 pl-2 text-right font-medium">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 tabular-nums">
                    {holdings.map((h) => (
                      <tr key={h.id} className="hover:bg-slate-800/30">
                        <td className="py-2 pr-2">
                          <button
                            onClick={() => {
                              onSelectSymbol(h.symbol);
                              onNavigateModule('stock');
                            }}
                            className="text-left hover:underline font-mono font-semibold text-teal-300"
                          >
                            {h.symbol}
                          </button>
                          <div className="text-[11px] text-slate-400 truncate max-w-[140px]">
                            {h.exchange} · {h.currency}
                          </div>
                        </td>
                        <td className="py-2 px-2 uppercase text-amber-300 text-[11px]">{h.broker}</td>
                        <td className="py-2 px-2 text-right font-mono">{h.quantity}</td>
                        <td className="py-2 px-2 text-right font-mono font-semibold text-white">
                          {formatMoney(h.livePrice, h.currency)}
                        </td>
                        <td className={`py-2 px-2 text-right font-mono ${h.dayChangePct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {h.dayChangePct >= 0 ? '+' : ''}{h.dayChangePct.toFixed(2)}%
                        </td>
                        <td className="py-2 px-2 text-right font-mono text-white">
                          {formatMoney(h.marketValue, h.currency)}
                        </td>
                        <td className={`py-2 px-2 text-right font-mono ${h.unrealisedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {h.unrealisedPnl >= 0 ? '+' : ''}
                          {formatMoney(h.unrealisedPnl, h.currency)} ({h.unrealisedPnlPct.toFixed(1)}%)
                        </td>
                        <td className="py-2 px-2 text-right font-mono">
                          {h.liquidityScore != null ? h.liquidityScore.toFixed(1) : '—'}
                        </td>
                        <td className="py-2 pl-2 text-right">
                          <button
                            onClick={() => handleDeleteHolding(h.id)}
                            className="text-slate-500 hover:text-red-400 p-1"
                            title="Remove holding"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: US TECH & EXCEL / FORMS */}
      {subTab === 'microsoft' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-[#0f1623] border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="text-sm font-display font-semibold text-white flex items-center gap-2 border-b border-slate-800 pb-2">
              <Globe className="w-4 h-4 text-sky-400" />
              <span>US &amp; Global Equities One-Click Ingestion</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Ingest major NASDAQ stocks directly into the analytics engine with USD pricing, GARCH volatility, and stress models.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { label: 'Microsoft (MSFT)', syms: ['MSFT'] },
                { label: 'Alphabet (GOOGL)', syms: ['GOOGL'] },
                { label: 'Apple & NVIDIA (AAPL, NVDA)', syms: ['AAPL', 'NVDA'] },
                { label: 'Full Mega-Cap Tech Basket', syms: ['MSFT', 'GOOGL', 'AAPL', 'NVDA'] },
              ].map((btn) => (
                <button
                  key={btn.label}
                  disabled={busyKey !== null}
                  onClick={() => handleQuickAddGlobalBasket(btn.syms)}
                  className="p-3 text-left border border-slate-800 bg-[#090d16] hover:border-teal-500/60 rounded-lg text-xs text-slate-200 flex items-center justify-between"
                >
                  <span>{btn.label}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#0f1623] border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-sm font-display font-semibold text-white flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-amber-400" />
                <span>Excel / Microsoft Forms CSV Import</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setImportBroker('ms_forms');
                  setCsvText('Stock,Exchange,Shares,Entry Price,Notes\n');
                }}
                className="text-xs text-amber-300 hover:underline"
              >
                Insert Header Format
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Export your Excel or Microsoft Forms spreadsheet as CSV (<code className="text-slate-200">Stock, Exchange, Shares, Entry Price, Notes</code>) and paste below.
            </p>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              rows={5}
              placeholder="Paste CSV rows here..."
              className="w-full bg-[#090d16] border border-slate-700 rounded-lg p-2.5 text-xs font-mono text-slate-200"
            />
            <button
              disabled={busyKey !== null || !csvText.trim()}
              onClick={() => {
                setImportBroker('ms_forms');
                handleImportCsv();
              }}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-semibold rounded-lg"
            >
              Import Spreadsheet CSV
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: OUTBOUND WEBHOOKS */}
      {subTab === 'webhooks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleCreateWebhook} className="lg:col-span-5 bg-[#0f1623] border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="text-sm font-display font-semibold text-white border-b border-slate-800 pb-2 flex items-center gap-2">
              <Link2 className="w-4 h-4 text-teal-400" />
              <span>Register Alert Webhook</span>
            </div>
            <label className="block">
              <span className="text-xs text-slate-400">Platform</span>
              <select
                value={hookType}
                onChange={(e) => setHookType(e.target.value as any)}
                className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="n8n">n8n Automation Workflow</option>
                <option value="slack">Slack Incoming Webhook</option>
                <option value="discord">Discord Channel Webhook</option>
                <option value="msteams">Microsoft Teams</option>
                <option value="webhook">Generic HTTPS Webhook</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Connection Label</span>
              <input
                value={hookLabel}
                onChange={(e) => setHookLabel(e.target.value)}
                placeholder="e.g. Portfolio Risk Desk Alert"
                required
                className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Public HTTPS Webhook URL</span>
              <input
                type="url"
                value={hookUrl}
                onChange={(e) => setHookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
                required
                className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Payload Scope</span>
              <select
                value={hookScope}
                onChange={(e) => setHookScope(e.target.value)}
                className="mt-1 w-full bg-[#090d16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="alerts_and_summary">Critical Liquidity Alerts &amp; Digest</option>
                <option value="regime_shifts_only">Regime Shift Events</option>
                <option value="portfolio_pnl">Portfolio Summary</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={busyKey !== null}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold rounded-lg"
            >
              Save Webhook
            </button>
          </form>

          <div className="lg:col-span-7 bg-[#0f1623] border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-sm font-display font-semibold text-white">
                Connected Channels ({webhooks.length})
              </span>
              <button
                disabled={busyKey !== null || webhooks.length === 0}
                onClick={handleBroadcastAlerts}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5 text-teal-400" />
                <span>Send Live Digest</span>
              </button>
            </div>
            {webhooks.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No outbound webhook endpoints registered yet.
              </div>
            ) : (
              <div className="space-y-2">
                {webhooks.map((w) => (
                  <div key={w.id} className="bg-[#090d16] border border-slate-800 rounded-lg p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="uppercase text-sky-400 font-semibold">{w.appType}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-white truncate">{w.label}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">{w.endpointUrl}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        disabled={busyKey !== null}
                        onClick={() => handleTestWebhook(w.id)}
                        className="px-2.5 py-1 border border-slate-700 hover:border-teal-500 rounded text-xs text-teal-300"
                      >
                        Test
                      </button>
                      <button
                        disabled={busyKey !== null}
                        onClick={() => handleDeleteWebhook(w.id)}
                        className="p-1 text-slate-400 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CONNECTORS OVERVIEW */}
      {subTab === 'adapters' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {connectors.map((c) => (
            <div key={c.id} className="bg-[#0f1623] border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-semibold text-sm text-white">{c.name}</span>
                <span className={`text-xs font-medium ${c.configured ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {c.mode}
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">{c.description}</p>
            </div>
          ))}

          <div className="bg-[#0f1623] border border-teal-500/40 rounded-xl p-4 space-y-2.5">
            <div className="font-display font-semibold text-sm text-white">Google Workspace &amp; Cloud Notes</div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Export quantitative memos for <strong className="text-slate-200">{activeSymbol}</strong> to Google Docs, schedule follow-ups in Google Tasks, or store private Cloud Notes.
            </p>
            <button
              onClick={() => onNavigateModule('workspace')}
              className="px-3.5 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium rounded-lg"
            >
              Open Workspace
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
