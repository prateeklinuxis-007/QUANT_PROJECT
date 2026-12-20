import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  executeDeterministicQuantTool,
  runAutonomousAiDataScraper,
  runQuantAssistantQuery,
} from './backend/agents/assistant.ts';
import {
  ensureSeededDataOnBoot,
  getMcpToolManifest,
  getN8nWorkflowBlueprint,
  getWorkflowLogs,
  recomputeSymbolAnalytics,
  runFullResearchPipeline,
} from './backend/agents/pipeline.ts';
import {
  generateDeterministicAlerts,
  getSettings,
  getStoredAlerts,
  saveSettings,
  seedDefaultWatchlists,
} from './backend/alerts/alertEngine.ts';
import {
  addAndIngestCustomSymbol,
  fetchGoogleNewsRss,
  fetchLiveBatchQuotes,
  fetchLiveQuoteAndIntraday,
  getActiveUniverse,
  getStoredObservations,
  ingestNseBhavcopyCsv,
  ingestUniverseFromYahoo,
  removeCustomSecurity,
  runDataValidationAudit,
  scrapePermittedWebUrl,
  searchYahooEquitiesGlobalAndIndia,
  seedSecuritiesMetadata,
  upsertManualObservationRows,
  validatePublicHttpUrl,
} from './backend/data/adapters.ts';
import { db, initDatabase } from './backend/database/db.ts';
import {
  dispatchWebhookNotification,
  enrichHoldingsWithLiveMetrics,
  exchangeZerodhaRequestToken,
  getServerConnectorStatuses,
  parseBrokerHoldingsCsv,
  syncLiveDhanWithCreds,
  syncLiveGrowwWithCreds,
  syncLiveUpstoxWithCreds,
  syncLiveZerodhaWithCreds,
  testLiveMarketApiKey,
} from './backend/integrations/connectors.ts';
import {
  computeLiquidityIndicatorsForSymbol,
  getAllLatestIndicators,
  getBenchmarkReturnsMap,
  getStoredIndicators,
  LIQUIDITY_METHODOLOGY,
} from './backend/liquidity/engine.ts';
import {
  FEATURE_META,
  getAllEvaluations,
  getLatestPredictionsBySymbol,
  getPredictions,
  runCustomMlExperiment,
  trainAndEvaluatePredictionEngine,
} from './backend/prediction/mlEngine.ts';
import { getStoredRegimes } from './backend/regimes/hmm.ts';
import {
  calibrateOuParameters,
  compareEmpiricalVsGbm,
  runMonteCarloScenario,
  simulateBrownianMotion,
  simulateGbmAndIto,
  simulateGeneralSde,
  simulateHestonModel,
  simulateJumpDiffusion,
} from './backend/stochastic/simulator.ts';
import { ForecastHorizon, ModelFamily } from './backend/types.ts';
import {
  computeVolatilitySurface,
  evaluateCustomGarchPath,
  forecastGarchTermStructure,
  getStoredGarch,
} from './backend/volatility/garch.ts';
import {
  addBookmarkForFirebaseUid,
  authenticatePasswordUser,
  createIntegrationForFirebaseUid,
  createNoteForFirebaseUid,
  deleteBookmarkForFirebaseUid,
  deleteBrokerCredential,
  deleteHoldingForFirebaseUid,
  deleteIntegrationForFirebaseUid,
  deleteNoteForFirebaseUid,
  getAdminOverview,
  getBookmarksForFirebaseUid,
  getDecryptedBrokerCredential,
  getHoldingsForFirebaseUid,
  getIntegrationsForFirebaseUid,
  getNotesForFirebaseUid,
  getOrCreateUser,
  getUserBrokerCredentialsMasked,
  getUserByUid,
  markIntegrationTriggered,
  registerPasswordUser,
  saveBrokerCredential,
  serializePublicUser,
  updateBrokerSyncStatus,
  updateNoteForFirebaseUid,
  updateUserActiveByAdmin,
  updateUserPassword,
  updateUserProfile,
  upsertHoldingsForFirebaseUid,
  type BrokerProviderId,
} from './src/db/workspaceStore.ts';
import {
  clearSessionCookie,
  hasPersistentEncryptionSecret,
  resolveRoleForEmail,
  setSessionCookie,
  signSessionToken,
} from './src/lib/security.ts';
import { requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';

initDatabase();
seedSecuritiesMetadata();
seedDefaultWatchlists();

let bootState: { ready: boolean; running: boolean; message: string; error: string | null } = {
  ready: false,
  running: true,
  message: 'Initializing NSE market data & quantitative models...',
  error: null,
};

ensureSeededDataOnBoot()
  .then(() => {
    bootState = { ready: true, running: false, message: 'Ready', error: null };
  })
  .catch((err) => {
    bootState = {
      ready: false,
      running: false,
      message: 'Initialization failed',
      error: err?.message ?? String(err),
    };
  });

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '12mb' }));
app.use((_req, res, next) => {
  // Allow Firebase/Google signInWithPopup across mapped custom domains
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

app.get('/healthz', (req, res) => {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  res.json({ ok: true, status: 'healthy', host, origin: `${proto}://${host}` });
});

// ---------- System Status ----------
app.get('/api/status', (_req, res) => {
  const latestRun = db
    .prepare(`SELECT * FROM data_runs ORDER BY completed_at DESC LIMIT 1`)
    .get() as any;
  const obsCount = (db.prepare(`SELECT COUNT(*) as c FROM observations`).get() as { c: number }).c;
  const latestDateRow = db
    .prepare(`SELECT MAX(date) as d FROM observations WHERE symbol != '^NSEI'`)
    .get() as { d: string | null };

  const activeUniverse = getActiveUniverse();
  res.json({
    ...bootState,
    obsCount,
    latestMarketDate: latestDateRow?.d ?? null,
    latestDataRun: latestRun
      ? {
          ...latestRun,
          warnings: JSON.parse(latestRun.warnings_json || '[]'),
        }
      : null,
    universeCount: activeUniverse.filter((s) => !s.isBenchmark).length,
    universe: activeUniverse,
  });
});

// ---------- Authentication, Account Settings & Admin RBAC ----------
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, fullName, age, country, preferredMarket, preferredCurrency } = req.body ?? {};
    if (typeof email !== 'string' || !email.includes('@') || !email.includes('.')) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }
    if (typeof fullName !== 'string' || fullName.trim().length < 2) {
      return res.status(400).json({ error: 'Please provide your full name.' });
    }
    const parsedAge = age !== undefined && age !== null && age !== '' ? Number(age) : null;
    if (parsedAge !== null && (!Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 120)) {
      return res.status(400).json({ error: 'Please enter a valid age between 13 and 120.' });
    }

    const userRow = await registerPasswordUser({
      email,
      password,
      fullName,
      age: parsedAge,
      country: typeof country === 'string' ? country : null,
      preferredMarket: typeof preferredMarket === 'string' ? preferredMarket : 'ALL',
      preferredCurrency: typeof preferredCurrency === 'string' ? preferredCurrency : 'INR',
    });

    const token = signSessionToken({
      uid: userRow.uid,
      email: userRow.email,
      role: resolveRoleForEmail(userRow.email),
    });
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: serializePublicUser(userRow) });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Registration failed.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const userRow = await authenticatePasswordUser(email, password);
    const token = signSessionToken({
      uid: userRow.uid,
      email: userRow.email,
      role: resolveRoleForEmail(userRow.email),
    });
    setSessionCookie(req, res, token);
    res.json({ token, user: serializePublicUser(userRow) });
  } catch (err: any) {
    res.status(401).json({ error: err?.message ?? 'Invalid credentials.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userRow = await getUserByUid(req.user!.uid);
    if (!userRow) return res.status(404).json({ error: 'Account not found.' });
    res.json({ user: serializePublicUser(userRow) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Failed to fetch account.' });
  }
});

app.put('/api/account/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { fullName, age, country, bio, preferredMarket, preferredCurrency } = req.body ?? {};
    const parsedAge = age !== undefined && age !== null && age !== '' ? Number(age) : null;
    if (parsedAge !== null && (!Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 120)) {
      return res.status(400).json({ error: 'Age must be an integer between 13 and 120.' });
    }
    if (typeof fullName === 'string' && fullName.trim().length < 2) {
      return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    }
    const updated = await updateUserProfile(req.user!.uid, {
      fullName: typeof fullName === 'string' ? fullName : undefined,
      age: age === undefined ? undefined : parsedAge,
      country: typeof country === 'string' ? country : country === null ? null : undefined,
      bio: typeof bio === 'string' ? bio : bio === null ? null : undefined,
      preferredMarket: typeof preferredMarket === 'string' ? preferredMarket : undefined,
      preferredCurrency: typeof preferredCurrency === 'string' ? preferredCurrency : undefined,
    });
    res.json({ user: serializePublicUser(updated) });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Failed to update profile.' });
  }
});

