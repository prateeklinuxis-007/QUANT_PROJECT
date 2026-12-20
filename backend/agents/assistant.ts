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

const STOPWORDS = new Set([
  'FIND', 'ADD', 'INGEST', 'PULL', 'FETCH', 'GET', 'LOAD', 'COLLECT', 'SCRAPE', 'DATA', 'DAILY', 'USD', 'INR',
  'NSE', 'BSE', 'NYSE', 'NASDAQ', 'NEWS', 'HEADLINES', 'LIVE', 'QUOTE', 'QUOTES', 'PRICE', 'PRICES', 'LATEST',
  'SUMMARIZE', 'SUMMARY', 'COMPUTE', 'MODELS', 'MODEL', 'GARCH', 'HMM', 'LIQUIDITY', 'AND', 'FOR', 'THE', 'WITH',
  'FROM', 'INTO', 'ABOUT', 'COMPARE', 'AGAINST', 'TEST', 'RUN', 'WHAT', 'HOW', 'WHICH', 'SHOW', 'CHECK', 'ALL',
  'STOCK', 'STOCKS', 'EQUITY', 'EQUITIES', 'COMPANY', 'COMPANIES', 'MARKET', 'RECENT', 'YEAR', 'YEARS', 'TODAY',
  'MICROSOFT', 'ALPHABET', 'GOOGLE', 'APPLE', 'NVIDIA', 'AMAZON', 'META', 'TESLA', 'RELIANCE', 'INFOSYS', 'TRENT',
  'ZOMATO', 'DIXON', 'DEFENCE', 'PSU', 'INDIAN', 'GLOBAL', 'CSV', 'URL', 'HTTP', 'HTTPS', 'PLEASE', 'CAN', 'YOU',
  'OHLCV', 'RSS', 'VOLATILITY', 'REGIME', 'REGIMES', 'STRESS', 'SCORE', 'SCORES', 'FORECAST', 'ML', 'EVAL', 'DB',
  'SQLITE', 'DATABASE', 'UPDATE', 'REFRESH', 'SYNC', 'OUR', 'MY', 'THIS', 'THAT', 'NEXT', 'LAST', 'SESSION',
  'SESSIONS', 'DAYS', 'BEST', 'OUT', 'SAMPLE', 'SPLIT', 'CATALYSTS', 'RISK', 'BARS', 'EMPIRICAL', 'CALIBRATION',
  'JUMP', 'DIFFUSION', 'MERTON', 'HESTON', 'OU', 'AR', 'MIN', 'MAX', 'AVG', 'STD', 'VAR', 'CVAR', 'ROC', 'AUC',
]);

const COMPANY_NAME_ALIASES: Array<{ match: RegExp; ticker: string }> = [
  { match: /\bmicrosoft\b/i, ticker: 'MSFT' },
  { match: /\balphabet\b|\bgoogle\b/i, ticker: 'GOOGL' },
  { match: /\bapple\b/i, ticker: 'AAPL' },
  { match: /\bnvidia\b/i, ticker: 'NVDA' },
  { match: /\bamazon\b/i, ticker: 'AMZN' },
  { match: /\bmeta\b|\bfacebook\b/i, ticker: 'META' },
  { match: /\btesla\b/i, ticker: 'TSLA' },
  { match: /\breliance\b/i, ticker: 'RELIANCE' },
  { match: /\binfosys\b/i, ticker: 'INFY' },
  { match: /\btata consultancy\b|\btcs\b/i, ticker: 'TCS' },
  { match: /\bhdfc bank\b/i, ticker: 'HDFCBANK' },
  { match: /\bicici bank\b/i, ticker: 'ICICIBANK' },
  { match: /\btrent\b/i, ticker: 'TRENT' },
  { match: /\bzomato\b/i, ticker: 'ZOMATO' },
  { match: /\bdixon\b/i, ticker: 'DIXON' },
  { match: /\bhindustan aeronautics\b|\bhal\b/i, ticker: 'HAL' },
  { match: /\bbharat electronics\b|\bbel\b/i, ticker: 'BEL' },
];

