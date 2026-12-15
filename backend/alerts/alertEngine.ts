import { db } from '../database/db.ts';
import { getAllLatestIndicators, getStoredIndicators } from '../liquidity/engine.ts';
import { getLatestPredictionsBySymbol } from '../prediction/mlEngine.ts';
import { AlertItem, TerminalSettings } from '../types.ts';

export const DEFAULT_SETTINGS: TerminalSettings = {
  shortStressAlertThreshold: 0.45,
  mediumStressAlertThreshold: 0.45,
  liquidityDeteriorationThreshold: 55,
  amihudZThreshold: 1.8,
  relVolAbnormalThreshold: 2.2,
  activeModelFamily: 'gbdt_xgboost',
  activeLayoutPreset: 'default',
  annualisationDays: 252,
  customWeights: {
    amihudZ: 0.30,
    turnoverDeterioration: 0.25,
    volShockZ: 0.20,
    abnormalVolumeDiv: 0.15,
    activityPersistence: 0.10,
  },
  customBaselineDays: 20,
  customLookbackDays: 126,
};

export function getSettings(): TerminalSettings {
  const row = db.prepare(`SELECT value_json FROM settings WHERE key = 'terminal_settings'`).get() as
    | { value_json: string }
    | undefined;
  if (!row) return DEFAULT_SETTINGS;
  return { ...DEFAULT_SETTINGS, ...JSON.parse(row.value_json) };
}