app.post('/api/account/password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    const updated = await updateUserPassword(
      req.user!.uid,
      typeof currentPassword === 'string' ? currentPassword : undefined,
      newPassword
    );
    res.json({ ok: true, user: serializePublicUser(updated) });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Password update failed.' });
  }
});

app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  try {
    const directory = await getAdminOverview();
    const obsCount = (db.prepare(`SELECT COUNT(*) as c FROM observations`).get() as { c: number }).c;
    const latestDateRow = db
      .prepare(`SELECT MAX(date) as d FROM observations WHERE symbol != '^NSEI'`)
      .get() as { d: string | null };
    res.json({
      ...directory,
      system: {
        obsCount,
        latestMarketDate: latestDateRow?.d ?? null,
        universeCount: getActiveUniverse().filter((s) => !s.isBenchmark).length,
        persistentEncryptionConfigured: hasPersistentEncryptionSecret(),
        uptimeSec: Math.round(process.uptime()),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Failed to load admin overview.' });
  }
});

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid user ID.' });
    const isActive = Boolean(req.body?.isActive);
    const updated = await updateUserActiveByAdmin(id, isActive);
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    res.json({ user: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Failed to update user status.' });
  }
});

// ---------- Dynamic Universe Discovery & Management (Global + India) ----------
app.get('/api/universe/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const rawScope = String(req.query.scope || 'all').toLowerCase();
    const scope = rawScope === 'india' || rawScope === 'global' ? rawScope : 'all';
    const matches = await searchYahooEquitiesGlobalAndIndia(q, scope);
    res.json({ query: q, scope, matches });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Search failed' });
  }
});

app.post('/api/universe/add', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { symbol, yahooSymbol, companyName, sector, exchange, currency, range } = req.body ?? {};
    if (!symbol || typeof symbol !== 'string') {
      return res.status(400).json({ error: 'symbol is required' });
    }
    const added = await addAndIngestCustomSymbol({
      symbol,
      yahooSymbol,
      companyName,
      sector,
      exchange,
      currency,
      range: range === '5y' ? '5y' : range === '1y' ? '1y' : '2y',
    });
    recomputeSymbolAnalytics(added.meta.symbol);
    generateDeterministicAlerts();
    res.json({ ok: true, ...added });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Failed to add equity symbol' });
  }
});

app.delete('/api/universe/:symbol', requireAuth, requireAdmin, (req, res) => {
  try {
    const sym = req.params.symbol.toUpperCase();
    removeCustomSecurity(sym);
    res.json({ ok: true, removed: sym });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Failed to remove symbol' });
  }
});

// ---------- Live Intraday Auto-Polling Quote Endpoints ----------
app.get('/api/market/live-quote/:symbol', async (req, res) => {
  try {
    const sym = req.params.symbol.toUpperCase();
    const yahooSym = typeof req.query.yahooSymbol === 'string' ? req.query.yahooSymbol : undefined;
    const rawInterval = String(req.query.interval || '5m');
    const interval = rawInterval === '1m' || rawInterval === '15m' ? rawInterval : '5m';
    const snapshot = await fetchLiveQuoteAndIntraday(sym, yahooSym, interval);
    res.json(snapshot);
  } catch (err: any) {
    res.status(502).json({ error: err?.message ?? 'Live intraday quote fetch failed' });
  }
});

app.post('/api/market/live-batch', async (req, res) => {
  try {
    const symbols = Array.isArray(req.body?.symbols)
      ? req.body.symbols.map((s: any) => String(s).toUpperCase()).filter(Boolean)
      : [];
    const quotes = await fetchLiveBatchQuotes(symbols);
    res.json({ quotes, fetchedAtIso: new Date().toISOString() });
  } catch (err: any) {
    res.status(502).json({ error: err?.message ?? 'Live batch quote fetch failed' });
  }
});

// ---------- 1. Market Overview ----------
app.get('/api/overview', (req, res) => {
  const settings = getSettings();
  const latestAll = getAllLatestIndicators();
  const shortLatest = getLatestPredictionsBySymbol('short', settings.activeModelFamily);
  const medLatest = getLatestPredictionsBySymbol('medium', settings.activeModelFamily);
  const alerts = getStoredAlerts();
  const benchInds = getStoredIndicators('^NSEI');
  const benchGarch = getStoredGarch('^NSEI');

  // Market-wide historical aggregate liquidity & vol series
  const activeUniverse = getActiveUniverse();
  const metaMap = new Map(activeUniverse.map((s) => [s.symbol, s]));
  const allEquities = activeUniverse.filter((s) => !s.isBenchmark);
  const byDate = new Map<
    string,
    { scores: number[]; rvs: number[]; garchs: number[]; volumes: number[]; turnovers: number[] }
  >();
  const sparklineBySym = new Map<string, number[]>();

  for (const sec of allEquities) {
    const inds = getStoredIndicators(sec.symbol);
    sparklineBySym.set(
      sec.symbol,
      inds.slice(-22).map((d) => Number(d.close.toFixed(2)))
    );
    for (const d of inds) {
      if (!byDate.has(d.date)) {
        byDate.set(d.date, { scores: [], rvs: [], garchs: [], volumes: [], turnovers: [] });
      }
      const bucket = byDate.get(d.date)!;
      bucket.scores.push(d.liquidityScore);
      if (d.realisedVol20 != null) bucket.rvs.push(d.realisedVol20);
      if (d.garchVol != null) bucket.garchs.push(d.garchVol);
      bucket.volumes.push(d.volume);
      bucket.turnovers.push(d.turnover);
    }
  }

  const benchMap = new Map(benchInds.map((b) => [b.date, b]));
  const benchGarchMap = new Map(
    (benchGarch?.dates ?? []).map((dt, idx) => [dt, benchGarch!.condVolAnnual[idx]])
  );

  const dates = Array.from(byDate.keys()).sort();
  const marketHistory = dates.map((date) => {
    const b = byDate.get(date)!;
    const avgScore = b.scores.reduce((s, v) => s + v, 0) / Math.max(b.scores.length, 1);
    const avgRv = b.rvs.length ? b.rvs.reduce((s, v) => s + v, 0) / b.rvs.length : null;
    const avgGarch = b.garchs.length ? b.garchs.reduce((s, v) => s + v, 0) / b.garchs.length : null;
    const totalVol = b.volumes.reduce((s, v) => s + v, 0);
    const totalTurnCr = b.turnovers.reduce((s, v) => s + v, 0) / 1e7;
    return {
      date,
      avgLiquidityScore: Number(avgScore.toFixed(2)),
      avgRealisedVolPct: avgRv != null ? Number((avgRv * 100).toFixed(2)) : null,
      avgGarchVolPct: avgGarch != null ? Number((avgGarch * 100).toFixed(2)) : null,
      benchmarkVolPct:
        benchMap.get(date)?.realisedVol20 != null
          ? Number((benchMap.get(date)!.realisedVol20! * 100).toFixed(2))
          : null,
      benchmarkGarchPct:
        benchGarchMap.get(date) != null ? Number((benchGarchMap.get(date)! * 100).toFixed(2)) : null,
      totalVolume: totalVol,
      totalTurnoverCr: Number(totalTurnCr.toFixed(1)),
    };
  });

  const avgMarketScore =
    latestAll.reduce((s, d) => s + d.liquidityScore, 0) / Math.max(latestAll.length, 1);
  const deteriorating = latestAll
    .filter((d) => d.liquidityScore >= 50)
    .sort((a, b) => b.liquidityScore - a.liquidityScore);
  const abnormalCount = latestAll.filter(
    (d) => d.anomalyScore >= 0.56 || Math.abs(d.amihudZ ?? 0) >= 1.8 || Math.abs(d.abnormalVolumeZ ?? 0) >= 2.0
  ).length;
  const avgMarketVol =
    latestAll.reduce((s, d) => s + (d.realisedVol20 ?? 0), 0) / Math.max(latestAll.length, 1);
  const avgShortStress =
    shortLatest.reduce((s, p) => s + p.prob, 0) / Math.max(shortLatest.length, 1);
  const avgMedStress =
    medLatest.reduce((s, p) => s + p.prob, 0) / Math.max(medLatest.length, 1);

  const rankedDeteriorating = [...latestAll]
    .sort((a, b) => b.liquidityScore - a.liquidityScore)
    .slice(0, 12);

  res.json({
    summary: {
      latestDate: marketHistory[marketHistory.length - 1]?.date ?? null,
      marketLiquidityScore: Number(avgMarketScore.toFixed(1)),
      securitiesAnalysed: latestAll.length,
      deterioratingCount: deteriorating.length,
      abnormalObservationsCount: abnormalCount,
      marketVolatilityPct: Number((avgMarketVol * 100).toFixed(2)),
      shortTermStressAvgPct: Number((avgShortStress * 100).toFixed(1)),
      mediumTermStressAvgPct: Number((avgMedStress * 100).toFixed(1)),
    },
    marketHistory,
    heatmapRows: latestAll.map((d) => {
      const m = metaMap.get(d.symbol);
      return {
        symbol: d.symbol,
        companyName: m?.companyName ?? d.symbol,
        sector: m?.sector ?? 'Equity',
        exchange: m?.exchange ?? 'NSE',
        currency: m?.currency ?? 'INR',
        close: d.close,
        dayReturnPct: d.simpleReturn != null ? Number((d.simpleReturn * 100).toFixed(2)) : 0,
        turnoverCr: Number((d.turnover / 1e7).toFixed(2)),
        sparklineCloses: sparklineBySym.get(d.symbol) ?? [d.close],
        relVolume20: d.relVolume20 != null ? Number(d.relVolume20.toFixed(2)) : null,
        turnoverChgPct: d.turnoverChange20 != null ? Number((d.turnoverChange20 * 100).toFixed(1)) : null,
        amihudZ: d.amihudZ != null ? Number(d.amihudZ.toFixed(2)) : null,
        deliveryPct: d.deliveryPct,
        realisedVolPct: d.realisedVol20 != null ? Number((d.realisedVol20 * 100).toFixed(1)) : null,
        garchVolPct: d.garchVol != null ? Number((d.garchVol * 100).toFixed(1)) : null,
        liquidityScore: d.liquidityScore,
        liquidityCategory: d.liquidityCategory,
        anomalyScore: d.anomalyScore,
      };
    }),
    rankedDeteriorating,
    alerts: alerts.slice(0, 20),
  });
});

