import { AlertTriangle, Check, Copy, KeyRound, RefreshCw, ShieldCheck, Sliders, Users } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { ModuleId } from '../../backend/types';
import { apiGet, apiPost } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';
import { authFetch } from '../lib/firebase';

interface AdminConsoleViewProps {
  onNavigateModule: (mod: ModuleId) => void;
  onDataUpdated: () => void;
}

export const AdminConsoleView: React.FC<AdminConsoleViewProps> = ({
  onNavigateModule,
  onDataUpdated,
}) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [generatedKeys, setGeneratedKeys] = useState<{ session: string; broker: string } | null>(null);
  const [copiedField, setCopiedField] = useState<'session' | 'broker' | null>(null);

  const generateRandomHex64 = () => {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  };

  const handleGenerateKeys = () => {
    setGeneratedKeys({
      session: generateRandomHex64(),
      broker: generateRandomHex64(),
    });
    setCopiedField(null);
  };

  const handleCopyKey = async (field: 'session' | 'broker', val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const load = () => {
    setError(null);
    apiGet('/api/admin/overview')
      .then(setData)
      .catch((err: any) => setError(err?.message ?? 'Failed to load admin overview'));
  };

  useEffect(() => {
    load();
  }, []);

  const toggleUserStatus = async (userId: number, currentActive: boolean) => {
    setBusyAction(`user_${userId}`);
    setActionMsg(null);
    try {
      const res = await authFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentActive }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to update user status');
      setActionMsg(`Account #${userId} is now ${!currentActive ? 'active' : 'suspended'}.`);
      load();
    } catch (err: any) {
      setActionMsg(`Error: ${err?.message ?? 'Action failed'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleIngestUniverse = async () => {
    setBusyAction('ingest');
    setActionMsg('Refreshing active market universe...');
    try {
      const res = await apiPost('/api/data/ingest', { range: '2y' });
      setActionMsg(`Refreshed ${res.run.symbolsUpdated} symbols (${res.run.recordsInserted} records).`);
      load();
      onDataUpdated();
    } catch (err: any) {
      setActionMsg(`Error: ${err?.message ?? 'Refresh failed'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetrainModels = async () => {
    setBusyAction('retrain');
    setActionMsg('Retraining prediction models...');
    try {
      const res = await apiPost('/api/models/retrain');
      setActionMsg(`Models retrained across ${res.summary.totalSamples} observations.`);
      load();
    } catch (err: any) {
      setActionMsg(`Error: ${err?.message ?? 'Retrain failed'}`);
    } finally {
      setBusyAction(null);
    }
  };

  if (error) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
          <span>Admin Console Error: {error}</span>
          <button onClick={load} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-xs text-slate-400">Loading administrator console...</div>;
  }

  const { users, totals, system } = data;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-display font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-400" />
            <span>Administrator Control Console</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Platform governance, registered user accounts, system health, and model pipeline controls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleIngestUniverse}
            disabled={busyAction !== null}
            className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'ingest' ? 'animate-spin' : ''}`} />
            Refresh Universe
          </button>
          <button
            onClick={handleRetrainModels}
            disabled={busyAction !== null}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold rounded-lg whitespace-nowrap"
          >
            Retrain ML Models
          </button>
          <button
            onClick={() => onNavigateModule('settings')}
            className="px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Sliders className="w-3.5 h-3.5" />
            Model Weights
          </button>
        </div>
      </div>

      {!system.persistentEncryptionConfigured && (
        <div className="bg-amber-950/35 border border-amber-700/60 rounded-lg p-4 space-y-3 text-xs text-amber-200">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-amber-100">
                  Set Persistent Encryption &amp; Session Keys in Render
                </div>
                <p className="text-amber-200/80 mt-0.5 max-w-3xl">
                  Add <code className="font-mono text-amber-100">SESSION_SECRET</code> and{' '}
                  <code className="font-mono text-amber-100">BROKER_ENCRYPTION_KEY</code> in your Render Web Service &rarr;{' '}
                  <strong>Environment</strong> tab so user login sessions and encrypted Zerodha/Upstox/Dhan API keys stay valid across redeploys.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleGenerateKeys}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold rounded-md flex items-center gap-1.5 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {generatedKeys ? 'Regenerate Keys' : 'Generate Keys for Render'}
            </button>
          </div>

          {generatedKeys && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-amber-800/40">
              <div className="bg-slate-950/70 border border-amber-800/50 rounded-md p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-amber-300">SESSION_SECRET</div>
                  <div className="font-mono text-[11px] text-slate-200 truncate">{generatedKeys.session}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyKey('session', generatedKeys.session)}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded text-[11px] flex items-center gap-1 shrink-0"
                >
                  {copiedField === 'session' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedField === 'session' ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="bg-slate-950/70 border border-amber-800/50 rounded-md p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-amber-300">BROKER_ENCRYPTION_KEY</div>
                  <div className="font-mono text-[11px] text-slate-200 truncate">{generatedKeys.broker}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyKey('broker', generatedKeys.broker)}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded text-[11px] flex items-center gap-1 shrink-0"
                >
                  {copiedField === 'broker' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedField === 'broker' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {actionMsg && (
        <div className="bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-xs text-teal-300 flex items-center justify-between">
          <span>{actionMsg}</span>
          <button onClick={() => setActionMsg(null)} className="text-slate-400 hover:text-white underline">
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0f1623] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Registered Users</div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">{totals.totalUsers}</div>
          <div className="text-xs text-teal-400 mt-1">{totals.activeUsers} active accounts</div>
        </div>
        <div className="bg-[#0f1623] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Connected Broker Keys</div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">{totals.totalBrokerKeys}</div>
          <div className="text-xs text-slate-400 mt-1">{totals.totalHoldings} tracked positions</div>
        </div>
        <div className="bg-[#0f1623] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Active Equities</div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">{system.universeCount}</div>
          <div className="text-xs text-slate-400 mt-1">{system.obsCount.toLocaleString()} OHLCV bars</div>
        </div>
        <div className="bg-[#0f1623] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Latest Market Session</div>
          <div className="text-xl font-mono font-bold text-white mt-1 tabular-nums">{system.latestMarketDate ?? 'Syncing'}</div>
          <div className="text-xs text-slate-400 mt-1">{totals.totalNotes} saved user memos</div>
        </div>
      </div>

      {/* User Directory */}
      <TerminalPanel
        title="Registered User Accounts & Access Control"
        subtitle="Manage account permissions, monitor broker links, and suspend or restore access"
        rightControls={<Users className="w-4 h-4 text-teal-400" />}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 text-left">
                <th className="py-2.5 px-3 font-medium">User</th>
                <th className="py-2.5 px-3 font-medium">Role</th>
                <th className="py-2.5 px-3 font-medium">Auth</th>
                <th className="py-2.5 px-3 font-medium">Age / Country</th>
                <th className="py-2.5 px-3 font-medium">Preference</th>
                <th className="py-2.5 px-3 font-medium text-right">Keys</th>
                <th className="py-2.5 px-3 font-medium text-right">Holdings</th>
                <th className="py-2.5 px-3 font-medium text-right">Notes</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {users.map((u: any) => (
                <tr key={u.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-100">{u.fullName || u.displayName || 'Unnamed User'}</div>
                    <div className="text-[11px] text-slate-400">{u.email}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <span className={u.role === 'admin' ? 'text-amber-300 font-semibold' : 'text-slate-300'}>
                      {u.role === 'admin' ? 'Admin' : 'User'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-400 capitalize">{u.authProvider}</td>
                  <td className="py-2.5 px-3 text-slate-300 tabular-nums">
                    {u.age != null ? `${u.age} yrs` : '—'} · {u.country || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-slate-300">
                    {u.preferredMarket} / {u.preferredCurrency}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-300">{u.brokerKeysCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">{u.holdingsCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">{u.notesCount}</td>
                  <td className="py-2.5 px-3">
                    <span className={u.isActive ? 'text-emerald-400' : 'text-red-400'}>
                      {u.isActive ? 'Active' : 'Suspended'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {u.role === 'admin' ? (
                      <span className="text-slate-500 text-[11px]">Primary Admin</span>
                    ) : (
                      <button
                        disabled={busyAction === `user_${u.id}`}
                        onClick={() => toggleUserStatus(u.id, u.isActive)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium border ${
                          u.isActive
                            ? 'border-red-800/70 text-red-300 hover:bg-red-950/50'
                            : 'border-emerald-800/70 text-emerald-300 hover:bg-emerald-950/50'
                        }`}
                      >
                        {u.isActive ? 'Suspend' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TerminalPanel>
    </div>
  );
};