export function saveSettings(partial: Partial<TerminalSettings>): TerminalSettings {
  const merged = { ...getSettings(), ...partial };
  db.prepare(`
    INSERT INTO settings (key, value_json, updated_at)
    VALUES ('terminal_settings', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify(merged), new Date().toISOString());
  return merged;
}

export function seedDefaultWatchlists(): void {
  const count = (db.prepare(`SELECT COUNT(*) as c FROM watchlists`).get() as { c: number }).c;
  if (count > 0) return;

  const now = new Date().toISOString();
  const ins = db.prepare(
    `INSERT INTO watchlists (id, name, description, symbols_json, created_at) VALUES (?, ?, ?, ?, ?)`
  );
  ins.run(
    'wl_nifty_core',
    'NIFTY Core Liquidity Monitor',
    'High-weight NIFTY 50 bellwethers across Banking, IT, Energy, and Infra.',
    JSON.stringify(['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'LT']),
    now
  );
  ins.run(
    'wl_high_beta',
    'Cyclicals & High-Beta Watchlist',
    'Metals, Conglomerates, and Auto equities sensitive to volatility shocks.',
    JSON.stringify(['ADANIENT', 'ADANIPORTS', 'TATASTEEL', 'JSWSTEEL', 'BAJFINANCE', 'M&M']),
    now
  );
}

export function generateDeterministicAlerts(): AlertItem[] {
  const settings = getSettings();
  const latestAll = getAllLatestIndicators();
  const shortPreds = new Map(
    getLatestPredictionsBySymbol('short', settings.activeModelFamily).map((p) => [p.symbol, p])
  );
  const mediumPreds = new Map(
    getLatestPredictionsBySymbol('medium', settings.activeModelFamily).map((p) => [p.symbol, p])
  );

  const now = new Date().toISOString();
  const alerts: AlertItem[] = [];

  for (const ind of latestAll) {
    if (ind.liquidityScore >= settings.liquidityDeteriorationThreshold) {
      alerts.push({
        id: `al_liq_${ind.symbol}_${ind.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: ind.date,
        alertType: 'liquidity_deterioration',
        severity: ind.liquidityScore >= 70 ? 'critical' : 'warning',
        metricName: 'Liquidity Condition Score',
        metricValue: ind.liquidityScore,
        threshold: settings.liquidityDeteriorationThreshold,
        explanation: `${ind.symbol} composite liquidity score reached ${ind.liquidityScore.toFixed(1)} (${ind.liquidityCategory}) on ${ind.date}.`,
        targetModule: 'stock',
        acknowledged: false,
      });
    }

    if ((ind.amihudZ ?? 0) >= settings.amihudZThreshold) {
      alerts.push({
        id: `al_ami_${ind.symbol}_${ind.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: ind.date,
        alertType: 'amihud_spike',
        severity: ind.amihudZ! >= 2.5 ? 'critical' : 'warning',
        metricName: 'Amihud Illiquidity Z-Score',
        metricValue: Number(ind.amihudZ!.toFixed(2)),
        threshold: settings.amihudZThreshold,
        explanation: `Price-impact proxy elevated to ${ind.amihudZ!.toFixed(2)} SD above trailing 126-session baseline.`,
        targetModule: 'stock',
        acknowledged: false,
      });
    }

    if ((ind.relVolume20 ?? 1) >= settings.relVolAbnormalThreshold || (ind.relVolume20 ?? 1) <= 0.45) {
      alerts.push({
        id: `al_vol_${ind.symbol}_${ind.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: ind.date,
        alertType: 'abnormal_volume',
        severity: 'info',
        metricName: 'Relative Volume (20d)',
        metricValue: Number((ind.relVolume20 ?? 1).toFixed(2)),
        threshold: settings.relVolAbnormalThreshold,
        explanation:
          (ind.relVolume20 ?? 1) >= settings.relVolAbnormalThreshold
            ? `Volume surged to ${ind.relVolume20!.toFixed(2)}x trailing 20-session average.`
            : `Volume contracted to ${ind.relVolume20!.toFixed(2)}x trailing 20-session average.`,
        targetModule: 'stock',
        acknowledged: false,
      });
    }

    if ((ind.turnoverDeterioration ?? 0) >= 0.35) {
      alerts.push({
        id: `al_turn_${ind.symbol}_${ind.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: ind.date,
        alertType: 'turnover_deterioration',
        severity: 'warning',
        metricName: 'Turnover Deterioration Ratio',
        metricValue: Number((ind.turnoverDeterioration! * 100).toFixed(1)),
        threshold: 35,
        explanation: `Traded value fell ${(ind.turnoverDeterioration! * 100).toFixed(1)}% below trailing 20-session mean.`,
        targetModule: 'liquidity',
        acknowledged: false,
      });
    }

    if ((ind.volShockZ ?? 0) >= 2.0) {
      alerts.push({
        id: `al_vshock_${ind.symbol}_${ind.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: ind.date,
        alertType: 'volatility_shock',
        severity: 'warning',
        metricName: 'Realised Volatility Shock Z',
        metricValue: Number(ind.volShockZ!.toFixed(2)),
        threshold: 2.0,
        explanation: `5-session realised volatility exceeds trailing 20-session baseline by ${ind.volShockZ!.toFixed(2)} SD.`,
        targetModule: 'volatility',
        acknowledged: false,
      });
    }

    const sp = shortPreds.get(ind.symbol);
    if (sp && sp.prob >= settings.shortStressAlertThreshold) {
      alerts.push({
        id: `al_spred_${ind.symbol}_${sp.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: sp.date,
        alertType: 'stress_prob_high',
        severity: sp.prob >= 0.65 ? 'critical' : 'warning',
        metricName: 'Short-Term (1-5d) Stress Probability',
        metricValue: Number((sp.prob * 100).toFixed(1)),
        threshold: Number((settings.shortStressAlertThreshold * 100).toFixed(1)),
        explanation: `${sp.modelName} estimates ${(sp.prob * 100).toFixed(1)}% stress probability over next 1–5 sessions (base rate ${(sp.baseRate * 100).toFixed(1)}%).`,
        targetModule: 'forecast',
        acknowledged: false,
      });
    }

    const mp = mediumPreds.get(ind.symbol);
    if (mp && mp.prob >= settings.mediumStressAlertThreshold) {
      alerts.push({
        id: `al_mpred_${ind.symbol}_${mp.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: mp.date,
        alertType: 'stress_prob_high',
        severity: mp.prob >= 0.65 ? 'critical' : 'warning',
        metricName: 'Medium-Term (6-20d) Stress Probability',
        metricValue: Number((mp.prob * 100).toFixed(1)),
        threshold: Number((settings.mediumStressAlertThreshold * 100).toFixed(1)),
        explanation: `${mp.modelName} estimates ${(mp.prob * 100).toFixed(1)}% sustained deterioration probability over sessions 6–20.`,
        targetModule: 'forecast',
        acknowledged: false,
      });
    }

    // Check missing recent session vs ^NSEI
    const hist = getStoredIndicators(ind.symbol);
    if (hist.length < 100) {
      alerts.push({
        id: `al_dq_${ind.symbol}_${ind.date}`,
        symbol: ind.symbol,
        createdAt: now,
        dataDate: ind.date,
        alertType: 'data_quality',
        severity: 'info',
        metricName: 'Observation Count',
        metricValue: hist.length,
        threshold: 100,
        explanation: `Only ${hist.length} sessions stored; GARCH and ML confidence reduced.`,
        targetModule: 'datacentre',
        acknowledged: false,
      });
    }
  }

  // Persist generated alerts (preserving acknowledged state if ID already exists)
  const upsert = db.prepare(`
    INSERT INTO alerts (id, symbol, created_at, data_date, alert_type, severity, metric_name, metric_value, threshold, explanation, target_module, acknowledged)
    VALUES (@id, @symbol, @createdAt, @dataDate, @alertType, @severity, @metricName, @metricValue, @threshold, @explanation, @targetModule, 0)
    ON CONFLICT(id) DO UPDATE SET
      metric_value = excluded.metric_value,
      threshold = excluded.threshold,
      explanation = excluded.explanation
  `);
  const tx = db.transaction(() => {
    for (const a of alerts) upsert.run(a);
  });
  tx();

  return getStoredAlerts();
}

export function getStoredAlerts(): AlertItem[] {
  const rows = db
    .prepare(`SELECT * FROM alerts ORDER BY data_date DESC, severity ASC, metric_value DESC LIMIT 200`)
    .all() as any[];
  return rows.map((r) => ({
    id: r.id,
    symbol: r.symbol,
    createdAt: r.created_at,
    dataDate: r.data_date,
    alertType: r.alert_type,
    severity: r.severity,
    metricName: r.metric_name,
    metricValue: r.metric_value,
    threshold: r.threshold,
    explanation: r.explanation,
    targetModule: r.target_module,
    acknowledged: Boolean(r.acknowledged),
  }));
}