// ---------- 2. Liquidity Desk ----------
app.get('/api/liquidity/universe', (_req, res) => {
  const latestAll = getAllLatestIndicators();
  const metaMap = new Map(getActiveUniverse().map((m) => [m.symbol, m]));
  res.json({
    methodology: LIQUIDITY_METHODOLOGY,
    securities: latestAll.map((ind) => ({
      ...ind,
      companyName: metaMap.get(ind.symbol)?.companyName ?? ind.symbol,
      sector: metaMap.get(ind.symbol)?.sector ?? 'Unknown',
      exchange: metaMap.get(ind.symbol)?.exchange ?? 'NSE',
      currency: metaMap.get(ind.symbol)?.currency ?? 'INR',
    })),
  });
});

app.post('/api/liquidity/:symbol/custom', (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const obs = getStoredObservations(symbol);
    if (obs.length === 0) return res.status(404).json({ error: `No observations for ${symbol}` });
    const benchMap = getBenchmarkReturnsMap();
    const g = getStoredGarch(symbol);
    const gMap = new Map<string, number>();
    g?.dates.forEach((d, i) => gMap.set(d, g.condVolAnnual[i]));
    const { weights, baselineDays, lookbackDays } = req.body ?? {};
    const customInds = computeLiquidityIndicatorsForSymbol(symbol, obs, benchMap, gMap, {
      weights,
      baselineDays,
      lookbackDays,
    });
    res.json({
      symbol,
      latest: customInds[customInds.length - 1] ?? null,
      recentSeries: customInds.slice(-90),
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Custom liquidity calculation failed' });
  }
});

// ---------- 3. Individual Stock Research ----------
app.get('/api/stock/:symbol', (req, res) => {
  const symbol = req.params.symbol.toUpperCase();
  const meta = getActiveUniverse().find((s) => s.symbol === symbol);
  if (!meta) {
    return res.status(404).json({
      error: `Symbol "${symbol}" is not in your database yet. Search & add it or use the Automated Web Data Collector to ingest it.`,
    });
  }

  const observations = getStoredObservations(symbol);
  const indicators = getStoredIndicators(symbol);
  const garch = getStoredGarch(symbol);
  const regimes = getStoredRegimes(symbol);
  const shortPreds = getPredictions({ horizon: 'short', modelName: 'gbdt_xgboost', symbol, limit: 120 });
  const medPreds = getPredictions({ horizon: 'medium', modelName: 'gbdt_xgboost', symbol, limit: 120 });

  res.json({
    meta,
    observations,
    indicators,
    garchSummary: garch
      ? {
          omega: garch.omega,
          alpha: garch.alpha,
          beta: garch.beta,
          persistence: garch.persistence,
          converged: garch.converged,
          latestCondVol: garch.condVolAnnual[garch.condVolAnnual.length - 1] ?? null,
        }
      : null,
    currentRegime: regimes
      ? regimes.stateStats[regimes.states[regimes.states.length - 1]] ?? null
      : null,
    latestShortPred: shortPreds[shortPreds.length - 1] ?? null,
    latestMediumPred: medPreds[medPreds.length - 1] ?? null,
  });
});

// ---------- 4. Volatility Lab ----------
app.get('/api/volatility/:symbol', (req, res) => {
  const symbol = req.params.symbol.toUpperCase();
  const garch = getStoredGarch(symbol);
  const benchGarch = getStoredGarch('^NSEI');
  const inds = getStoredIndicators(symbol);
  const benchInds = getStoredIndicators('^NSEI');
  if (!garch) return res.status(404).json({ error: `No GARCH model for ${symbol}` });

  const termStructure = forecastGarchTermStructure(garch, [5, 10, 20, 30, 60, 90]);
  const surface = computeVolatilitySurface(symbol);

  const rets = garch.returns;
  const n = rets.length;
  const meanR = rets.reduce((a, b) => a + b, 0) / Math.max(n, 1);
  const stdR = Math.sqrt(rets.reduce((s, r) => s + (r - meanR) ** 2, 0) / Math.max(n - 1, 1));
  const skew = stdR > 0 ? rets.reduce((s, r) => s + ((r - meanR) / stdR) ** 3, 0) / n : 0;
  const excessKurt = stdR > 0 ? rets.reduce((s, r) => s + ((r - meanR) / stdR) ** 4, 0) / n - 3 : 0;

  // Standardised residuals Q-Q against N(0,1)
  const sortedZ = [...garch.stdResiduals].sort((a, b) => a - b);
  const invNormApprox = (p: number) => {
    // Acklam rational approximation
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const pLow = 0.02425;
    if (p < pLow) {
      const q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pLow) {
      const q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    const q = p - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  };

  const qqResiduals = Array.from({ length: 45 }, (_, i) => {
    const q = (i + 0.5) / 45;
    const idx = Math.min(sortedZ.length - 1, Math.floor(q * sortedZ.length));
    return {
      theoretical: Number(invNormApprox(q).toFixed(3)),
      empirical: Number((sortedZ[idx] ?? 0).toFixed(3)),
    };
  });

  // Realised vol windows for term structure comparison
  const latestInd = inds[inds.length - 1];
  const benchVolMap = new Map(benchInds.map((b) => [b.date, b.realisedVol20]));

  res.json({
    garch,
    termStructure,
    realisedTermWindows: [
      { horizon: 5, realisedVolAnnual: latestInd?.realisedVol5 ?? null },
      { horizon: 10, realisedVolAnnual: latestInd?.realisedVol10 ?? null },
      { horizon: 20, realisedVolAnnual: latestInd?.realisedVol20 ?? null },
      { horizon: 60, realisedVolAnnual: latestInd?.realisedVol60 ?? null },
    ],
    surface,
    distributionStats: {
      skewness: Number(skew.toFixed(3)),
      excessKurtosis: Number(excessKurt.toFixed(3)),
      minReturnPct: Number((Math.min(...rets) * 100).toFixed(2)),
      maxReturnPct: Number((Math.max(...rets) * 100).toFixed(2)),
      annualVolPct: Number((stdR * Math.sqrt(252) * 100).toFixed(2)),
    },
    qqResiduals,
    series: inds.map((d) => ({
      date: d.date,
      realisedVol20Pct: d.realisedVol20 != null ? Number((d.realisedVol20 * 100).toFixed(2)) : null,
      garchVolPct: d.garchVol != null ? Number((d.garchVol * 100).toFixed(2)) : null,
      benchmarkVolPct: benchVolMap.get(d.date) != null ? Number((benchVolMap.get(d.date)! * 100).toFixed(2)) : null,
      returnPct: d.logReturn != null ? Number((d.logReturn * 100).toFixed(3)) : null,
    })),
    benchmarkCondVolLatest: benchGarch?.condVolAnnual[benchGarch.condVolAnnual.length - 1] ?? null,
  });
});

app.post('/api/volatility/:symbol/custom-garch', (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const { omega, alpha, beta, windowObs } = req.body ?? {};
    const result = evaluateCustomGarchPath({
      symbol,
      omega: Number(omega ?? 0.00001),
      alpha: Number(alpha ?? 0.08),
      beta: Number(beta ?? 0.87),
      windowObs: windowObs ? Number(windowObs) : undefined,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Custom GARCH evaluation failed' });
  }
});

// ---------- 5 & 8. Stochastic Lab & Monte Carlo Lab ----------
app.post('/api/stochastic/brownian', (req, res) => {
  try {
    res.json(simulateBrownianMotion(req.body ?? {}));
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Invalid Brownian motion parameters' });
  }
});

app.post('/api/stochastic/sde', (req, res) => {
  try {
    res.json(simulateGeneralSde(req.body ?? {}));
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Invalid SDE simulation parameters' });
  }
});

app.get('/api/stochastic/ou-calibrate/:symbol', (req, res) => {
  const sym = req.params.symbol.toUpperCase();
  const target = req.query.series === 'realisedVol20' ? 'realisedVol20' : 'liquidityScore';
  const cal = calibrateOuParameters(sym, target);
  if (!cal) return res.status(404).json({ error: `Insufficient series observations for ${sym}` });
  res.json(cal);
});

app.post('/api/stochastic/gbm', (req, res) => {
  try {
    res.json(simulateGbmAndIto(req.body ?? {}));
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Invalid GBM simulation parameters' });
  }
});

app.post('/api/stochastic/jump-diffusion', (req, res) => {
  try {
    res.json(simulateJumpDiffusion(req.body ?? {}));
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Invalid Jump-Diffusion parameters' });
  }
});

app.post('/api/stochastic/heston', (req, res) => {
  try {
    res.json(simulateHestonModel(req.body ?? {}));
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Invalid Heston simulation parameters' });
  }
});

app.get('/api/stochastic/empirical/:symbol', (req, res) => {
  const data = compareEmpiricalVsGbm(req.params.symbol.toUpperCase());
  if (!data) return res.status(404).json({ error: 'Insufficient data for empirical comparison' });
  res.json(data);
});

app.post('/api/montecarlo/run', (req, res) => {
  try {
    res.json(runMonteCarloScenario(req.body ?? {}));
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Invalid Monte Carlo parameters' });
  }
});

// ---------- 7. Market Regimes (HMM) ----------
app.get('/api/regimes/:symbol', (req, res) => {
  const symbol = req.params.symbol.toUpperCase();
  const reg = getStoredRegimes(symbol);
  if (!reg) return res.status(404).json({ error: `No HMM regime data for ${symbol}` });
  const evals = getAllEvaluations('test').filter((e) => e.modelName === 'gbdt_xgboost' && e.featureSet === 'combined');
  res.json({
    ...reg,
    regimeWisePredictionPerf: evals,
  });
});

// ---------- 6. Liquidity Forecast ----------
app.get('/api/forecast', (req, res) => {
  const horizon = (req.query.horizon === 'medium' ? 'medium' : 'short') as ForecastHorizon;
  const modelName = (req.query.model as ModelFamily) || 'gbdt_xgboost';
  const symbol = String(req.query.symbol || 'RELIANCE').toUpperCase();

  const crossStock = getLatestPredictionsBySymbol(horizon, modelName);
  const symbolTimeline = getPredictions({ horizon, modelName, symbol, limit: 180 });
  const allEvals = getAllEvaluations('test');
  const evaluation =
    allEvals.find((e) => e.horizon === horizon && e.modelName === modelName && e.featureSet === 'combined') ?? null;

  res.json({
    horizon,
    modelName,
    symbol,
    latestPrediction: symbolTimeline[symbolTimeline.length - 1] ?? null,
    symbolTimeline,
    crossStock,
    evaluation,
  });
});

// ---------- 9 & 10. Quantitative Research & Model Evaluation ----------
app.get('/api/evaluation', (req, res) => {
  const split = req.query.split === 'validation' ? 'validation' : 'test';
  const evals = getAllEvaluations(split);
  res.json({
    split,
    evaluations: evals,
  });
});

app.get('/api/ml/features', (_req, res) => {
  res.json({ features: FEATURE_META });
});

app.post('/api/ml/custom-test', requireAuth, (req, res) => {
  try {
    const result = runCustomMlExperiment(req.body ?? {});
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Custom ML experiment failed' });
  }
});

// ---------- 11. Cross-Stock Quantitative Analysis ----------
app.get('/api/crossstock', (req, res) => {
  const symbolsParam = String(req.query.symbols || 'RELIANCE,TCS,INFY,HDFCBANK,ICICIBANK,SBIN,LT,ADANIENT');
  const activeUniverse = getActiveUniverse();
  const symbols = symbolsParam
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => activeUniverse.some((u) => u.symbol === s && !u.isBenchmark));

  const metricKey = String(req.query.metric || 'liquidityScore');
  const seriesBySym: Record<string, Array<{ date: string; value: number }>> = {};
  const latestMap = new Map(getAllLatestIndicators().map((i) => [i.symbol, i]));
  const shortPredMap = new Map(getLatestPredictionsBySymbol('short', 'gbdt_xgboost').map((p) => [p.symbol, p.prob]));
  const medPredMap = new Map(getLatestPredictionsBySymbol('medium', 'gbdt_xgboost').map((p) => [p.symbol, p.prob]));

  const dateValMap = new Map<string, Map<string, number>>();
  for (const sym of symbols) {
    const inds = getStoredIndicators(sym).slice(-120);
    seriesBySym[sym] = [];
    for (const d of inds) {
      let val = d.liquidityScore;
      if (metricKey === 'amihud') val = d.amihud ?? 0;
      else if (metricKey === 'realisedVol20') val = (d.realisedVol20 ?? 0) * 100;
      else if (metricKey === 'relVolume20') val = d.relVolume20 ?? 1;
      else if (metricKey === 'logReturn') val = (d.logReturn ?? 0) * 100;
      seriesBySym[sym].push({ date: d.date, value: Number(val.toFixed(4)) });
      if (!dateValMap.has(d.date)) dateValMap.set(d.date, new Map());
      dateValMap.get(d.date)!.set(sym, val);
    }
  }

  // Pairwise Pearson correlation matrix
  const corrMatrix: number[][] = symbols.map(() => symbols.map(() => 1));
  const commonDates = Array.from(dateValMap.entries())
    .filter(([, m]) => symbols.every((s) => m.has(s)))
    .map(([dt]) => dt)
    .sort();

  for (let i = 0; i < symbols.length; i++) {
    for (let j = i + 1; j < symbols.length; j++) {
      const xs = commonDates.map((dt) => dateValMap.get(dt)!.get(symbols[i])!);
      const ys = commonDates.map((dt) => dateValMap.get(dt)!.get(symbols[j])!);
      const mx = xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);
      const my = ys.reduce((a, b) => a + b, 0) / Math.max(ys.length, 1);
      const num = xs.reduce((s, x, k) => s + (x - mx) * (ys[k] - my), 0);
      const den = Math.sqrt(
        xs.reduce((s, x) => s + (x - mx) ** 2, 0) * ys.reduce((s, y) => s + (y - my) ** 2, 0)
      );
      const r = den > 1e-12 ? Number((num / den).toFixed(3)) : 0;
      corrMatrix[i][j] = r;
      corrMatrix[j][i] = r;
    }
  }

  const metaMap = new Map(activeUniverse.map((u) => [u.symbol, u]));
  const allLatest = getAllLatestIndicators().map((d) => ({
    symbol: d.symbol,
    companyName: metaMap.get(d.symbol)?.companyName ?? d.symbol,
    exchange: metaMap.get(d.symbol)?.exchange ?? 'NSE',
    currency: metaMap.get(d.symbol)?.currency ?? 'INR',
    close: d.close,
    liquidityScore: d.liquidityScore,
    liquidityCategory: d.liquidityCategory,
    realisedVol20Pct: d.realisedVol20 != null ? Number((d.realisedVol20 * 100).toFixed(2)) : 0,
    garchVolPct: d.garchVol != null ? Number((d.garchVol * 100).toFixed(2)) : 0,
    amihud: d.amihud ?? 0,
    relVolume20: d.relVolume20 ?? 1,
    turnoverCr: Number((d.turnover / 1e7).toFixed(2)),
    deliveryPct: d.deliveryPct,
    shortStressProb: shortPredMap.get(d.symbol) ?? null,
    mediumStressProb: medPredMap.get(d.symbol) ?? null,
  }));

  res.json({
    symbols,
    metricKey,
    seriesBySym,
    corrMatrix,
    universeComparison: allLatest,
    selectedLatest: symbols.map((s) => latestMap.get(s)).filter(Boolean),
  });
});

// ---------- 12. Watchlist ----------
app.get('/api/watchlists', (_req, res) => {
  const rows = db.prepare(`SELECT * FROM watchlists ORDER BY created_at ASC`).all() as any[];
  const latestMap = new Map(getAllLatestIndicators().map((d) => [d.symbol, d]));
  const shortMap = new Map(getLatestPredictionsBySymbol('short').map((p) => [p.symbol, p]));
  const medMap = new Map(getLatestPredictionsBySymbol('medium').map((p) => [p.symbol, p]));

  res.json(
    rows.map((r) => {
      const syms: string[] = JSON.parse(r.symbols_json);
      return {
        id: r.id,
        name: r.name,
        description: r.description,
        symbols: syms,
        createdAt: r.created_at,
        items: syms.map((sym) => ({
          symbol: sym,
          indicator: latestMap.get(sym) ?? null,
          shortPred: shortMap.get(sym) ?? null,
          mediumPred: medMap.get(sym) ?? null,
        })),
      };
    })
  );
});

app.post('/api/watchlists', requireAuth, (req, res) => {
  const { name, description, symbols } = req.body ?? {};
  if (!name) return res.status(400).json({ error: 'Watchlist name required' });
  const id = `wl_${Date.now()}`;
  db.prepare(`INSERT INTO watchlists (id, name, description, symbols_json, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    String(name),
    String(description || ''),
    JSON.stringify(Array.isArray(symbols) ? symbols : ['RELIANCE', 'TCS']),
    new Date().toISOString()
  );
  res.json({ id });
});

app.put('/api/watchlists/:id', requireAuth, (req, res) => {
  const { symbols } = req.body ?? {};
  db.prepare(`UPDATE watchlists SET symbols_json = ? WHERE id = ?`).run(
    JSON.stringify(symbols ?? []),
    req.params.id
  );
  res.json({ ok: true });
});

app.delete('/api/watchlists/:id', requireAuth, (req, res) => {
  db.prepare(`DELETE FROM watchlists WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ---------- 13. Alerts ----------
app.get('/api/alerts', (_req, res) => {
  res.json(getStoredAlerts());
});

app.post('/api/alerts/:id/ack', requireAuth, (req, res) => {
  db.prepare(`UPDATE alerts SET acknowledged = 1 WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/alerts/recompute', requireAuth, (_req, res) => {
  res.json(generateDeterministicAlerts());
});

// ---------- 14. AI Quantitative Research Assistant ----------
app.post('/api/assistant/query', requireAuth, async (req, res) => {
  const { question, activeSymbol, history } = req.body ?? {};
  if (!question || typeof question !== 'string') {
    return res.status(400).json({ error: 'Question text is required.' });
  }
  try {
    const cleanHistory = Array.isArray(history)
      ? history
          .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
          .slice(-8)
          .map((h: any) => ({ role: h.role as 'user' | 'assistant', text: h.text.slice(0, 2000) }))
      : [];
    const result = await runQuantAssistantQuery({ question, activeSymbol, history: cleanHistory });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Assistant query failed.' });
  }
});

// ---------- 15. Data Centre ----------
app.get('/api/data/status', (_req, res) => {
  const audit = runDataValidationAudit();
  const runs = db.prepare(`SELECT * FROM data_runs ORDER BY started_at DESC LIMIT 20`).all() as any[];
  res.json({
    audit,
    runs: runs.map((r) => ({ ...r, warnings: JSON.parse(r.warnings_json || '[]') })),
    sourceCapabilities: [
      {
        provider: 'Yahoo Finance Global & NSE (.NS) Live + EOD Adapter',
        status: 'Active',
        fieldsProvided: 'Open, High, Low, Close, Adjusted Close, Volume, Live 5m Intraday Quotes (INR & USD)',
        fieldsUnavailable: 'Exact Exchange Turnover (estimated as Close x Volume), Number of Trades, Delivery Qty, Delivery %',
        terms: 'Live intraday polling + historical OHLCV for global & NSE research workstation use.',
      },
      {
        provider: 'NSE Official Bhavcopy & Sec-wise Delivery CSV Adapter',
        status: 'Upload Ready',
        fieldsProvided: 'Exact Turnover (INR Lacs), Number of Trades, Delivery Quantity, Delivery %, EQ Series OHLC',
        fieldsUnavailable: 'Intraday ticks, Limit Order Book depth (NSE direct API blocks automated server traffic with Akamai WAF 403)',
        terms: 'Permitted user-supplied historical CSV files from official NSE archives.',
      },
    ],
  });
});

app.post('/api/data/ingest', requireAuth, requireAdmin, async (req, res) => {
  try {
    const range = req.body?.range === '5y' ? '5y' : req.body?.range === '1y' ? '1y' : '2y';
    const run = await ingestUniverseFromYahoo(range);
    const wf = await runFullResearchPipeline('manual', false);
    res.json({ run, workflow: wf });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Data ingestion failed' });
  }
});

app.post('/api/data/upload-bhavcopy', requireAuth, async (req, res) => {
  try {
    const { csvText } = req.body ?? {};
    if (!csvText || typeof csvText !== 'string') {
      return res.status(400).json({ error: 'csvText string is required' });
    }
    const result = ingestNseBhavcopyCsv(csvText, true);
    const wf = await runFullResearchPipeline('manual', false);
    res.json({ result, workflow: wf });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'CSV parsing failed' });
  }
});

app.post('/api/data/manual', requireAuth, (req, res) => {
  try {
    const { symbol, companyName, sector, exchange, currency, rows } = req.body ?? {};
    if (!symbol || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'symbol and non-empty rows array required' });
    }
    const result = upsertManualObservationRows({ symbol, companyName, sector, exchange, currency, rows });
    recomputeSymbolAnalytics(result.symbol);
    generateDeterministicAlerts();
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'Manual entry failed' });
  }
});

app.post('/api/data/scrape-url', requireAuth, async (req, res) => {
  try {
    const { url, autoIngestCsv } = req.body ?? {};
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'url is required' });
    const scraped = await scrapePermittedWebUrl(url);
    let ingested: any = null;
    if (scraped.csvDetected && autoIngestCsv) {
      ingested = ingestNseBhavcopyCsv(scraped.excerptText, true);
      for (const s of ingested.symbolsAffected) recomputeSymbolAnalytics(s);
      generateDeterministicAlerts();
    }
    res.json({ ...scraped, ingested });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'URL scrape failed' });
  }
});

app.post('/api/data/ai-acquire', requireAuth, async (req, res) => {
  try {
    const { instruction, activeSymbol, directMode } = req.body ?? {};
    if (!instruction || typeof instruction !== 'string') {
      return res.status(400).json({ error: 'instruction string is required' });
    }
    const result = await runAutonomousAiDataScraper({ instruction, activeSymbol, directMode: Boolean(directMode) });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Automated data collection failed' });
  }
});

app.get('/api/news/:symbol', async (req, res) => {
  try {
    const sym = req.params.symbol.toUpperCase();
    const items = await fetchGoogleNewsRss(sym === '^NSEI' ? 'NIFTY 50 NSE' : sym);
    res.json({ symbol: sym, items });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'News RSS fetch failed' });
  }
});

// ---------- 16. Agent Workflow Centre (LangGraph Roles + n8n + MCP) ----------
app.get('/api/workflows', (req, res) => {
  const fwdProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const fwdHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  const detectedOrigin = fwdHost ? `${fwdProto}://${fwdHost}` : '';
  const appUrl = detectedOrigin || process.env.APP_URL || 'http://localhost:3000';
  res.json({
    logs: getWorkflowLogs(),
    n8nBlueprint: getN8nWorkflowBlueprint(appUrl),
    mcpManifest: getMcpToolManifest(),
  });
});

app.post('/api/workflows/run', requireAuth, requireAdmin, async (req, res) => {
  try {
    const triggerType = req.body?.triggerType || 'manual';
    const fetchMarketData = Boolean(req.body?.fetchMarketData);
    const wf = await runFullResearchPipeline(triggerType, fetchMarketData);
    res.json(wf);
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Workflow execution failed' });
  }
});

app.get('/api/mcp/manifest', (_req, res) => {
  res.json(getMcpToolManifest());
});

app.post('/api/mcp/call', (req, res) => {
  const { name, arguments: args } = req.body ?? {};
  if (!name) return res.status(400).json({ error: 'Tool name is required' });
  const result = executeDeterministicQuantTool(String(name), args ?? {});
  res.json({ tool: name, result });
});

// ---------- 17. Settings & Model Retraining ----------
app.get('/api/settings', (_req, res) => {
  res.json(getSettings());
});

app.post('/api/settings', requireAuth, requireAdmin, async (req, res) => {
  const prev = getSettings();
  const updated = saveSettings(req.body ?? {});
  const weightsChanged =
    JSON.stringify(prev.customWeights) !== JSON.stringify(updated.customWeights) ||
    prev.customBaselineDays !== updated.customBaselineDays ||
    prev.customLookbackDays !== updated.customLookbackDays;
  if (weightsChanged) {
    for (const s of getActiveUniverse()) {
      recomputeSymbolAnalytics(s.symbol);
    }
  }
  generateDeterministicAlerts();
  res.json(updated);
});

app.post('/api/models/retrain', requireAuth, requireAdmin, (_req, res) => {
  try {
    const summary = trainAndEvaluatePredictionEngine();
    generateDeterministicAlerts();
    res.json({ ok: true, summary });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Retraining failed' });
  }
});

// ---------- 18. Cloud SQL Protected User Research Notes & Workspace Bookmarks ----------
app.get('/api/cloud/workspace', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : null;
    await getOrCreateUser(uid, email, displayName);
    const [notes, bookmarks] = await Promise.all([
      getNotesForFirebaseUid(uid),
      getBookmarksForFirebaseUid(uid),
    ]);
    res.json({ notes, bookmarks });
  } catch (error: unknown) {
    console.error('Failed to load Cloud SQL workspace items:', error);
    const message = error instanceof Error ? error.message : 'Failed to load workspace items';
    res.status(500).json({ error: message });
  }
});

app.post('/api/cloud/notes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : null;
    const { symbol, title, content, docId } = req.body ?? {};
    if (
      typeof symbol !== 'string' ||
      !symbol.trim() ||
      typeof title !== 'string' ||
      !title.trim() ||
      typeof content !== 'string'
    ) {
      return res.status(400).json({ error: 'symbol, title, and content are required.' });
    }
    const note = await createNoteForFirebaseUid(uid, email, displayName, {
      symbol: symbol.slice(0, 32),
      title: title.slice(0, 200),
      content: content.slice(0, 50000),
      docId: typeof docId === 'string' && docId.trim() ? docId.trim().slice(0, 128) : null,
    });
    res.status(201).json({ note });
  } catch (error: unknown) {
    console.error('Failed to save Cloud SQL note:', error);
    const message = error instanceof Error ? error.message : 'Failed to save research note';
    res.status(500).json({ error: message });
  }
});

app.put('/api/cloud/notes/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const noteId = Number(req.params.id);
    if (!Number.isInteger(noteId) || noteId <= 0) {
      return res.status(400).json({ error: 'Invalid note ID.' });
    }
    const { symbol, title, content, docId } = req.body ?? {};
    const updated = await updateNoteForFirebaseUid(req.user!.uid, noteId, {
      symbol: typeof symbol === 'string' && symbol.trim() ? symbol.slice(0, 32) : undefined,
      title: typeof title === 'string' && title.trim() ? title.slice(0, 200) : undefined,
      content: typeof content === 'string' ? content.slice(0, 50000) : undefined,
      docId: docId === null ? null : typeof docId === 'string' ? docId.trim().slice(0, 128) : undefined,
    });
    if (!updated) return res.status(404).json({ error: 'Note not found.' });
    res.json({ note: updated });
  } catch (error: unknown) {
    console.error('Failed to update Cloud SQL note:', error);
    const message = error instanceof Error ? error.message : 'Failed to update research note';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/cloud/notes/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const noteId = Number(req.params.id);
    if (!Number.isInteger(noteId) || noteId <= 0) {
      return res.status(400).json({ error: 'Invalid note ID.' });
    }
    const deleted = await deleteNoteForFirebaseUid(req.user!.uid, noteId);
    if (!deleted) return res.status(404).json({ error: 'Note not found.' });
    res.json({ ok: true });
  } catch (error: unknown) {
    console.error('Failed to delete Cloud SQL note:', error);
    const message = error instanceof Error ? error.message : 'Failed to delete research note';
    res.status(500).json({ error: message });
  }
});

