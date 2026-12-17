import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CheckCircle2,
  FileSpreadsheet,
  Globe,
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

const SAMPLE_GROWW_CSV = `Stock Name,Symbol,Exchange,Quantity,Avg Buy Price
Microsoft Corp,MSFT,NASDAQ,12,412.50
Alphabet Inc,GOOGL,NASDAQ,25,172.80
Reliance Industries,RELIANCE,NSE,40,1295.00
Tata Consultancy Services,TCS,NSE,18,3840.00`;

const SAMPLE_ZERODHA_CSV = `Instrument,Qty.,Avg. cost,LTP,Cur. val,P&L
INFY,35,1610.00,1742.50,60987.50,4637.50
HDFCBANK,25,1680.00,1720.00,43000.00,1000.00
NVDA,15,118.40,136.20,2043.00,267.00`;

const SAMPLE_MS_FORMS_CSV = `Stock,Exchange,Shares,Entry Price,Notes
MSFT,NASDAQ,10,415.00,Microsoft Form Quantitative Core Pick
GOOGL,NASDAQ,20,176.50,Cloud & AI Infrastructure Thesis
TRENT,NSE,12,5680.00,High Retail Velocity Screen`;

export const IntegrationsHubView: React.FC<Props> = ({
  activeSymbol,
  onSelectSymbol,
  onNavigateModule,
  onUniverseChanged,
  onAuthExpired,
}) => {
  const [subTab, setSubTab] = useState<'brokers' | 'microsoft' | 'webhooks' | 'adapters'>('brokers');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // CSV Import State
  const [importBroker, setImportBroker] = useState<'groww' | 'zerodha' | 'upstox' | 'ms_forms'>('groww');
  const [csvText, setCsvText] = useState(SAMPLE_GROWW_CSV);
  const [replaceSameBroker, setReplaceSameBroker] = useState(false);
  const [autoIngestMissing, setAutoIngestMissing] = useState(true);

  // Manual Holding Form State
  const [mBroker, setMBroker] = useState<'groww' | 'zerodha' | 'upstox' | 'ms_forms' | 'manual'>('groww');
  const [mSymbol, setMSymbol] = useState('MSFT');
  const [mExchange, setMExchange] = useState('NASDAQ');
  const [mCurrency, setMCurrency] = useState('USD');
  const [mQty, setMQty] = useState('10');
  const [mAvgCost, setMAvgCost] = useState('415');
  const [mNotes, setMNotes] = useState('');

  // Webhook Form State
  const [hookType, setHookType] = useState<'n8n' | 'slack' | 'discord' | 'msteams' | 'ms_forms' | 'webhook'>('n8n');
  const [hookLabel, setHookLabel] = useState('n8n Liquidity Stress Trigger');
  const [hookUrl, setHookUrl] = useState('');
  const [hookScope, setHookScope] = useState('alerts_and_summary');

  const cloudFetch = async (url: string, options: RequestInit = {}) => {
    let res: Response;
    try {
      res = await authFetch(url, options);
    } catch {
      onAuthExpired();
      throw new Error('Authentication required. Please sign in again.');
    }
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
      setMsg({ type: 'err', text: err?.message ?? 'Failed to load integration hub' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleImportCsv = async () => {
    setBusy(true);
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
          ? ` Auto-ingested into SLIT engine: ${res.ingestedIntoSlit.join(', ')}.`
          : '';
      setMsg({
        type: 'ok',
        text: `Imported ${res.importedCount} ${importBroker.toUpperCase()} holdings into Cloud SQL.${extra}`,
      });
      await loadOverview();
      if (res.ingestedIntoSlit?.length > 0) onUniverseChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'CSV import failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualHolding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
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
          avgCost: Number(mAvgCost),
          notes: mNotes,
        }),
      });
      setMsg({ type: 'ok', text: `Saved ${mSymbol.toUpperCase()} position (${mBroker.toUpperCase()}) in Cloud SQL.` });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to save position' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHolding = async (id: number) => {
    setBusy(true);
    try {
      await cloudFetch(`/api/integrations/holdings/${id}`, { method: 'DELETE' });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to delete holding' });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncEnvBroker = async (broker: 'zerodha' | 'upstox') => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/holdings/sync-env', {
        method: 'POST',
        body: JSON.stringify({ broker }),
      });
      setMsg({ type: 'ok', text: `Synced ${res.syncedCount} holdings live from ${broker.toUpperCase()} API.` });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Live broker API sync unavailable' });
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAddGlobalBasket = async (symbols: string[]) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/ms-stocks/quick-add', {
        method: 'POST',
        body: JSON.stringify({ symbols }),
      });
      setMsg({
        type: 'ok',
        text: `Ingested & computed SLIT analytics for: ${(res.symbolsReady ?? []).join(', ')}.`,
      });
      onUniverseChanged();
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Quick add failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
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
      setHookUrl('');
      setMsg({ type: 'ok', text: `Registered ${hookType.toUpperCase()} webhook channel.` });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to add webhook' });
    } finally {
      setBusy(false);
    }
  };

  const handleTestWebhook = async (id: number) => {
    setBusy(true);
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
      setBusy(false);
    }
  };

  const handleDeleteWebhook = async (id: number) => {
    setBusy(true);
    try {
      await cloudFetch(`/api/integrations/webhooks/${id}`, { method: 'DELETE' });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Failed to remove webhook' });
    } finally {
      setBusy(false);
    }
  };

  const handleBroadcastAlerts = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await cloudFetch('/api/integrations/alerts/broadcast', { method: 'POST' });
      const okCount = (res.deliveries ?? []).filter((d: any) => d.ok).length;
      setMsg({
        type: 'ok',
        text: `Dispatched live SLIT alert digest to ${okCount}/${(res.deliveries ?? []).length} connected channels.`,
      });
      await loadOverview();
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message ?? 'Broadcast failed' });
    } finally {
      setBusy(false);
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
  const missingFromSlit: string[] = data?.missingFromSlit ?? [];

  return (
    <div className="p-3 space-y-3 text-xs font-mono">
      {/* Header Strip */}
      <div className="bg-[#080c12] border border-[#162231] p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-teal-300 font-bold tracking-wider uppercase flex items-center gap-2">
            <Briefcase className="w-3.5 h-3.5" />
            <span>BROKER PORTFOLIOS · MICROSOFT STOCKS/FORMS · MULTI-APP HUB</span>
          </div>
          <div className="text-[11px] text-slate-400 font-sans mt-0.5">
            Sync Groww, Zerodha Kite, Upstox &amp; Microsoft Forms/Excel holdings into Cloud SQL, value live against market quotes, score portfolio liquidity stress, and push alerts to n8n, Slack, Discord, MS Teams &amp; Google Workspace.
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {(['brokers', 'microsoft', 'webhooks', 'adapters'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setSubTab(t)}
              className={`px-2.5 py-1 border text-[11px] uppercase ${
                subTab === t
                  ? 'border-teal-500/70 bg-teal-500/15 text-teal-300 font-semibold'
                  : 'border-[#162231] bg-[#04070c] text-slate-400 hover:text-slate-200'
              }`}
            >
              {t === 'brokers'
                ? 'Brokers & Portfolio'
                : t === 'microsoft'
                  ? 'Microsoft Stocks & Forms'
                  : t === 'webhooks'
                    ? `App Webhooks (${webhooks.length})`
                    : 'Connectors & Bridges'}
            </button>
          ))}
          <button
            onClick={loadOverview}
            disabled={loading || busy}
            className="px-2 py-1 border border-[#162231] bg-[#04070c] hover:border-sky-500/60 text-slate-300 flex items-center gap-1"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Live Refresh</span>
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`px-3 py-1.5 border flex items-center justify-between text-[11px] ${
            msg.type === 'ok'
              ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/60 border-red-700/60 text-red-200'
          }`}
        >
          <span>{msg.text}</span>
          <button onClick={() => setMsg(null)} className="underline ml-3">
            dismiss
          </button>
        </div>
      )}

      {/* Portfolio Valuation KPI Strip (Currency-separated INR vs USD) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        {currencySummaries.length === 0 ? (
          <div className="md:col-span-2 bg-[#080c12] border border-[#162231] p-2.5">
            <div className="text-[10px] text-slate-500">CLOUD SQL PORTFOLIO VALUE</div>
            <div className="text-sm font-bold text-slate-300 mt-0.5">No holdings imported yet</div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Import a Groww / Zerodha / MS Forms CSV or add a stock position below.
            </div>
          </div>
        ) : (
          currencySummaries.map((cs) => (
            <div key={cs.currency} className="bg-[#080c12] border border-[#162231] p-2.5">
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>LIVE PORTFOLIO ({cs.currency})</span>
                <span className="text-sky-300">{cs.positions} pos</span>
              </div>
              <div className="text-base font-bold text-slate-100 mt-0.5">
                {formatMoney(cs.totalValue, cs.currency)}
              </div>
              <div className="text-[10px] mt-0.5 flex items-center gap-2">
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

        <div className="bg-[#080c12] border border-[#162231] p-2.5">
          <div className="text-[10px] text-slate-500">PORTFOLIO LIQUIDITY RISK</div>
          <div className="text-base font-bold text-amber-300 mt-0.5">
            {data?.avgPortfolioLiquidityScore != null ? `${data.avgPortfolioLiquidityScore} / 100` : '—'}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            Mean SLIT Stress Score across covered holdings
          </div>
        </div>

        <div className="bg-[#080c12] border border-[#162231] p-2.5 flex flex-col justify-between">
          <div>
            <div className="text-[10px] text-slate-500">UNIVERSE COVERAGE SYNC</div>
            <div className="text-xs text-slate-200 mt-0.5">
              {missingFromSlit.length === 0
                ? 'All portfolio stocks in SLIT engine'
                : `${missingFromSlit.length} symbols missing quant ingestion`}
            </div>
          </div>
          {missingFromSlit.length > 0 && (
            <button
              disabled={busy}
              onClick={() => handleQuickAddGlobalBasket(missingFromSlit.map((s) => s.replace(/\.NS$/i, '')))}
              className="mt-1.5 px-2 py-1 bg-teal-600/80 hover:bg-teal-500 text-white text-[10px] font-semibold"
            >
              Auto-Ingest Missing ({missingFromSlit.length})
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: BROKERS & PORTFOLIO SYNC */}
      {subTab === 'brokers' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          {/* Left: Importers + Manual Entry */}
          <div className="xl:col-span-5 space-y-3">
            <div className="bg-[#080c12] border border-[#162231] p-3 space-y-2.5">
              <div className="flex items-center justify-between border-b border-[#162231] pb-1.5">
                <span className="text-amber-400 font-semibold uppercase flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  Broker CSV / Statement Import
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setImportBroker('groww');
                      setCsvText(SAMPLE_GROWW_CSV);
                    }}
                    className="px-1.5 py-0.5 border border-[#162231] bg-[#04070c] text-[10px] text-sky-300 hover:border-sky-500"
                  >
                    Sample Groww
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImportBroker('zerodha');
                      setCsvText(SAMPLE_ZERODHA_CSV);
                    }}
                    className="px-1.5 py-0.5 border border-[#162231] bg-[#04070c] text-[10px] text-teal-300 hover:border-teal-500"
                  >
                    Sample Kite
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">BROKER SOURCE</label>
                  <select
                    value={importBroker}
                    onChange={(e) => setImportBroker(e.target.value as any)}
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-2 py-1 text-[11px] text-slate-100"
                  >
                    <option value="groww">Groww (Stocks / Orders CSV)</option>
                    <option value="zerodha">Zerodha Kite Console CSV</option>
                    <option value="upstox">Upstox Holdings CSV</option>
                    <option value="ms_forms">Microsoft Forms / Excel CSV</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">UPLOAD CSV FILE</label>
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={handleFileUpload}
                    className="w-full text-[10px] text-slate-300 file:mr-2 file:py-0.5 file:px-2 file:border file:border-[#1b2b3e] file:bg-[#04070c] file:text-teal-300"
                  />
                </div>
              </div>

              <textarea
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                rows={6}
                placeholder="Paste Groww, Zerodha Kite, Upstox, or Excel/Forms CSV rows..."
                className="w-full bg-[#04070c] border border-[#1b2b3e] p-2 text-[11px] text-slate-200 font-mono focus:outline-none focus:border-teal-500"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoIngestMissing}
                    onChange={(e) => setAutoIngestMissing(e.target.checked)}
                  />
                  <span>Auto-ingest new tickers into SLIT Quant Engine</span>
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

              <div className="flex flex-wrap gap-2">
                <button
                  disabled={busy}
                  onClick={handleImportCsv}
                  className="px-3 py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold disabled:opacity-50"
                >
                  {busy ? 'Importing...' : `Import ${importBroker.toUpperCase()} CSV to Cloud SQL`}
                </button>
                <button
                  disabled={busy}
                  onClick={() => handleSyncEnvBroker('zerodha')}
                  className="px-2.5 py-1.5 border border-[#1b2b3e] bg-[#04070c] hover:border-sky-500 text-sky-300"
                  title="Uses server-configured ZERODHA_API_KEY & ZERODHA_ACCESS_TOKEN env secrets if set"
                >
                  Sync Server Kite API
                </button>
                <button
                  disabled={busy}
                  onClick={() => handleSyncEnvBroker('upstox')}
                  className="px-2.5 py-1.5 border border-[#1b2b3e] bg-[#04070c] hover:border-sky-500 text-sky-300"
                  title="Uses server-configured UPSTOX_ACCESS_TOKEN env secret if set"
                >
                  Sync Server Upstox API
                </button>
              </div>
            </div>

            {/* Quick Add Single Position */}
            <form onSubmit={handleAddManualHolding} className="bg-[#080c12] border border-[#162231] p-3 space-y-2">
              <div className="text-sky-300 font-semibold uppercase border-b border-[#162231] pb-1.5 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                <span>Add Individual Position (India or Global)</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400">BROKER</label>
                  <select
                    value={mBroker}
                    onChange={(e) => setMBroker(e.target.value as any)}
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-1.5 py-1 text-[11px]"
                  >
                    <option value="groww">Groww</option>
                    <option value="zerodha">Zerodha</option>
                    <option value="upstox">Upstox</option>
                    <option value="ms_forms">MS Forms</option>
                    <option value="manual">Manual</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400">TICKER</label>
                  <input
                    value={mSymbol}
                    onChange={(e) => setMSymbol(e.target.value.toUpperCase())}
                    placeholder="MSFT / RELIANCE"
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-1.5 py-1 text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400">EXCHANGE / CCY</label>
                  <select
                    value={`${mExchange}:${mCurrency}`}
                    onChange={(e) => {
                      const [ex, cc] = e.target.value.split(':');
                      setMExchange(ex);
                      setMCurrency(cc);
                    }}
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-1.5 py-1 text-[11px]"
                  >
                    <option value="NASDAQ:USD">NASDAQ (USD)</option>
                    <option value="NYSE:USD">NYSE (USD)</option>
                    <option value="NSE:INR">NSE (INR)</option>
                    <option value="BSE:INR">BSE (INR)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400">QUANTITY</label>
                  <input
                    type="number"
                    step="any"
                    value={mQty}
                    onChange={(e) => setMQty(e.target.value)}
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-1.5 py-1 text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400">AVG COST ({mCurrency})</label>
                  <input
                    type="number"
                    step="any"
                    value={mAvgCost}
                    onChange={(e) => setMAvgCost(e.target.value)}
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-1.5 py-1 text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400">NOTE</label>
                  <input
                    value={mNotes}
                    onChange={(e) => setMNotes(e.target.value)}
                    placeholder="Thesis / tag"
                    className="w-full bg-[#04070c] border border-[#1b2b3e] px-1.5 py-1 text-[11px]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1 bg-sky-600/80 hover:bg-sky-500 text-white font-semibold text-[11px]"
              >
                Save Holding to Cloud SQL
              </button>
            </form>
          </div>

          {/* Right: Live Enriched Holdings Table */}
          <div className="xl:col-span-7 bg-[#080c12] border border-[#162231] p-3">
            <div className="flex items-center justify-between border-b border-[#162231] pb-1.5 mb-2">
              <span className="text-teal-300 font-semibold uppercase">
                Live Valued Broker Holdings ({holdings.length})
              </span>
              <span className="text-[10px] text-slate-500">
                Real-time Yahoo quotes + SLIT Liquidity Stress Overlay
              </span>
            </div>

            {holdings.length === 0 ? (
              <div className="py-12 text-center text-slate-500 font-sans">
                No holdings saved yet. Click "Sample Groww" or "Sample Kite" and import CSV on the left to test live multi-currency valuation.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="text-slate-400 border-b border-[#162231] text-left">
                      <th className="py-1.5 pr-2">SYMBOL</th>
                      <th className="py-1.5 px-2">BROKER</th>
                      <th className="py-1.5 px-2 text-right">QTY</th>
                      <th className="py-1.5 px-2 text-right">LIVE LTP</th>
                      <th className="py-1.5 px-2 text-right">1D %</th>
                      <th className="py-1.5 px-2 text-right">VALUE</th>
                      <th className="py-1.5 px-2 text-right">UNREAL P&amp;L</th>
                      <th className="py-1.5 px-2 text-right">LIQ SCORE</th>
                      <th className="py-1.5 px-2 text-right">1-5D STRESS</th>
                      <th className="py-1.5 pl-2 text-right">ACT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holdings.map((h) => (
                      <tr key={h.id} className="border-b border-[#162231]/60 hover:bg-[#0d1522]">
                        <td className="py-1.5 pr-2">
                          <button
                            onClick={() => {
                              onSelectSymbol(h.symbol);
                              onNavigateModule('stock');
                            }}
                            className="text-left hover:underline"
                          >
                            <span className="font-bold text-teal-300">{h.symbol}</span>
                            <span className="ml-1.5 text-[9px] px-1 py-0.2 bg-[#04070c] border border-[#1b2b3e] text-slate-400">
                              {h.exchange}·{h.currency}
                            </span>
                          </button>
                          <div className="text-[10px] text-slate-500 truncate max-w-[140px]">{h.companyName}</div>
                        </td>
                        <td className="py-1.5 px-2 uppercase text-amber-300 text-[10px]">{h.broker}</td>
                        <td className="py-1.5 px-2 text-right">{h.quantity}</td>
                        <td className="py-1.5 px-2 text-right font-semibold text-slate-100">
                          {formatMoney(h.livePrice, h.currency)}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right ${
                            h.dayChangePct >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {h.dayChangePct >= 0 ? '+' : ''}
                          {h.dayChangePct.toFixed(2)}%
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-100">
                          {formatMoney(h.marketValue, h.currency)}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right ${
                            h.unrealisedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {h.unrealisedPnl >= 0 ? '+' : ''}
                          {formatMoney(h.unrealisedPnl, h.currency)} ({h.unrealisedPnlPct.toFixed(1)}%)
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {h.liquidityScore != null ? (
                            <span
                              className={
                                h.liquidityScore >= 65
                                  ? 'text-red-400 font-bold'
                                  : h.liquidityScore >= 45
                                    ? 'text-amber-300'
                                    : 'text-emerald-400'
                              }
                            >
                              {h.liquidityScore.toFixed(1)}
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {h.shortStressProbPct != null ? `${h.shortStressProbPct}%` : '—'}
                        </td>
                        <td className="py-1.5 pl-2 text-right">
                          <button
                            onClick={() => handleDeleteHolding(h.id)}
                            className="text-slate-500 hover:text-red-400 p-0.5"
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

      {/* TAB 2: MICROSOFT STOCKS & FORMS / EXCEL */}
      {subTab === 'microsoft' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="bg-[#080c12] border border-[#162231] p-3 space-y-3">
            <div className="text-sky-300 font-semibold uppercase flex items-center gap-1.5 border-b border-[#162231] pb-1.5">
              <Globe className="w-3.5 h-3.5" />
              <span>Microsoft Stocks &amp; Global Tech Basket One-Click Sync</span>
            </div>
            <p className="text-[11px] font-sans text-slate-400 leading-relaxed">
              Ingest US &amp; global tech leaders directly into the SLIT database (live quotes, GARCH(1,1), HMM Regimes, Stochastic Lab &amp; Stress Forecasts) with automatic USD currency formatting, or search any global/Indian company from the top command bar.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Microsoft (MSFT)', syms: ['MSFT'] },
                { label: 'Alphabet / Google (GOOGL)', syms: ['GOOGL'] },
                { label: 'Apple & NVIDIA (AAPL, NVDA)', syms: ['AAPL', 'NVDA'] },
                { label: 'Full Mega-Cap Tech (MSFT, GOOGL, AAPL, NVDA)', syms: ['MSFT', 'GOOGL', 'AAPL', 'NVDA'] },
              ].map((btn) => (
                <button
                  key={btn.label}
                  disabled={busy}
                  onClick={() => handleQuickAddGlobalBasket(btn.syms)}
                  className="p-2 text-left border border-[#1b2b3e] bg-[#04070c] hover:border-teal-500/70 text-slate-200 flex items-center justify-between"
                >
                  <span>{btn.label}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-teal-400" />
                </button>
              ))}
            </div>
            <div className="bg-[#04070c] border border-[#162231] p-2.5 text-[11px] text-slate-400 font-sans">
              <strong className="text-slate-200">Note on Microsoft India:</strong> Microsoft Corporation trades primarily on NASDAQ under ticker <code className="text-teal-300">MSFT</code> (USD). Indian operations are consolidated inside <code className="text-teal-300">MSFT</code> rather than a standalone NSE listing; Indian IT peers (<code className="text-amber-300">TCS</code>, <code className="text-amber-300">INFY</code>, <code className="text-amber-300">HCLTECH</code>, <code className="text-amber-300">WIPRO</code>) can be compared directly against <code className="text-teal-300">MSFT</code> &amp; <code className="text-teal-300">GOOGL</code> in Cross-Stock Analysis!
            </div>
          </div>

          <div className="bg-[#080c12] border border-[#162231] p-3 space-y-2.5">
            <div className="flex items-center justify-between border-b border-[#162231] pb-1.5">
              <span className="text-amber-400 font-semibold uppercase flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Microsoft Forms / Excel CSV Exporter Import
              </span>
              <button
                onClick={() => {
                  setImportBroker('ms_forms');
                  setCsvText(SAMPLE_MS_FORMS_CSV);
                }}
                className="px-2 py-0.5 border border-[#1b2b3e] bg-[#04070c] text-[10px] text-amber-300"
              >
                Load Forms Template
              </button>
            </div>
            <p className="text-[11px] font-sans text-slate-400">
              Export responses from Microsoft Forms ("Open in Excel" → Save as CSV or copy TSV columns) with columns <code className="text-slate-200">Stock, Exchange, Shares, Entry Price, Notes</code> and import directly into your live Cloud SQL portfolio.
            </p>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              rows={6}
              className="w-full bg-[#04070c] border border-[#1b2b3e] p-2 text-[11px] text-slate-200 font-mono"
            />
            <button
              disabled={busy}
              onClick={() => {
                setImportBroker('ms_forms');
                handleImportCsv();
              }}
              className="px-3 py-1.5 bg-amber-600/80 hover:bg-amber-500 text-white font-semibold"
            >
              Ingest Microsoft Forms / Excel Sheet
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: OUTBOUND APP WEBHOOKS (n8n, Slack, Discord, MS Teams, Zapier) */}
      {subTab === 'webhooks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <form onSubmit={handleCreateWebhook} className="lg:col-span-5 bg-[#080c12] border border-[#162231] p-3 space-y-2.5">
            <div className="text-teal-300 font-semibold uppercase border-b border-[#162231] pb-1.5 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5" />
              <span>Register App Webhook (n8n · Slack · Discord · Teams)</span>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-1">TARGET PLATFORM</label>
              <select
                value={hookType}
                onChange={(e) => setHookType(e.target.value as any)}
                className="w-full bg-[#04070c] border border-[#1b2b3e] px-2 py-1 text-[11px]"
              >
                <option value="n8n">n8n Automation Workflow</option>
                <option value="slack">Slack Incoming Webhook</option>
                <option value="discord">Discord Channel Webhook</option>
                <option value="msteams">Microsoft Teams / Power Automate</option>
                <option value="ms_forms">Microsoft Power Platform Endpoint</option>
                <option value="webhook">Zapier / Make / Generic HTTPS Webhook</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-1">CONNECTION LABEL</label>
              <input
                value={hookLabel}
                onChange={(e) => setHookLabel(e.target.value)}
                required
                className="w-full bg-[#04070c] border border-[#1b2b3e] px-2 py-1 text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-1">PUBLIC HTTPS WEBHOOK URL</label>
              <input
                type="url"
                value={hookUrl}
                onChange={(e) => setHookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/... or https://your-n8n.app/webhook/..."
                required
                className="w-full bg-[#04070c] border border-[#1b2b3e] px-2 py-1 text-[11px]"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Private/localhost IP addresses are automatically blocked by server validation.
              </p>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-1">EVENT PAYLOAD SCOPE</label>
              <select
                value={hookScope}
                onChange={(e) => setHookScope(e.target.value)}
                className="w-full bg-[#04070c] border border-[#1b2b3e] px-2 py-1 text-[11px]"
              >
                <option value="alerts_and_summary">Critical Liquidity Alerts + Portfolio Digest</option>
                <option value="regime_shifts_only">HMM Regime Shift Events</option>
                <option value="portfolio_pnl">Live Broker Portfolio Summary</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold"
            >
              Save App Webhook
            </button>
          </form>

          <div className="lg:col-span-7 bg-[#080c12] border border-[#162231] p-3 space-y-2.5">
            <div className="flex items-center justify-between border-b border-[#162231] pb-1.5">
              <span className="text-amber-400 font-semibold uppercase">Connected App Channels ({webhooks.length})</span>
              <button
                disabled={busy || webhooks.length === 0}
                onClick={handleBroadcastAlerts}
                className="px-2.5 py-1 bg-amber-600/80 hover:bg-amber-500 text-white text-[10px] font-semibold flex items-center gap-1 disabled:opacity-40"
              >
                <Send className="w-3 h-3" />
                <span>Broadcast Live Stress Alerts</span>
              </button>
            </div>
            {webhooks.length === 0 ? (
              <div className="py-8 text-center text-slate-500 font-sans">
                No external webhook endpoints saved yet. Add an n8n, Slack, Discord, Microsoft Teams, or Zapier URL on the left.
              </div>
            ) : (
              <div className="space-y-2">
                {webhooks.map((w) => (
                  <div key={w.id} className="bg-[#04070c] border border-[#162231] p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 bg-sky-500/15 border border-sky-500/40 text-sky-300 text-[10px] uppercase">
                          {w.appType}
                        </span>
                        <span className="font-semibold text-slate-100 truncate">{w.label}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">{w.endpointUrl}</div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Scope: {w.eventScope} · Last triggered:{' '}
                        {w.lastTriggeredAt ? new Date(w.lastTriggeredAt).toLocaleString() : 'Never'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        disabled={busy}
                        onClick={() => handleTestWebhook(w.id)}
                        className="px-2 py-1 border border-[#1b2b3e] hover:border-teal-500 text-teal-300 text-[10px]"
                      >
                        Test Ping
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => handleDeleteWebhook(w.id)}
                        className="p-1 text-slate-500 hover:text-red-400"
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

      {/* TAB 4: CONNECTORS & BRIDGES STATUS */}
      {subTab === 'adapters' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {connectors.map((c) => (
            <div key={c.id} className="bg-[#080c12] border border-[#162231] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-100">{c.name}</span>
                {c.configured ? (
                  <span className="flex items-center gap-1 text-[10px] text-emerald-400">
                    <CheckCircle2 className="w-3 h-3" />
                    {c.mode}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[10px] text-amber-300">
                    <AlertTriangle className="w-3 h-3" />
                    {c.mode}
                  </span>
                )}
              </div>
              <p className="text-[11px] font-sans text-slate-400 leading-relaxed">{c.description}</p>
              {c.requiredEnvVars?.length > 0 && (
                <div className="text-[10px] text-slate-500 border-t border-[#162231] pt-1.5">
                  Server Secrets: {c.requiredEnvVars.join(', ')}
                </div>
              )}
            </div>
          ))}

          <div className="bg-[#080c12] border border-teal-500/30 p-3 space-y-2">
            <div className="font-bold text-teal-300">Google Workspace Bridge (Active)</div>
            <p className="text-[11px] font-sans text-slate-400 leading-relaxed">
              Export a quantitative memo for <strong className="text-slate-200">{activeSymbol}</strong> directly to Google Docs, schedule a follow-up in Google Tasks, or send a stress alert via Gmail.
            </p>
            <button
              onClick={() => onNavigateModule('workspace')}
              className="px-3 py-1 bg-teal-600/80 hover:bg-teal-500 text-white text-[11px] font-semibold"
            >
              Open Google Workspace Hub
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
