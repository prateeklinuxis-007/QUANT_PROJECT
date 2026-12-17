import { GoogleGenAI } from '@google/genai';
import { generateDeterministicAlerts, getSettings, getStoredAlerts } from '../alerts/alertEngine.ts';
import {
  addAndIngestCustomSymbol,
  fetchGoogleNewsRss,
  fetchLiveQuoteAndIntraday,
  getActiveUniverse,
  ingestNseBhavcopyCsv,
  removeCustomSecurity,
  runDataValidationAudit,
  scrapePermittedWebUrl,
  searchYahooEquitiesGlobalAndIndia,
  upsertManualObservationRows,
} from '../data/adapters.ts';
import { getStoredIndicators } from '../liquidity/engine.ts';
import { getAllEvaluations, getLatestPredictionsBySymbol, getPredictions } from '../prediction/mlEngine.ts';
import { getStoredRegimes } from '../regimes/hmm.ts';
import {
  calibrateOuParameters,
  compareEmpiricalVsGbm,
  runMonteCarloScenario,
  simulateHestonModel,
  simulateJumpDiffusion,
} from '../stochastic/simulator.ts';
import { getStoredGarch } from '../volatility/garch.ts';
import { recomputeSymbolAnalytics } from './pipeline.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function createInteractionWithRetry(ai: GoogleGenAI, params: any, maxAttempts = 3) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await ai.interactions.create(params);
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status ?? err?.code ?? 0);
      const msg = String(err?.message ?? '');
      const transient = status === 429 || status >= 500 || /timeout|ECONNRESET|temporarily|rate/i.test(msg);
      if (!transient || attempt === maxAttempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

// Synchronous deterministic quantitative tool dispatcher (used by MCP & assistant)
export function executeDeterministicQuantTool(name: string, args: Record<string, any>): any {
  const sym = String(args?.symbol ?? 'RELIANCE').toUpperCase();
  const meta = getActiveUniverse().find((u) => u.symbol === sym);

  switch (name) {
    case 'get_stock_liquidity_summary': {
      const inds = getStoredIndicators(sym);
      if (inds.length === 0) {
        return { error: `No stored observations for ${sym}. Use search_equities and ingest_equity_symbols to add it.` };
      }
      const latest = inds[inds.length - 1];
      const prev = inds[inds.length - 2];
      return {
        symbol: sym,
        companyName: meta?.companyName ?? sym,
        exchange: meta?.exchange ?? 'NSE',
        currency: meta?.currency ?? 'INR',
        latestDate: latest.date,
        closePrice: latest.close,
        dailyReturnPct: latest.simpleReturn != null ? Number((latest.simpleReturn * 100).toFixed(3)) : null,
        volume: latest.volume,
        turnover: Number(latest.turnover.toFixed(0)),
        turnoverIsEstimated: latest.turnoverIsEstimated,
        deliveryPct: latest.deliveryPct,
        liquidityScore: latest.liquidityScore,
        previousSessionScore: prev?.liquidityScore ?? null,
        liquidityCategory: latest.liquidityCategory,
        liquidityPercentile: latest.liquidityPercentile,
        amihud: latest.amihud != null ? Number(latest.amihud.toFixed(8)) : null,
        amihudZ: latest.amihudZ,
        relVolume20: latest.relVolume20 != null ? Number(latest.relVolume20.toFixed(3)) : null,
        turnoverChange20Pct: latest.turnoverChange20 != null ? Number((latest.turnoverChange20 * 100).toFixed(2)) : null,
        realisedVol20AnnualPct: latest.realisedVol20 != null ? Number((latest.realisedVol20 * 100).toFixed(2)) : null,
        garchVolAnnualPct: latest.garchVol != null ? Number((latest.garchVol * 100).toFixed(2)) : null,
        anomalyScore: latest.anomalyScore,
        scoreContributions: latest.contributions,
        dataLimitations:
          latest.deliveryPct == null
            ? 'Delivery quantity/percentage unavailable from Yahoo OHLCV feed; turnover is Close * Volume estimate.'
            : 'Exact exchange turnover and delivery data available.',
      };
    }

    case 'compare_session_windows': {
      const win = Math.max(5, Math.min(60, Number(args?.windowDays ?? 20)));
      const inds = getStoredIndicators(sym);
      if (inds.length < win * 2) {
        return { error: `Insufficient observations (${inds.length}) to compare two ${win}-session windows.` };
      }
      const recent = inds.slice(-win);
      const prior = inds.slice(-win * 2, -win);
      const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
      const numArr = (list: typeof inds, fn: (x: (typeof inds)[0]) => number | null) =>
        list.map(fn).filter((v): v is number => v != null);

      return {
        symbol: sym,
        currency: meta?.currency ?? 'INR',
        windowSessions: win,
        recentPeriod: `${recent[0].date} to ${recent[recent.length - 1].date}`,
        priorPeriod: `${prior[0].date} to ${prior[prior.length - 1].date}`,
        recentAvg: {
          liquidityScore: Number((avg(recent.map((r) => r.liquidityScore)) ?? 0).toFixed(2)),
          amihud: Number((avg(numArr(recent, (r) => r.amihud)) ?? 0).toFixed(8)),
          relVolume20: Number((avg(numArr(recent, (r) => r.relVolume20)) ?? 0).toFixed(3)),
          turnover: Number((avg(recent.map((r) => r.turnover)) ?? 0).toFixed(0)),
          realisedVol20Pct: Number(((avg(numArr(recent, (r) => r.realisedVol20)) ?? 0) * 100).toFixed(2)),
        },
        priorAvg: {
          liquidityScore: Number((avg(prior.map((r) => r.liquidityScore)) ?? 0).toFixed(2)),
          amihud: Number((avg(numArr(prior, (r) => r.amihud)) ?? 0).toFixed(8)),
          relVolume20: Number((avg(numArr(prior, (r) => r.relVolume20)) ?? 0).toFixed(3)),
          turnover: Number((avg(prior.map((r) => r.turnover)) ?? 0).toFixed(0)),
          realisedVol20Pct: Number(((avg(numArr(prior, (r) => r.realisedVol20)) ?? 0) * 100).toFixed(2)),
        },
      };
    }

    case 'get_volatility_garch_diagnostics': {
      const g = getStoredGarch(sym);
      const reg = getStoredRegimes(sym);
      if (!g) return { error: `No GARCH(1,1) fit stored for ${sym}` };
      const latestCond = g.condVolAnnual[g.condVolAnnual.length - 1];
      const prev10Cond = g.condVolAnnual[Math.max(0, g.condVolAnnual.length - 11)];
      return {
        symbol: sym,
        exchange: meta?.exchange ?? 'NSE',
        latestDate: g.dates[g.dates.length - 1],
        nObservations: g.nObs,
        omega: g.omega,
        alpha: g.alpha,
        beta: g.beta,
        persistence: g.persistence,
        converged: g.converged,
        unconditionalVolAnnualPct: Number((g.unconditionalVolAnnual * 100).toFixed(2)),
        latestGarchVolAnnualPct: Number((latestCond * 100).toFixed(2)),
        tenSessionAgoGarchVolPct: Number((prev10Cond * 100).toFixed(2)),
        gaussianLogLikelihood: g.logLikelihood,
        studentTNu: g.studentTNu,
        studentTLogLikelihood: g.studentTLogLikelihood,
        archLmStat: g.archLmStat,
        archLmPValue: g.archLmPValue,
        currentHmmRegime: reg ? reg.stateStats[reg.states[reg.states.length - 1]]?.label : 'Unavailable',
      };
    }

    case 'get_abnormal_observations': {
      const limit = Math.max(1, Math.min(20, Number(args?.limit ?? 5)));
      const inds = getStoredIndicators(sym);
      const flagged = inds
        .filter((d) => d.anomalyScore >= 0.56 || Math.abs(d.amihudZ ?? 0) >= 1.8 || Math.abs(d.abnormalVolumeZ ?? 0) >= 2.0)
        .slice(-limit)
        .reverse()
        .map((d) => ({
          date: d.date,
          close: d.close,
          returnPct: d.simpleReturn != null ? Number((d.simpleReturn * 100).toFixed(2)) : null,
          liquidityScore: d.liquidityScore,
          anomalyScore: d.anomalyScore,
          amihudZ: d.amihudZ,
          abnormalVolumeZ: d.abnormalVolumeZ,
          volShockZ: d.volShockZ,
        }));
      return { symbol: sym, count: flagged.length, observations: flagged };
    }

    case 'get_stress_predictions': {
      const shortList = getPredictions({ horizon: 'short', modelName: 'gbdt_xgboost', symbol: sym, limit: 5 });
      const medList = getPredictions({ horizon: 'medium', modelName: 'gbdt_xgboost', symbol: sym, limit: 5 });
      const shortAll = getLatestPredictionsBySymbol('short', 'gbdt_xgboost').slice(0, 5);
      const medAll = getLatestPredictionsBySymbol('medium', 'gbdt_xgboost').slice(0, 5);
      return {
        symbol: sym,
        shortTerm_1_to_5_sessions: shortList[shortList.length - 1] ?? null,
        mediumTerm_6_to_20_sessions: medList[medList.length - 1] ?? null,
        topUniverseShortTerm: shortAll.map((p) => ({ symbol: p.symbol, date: p.date, prob: p.prob })),
        topUniverseMediumTerm: medAll.map((p) => ({ symbol: p.symbol, date: p.date, prob: p.prob })),
      };
    }

    case 'get_model_evaluation_comparison': {
      const evals = getAllEvaluations('test');
      const horizonFilter = args?.horizon;
      const filtered = horizonFilter ? evals.filter((e) => e.horizon === horizonFilter) : evals;
      return {
        split: 'strict_out_of_sample_test_with_20d_purge',
        results: filtered.map((e) => ({
          horizon: e.horizon,
          modelName: e.modelName,
          featureSet: e.featureSet,
          rocAuc: e.metrics.rocAuc,
          prAuc: e.metrics.prAuc,
          brierScore: e.metrics.brierScore,
          precision: e.metrics.precision,
          recall: e.metrics.recall,
          f1: e.metrics.f1,
          baseRate: e.metrics.baseRate,
          regimePerformance: e.regimePerformance,
        })),
      };
    }

    case 'get_stock_alerts': {
      const all = getStoredAlerts();
      const filtered = args?.symbol ? all.filter((a) => a.symbol === sym) : all.slice(0, 10);
      return { count: filtered.length, alerts: filtered.slice(0, 10) };
    }

    case 'run_monte_carlo_summary': {
      const scenarioType = args?.scenarioType ?? 'garch_dynamic';
      const horizonDays = Number(args?.horizonDays ?? 20);
      const mc = runMonteCarloScenario({
        symbol: sym,
        scenarioType,
        horizonDays,
        nPaths: 300,
        seed: 42,
      });
      return {
        symbol: sym,
        currency: meta?.currency ?? 'INR',
        scenarioType,
        assumptions: mc.assumptions,
        distributionMetrics: mc.distributionMetrics,
        terminalPercentiles: {
          p5: mc.percentiles.p5[mc.percentiles.p5.length - 1],
          p50: mc.percentiles.p50[mc.percentiles.p50.length - 1],
          p95: mc.percentiles.p95[mc.percentiles.p95.length - 1],
        },
        empiricalVolLiqMapping: {
          slope: mc.empiricalVolLiqMapping.slope,
          rSquared: mc.empiricalVolLiqMapping.rSquared,
          impliedConditionalLiquidityScore: mc.empiricalVolLiqMapping.impliedConditionalLiquidityScore,
          disclaimer: mc.empiricalVolLiqMapping.disclaimer,
        },
      };
    }

    case 'run_stochastic_calibration': {
      const emp = compareEmpiricalVsGbm(sym);
      const ouLiq = calibrateOuParameters(sym, 'liquidityScore');
      const ouVol = calibrateOuParameters(sym, 'realisedVol20');
      const inds = getStoredIndicators(sym);
      const latest = inds[inds.length - 1];
      if (!latest) return { error: `No stored indicators for ${sym}. Ingest it first.` };
      const s0 = latest.close;
      const mu = emp?.muAnnual ?? 0.10;
      const sig = emp?.sigmaAnnual ?? latest.realisedVol20 ?? 0.24;
      const horizonDays = Number(args?.horizonDays ?? 60);
      const jumpRes = simulateJumpDiffusion({
        s0,
        mu,
        sigma: sig,
        jumpIntensityLambda: 4,
        jumpMeanLog: -0.035,
        jumpStdLog: 0.055,
        horizonDays,
        nPaths: 250,
        seed: 42,
      });
      const hestonRes = simulateHestonModel({
        s0,
        mu,
        v0: sig * sig,
        theta: sig * sig,
        kappa: 2.5,
        xi: 0.35,
        rho: -0.55,
        horizonDays,
        nPaths: 250,
        seed: 42,
      });
      return {
        symbol: sym,
        currency: meta?.currency ?? 'INR',
        empiricalMoments: emp
          ? {
              muAnnual: emp.muAnnual,
              sigmaAnnual: emp.sigmaAnnual,
              skewness: emp.skewness,
              excessKurtosis: emp.excessKurtosis,
              jarqueBeraStat: emp.jarqueBeraStat,
              ksMaxD: emp.ksMaxD,
              oneDayVar95: emp.oneDayVar95,
              oneDayCvar95: emp.oneDayCvar95,
            }
          : null,
        ouCalibrationLiquidity: ouLiq,
        ouCalibrationVolatility: ouVol,
        mertonJumpDiffusionMetrics: jumpRes.distributionMetrics,
        hestonStochasticVolMetrics: hestonRes.distributionMetrics,
      };
    }

    case 'compare_cross_stock': {
      const syms: string[] = Array.isArray(args?.symbols) && args.symbols.length >= 2
        ? args.symbols.map((s: string) => String(s).trim().toUpperCase())
        : [sym, 'RELIANCE', 'TCS'];
      const uniqueSyms = Array.from(new Set(syms)).slice(0, 6);
      const summaries = uniqueSyms.map((s) => {
        const inds = getStoredIndicators(s);
        const latest = inds[inds.length - 1];
        const m = getActiveUniverse().find((u) => u.symbol === s);
        return latest
          ? {
              symbol: s,
              exchange: m?.exchange ?? 'NSE',
              currency: m?.currency ?? 'INR',
              date: latest.date,
              close: latest.close,
              liquidityScore: latest.liquidityScore,
              realisedVol20Pct: latest.realisedVol20 != null ? Number((latest.realisedVol20 * 100).toFixed(2)) : null,
              amihudZ: latest.amihudZ,
            }
          : { symbol: s, error: 'Not in DB yet' };
      });
      return { compared: summaries };
    }

    case 'get_data_quality_status': {
      const audit = runDataValidationAudit();
      return {
        activeUniverseCount: getActiveUniverse().length,
        totalObservations: audit.totalObservations,
        earliestDate: audit.earliestDate,
        latestDate: audit.latestDate,
        deliveryCoveragePct: audit.deliveryCoveragePct,
        exactTurnoverCoveragePct: audit.exactTurnoverCoveragePct,
        issueCount: audit.issues.length,
        sampleIssues: audit.issues.slice(0, 8),
      };
    }

    case 'list_active_universe': {
      const u = getActiveUniverse();
      return {
        count: u.length,
        securities: u.map((s) => ({
          symbol: s.symbol,
          yahooSymbol: s.yahooSymbol,
          companyName: s.companyName,
          exchange: s.exchange ?? 'NSE',
          currency: s.currency ?? 'INR',
          sector: s.sector,
        })),
      };
    }

    default:
      return { error: `Unknown deterministic tool: ${name}` };
  }
}

// Extended async tool executor supporting Global + Indian live search, live intraday quotes, ingestion, URL scraping, news RSS, and manual row entry
export async function executeAgentToolAsync(
  name: string,
  args: Record<string, any>
): Promise<any> {
  switch (name) {
    case 'search_equities':
    case 'search_nse_equities': {
      const query = String(args?.query ?? '').trim();
      if (!query) return { error: 'query string is required' };
      const scope = args?.marketScope === 'india' || args?.marketScope === 'global' ? args.marketScope : 'all';
      const matches = await searchYahooEquitiesGlobalAndIndia(query, scope);
      return { query, scope, matches };
    }

    case 'ingest_equity_symbols':
    case 'ingest_nse_symbols': {
      const rawList = Array.isArray(args?.symbols)
        ? args.symbols
        : typeof args?.symbol === 'string'
        ? [args.symbol]
        : [];
      const range = args?.range === '5y' ? '5y' : args?.range === '1y' ? '1y' : '2y';
      const results: any[] = [];
      for (const item of rawList.slice(0, 8)) {
        const raw = String(item).trim().toUpperCase();
        if (!raw) continue;
        try {
          const added = await addAndIngestCustomSymbol({
            symbol: raw,
            yahooSymbol: args?.yahooSymbol,
            range,
            companyName: args?.companyName,
            sector: args?.sector,
            inclusionReason: 'AI Autonomous Acquisition',
          });
          recomputeSymbolAnalytics(added.meta.symbol);
          results.push({
            symbol: added.meta.symbol,
            yahooSymbol: added.meta.yahooSymbol,
            companyName: added.meta.companyName,
            exchange: added.meta.exchange,
            currency: added.meta.currency,
            sector: added.meta.sector,
            recordsInserted: added.recordsInserted,
            status: 'ingested_and_computed',
          });
        } catch (err: any) {
          results.push({ symbol: raw, status: 'failed', error: err?.message ?? String(err) });
        }
      }
      if (results.some((r) => r.status === 'ingested_and_computed')) {
        generateDeterministicAlerts();
      }
      return { results };
    }

    case 'get_live_intraday_quote': {
      const sym = String(args?.symbol ?? args?.yahooSymbol ?? '').trim().toUpperCase();
      if (!sym) return { error: 'symbol or yahooSymbol is required' };
      const interval = args?.interval === '1m' || args?.interval === '15m' ? args.interval : '5m';
      const live = await fetchLiveQuoteAndIntraday(sym, args?.yahooSymbol, interval);
      return {
        symbol: live.symbol,
        yahooSymbol: live.yahooSymbol,
        exchange: live.exchange,
        currency: live.currency,
        marketState: live.marketState,
        regularMarketPrice: live.regularMarketPrice,
        previousClose: live.previousClose,
        change: live.change,
        changePct: live.changePct,
        dayHigh: live.dayHigh,
        dayLow: live.dayLow,
        dayVolume: live.dayVolume,
        lastTradeTimeIso: live.lastTradeTimeIso,
        recentBarsCount: live.intradayBars.length,
        latestBars: live.intradayBars.slice(-5),
      };
    }

    case 'remove_nse_symbol': {
      const sym = String(args?.symbol ?? '').trim().toUpperCase();
      removeCustomSecurity(sym);
      return { removed: sym, status: 'ok' };
    }

    case 'fetch_equity_news_rss':
    case 'fetch_nse_news_rss': {
      const query = String(args?.query ?? args?.symbol ?? 'NIFTY 50').trim();
      const items = await fetchGoogleNewsRss(query);
      return { query, count: items.length, items };
    }

    case 'scrape_url_financial_data': {
      const url = String(args?.url ?? '').trim();
      if (!url) return { error: 'url parameter is required' };
      const scraped = await scrapePermittedWebUrl(url);
      if (scraped.csvDetected && args?.autoIngestCsv !== false) {
        try {
          const ingested = ingestNseBhavcopyCsv(scraped.excerptText, true);
          for (const s of ingested.symbolsAffected) recomputeSymbolAnalytics(s);
          generateDeterministicAlerts();
          return { ...scraped, autoIngested: ingested };
        } catch (csvErr: any) {
          return { ...scraped, csvAutoIngestError: csvErr?.message };
        }
      }
      return scraped;
    }

    case 'add_manual_observation_row': {
      const symbol = String(args?.symbol ?? '').trim().toUpperCase();
      const rows = Array.isArray(args?.rows) ? args.rows : [args];
      if (!symbol || rows.length === 0) return { error: 'symbol and row date/close required' };
      const res = upsertManualObservationRows({
        symbol,
        companyName: args?.companyName,
        sector: args?.sector,
        currency: args?.currency,
        exchange: args?.exchange,
        rows,
      });
      recomputeSymbolAnalytics(res.symbol);
      generateDeterministicAlerts();
      return { ...res, recomputed: true };
    }

    default:
      return executeDeterministicQuantTool(name, args);
  }
}

const GEMINI_TOOLS: any[] = [
  { type: 'google_search' },
  {
    type: 'function',
    name: 'list_active_universe',
    description: 'List all Indian (NSE/BSE) and Global (NASDAQ/NYSE) equities currently stored in the workstation database.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'search_equities',
    description: 'Search live Yahoo Finance directory across BOTH Global (NASDAQ/NYSE e.g. GOOGL, MSFT, AAPL, NVDA) and Indian (NSE .NS / BSE .BO e.g. TRENT, RELIANCE, HAL) equities.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Company name or ticker e.g. Microsoft, Google, MSFT, GOOGL, Trent, Zomato' },
        marketScope: { type: 'string', description: 'Optional filter: all, india, or global' },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'ingest_equity_symbols',
    description: 'Fetch 1y/2y/5y daily OHLCV for any Global (GOOGL, MSFT, AAPL) or Indian (TRENT, ZOMATO, HAL.NS) ticker, insert into SQLite, and compute Liquidity Score, GARCH(1,1), HMM regimes, and alerts.',
    parameters: {
      type: 'object',
      properties: {
        symbols: { type: 'array', items: { type: 'string' }, description: 'Array of tickers e.g. ["MSFT", "GOOGL", "TRENT"]' },
        yahooSymbol: { type: 'string', description: 'Optional exact Yahoo ticker (e.g. MSFT, GOOGL, TRENT.NS)' },
        range: { type: 'string', description: '1y, 2y, or 5y' },
        sector: { type: 'string' },
      },
      required: ['symbols'],
    },
  },
  {
    type: 'function',
    name: 'get_live_intraday_quote',
    description: 'Fetch real-time intraday market price, change %, day high/low, market state, and latest 5-minute bars for any Indian or Global ticker.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Ticker symbol e.g. MSFT, GOOGL, RELIANCE, TCS' },
        yahooSymbol: { type: 'string', description: 'Optional exact Yahoo ticker' },
        interval: { type: 'string', description: '1m, 5m, or 15m' },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'run_stochastic_calibration',
    description: 'Compute calibrated Ornstein-Uhlenbeck (kappa, theta, sigma, half-life), empirical vs GBM moments (Jarque-Bera, KS-stat, 1d VaR/CVaR), Merton Jump-Diffusion, and Heston Stochastic Volatility metrics for a stored equity.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        horizonDays: { type: 'integer' },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'compare_cross_stock',
    description: 'Compare latest price, currency, liquidity score, realised volatility, and Amihud Z-score across multiple stored equities.',
    parameters: {
      type: 'object',
      properties: {
        symbols: { type: 'array', items: { type: 'string' } },
      },
      required: ['symbols'],
    },
  },
  {
    type: 'function',
    name: 'fetch_equity_news_rss',
    description: 'Fetch live financial news headlines from Google News RSS for any Global or Indian equity.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Company name, ticker, or sector' } },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'scrape_url_financial_data',
    description: 'Fetch and extract clean text or CSV tabular data from a user-provided HTTP/HTTPS URL and optionally auto-ingest CSV into SQLite.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        autoIngestCsv: { type: 'boolean' },
      },
      required: ['url'],
    },
  },
  {
    type: 'function',
    name: 'add_manual_observation_row',
    description: 'Insert or update manual OHLCV/turnover/delivery observation rows directly into SQLite for a symbol.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        companyName: { type: 'string' },
        sector: { type: 'string' },
        currency: { type: 'string' },
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              date: { type: 'string', description: 'YYYY-MM-DD' },
              open: { type: 'number' },
              high: { type: 'number' },
              low: { type: 'number' },
              close: { type: 'number' },
              volume: { type: 'number' },
              turnover: { type: 'number' },
              deliveryPct: { type: 'number' },
            },
            required: ['date', 'close', 'volume'],
          },
        },
      },
      required: ['symbol', 'rows'],
    },
  },
  {
    type: 'function',
    name: 'get_stock_liquidity_summary',
    description: 'Get latest stored OHLCV, liquidity condition score (0-100), Amihud proxy, relative volume, and indicator contributions for a symbol.',
    parameters: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
  },
  {
    type: 'function',
    name: 'compare_session_windows',
    description: 'Compare the most recent N trading sessions with the previous N sessions for a symbol.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        windowDays: { type: 'integer', description: 'Number of sessions per window, default 20' },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'get_volatility_garch_diagnostics',
    description: 'Get GARCH(1,1) parameters, persistence, Student-t comparison, ARCH-LM test, and current HMM regime for a symbol.',
    parameters: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
  },
  {
    type: 'function',
    name: 'get_abnormal_observations',
    description: 'Get the latest abnormal trading sessions flagged by Isolation Forest or Amihud/Volume Z-scores.',
    parameters: {
      type: 'object',
      properties: { symbol: { type: 'string' }, limit: { type: 'integer' } },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'get_stress_predictions',
    description: 'Compare Short-Term (1-5 sessions) and Medium-Term (6-20 sessions) ML liquidity stress probabilities and feature contributions.',
    parameters: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
  },
  {
    type: 'function',
    name: 'get_model_evaluation_comparison',
    description: 'Get chronological out-of-sample test metrics (ROC-AUC, PR-AUC, Brier score, regime-wise performance) across Logistic, RF, GBDT, and Baselines.',
    parameters: {
      type: 'object',
      properties: { horizon: { type: 'string', description: 'short or medium' } },
    },
  },
  {
    type: 'function',
    name: 'get_stock_alerts',
    description: 'Retrieve deterministic rule-based alerts generated by the workstation.',
    parameters: { type: 'object', properties: { symbol: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'run_monte_carlo_summary',
    description: 'Run a Monte Carlo simulation (gbm, garch_dynamic, high_vol_stress, adverse_shock, jump_diffusion) with VaR/CVaR and empirical volatility-liquidity relationship.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        scenarioType: { type: 'string' },
        horizonDays: { type: 'integer' },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'get_data_quality_status',
    description: 'Check database coverage, date range, delivery data availability, and validation warnings.',
    parameters: { type: 'object', properties: {} },
  },
];

export async function runQuantAssistantQuery(params: {
  question: string;
  activeSymbol?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
}> {
  const ai = getAiClient();
  const settings = getSettings();
  const systemInstruction = `You are the Quantitative Research & Autonomous Market Acquisition Agent inside the Stochastic Liquidity Intelligence Terminal (SLIT), covering both Indian (NSE/BSE) and Global (NASDAQ/NYSE e.g. GOOGL, MSFT, AAPL, NVDA) equities.
Strict Rules:
1. You can discover and ingest ANY global or Indian company using search_equities + ingest_equity_symbols, fetch real-time intraday market quotes via get_live_intraday_quote, run stochastic/OU/Jump-Diffusion/Heston calibration via run_stochastic_calibration, pull live news via fetch_equity_news_rss, scrape permitted CSV/web URLs via scrape_url_financial_data, or search live context via google_search.
2. Always invoke deterministic backend tools BEFORE quoting any price, currency, liquidity score, GARCH parameter, VaR/CVaR, or evaluation metric. Never invent figures.
3. If asked about a company not yet in the database (e.g. Google, Microsoft, Trent, HAL), call search_equities and ingest_equity_symbols immediately, then inspect its computed metrics and live intraday quote.
4. Respect currency accurately (INR ₹ for NSE/BSE, USD $ for NASDAQ/NYSE). Present numbers cleanly with high precision and transparent data limitations (e.g. if NSE delivery % is absent because Yahoo feed lacks it).
5. Active terminal symbol: ${params.activeSymbol ?? 'RELIANCE'}. Current custom window settings: baseline=${settings.customBaselineDays ?? 20}d, lookback=${settings.customLookbackDays ?? 126}d.`;

  const toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }> = [];
  const ingestedSymbols = new Set<string>();

  const priorTurns: any[] = (params.history ?? [])
    .slice(-8)
    .filter((h) => h.text && h.text.trim().length > 0)
    .map((h) =>
      h.role === 'user'
        ? { type: 'user_input', content: [{ type: 'text', text: h.text }] }
        : { type: 'model_output', content: [{ type: 'text', text: h.text }] }
    );

  let historyPayload: any[] = [
    ...priorTurns,
    {
      type: 'user_input',
      content: [{ type: 'text', text: params.question }],
    },
  ];

  let interaction = await createInteractionWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    input: historyPayload.length === 1 ? params.question : historyPayload,
    system_instruction: systemInstruction,
    tools: GEMINI_TOOLS,
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  for (let round = 0; round < 6; round++) {
    const calls = (interaction.steps ?? []).filter(
      (s): s is Extract<typeof s, { type: 'function_call' }> => s.type === 'function_call'
    );
    if (calls.length === 0) break;

    const resultSteps = await Promise.all(
      calls.map(async (call) => {
        const args = (call.arguments ?? {}) as Record<string, any>;
        let output: any;
        try {
          output = await executeAgentToolAsync(call.name, args);
        } catch (toolErr: any) {
          output = { error: toolErr?.message ?? String(toolErr) };
        }
        if ((call.name === 'ingest_equity_symbols' || call.name === 'ingest_nse_symbols') && Array.isArray(output?.results)) {
          for (const r of output.results) {
            if (r.status === 'ingested_and_computed') ingestedSymbols.add(r.symbol);
          }
        }
        if (call.name === 'add_manual_observation_row' && output?.symbol) {
          ingestedSymbols.add(output.symbol);
        }
        toolsCalled.push({
          name: call.name,
          args,
          resultSummary: JSON.stringify(output).slice(0, 260),
        });
        return {
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(output),
        };
      })
    );

    historyPayload = [...historyPayload, ...(interaction.steps ?? []), ...resultSteps];
    interaction = await createInteractionWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      input: historyPayload,
      system_instruction: systemInstruction,
      tools: GEMINI_TOOLS,
      generation_config: { thinking_level: 'low' },
      store: false,
    });
  }

  return {
    answer: interaction.output_text ?? 'No textual synthesis returned by the model.',
    toolsCalled,
    ingestedSymbols: Array.from(ingestedSymbols),
  };
}

export async function runAutonomousAiDataScraper(params: {
  instruction: string;
  activeSymbol?: string;
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
}> {
  const prompt = `Autonomous Market Data & Research Acquisition Request:
"${params.instruction}"

Instructions:
- Identify every Indian (NSE/BSE) or Global (NASDAQ/NYSE, e.g. GOOGL, MSFT, NVDA, AAPL) equity, benchmark, or data URL requested.
- Use search_equities to confirm exact ticker symbols and then ingest_equity_symbols to pull real historical OHLCV into SQLite and compute Liquidity/GARCH/HMM analytics.
- Also call get_live_intraday_quote when current real-time market price/intraday telemetry is relevant.
- If a URL is given, call scrape_url_financial_data and extract/ingest any valid OHLCV/Bhavcopy CSV or tabular rows.
- If news or catalysts are requested, call fetch_equity_news_rss.
- Finish with a structured summary of ingested symbols, exchanges/currencies, observation counts, live spot price, and data caveats.`;

  return runQuantAssistantQuery({ question: prompt, activeSymbol: params.activeSymbol });
}