app.post('/api/cloud/bookmarks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : null;
    const { itemType, externalId, title, symbol } = req.body ?? {};
    if (
      (itemType !== 'doc' && itemType !== 'task' && itemType !== 'email') ||
      typeof externalId !== 'string' ||
      !externalId.trim() ||
      typeof title !== 'string' ||
      !title.trim()
    ) {
      return res.status(400).json({ error: 'Valid itemType, externalId, and title are required.' });
    }
    const bookmark = await addBookmarkForFirebaseUid(uid, email, displayName, {
      itemType,
      externalId: externalId.trim().slice(0, 200),
      title: title.trim().slice(0, 240),
      symbol: typeof symbol === 'string' && symbol.trim() ? symbol.trim().slice(0, 32) : null,
    });
    res.status(201).json({ bookmark });
  } catch (error: unknown) {
    console.error('Failed to save Cloud SQL bookmark:', error);
    const message = error instanceof Error ? error.message : 'Failed to save bookmark';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/cloud/bookmarks/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bookmarkId = Number(req.params.id);
    if (!Number.isInteger(bookmarkId) || bookmarkId <= 0) {
      return res.status(400).json({ error: 'Invalid bookmark ID.' });
    }
    const deleted = await deleteBookmarkForFirebaseUid(req.user!.uid, bookmarkId);
    if (!deleted) return res.status(404).json({ error: 'Bookmark not found.' });
    res.json({ ok: true });
  } catch (error: unknown) {
    console.error('Failed to delete Cloud SQL bookmark:', error);
    const message = error instanceof Error ? error.message : 'Failed to delete bookmark';
    res.status(500).json({ error: message });
  }
});