function extractTargetsFromInstruction(text: string): {
  symbols: string[];
  urls: string[];
  range: '1y' | '2y' | '5y';
  wantsNews: boolean;
  wantsIngest: boolean;
  wantsQuote: boolean;
} {
  const urls = Array.from(new Set(text.match(/https?:\/\/[^\s"'<>]+/gi) ?? [])).slice(0, 3);
  const syms = new Set<string>();

  for (const a of COMPANY_NAME_ALIASES) {
    if (a.match.test(text)) syms.add(a.ticker);
  }

  // Capture explicit ticker-like uppercase tokens (2-12 chars) and parenthesized tickers e.g. (MSFT)
  for (const m of text.matchAll(/\(([A-Za-z0-9._-]{1,12})\)/g)) {
    const tok = m[1].toUpperCase().replace(/\.(NS|BO)$/i, '');
    if (tok && !STOPWORDS.has(tok) && !/^\d+[YMD]$/.test(tok)) syms.add(tok);
  }
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]{1,14}(?:\.(?:NS|BO))?)\b/g)) {
    const raw = m[1].toUpperCase();
    const clean = raw.replace(/\.(NS|BO)$/i, '');
    if (clean && !STOPWORDS.has(clean) && !/^\d+[YMD]$/.test(clean) && !['OK', 'AI', 'US', 'UK', 'EU', 'IN', 'PE', 'PB', 'EPS'].includes(clean)) {
      syms.add(raw);
    }
  }

  const range: '1y' | '2y' | '5y' = /\b5\s*y|\b5\s*year/i.test(text)
    ? '5y'
    : /\b1\s*y|\b1\s*year/i.test(text)
    ? '1y'
    : '2y';

  const wantsNews = /news|headline|rss|catalyst|article|press/i.test(text);
  const wantsIngest = /ingest|add|collect|scrape|fetch|load|pull|find|search|download|sync|store|db|database/i.test(text);
  const wantsQuote = /live|quote|intraday|spot|price|current|5m|bar/i.test(text);

  return { symbols: Array.from(syms).slice(0, 6), urls, range, wantsNews, wantsIngest, wantsQuote };
}

