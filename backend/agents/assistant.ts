import { GoogleGenAI } from '@google/genai';
import { generateDeterministicAlerts, getSettings, getStoredAlerts } from '../alerts/alertEngine.ts';
import {
  addAndIngestCustomSymbol,
  fetchGoogleNewsRss,
  getActiveUniverse,
  ingestNseBhavcopyCsv,
  removeCustomSecurity,
  runDataValidationAudit,
  scrapePermittedWebUrl,
  searchYahooNseEquities,
  upsertManualObservationRows,
} from '../data/adapters.ts';
import { getStoredIndicators } from '../liquidity/engine.ts';
import { getAllEvaluations, getLatestPredictionsBySymbol, getPredictions } from '../prediction/mlEngine.ts';
import { getStoredRegimes } from '../regimes/hmm.ts';
import { runMonteCarloScenario } from '../stochastic/simulator.ts';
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

// Synchronous deterministic quantitative tool dispatcher (used by MCP & assistant)
export function executeDeterministicQuantTool(name: string, args: Record<string, any>): any {
  const sym = String(args?.symbol ?? 'RELIANCE').toUpperCase();

  switch (name) {
    case 'get_stock_liquidity_summary': {
      const inds = getStoredIndicators(sym);
      if (inds.length === 0) return { error: `No stored observations for ${sym}. Use ingest_nse_symbols to add it.` };
      const latest = inds[inds.length - 1];
      const prev = inds[inds.length - 2];
      return {
        symbol: sym,
        latestDate: latest.date,
        closePriceINR: latest.close,
        dailyReturnPct: latest.simpleReturn != null ? Number((latest.simpleReturn * 100).toFixed(2)) : null,
        volume: latest.volume,
        turnoverINR: Number(latest.turnover.toFixed(0)),
        turnoverIsEstimated: latest.turnoverIsEstimated,
        deliveryPct: latest.deliveryPct,
        liquidityScore: latest.liquidityScore,
        previousSessionScore: prev?.liquidityScore ?? null,
        liquidityCategory: latest.liquidityCategory,
        liquidityPercentile: latest.liquidityPercentile,
        amihudPer1Cr: latest.amihud != null ? Number(latest.amihud.toFixed(8)) : null,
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
            : 'Exact NSE Bhavcopy / researcher-supplied turnover and delivery data available.',
      };
    }

    case 'compare_session_windows': {
      const win = Math.max(5, Math.min(60, Number(args?.windowDays ?? 20)));
      const inds = getStoredIndicators(sym);
      if (inds.length < win * 2)
        return { error: `Insufficient observations (${inds.length}) to compare two ${win}-session windows.` };
      const recent = inds.slice(-win);
      const prior = inds.slice(-win * 2, -win);
      const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
      const numArr = (list: typeof inds, fn: (x: (typeof inds)[0]) => number | null) =>
        list.map(fn).filter((v): v is number => v != null);

      return {
        symbol: sym,
        windowSessions: win,
        recentPeriod: `${recent[0].date} to ${recent[recent.length - 1].date}`,
        priorPeriod: `${prior[0].date} to ${prior[prior.length - 1].date}`,
        recentAvg: {
          liquidityScore: Number((avg(recent.map((r) => r.liquidityScore)) ?? 0).toFixed(2)),
          amihud: Number((avg(numArr(recent, (r) => r.amihud)) ?? 0).toFixed(8)),
          relVolume20: Number((avg(numArr(recent, (r) => r.relVolume20)) ?? 0).toFixed(3)),
          turnoverINR: Number((avg(recent.map((r) => r.turnover)) ?? 0).toFixed(0)),
          realisedVol20Pct: Number(((avg(numArr(recent, (r) => r.realisedVol20)) ?? 0) * 100).toFixed(2)),
        },
        priorAvg: {
          liquidityScore: Number((avg(prior.map((r) => r.liquidityScore)) ?? 0).toFixed(2)),
          amihud: Number((avg(numArr(prior, (r) => r.amihud)) ?? 0).toFixed(8)),
          relVolume20: Number((avg(numArr(prior, (r) => r.relVolume20)) ?? 0).toFixed(3)),
          turnoverINR: Number((avg(prior.map((r) => r.turnover)) ?? 0).toFixed(0)),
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
        nPaths: 250,
        seed: 42,
      });
      return {
        symbol: sym,
        scenarioType,
        assumptions: mc.assumptions,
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
      return { count: u.length, securities: u.map((s) => ({ symbol: s.symbol, companyName: s.companyName, sector: s.sector })) };
    }

    default:
      return { error: `Unknown deterministic tool: ${name}` };
  }
}

// Extended async tool executor supporting live NSE search, ingestion, URL scraping, news RSS, and manual row entry
export async function executeAgentToolAsync(
  name: string,
  args: Record<string, any>
): Promise<any> {
  switch (name) {
    case 'search_nse_equities': {
      const query = String(args?.query ?? '').trim();
      if (!query) return { error: 'query string is required' };
      const matches = await searchYahooNseEquities(query);
      return { query, matches };
    }

    case 'ingest_nse_symbols': {
      const rawList = Array.isArray(args?.symbols)
        ? args.symbols
        : typeof args?.symbol === 'string'
        ? [args.symbol]
        : [];
      const range = args?.range === '5y' ? '5y' : args?.range === '1y' ? '1y' : '2y';
      const results: any[] = [];
      for (const item of rawList.slice(0, 8)) {
        const sym = String(item).trim().toUpperCase().replace(/\.NS$/i, '');
        if (!sym) continue;
        try {
          const added = await addAndIngestCustomSymbol({
            symbol: sym,
            range,
            companyName: args?.companyName,
            sector: args?.sector,
            inclusionReason: 'AI Autonomous Acquisition',
          });
          recomputeSymbolAnalytics(added.meta.symbol);
          results.push({
            symbol: added.meta.symbol,
            companyName: added.meta.companyName,
            sector: added.meta.sector,
            recordsInserted: added.recordsInserted,
            status: 'ingested_and_computed',
          });
        } catch (err: any) {
          results.push({ symbol: sym, status: 'failed', error: err?.message ?? String(err) });
        }
      }
      if (results.some((r) => r.status === 'ingested_and_computed')) {
        generateDeterministicAlerts();
      }
      return { results };
    }

    case 'remove_nse_symbol': {
      const sym = String(args?.symbol ?? '').trim().toUpperCase();
      removeCustomSecurity(sym);
      return { removed: sym, status: 'ok' };
    }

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
    description: 'List all NSE equities currently stored in the workstation database.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'search_nse_equities',
    description: 'Search live Yahoo Finance NSI/NSE directory by company name or partial ticker to find exact .NS NSE symbols.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Company name or ticker e.g. Trent, Zomato, Dixon, HAL' } },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'ingest_nse_symbols',
    description: 'Fetch 1y/2y/5y daily OHLCV for one or more NSE tickers, insert into SQLite, and compute Liquidity Score, GARCH(1,1), HMM regimes, and alerts.',
    parameters: {
      type: 'object',
      properties: {
        symbols: { type: 'array', items: { type: 'string' }, description: 'Array of NSE tickers e.g. ["TRENT", "ZOMATO"]' },
        range: { type: 'string', description: '1y, 2y, or 5y' },
        sector: { type: 'string' },
      },
      required: ['symbols'],
    },
  },
  {
    type: 'function',
    name: 'fetch_nse_news_rss',
    description: 'Fetch live financial news headlines from Google News India RSS for any NSE equity or sector.',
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
    description: 'Get latest observed OHLCV, liquidity condition score (0-100), Amihud proxy, relative volume, and indicator contributions for an NSE symbol.',
    parameters: { type: 'object', properties: { symbol: { type: 'string', description: 'NSE equity symbol e.g. RELIANCE, TCS, TRENT' } }, required: ['symbol'] },
  },
  {
    type: 'function',
    name: 'compare_session_windows',
    description: 'Compare the most recent N trading sessions with the previous N sessions for an NSE symbol.',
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
    description: 'Get GARCH(1,1) parameters, persistence, Student-t comparison, ARCH-LM test, and current HMM regime for an NSE symbol.',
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
    description: 'Run or summarize a Monte Carlo simulation (gbm, garch_dynamic, high_vol_stress, adverse_shock) and its empirical volatility-liquidity relationship.',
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
}): Promise<{
  answer: string;
  toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
  ingestedSymbols: string[];
}> {
  const ai = getAiClient();
  const settings = getSettings();
  const systemInstruction = `You are the Quantitative Research & Autonomous Data Acquisition Agent inside the Stochastic Liquidity Intelligence Terminal for Indian NSE equities.
Strict Rules:
1. You have full capability to discover ANY NSE company (not restricted to the initial 30 stocks) using search_nse_equities and ingest_nse_symbols, fetch live Google News RSS via fetch_nse_news_rss, scrape permitted CSV/web URLs via scrape_url_financial_data, insert manual observation rows via add_manual_observation_row, or inspect live context via google_search.
2. Always call the deterministic quantitative tools first before quoting ANY stored number, date, probability, GARCH parameter, or evaluation metric.
3. If the user asks about a company NOT currently in the database, call search_nse_equities and ingest_nse_symbols first, then inspect its computed metrics with get_stock_liquidity_summary / get_volatility_garch_diagnostics.
4. Never invent prices, volumes, delivery %, or model accuracy. Clearly separate observed data from model estimates and state data limitations honestly.
5. Active terminal symbol: ${params.activeSymbol ?? 'RELIANCE'}. Current custom window settings: baseline=${settings.customBaselineDays ?? 20}d, lookback=${settings.customLookbackDays ?? 126}d.`;

  const toolsCalled: Array<{ name: string; args: Record<string, any>; resultSummary: string }> = [];
  const ingestedSymbols = new Set<string>();

  let history: any[] = [
    {
      type: 'user_input',
      content: [{ type: 'text', text: params.question }],
    },
  ];

  let interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: params.question,
    system_instruction: systemInstruction,
    tools: GEMINI_TOOLS,
    store: false,
  });

  for (let round = 0; round < 5; round++) {
    const calls = (interaction.steps ?? []).filter(
      (s): s is Extract<typeof s, { type: 'function_call' }> => s.type === 'function_call'
    );
    if (calls.length === 0) break;

    const resultSteps = await Promise.all(
      calls.map(async (call) => {
        const args = (call.arguments ?? {}) as Record<string, any>;
        const output = await executeAgentToolAsync(call.name, args);
        if (call.name === 'ingest_nse_symbols' && Array.isArray(output?.results)) {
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

    history = [...history, ...(interaction.steps ?? []), ...resultSteps];
    interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: history,
      system_instruction: systemInstruction,
      tools: GEMINI_TOOLS,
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
  const prompt = `Autonomous Data Acquisition Request:
"${params.instruction}"

Instructions:
- Identify every NSE company, sector benchmark, or data URL requested.
- If company names or sectors are described in plain English, use search_nse_equities (or google_search to identify ticker names) and then ingest_nse_symbols to pull real NSE OHLCV history into SQLite and compute Liquidity/GARCH/HMM analytics.
- If a URL is given, call scrape_url_financial_data and extract/ingest any valid OHLCV/Bhavcopy CSV or tabular rows via add_manual_observation_row.
- If recent news or catalysts are requested, call fetch_nse_news_rss.
- Finish with a crisp summary of exact symbols ingested, date ranges, observation counts, and any source limitations.`;

  return runQuantAssistantQuery({ question: prompt, activeSymbol: params.activeSymbol });
}