// ---------- 19. Per-User Encrypted Live Broker Connectors & Outbound Webhooks ----------
app.get('/api/integrations/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : null;
    await getOrCreateUser(uid, email, displayName);
    const [rawHoldings, webhooks, savedCreds] = await Promise.all([
      getHoldingsForFirebaseUid(uid),
      getIntegrationsForFirebaseUid(uid),
      getUserBrokerCredentialsMasked(uid),
    ]);
    const portfolio = await enrichHoldingsWithLiveMetrics(rawHoldings);
    res.json({
      connectors: getServerConnectorStatuses(savedCreds),
      savedCredentials: savedCreds,
      ...portfolio,
      webhooks,
    });
  } catch (error: unknown) {
    console.error('Failed to load broker & app integrations:', error);
    const message = error instanceof Error ? error.message : 'Failed to load integrations';
    res.status(500).json({ error: message });
  }
});

app.post('/api/integrations/credentials', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { broker, accountLabel, secrets } = req.body ?? {};
    const validBrokers: BrokerProviderId[] = ['zerodha', 'upstox', 'dhan', 'groww', 'alphavantage', 'finnhub'];
    if (!validBrokers.includes(broker)) {
      return res.status(400).json({ error: 'Unsupported broker or market feed provider.' });
    }
    if (!secrets || typeof secrets !== 'object') {
      return res.status(400).json({ error: 'Credentials payload is required.' });
    }
    const cleanSecrets: Record<string, string> = {};
    for (const [k, v] of Object.entries(secrets)) {
      if (typeof v === 'string' && v.trim()) {
        cleanSecrets[k] = v.trim();
      }
    }
    if (Object.keys(cleanSecrets).length === 0) {
      return res.status(400).json({ error: 'Please provide at least one valid API key or token.' });
    }
    const saved = await saveBrokerCredential(
      req.user!.uid,
      req.user!.email,
      req.user!.name,
      {
        broker,
        accountLabel: typeof accountLabel === 'string' && accountLabel.trim() ? accountLabel : `${String(broker).toUpperCase()} Live`,
        secrets: cleanSecrets,
      }
    );
    res.status(201).json({ ok: true, credential: saved });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to encrypt and save broker credentials';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/integrations/credentials/:broker', requireAuth, async (req: AuthRequest, res) => {
  try {
    const deleted = await deleteBrokerCredential(req.user!.uid, req.params.broker);
    if (!deleted) return res.status(404).json({ error: 'Saved broker credential not found.' });
    res.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to remove credential';
    res.status(500).json({ error: message });
  }
});