export async function runDeterministicWebCollector(params: {
  instruction: string;
  activeSymbol?: string;
  fallbackReason?: string;
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
  mode: 'live_deterministic';
  collectedData: {
    quotes: any[];
    news: any[];
    scrapedPages: any[];
    ingested: any[];
  };
}> {
  const { instruction, activeSymbol = 'RELIANCE', fallbackReason } = params;
  const parsed = extractTargetsFromInstruction(instruction);
  // Only fall back to activeSymbol when no URLs were requested and user isn't asking to ingest an unrecognized ticker
  const symbolsToProcess =
    parsed.symbols.length > 0
      ? parsed.symbols
      : parsed.urls.length > 0 || parsed.wantsIngest
      ? []
      : [activeSymbol.toUpperCase()];
  const toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }> = [];
  const ingestedSymbols: string[] = [];
  const collectedData: { quotes: any[]; news: any[]; scrapedPages: any[]; ingested: any[] } = {
    quotes: [],
    news: [],
    scrapedPages: [],
    ingested: [],
  };

  const lines: string[] = [];
  lines.push(
    fallbackReason
      ? `Mode: Live Deterministic Web Collector (AI quota/key unavailable: ${fallbackReason.slice(0, 90)})`
      : 'Mode: Live Deterministic Web Collector (Direct Live Yahoo + Google News RSS + Public Web/CSV Scraper)'
  );
  lines.push('');

  // 1. Scrape any URLs supplied by user
  for (const url of parsed.urls) {
    try {
      const out = await executeAgentToolAsync('scrape_url_financial_data', { url, autoIngestCsv: true });
      toolsCalled.push({ name: 'scrape_url_financial_data', args: { url }, resultSummary: JSON.stringify(out).slice(0, 220) });
      collectedData.scrapedPages.push(out);
      if (out.autoIngested?.symbolsAffected?.length) {
        for (const s of out.autoIngested.symbolsAffected) ingestedSymbols.push(s);
        lines.push(`• Web CSV Ingested from ${url}: ${out.autoIngested.recordsUpserted} rows (${out.autoIngested.symbolsAffected.join(', ')})`);
      } else {
        lines.push(`• Web Page Collected (${url}): ${out.contentType}, ${out.excerptText?.length ?? 0} chars extracted.`);
      }
    } catch (err: any) {
      lines.push(`• Web Scrape Failed (${url}): ${err?.message ?? String(err)}`);
    }
  }

  // 2. For each requested symbol: resolve via live Yahoo search, ingest OHLCV if missing/requested, pull live quote & news
  const universeSet = new Set(getActiveUniverse().map((u) => u.symbol));
  for (const rawSym of symbolsToProcess) {
    const cleanSym = rawSym.toUpperCase().replace(/\.(NS|BO)$/i, '');
    let yahooHint: string | undefined = rawSym.includes('.') ? rawSym : undefined;
    let foundMeta: any = null;

    if (!universeSet.has(cleanSym)) {
      try {
        const searchOut = await executeAgentToolAsync('search_equities', { query: rawSym, marketScope: 'all' });
        toolsCalled.push({ name: 'search_equities', args: { query: rawSym }, resultSummary: JSON.stringify(searchOut).slice(0, 220) });
        const matches: any[] = searchOut?.matches ?? [];
        foundMeta =
          matches.find((m) => m.symbol === cleanSym || m.yahooSymbol === rawSym) ??
          matches[0] ??
          null;
        if (foundMeta) yahooHint = foundMeta.yahooSymbol;
      } catch (err: any) {
        lines.push(`• Search failed for ${rawSym}: ${err?.message ?? String(err)}`);
      }
    }

    const shouldIngest = !universeSet.has(cleanSym) || parsed.wantsIngest;
    if (shouldIngest && parsed.symbols.length > 0) {
      try {
        const ing = await executeAgentToolAsync('ingest_equity_symbols', {
          symbols: [foundMeta?.symbol ?? cleanSym],
          yahooSymbol: yahooHint,
          companyName: foundMeta?.companyName,
          sector: foundMeta?.sector,
          range: parsed.range,
        });
        toolsCalled.push({
          name: 'ingest_equity_symbols',
          args: { symbols: [foundMeta?.symbol ?? cleanSym], range: parsed.range },
          resultSummary: JSON.stringify(ing).slice(0, 220),
        });
        const r = ing?.results?.[0];
        if (r?.status === 'ingested_and_computed') {
          ingestedSymbols.push(r.symbol);
          collectedData.ingested.push(r);
          universeSet.add(r.symbol);
          lines.push(
            `• Ingested ${r.symbol} (${r.yahooSymbol} · ${r.exchange ?? ''}/${r.currency ?? ''}): ${r.recordsInserted} daily sessions (${parsed.range}). Liquidity, GARCH(1,1) & HMM recomputed.`
          );
        } else if (r?.error) {
          lines.push(`• Ingest failed for ${rawSym}: ${r.error}`);
        }
      } catch (err: any) {
        lines.push(`• Ingest error for ${rawSym}: ${err?.message ?? String(err)}`);
      }
    }

    // Live quote
    try {
      const q = await executeAgentToolAsync('get_live_intraday_quote', {
        symbol: foundMeta?.symbol ?? cleanSym,
        yahooSymbol: yahooHint,
        interval: '5m',
      });
      toolsCalled.push({
        name: 'get_live_intraday_quote',
        args: { symbol: foundMeta?.symbol ?? cleanSym },
        resultSummary: JSON.stringify(q).slice(0, 220),
      });
      collectedData.quotes.push(q);
      const cSign = q.currency === 'USD' ? '$' : q.currency === 'INR' ? '₹' : `${q.currency} `;
      lines.push(
        `• Live Quote ${q.symbol} (${q.exchange}): ${cSign}${Number(q.regularMarketPrice).toFixed(2)} (${q.changePct >= 0 ? '+' : ''}${Number(q.changePct).toFixed(2)}%) · Day Vol: ${Number(q.dayVolume ?? 0).toLocaleString()} · State: ${q.marketState}`
      );
    } catch {
      // Skip silently if ticker doesn't resolve live quote
    }

    // News RSS
    if (parsed.wantsNews || parsed.urls.length === 0) {
      try {
        const newsOut = await executeAgentToolAsync('fetch_equity_news_rss', { query: `${foundMeta?.companyName ?? cleanSym} stock` });
        toolsCalled.push({ name: 'fetch_equity_news_rss', args: { query: cleanSym }, resultSummary: `items=${newsOut?.count ?? 0}` });
        const topNews = (newsOut?.items ?? []).slice(0, 3);
        for (const item of topNews) collectedData.news.push({ symbol: cleanSym, ...item });
        if (topNews.length > 0) {
          lines.push(`  Headlines (${cleanSym}):`);
          for (const n of topNews) {
            const cleanTitle = String(n.title ?? '')
              .replace(/&amp;/g, '&')
              .replace(/&#39;/g, "'")
              .replace(/&quot;/g, '"')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>');
            lines.push(`  - ${cleanTitle} (${n.source}${n.pubDate ? ` · ${String(n.pubDate).slice(0, 16)}` : ''})`);
          }
        }
      } catch {
        // News RSS optional
      }
    }
  }

  lines.push('');
  lines.push('Data Honesty Note: Yahoo Finance provides live/EOD OHLCV and intraday quotes; exact exchange turnover is estimated as Close × Volume and NSE delivery % is unavailable unless you upload Bhavcopy CSV.');

  return {
    answer: lines.join('\n'),
    toolsCalled,
    ingestedSymbols: Array.from(new Set(ingestedSymbols)),
    mode: 'live_deterministic',
    collectedData,
  };
}

async function runDeterministicAssistantFallback(params: {
  question: string;
  activeSymbol: string;
  fallbackReason: string;
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
  mode: 'live_deterministic';
}> {
  const { question, activeSymbol, fallbackReason } = params;
  const qLower = question.toLowerCase();
  const parsed = extractTargetsFromInstruction(question);
  const sym = (parsed.symbols[0] ?? activeSymbol).toUpperCase().replace(/\.(NS|BO)$/i, '');

  // If user is asking to add/ingest/scrape/find stocks or URLs, use the full live web collector
  if (parsed.urls.length > 0 || (parsed.wantsIngest && parsed.symbols.length > 0)) {
    const col = await runDeterministicWebCollector({ instruction: question, activeSymbol, fallbackReason });
    return { answer: col.answer, toolsCalled: col.toolsCalled, ingestedSymbols: col.ingestedSymbols, mode: 'live_deterministic' };
  }

  const toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }> = [];
  const sections: string[] = [
    `Mode: Live Deterministic Quant Engine (AI quota/key unavailable: ${fallbackReason.slice(0, 80)})`,
    '',
  ];

  // Check ML evaluation query
  if (/ml|model|auc|best|evaluat|brier|accuracy|f1|logistic|forest|xgboost|gbdt/i.test(qLower)) {
    const ev = executeDeterministicQuantTool('get_model_evaluation_comparison', { horizon: /medium|6.*20/i.test(qLower) ? 'medium' : 'short' });
    toolsCalled.push({ name: 'get_model_evaluation_comparison', args: { horizon: /medium|6.*20/i.test(qLower) ? 'medium' : 'short' }, resultSummary: `${ev.results?.length ?? 0} model runs` });
    const sorted = [...(ev.results ?? [])].filter((r: any) => r.featureSet === 'combined').sort((a: any, b: any) => b.rocAuc - a.rocAuc);
    sections.push(`Chronological Out-of-Sample Test Results (${/medium|6.*20/i.test(qLower) ? '6–20d' : '1–5d'} · Combined Features):`);
    for (const r of sorted) {
      sections.push(`• ${r.modelName}: ROC-AUC=${r.rocAuc}, PR-AUC=${r.prAuc}, Brier=${r.brierScore}, Precision=${(r.precision * 100).toFixed(1)}%, Recall=${(r.recall * 100).toFixed(1)}%`);
    }
    sections.push('Open Model Eval → Custom ML Lab to tune features, horizon, split, purge gap, and hyperparameters interactively.');
  }

  // Check cross-stock compare
  if (parsed.symbols.length >= 2 && /compar|vs|versus|against/i.test(qLower)) {
    const cmp = executeDeterministicQuantTool('compare_cross_stock', { symbols: parsed.symbols });
    toolsCalled.push({ name: 'compare_cross_stock', args: { symbols: parsed.symbols }, resultSummary: JSON.stringify(cmp).slice(0, 220) });
    sections.push('Cross-Stock Snapshot:');
    for (const item of cmp.compared ?? []) {
      if (item.error) sections.push(`• ${item.symbol}: ${item.error}`);
      else {
        const cSign = item.currency === 'USD' ? '$' : '₹';
        sections.push(`• ${item.symbol} (${item.exchange}): Close=${cSign}${item.close}, Liquidity Score=${item.liquidityScore}/100, 20d Vol=${item.realisedVol20Pct}%, Amihud Z=${item.amihudZ}`);
      }
    }
  }

  // Check stochastic calibration
  if (/ornstein|uhlenbeck|\bou\b|heston|jump|diffusion|merton|stochastic|jarque|var|cvar/i.test(qLower)) {
    const st = executeDeterministicQuantTool('run_stochastic_calibration', { symbol: sym });
    toolsCalled.push({ name: 'run_stochastic_calibration', args: { symbol: sym }, resultSummary: JSON.stringify(st).slice(0, 220) });
    if (st.error) {
      sections.push(`• Stochastic Calibration (${sym}): ${st.error}`);
    } else {
      sections.push(`Stochastic Calibration (${sym}):`);
      if (st.ouCalibrationLiquidity) {
        sections.push(`• OU (Liquidity Score): κ=${st.ouCalibrationLiquidity.kappa}, θ=${st.ouCalibrationLiquidity.theta}, σ=${st.ouCalibrationLiquidity.sigma}, half-life=${st.ouCalibrationLiquidity.halfLifeDays}d, R²=${st.ouCalibrationLiquidity.rSquared}`);
      }
      if (st.empiricalMoments) {
        sections.push(`• Empirical Moments: Annual Vol=${(st.empiricalMoments.sigmaAnnual * 100).toFixed(2)}%, Skew=${st.empiricalMoments.skewness}, Excess Kurtosis=${st.empiricalMoments.excessKurtosis}, JB=${st.empiricalMoments.jarqueBeraStat}, 1d VaR95=${st.empiricalMoments.oneDayVar95.empiricalPct}%`);
      }
      if (st.mertonJumpDiffusionMetrics) {
        sections.push(`• Merton Jump-Diffusion (60d): P5=${st.mertonJumpDiffusionMetrics.p5Price}, Median=${st.mertonJumpDiffusionMetrics.medianPrice}, P95=${st.mertonJumpDiffusionMetrics.p95Price}, CVaR95=${st.mertonJumpDiffusionMetrics.cvar95Pct}%`);
      }
    }
  }

  // Check 20-session window comparison
  if (/previous|window|last\s+\d+|compare.*session/i.test(qLower)) {
    const w = executeDeterministicQuantTool('compare_session_windows', { symbol: sym, windowDays: 20 });
    toolsCalled.push({ name: 'compare_session_windows', args: { symbol: sym, windowDays: 20 }, resultSummary: JSON.stringify(w).slice(0, 220) });
    if (!w.error) {
      sections.push(`20-Session Window Comparison (${sym}):`);
      sections.push(`• Recent (${w.recentPeriod}): Avg Liq Score=${w.recentAvg.liquidityScore}, Vol20=${w.recentAvg.realisedVol20Pct}%, RelVol=${w.recentAvg.relVolume20}`);
      sections.push(`• Prior (${w.priorPeriod}): Avg Liq Score=${w.priorAvg.liquidityScore}, Vol20=${w.priorAvg.realisedVol20Pct}%, RelVol=${w.priorAvg.relVolume20}`);
    }
  }

  // Default: Liquidity + Live Quote + GARCH + News if requested
  if (parsed.wantsQuote || toolsCalled.length === 0) {
    try {
      const q = await executeAgentToolAsync('get_live_intraday_quote', { symbol: sym, interval: '5m' });
      toolsCalled.push({ name: 'get_live_intraday_quote', args: { symbol: sym }, resultSummary: JSON.stringify(q).slice(0, 220) });
      const cSign = q.currency === 'USD' ? '$' : '₹';
      sections.push(`Live Quote (${q.symbol} · ${q.exchange}): ${cSign}${Number(q.regularMarketPrice).toFixed(2)} (${q.changePct >= 0 ? '+' : ''}${Number(q.changePct).toFixed(2)}%) · Day Vol: ${Number(q.dayVolume ?? 0).toLocaleString()} · State: ${q.marketState}`);
    } catch {
      // Ignore if symbol not resolvable
    }
  }

  if (toolsCalled.length === 0 || /liquidity|risk|score|amihud|garch|vol|regime|summary/i.test(qLower)) {
    const liq = executeDeterministicQuantTool('get_stock_liquidity_summary', { symbol: sym });
    toolsCalled.push({ name: 'get_stock_liquidity_summary', args: { symbol: sym }, resultSummary: JSON.stringify(liq).slice(0, 220) });
    if (!liq.error) {
      const cSign = liq.currency === 'USD' ? '$' : '₹';
      sections.push(`Liquidity Summary (${liq.symbol} as of ${liq.latestDate}): Close=${cSign}${liq.closePrice}, Score=${liq.liquidityScore}/100 (${liq.liquidityCategory}), RelVol20=${liq.relVolume20}, AmihudZ=${liq.amihudZ}, Vol20=${liq.realisedVol20AnnualPct}%, GARCH=${liq.garchVolAnnualPct}%.`);
      sections.push(`Caveat: ${liq.dataLimitations}`);
    } else {
      sections.push(liq.error);
    }
  }

  if (parsed.wantsNews) {
    const n = await executeAgentToolAsync('fetch_equity_news_rss', { query: `${sym} stock` });
    toolsCalled.push({ name: 'fetch_equity_news_rss', args: { query: sym }, resultSummary: `items=${n?.count ?? 0}` });
    sections.push(`Latest News (${sym}):`);
    for (const item of (n.items ?? []).slice(0, 5)) {
      sections.push(`• ${item.title} (${item.source})`);
    }
  }

  return {
    answer: sections.join('\n'),
    toolsCalled,
    ingestedSymbols: [],
    mode: 'live_deterministic',
  };
}

export async function runQuantAssistantQuery(params: {
  question: string;
  activeSymbol?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  skipFallback?: boolean;
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
  mode?: 'ai' | 'live_deterministic';
}> {
  let ai: GoogleGenAI;
  try {
    ai = getAiClient();
  } catch (err: any) {
    if (params.skipFallback) throw err;
    return runDeterministicAssistantFallback({
      question: params.question,
      activeSymbol: params.activeSymbol ?? 'RELIANCE',
      fallbackReason: err?.message ?? 'Missing API key',
    });
  }

  const settings = getSettings();
  const systemInstruction = `You are the Quantitative Research & Autonomous Market Acquisition Agent inside Syantex Markets, covering both Indian (NSE/BSE) and Global (NASDAQ/NYSE e.g. GOOGL, MSFT, AAPL, NVDA) equities.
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

  try {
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
      mode: 'ai',
    };
  } catch (err: any) {
    if (params.skipFallback) throw err;
    return runDeterministicAssistantFallback({
      question: params.question,
      activeSymbol: params.activeSymbol ?? 'RELIANCE',
      fallbackReason: err?.message ?? 'AI service error',
    });
  }
}

export async function runAutonomousAiDataScraper(params: {
  instruction: string;
  activeSymbol?: string;
  directMode?: boolean;
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
  mode?: 'ai' | 'live_deterministic';
  collectedData?: any;
}> {
  if (params.directMode) {
    return runDeterministicWebCollector({
      instruction: params.instruction,
      activeSymbol: params.activeSymbol,
    });
  }

  const prompt = `Autonomous Market Data & Research Acquisition Request:
"${params.instruction}"

Instructions:
- Identify every Indian (NSE/BSE) or Global (NASDAQ/NYSE, e.g. GOOGL, MSFT, NVDA, AAPL) equity, benchmark, or data URL requested.
- Use search_equities to confirm exact ticker symbols and then ingest_equity_symbols to pull real historical OHLCV into the database and compute Liquidity/GARCH/HMM analytics.
- Also call get_live_intraday_quote when current real-time market price/intraday telemetry is relevant.
- If a URL is given, call scrape_url_financial_data and extract/ingest any valid OHLCV/Bhavcopy CSV or tabular rows.
- If news or catalysts are requested, call fetch_equity_news_rss.
- Finish with a structured summary of ingested symbols, exchanges/currencies, observation counts, live spot price, and data caveats.`;

  try {
    return await runQuantAssistantQuery({
      question: prompt,
      activeSymbol: params.activeSymbol,
      skipFallback: true,
    });
  } catch (err: any) {
    return runDeterministicWebCollector({
      instruction: params.instruction,
      activeSymbol: params.activeSymbol,
      fallbackReason: err?.message ?? 'AI quota unavailable; executed direct live collector',
    });
  }
}
