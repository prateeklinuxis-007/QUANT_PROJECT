import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';

interface SettingsViewProps {
  onLayoutPresetChange: (preset: any) => void;
  onResetLayouts: () => void;
  userRole?: 'admin' | 'user';
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onLayoutPresetChange,
  onResetLayouts,
  userRole = 'user',
}) => {
  const [settings, setSettings] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [retraining, setRetraining] = useState(false);

  const loadSettings = () => {
    setLoadError(null);
    apiGet('/api/settings')
      .then(setSettings)
      .catch((err: any) => setLoadError(err?.message ?? 'Failed to load model settings'));
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const save = async () => {
    setSaving(true);
    setStatus('Saving thresholds & recomputing indicators if weights/windows changed...');
    try {
      const res = await apiPost('/api/settings', settings);
      setSettings(res);
      onLayoutPresetChange(res.activeLayoutPreset);
      setStatus('Settings saved and indicators/alerts updated across active universe.');
    } catch (err: any) {
      setStatus(`Error: ${err?.message ?? 'Only Admin can modify global model parameters.'}`);
    } finally {
      setSaving(false);
    }
  };

  const retrain = async () => {
    setRetraining(true);
    setStatus('Retraining chronological 1–5d and 6–20d models...');
    try {
      const res = await apiPost('/api/models/retrain');
      setStatus(`Models retrained across ${res.summary.totalSamples} observations.`);
    } catch (err: any) {
      setStatus(`Error: ${err?.message ?? 'Only Admin can retrain global models.'}`);
    } finally {
      setRetraining(false);
    }
  };

  if (loadError) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load settings: {loadError}</span>
        <button onClick={loadSettings} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (!settings) {
    return <div className="p-4 text-xs text-slate-400">Loading settings...</div>;
  }

  const cw = settings.customWeights ?? {
    amihudZ: 0.30,
    turnoverDeterioration: 0.25,
    volShockZ: 0.20,
    abnormalVolumeDiv: 0.15,
    activityPersistence: 0.10,
  };

  return (
    <div className="p-1.5 grid grid-cols-1 lg:grid-cols-2 gap-1.5 bg-[#04070c]">
      <TerminalPanel
        title="Alert Thresholds & Model Configuration"
        subtitle={userRole === 'admin' ? 'Admin global configuration' : 'Read-only system configuration (contact Admin to adjust)'}
      >
        <div className="space-y-3 text-xs font-mono">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="text-[10px] text-slate-400">Short-Term Stress Threshold (0–1)</span>
              <input
                type="number"
                step="0.05"
                min="0.1"
                max="0.95"
                value={settings.shortStressAlertThreshold}
                onChange={(e) => setSettings({ ...settings, shortStressAlertThreshold: Number(e.target.value) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Medium-Term Stress Threshold (0–1)</span>
              <input
                type="number"
                step="0.05"
                min="0.1"
                max="0.95"
                value={settings.mediumStressAlertThreshold}
                onChange={(e) => setSettings({ ...settings, mediumStressAlertThreshold: Number(e.target.value) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Liquidity Deterioration Threshold</span>
              <input
                type="number"
                min="30"
                max="90"
                value={settings.liquidityDeteriorationThreshold}
                onChange={(e) => setSettings({ ...settings, liquidityDeteriorationThreshold: Number(e.target.value) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Amihud Z-Score Alert Threshold</span>
              <input
                type="number"
                step="0.1"
                min="1"
                max="5"
                value={settings.amihudZThreshold}
                onChange={(e) => setSettings({ ...settings, amihudZThreshold: Number(e.target.value) })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Active Prediction Model Family</span>
              <select
                value={settings.activeModelFamily}
                onChange={(e) => setSettings({ ...settings, activeModelFamily: e.target.value })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1"
              >
                <option value="gbdt_xgboost">GBDT / XGBoost-Style</option>
                <option value="random_forest">Random Forest</option>
                <option value="regularised_logistic">Regularised Logistic</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] text-slate-400">Default Workspace Preset</span>
              <select
                value={settings.activeLayoutPreset}
                onChange={(e) => setSettings({ ...settings, activeLayoutPreset: e.target.value })}
                className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1"
              >
                <option value="default">Default Workstation</option>
                <option value="market_monitor">Market Monitor</option>
                <option value="quant_research">Quant Research</option>
                <option value="prediction_research">Prediction Research</option>
              </select>
            </label>
          </div>

          <div className="border-t border-[#162231] pt-2.5">
            <div className="text-[10px] text-amber-400 uppercase mb-1.5">
              Custom Global Liquidity Score Weights &amp; Windows
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <label className="block">
                <span className="text-[10px] text-slate-400">Amihud Weight</span>
                <input type="number" step="0.05" min="0" max="1" value={cw.amihudZ} onChange={(e) => setSettings({ ...settings, customWeights: { ...cw, amihudZ: Number(e.target.value) } })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Turnover Det Weight</span>
                <input type="number" step="0.05" min="0" max="1" value={cw.turnoverDeterioration} onChange={(e) => setSettings({ ...settings, customWeights: { ...cw, turnoverDeterioration: Number(e.target.value) } })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Vol Shock Weight</span>
                <input type="number" step="0.05" min="0" max="1" value={cw.volShockZ} onChange={(e) => setSettings({ ...settings, customWeights: { ...cw, volShockZ: Number(e.target.value) } })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Abn Vol Weight</span>
                <input type="number" step="0.05" min="0" max="1" value={cw.abnormalVolumeDiv} onChange={(e) => setSettings({ ...settings, customWeights: { ...cw, abnormalVolumeDiv: Number(e.target.value) } })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Persistence Weight</span>
                <input type="number" step="0.05" min="0" max="1" value={cw.activityPersistence} onChange={(e) => setSettings({ ...settings, customWeights: { ...cw, activityPersistence: Number(e.target.value) } })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Baseline MA (d)</span>
                <input type="number" min="5" max="60" value={settings.customBaselineDays ?? 20} onChange={(e) => setSettings({ ...settings, customBaselineDays: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">Z Lookback (d)</span>
                <input type="number" min="30" max="252" value={settings.customLookbackDays ?? 126} onChange={(e) => setSettings({ ...settings, customLookbackDays: Number(e.target.value) })} className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1" />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            {userRole === 'admin' && (
              <>
                <button onClick={save} disabled={saving} className="px-3 py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold disabled:opacity-50">
                  {saving ? 'Applying...' : 'Save & Recompute Universe'}
                </button>
                <button onClick={retrain} disabled={retraining} className="px-3 py-1.5 border border-[#162231] hover:border-sky-500 text-slate-200">
                  {retraining ? 'Retraining...' : 'Retrain Prediction Models'}
                </button>
              </>
            )}
            <button onClick={onResetLayouts} className="px-3 py-1.5 border border-[#162231] hover:border-amber-500 text-slate-200">
              Restore Default Panel Layout
            </button>
          </div>

          {status && <p className="text-[11px] text-teal-300">{status}</p>}
        </div>
      </TerminalPanel>

      <TerminalPanel title="Dynamic Universe & Quantitative Integrity" subtitle="Open global & NSE security coverage with strict validation">
        <div className="text-xs text-slate-300 space-y-2.5 leading-relaxed">
          <p>
            Syantex Markets is initialized with core NIFTY-50 equities benchmarked against <span className="font-mono text-teal-300">^NSEI</span> and supports <strong className="text-slate-100">unlimited custom NSE (.NS) and US equity additions</strong> via live search, Bhavcopy CSV import, URL scraping, manual OHLCV entry, or natural-language ingestion.
          </p>
          <p className="text-slate-400">
            All econometric models (GARCH(1,1) MLE, 3-State Gaussian HMM, Isolation Forest) and ML classifiers (Logistic, Regularised Logistic, Random Forest, GBDT) execute deterministically on the backend with chronological 20-session purge/embargo gaps to eliminate look-ahead leakage.
          </p>
        </div>
      </TerminalPanel>
    </div>
  );
};