app.post('/api/integrations/zerodha/exchange-token', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { apiKey, apiSecret, requestToken, accountLabel } = req.body ?? {};
    if (typeof apiKey !== 'string' || typeof apiSecret !== 'string' || typeof requestToken !== 'string') {
      return res.status(400).json({ error: 'apiKey, apiSecret, and requestToken are all required.' });
    }
    const session = await exchangeZerodhaRequestToken({ apiKey, apiSecret, requestToken });
    const saved = await saveBrokerCredential(
      req.user!.uid,
      req.user!.email,
      req.user!.name,
      {
        broker: 'zerodha',
        accountLabel: typeof accountLabel === 'string' && accountLabel.trim() ? accountLabel : `Kite (${session.userId || session.userName})`,
        secrets: {
          apiKey: apiKey.trim(),
          accessToken: session.accessToken,
        },
      }
    );
    res.json({
      ok: true,
      userName: session.userName,
      userId: session.userId,
      credential: saved,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Zerodha token exchange failed';
    res.status(400).json({ error: message });
  }
});

app.post('/api/integrations/sync-live/:broker', requireAuth, async (req: AuthRequest, res) => {
  const broker = req.params.broker as BrokerProviderId;
  try {
    const stored = await getDecryptedBrokerCredential(req.user!.uid, broker);
    if (!stored) {
      return res.status(400).json({
        error: `No saved API credentials for ${broker.toUpperCase()}. Save your API credentials first.`,
      });
    }

    if (broker === 'alphavantage' || broker === 'finnhub') {
      const testResult = await testLiveMarketApiKey(broker, stored.secrets);
      await updateBrokerSyncStatus(req.user!.uid, broker, 'connected', null);
      return res.json({
        ok: true,
        broker,
        marketFeedCheck: testResult,
        message: testResult.note,
      });
    }

    let syncResult;
    if (broker === 'zerodha') {
      syncResult = await syncLiveZerodhaWithCreds(stored.secrets);
    } else if (broker === 'upstox') {
      syncResult = await syncLiveUpstoxWithCreds(stored.secrets);
    } else if (broker === 'dhan') {
      syncResult = await syncLiveDhanWithCreds(stored.secrets);
    } else if (broker === 'groww') {
      syncResult = await syncLiveGrowwWithCreds(stored.secrets);
    } else {
      return res.status(400).json({ error: `Unsupported live broker: ${broker}` });
    }

    await upsertHoldingsForFirebaseUid(
      req.user!.uid,
      req.user!.email,
      req.user!.name,
      syncResult.holdings,
      true,
      broker
    );
    await updateBrokerSyncStatus(req.user!.uid, broker, 'connected', null);

    res.json({
      ok: true,
      ...syncResult,
      syncedHoldingsCount: syncResult.holdings.length,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Live broker sync failed';
    await updateBrokerSyncStatus(req.user!.uid, broker, 'error', message).catch(() => {});
    res.status(400).json({ error: message });
  }
});

app.post('/api/integrations/holdings/import-csv', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : null;
    const { broker, csvText, replaceSameBroker, autoIngestMissing } = req.body ?? {};
    const validBroker =
      broker === 'zerodha' || broker === 'groww' || broker === 'upstox' || broker === 'dhan' || broker === 'ms_forms'
        ? broker
        : 'manual';
    if (typeof csvText !== 'string' || !csvText.trim()) {
      return res.status(400).json({ error: 'csvText is required' });
    }
    const parsed = parseBrokerHoldingsCsv(csvText, validBroker);
    const saved = await upsertHoldingsForFirebaseUid(
      uid,
      email,
      displayName,
      parsed.items,
      Boolean(replaceSameBroker),
      validBroker
    );

    const ingested: string[] = [];
    if (autoIngestMissing) {
      const existingSet = new Set(getActiveUniverse().map((u) => u.symbol));
      for (const item of parsed.items.slice(0, 8)) {
        if (!existingSet.has(item.symbol)) {
          try {
            const added = await addAndIngestCustomSymbol({
              symbol: item.symbol,
              yahooSymbol: item.yahooSymbol,
              companyName: item.companyName,
              exchange: item.exchange,
              currency: item.currency,
              range: '2y',
            });
            recomputeSymbolAnalytics(added.meta.symbol);
            existingSet.add(added.meta.symbol);
            ingested.push(added.meta.symbol);
          } catch {
            // Skip unknown symbols safely
          }
        }
      }
      if (ingested.length > 0) generateDeterministicAlerts();
    }

    res.status(201).json({
      ok: true,
      importedCount: saved.length,
      warnings: parsed.warnings,
      ingestedIntoSlit: ingested,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Broker CSV import failed';
    res.status(400).json({ error: message });
  }
});

app.post('/api/integrations/holdings/add', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { broker, symbol, yahooSymbol, companyName, exchange, currency, quantity, avgCost, notes } = req.body ?? {};
    if (typeof symbol !== 'string' || !symbol.trim() || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
      return res.status(400).json({ error: 'Valid symbol and positive quantity are required.' });
    }
    const cleanSym = symbol.trim().toUpperCase().replace(/\.(NS|BO)$/i, '');
    const active = getActiveUniverse().find((s) => s.symbol === cleanSym);
    const exch = String(exchange || active?.exchange || (currency === 'USD' ? 'NASDAQ/NYSE' : 'NSE')).toUpperCase();
    const curr = String(currency || active?.currency || (exch === 'NASDAQ' || exch === 'NYSE' || exch === 'NASDAQ/NYSE' ? 'USD' : 'INR')).toUpperCase();
    const ySym =
      typeof yahooSymbol === 'string' && yahooSymbol.trim()
        ? yahooSymbol.trim().toUpperCase()
        : active?.yahooSymbol || (curr === 'INR' ? `${cleanSym}.NS` : cleanSym);

    const validBroker =
      broker === 'zerodha' || broker === 'groww' || broker === 'upstox' || broker === 'dhan' || broker === 'ms_forms'
        ? broker
        : 'manual';

    const saved = await upsertHoldingsForFirebaseUid(
      req.user!.uid,
      req.user!.email ?? '',
      typeof req.user!.name === 'string' ? req.user!.name : null,
      [
        {
          broker: validBroker,
          symbol: cleanSym,
          yahooSymbol: ySym,
          companyName: String(companyName || active?.companyName || cleanSym).slice(0, 120),
          exchange: exch,
          currency: curr,
          quantity: Number(quantity),
          avgCost: Number.isFinite(Number(avgCost)) && Number(avgCost) >= 0 ? Number(avgCost) : 0,
          assetClass: 'EQUITY',
          notes: typeof notes === 'string' ? notes.slice(0, 300) : null,
        },
      ],
      false
    );
    res.status(201).json({ ok: true, holding: saved[0] });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save broker holding';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/integrations/holdings/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid holding ID.' });
    const deleted = await deleteHoldingForFirebaseUid(req.user!.uid, id);
    if (!deleted) return res.status(404).json({ error: 'Holding not found.' });
    res.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete holding';
    res.status(500).json({ error: message });
  }
});

app.post('/api/integrations/ms-stocks/quick-add', requireAuth, async (req: AuthRequest, res) => {
  try {
    const basket = Array.isArray(req.body?.symbols) && req.body.symbols.length > 0
      ? req.body.symbols.map((s: any) => String(s).toUpperCase().trim()).slice(0, 6)
      : ['MSFT', 'GOOGL', 'AAPL', 'NVDA'];
    const ingested: string[] = [];
    const errors: string[] = [];
    const existingSet = new Set(getActiveUniverse().map((u) => u.symbol));
    for (const sym of basket) {
      if (existingSet.has(sym)) {
        ingested.push(sym);
        continue;
      }
      try {
        const added = await addAndIngestCustomSymbol({
          symbol: sym,
          yahooSymbol: sym,
          exchange: 'NASDAQ',
          currency: 'USD',
          range: '2y',
        });
        recomputeSymbolAnalytics(added.meta.symbol);
        ingested.push(added.meta.symbol);
      } catch (e: any) {
        errors.push(`${sym}: ${e?.message ?? 'failed'}`);
      }
    }
    if (ingested.length > 0) generateDeterministicAlerts();
    res.json({ ok: true, symbolsReady: ingested, errors });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Microsoft / Global Tech quick-add failed';
    res.status(400).json({ error: message });
  }
});

app.post('/api/integrations/webhooks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { appType, label, endpointUrl, eventScope } = req.body ?? {};
    if (typeof label !== 'string' || !label.trim() || typeof endpointUrl !== 'string' || !endpointUrl.trim()) {
      return res.status(400).json({ error: 'label and endpointUrl are required.' });
    }
    const parsed = validatePublicHttpUrl(endpointUrl.trim());
    const validType =
      appType === 'slack' ||
      appType === 'discord' ||
      appType === 'n8n' ||
      appType === 'msteams' ||
      appType === 'ms_forms'
        ? appType
        : 'webhook';
    const created = await createIntegrationForFirebaseUid(
      req.user!.uid,
      req.user!.email ?? '',
      typeof req.user!.name === 'string' ? req.user!.name : null,
      {
        appType: validType,
        label: label.trim(),
        endpointUrl: parsed.toString(),
        eventScope: typeof eventScope === 'string' ? eventScope : 'alerts_and_summary',
      }
    );
    res.status(201).json({ integration: created });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to create webhook integration';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/integrations/webhooks/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid webhook ID.' });
    const deleted = await deleteIntegrationForFirebaseUid(req.user!.uid, id);
    if (!deleted) return res.status(404).json({ error: 'Webhook not found.' });
    res.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete webhook';
    res.status(500).json({ error: message });
  }
});

app.post('/api/integrations/webhooks/:id/test', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const list = await getIntegrationsForFirebaseUid(req.user!.uid);
    const hook = list.find((h) => h.id === id);
    if (!hook) return res.status(404).json({ error: 'Webhook not found.' });

    const topAlerts = getStoredAlerts().slice(0, 3);
    const result = await dispatchWebhookNotification({
      appType: hook.appType,
      endpointUrl: hook.endpointUrl,
      title: `SLIT Workstation Test Ping (${hook.label})`,
      summary: `Connected app channel verified by ${req.user!.email ?? 'researcher'}.`,
      items: topAlerts.map((a) => ({
        symbol: a.symbol,
        metric: `${a.metricName} (${a.metricValue} vs ${a.threshold})`,
        severity: a.severity,
      })),
    });
    if (result.ok) await markIntegrationTriggered(req.user!.uid, hook.id);
    res.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Webhook test failed';
    res.status(400).json({ error: message });
  }
});

app.post('/api/integrations/alerts/broadcast', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const [webhooks, rawHoldings] = await Promise.all([
      getIntegrationsForFirebaseUid(uid),
      getHoldingsForFirebaseUid(uid),
    ]);
    const activeHooks = webhooks.filter((w) => w.enabled);
    if (activeHooks.length === 0) {
      return res.status(400).json({ error: 'No enabled webhook integrations registered.' });
    }
    const alerts = getStoredAlerts().slice(0, 6);
    const summary = `SLIT Liquidity Broadcast: ${alerts.length} active regime/stress alerts · ${rawHoldings.length} tracked broker positions.`;
    const deliveries: Array<{ id: number; label: string; ok: boolean; statusCode: number }> = [];
    for (const hook of activeHooks) {
      try {
        const resp = await dispatchWebhookNotification({
          appType: hook.appType,
          endpointUrl: hook.endpointUrl,
          title: 'SLIT Quantitative Liquidity & Portfolio Stress Dispatch',
          summary,
          items: alerts.map((a) => ({
            symbol: a.symbol,
            metric: `${a.metricName}: ${a.explanation}`,
            severity: a.severity,
          })),
        });
        if (resp.ok) await markIntegrationTriggered(uid, hook.id);
        deliveries.push({ id: hook.id, label: hook.label, ok: resp.ok, statusCode: resp.statusCode });
      } catch {
        deliveries.push({ id: hook.id, label: hook.label, ok: false, statusCode: 0 });
      }
    }
    res.json({ ok: true, deliveries });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Broadcast failed';
    res.status(500).json({ error: message });
  }
});


// ---------- Frontend Serving (Vite Dev Middleware or Dist) ----------
async function startServer() {
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const publicDir = path.resolve(process.cwd(), 'public');
    app.use(express.static(distDir));
    if (fs.existsSync(publicDir)) {
      app.use(express.static(publicDir));
    }
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SLIT Workstation Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
