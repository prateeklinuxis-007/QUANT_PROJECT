import { generateDeterministicAlerts, getSettings, seedDefaultWatchlists } from '../alerts/alertEngine.ts';
import { getActiveUniverse, ingestUniverseFromYahoo, runDataValidationAudit, getStoredObservations } from '../data/adapters.ts';
import { db } from '../database/db.ts';
import {
  computeLiquidityIndicatorsForSymbol,
  getAllLatestIndicators,
  getBenchmarkReturnsMap,
  persistIndicators,
} from '../liquidity/engine.ts';
import { trainAndEvaluatePredictionEngine } from '../prediction/mlEngine.ts';
import { computeAndStoreRegimes } from '../regimes/hmm.ts';
import { WorkflowLogRecord } from '../types.ts';
import { computeAndStoreGarch } from '../volatility/garch.ts';

export function recomputeSymbolAnalytics(symbol: string): void {
  const settings = getSettings();
  const benchMap = getBenchmarkReturnsMap();
  const obs = getStoredObservations(symbol);
  if (obs.length === 0) return;

  const opts = {
    weights: settings.customWeights,
    baselineDays: settings.customBaselineDays,
    lookbackDays: settings.customLookbackDays,
  };
  const pass1 = computeLiquidityIndicatorsForSymbol(symbol, obs, benchMap, undefined, opts);
  persistIndicators(symbol, pass1);
  const garch = computeAndStoreGarch(symbol);
  const garchMap = new Map<string, number>();
  garch.dates.forEach((d, i) => garchMap.set(d, garch.condVolAnnual[i]));
  const pass2 = computeLiquidityIndicatorsForSymbol(symbol, obs, benchMap, garchMap, opts);
  persistIndicators(symbol, pass2);
  if (symbol !== '^NSEI') {
    computeAndStoreRegimes(symbol);
  }
}

export async function runFullResearchPipeline(
  triggerType: WorkflowLogRecord['triggerType'] = 'manual',
  fetchMarketData = true
): Promise<WorkflowLogRecord> {
  const id = `wf_${Date.now()}`;
  const startedAt = new Date().toISOString();
  const steps: WorkflowLogRecord['steps'] = [];

  try {
    // Role 1: Data Acquisition Coordinator
    const t1 = Date.now();
    let ingestionSummary = 'Skipped remote fetch; used existing SQLite observations.';
    if (fetchMarketData) {
      const run = await ingestUniverseFromYahoo('2y');
      ingestionSummary = `Ingested ${run.recordsInserted} OHLCV sessions across ${run.symbolsUpdated} NSE securities (${run.status}).`;
    }
    steps.push({
      role: '1. Data Acquisition Coordinator',
      action: fetchMarketData ? 'Fetch NSE (.NS) & NIFTY50 (^NSEI) 2Y EOD History' : 'Verify Local Observation Store',
      status: 'done',
      durationMs: Date.now() - t1,
      outputSummary: ingestionSummary,
    });

    // Role 2: Data-Quality Analyst
    const t2 = Date.now();
    const audit = runDataValidationAudit();
    steps.push({
      role: '2. Data-Quality Analyst',
      action: 'Validate OHLC bounds, missing dates, zero-volume rows & delivery coverage',
      status: audit.issues.some((i) => i.severity === 'error') ? 'warning' : 'done',
      durationMs: Date.now() - t2,
      outputSummary: `Audited ${audit.totalObservations} rows (${audit.earliestDate} to ${audit.latestDate}). Delivery coverage: ${audit.deliveryCoveragePct}%. ${audit.issues.length} validation notices logged.`,
    });

    // Role 3: Quantitative & Stochastic Engine (GARCH + Liquidity + HMM)
    const t3 = Date.now();
    const equities = getActiveUniverse().filter((s) => !s.isBenchmark);

    for (const sec of equities) {
      recomputeSymbolAnalytics(sec.symbol);
    }

    // Also compute benchmark GARCH for Volatility Lab comparison
    recomputeSymbolAnalytics('^NSEI');

    steps.push({
      role: '3. Quantitative & Econometric Engine',
      action: 'Compute Daily Liquidity Indicators, GARCH(1,1) MLE & 3-State Gaussian HMM',
      status: 'done',
      durationMs: Date.now() - t3,
      outputSummary: `Computed liquidity scores, Amihud proxies, Isolation Forest anomalies, GARCH(1,1), and HMM regimes for ${equities.length} NSE equities.`,
    });

    // Role 4: ML Stress Predictor & Chronological Evaluator
    const t4 = Date.now();
    const mlSummary = trainAndEvaluatePredictionEngine();
    steps.push({
      role: '4. Model Evaluation & ML Engineer',
      action: 'Train 1-5d & 6-20d Stress Models with Chronological Purge/Embargo',
      status: 'done',
      durationMs: Date.now() - t4,
      outputSummary: `Trained 6 model families x 4 ablation feature sets across ${mlSummary.totalSamples} observations. Test window: ${mlSummary.testDates[0]} to ${mlSummary.testDates[1]}.`,
    });

    // Role 5: Report & Alert Generator
    const t5 = Date.now();
    seedDefaultWatchlists();
    const alerts = generateDeterministicAlerts();
    const latestAll = getAllLatestIndicators();
    const detCount = latestAll.filter((d) => d.liquidityScore >= 50).length;
    steps.push({
      role: '5. Report & Alert Generator',
      action: 'Evaluate deterministic rule thresholds & refresh research briefing',
      status: 'done',
      durationMs: Date.now() - t5,
      outputSummary: `Generated ${alerts.length} rule-based alerts. ${detCount}/${latestAll.length} securities currently scoring >=50 (Deteriorating or worse).`,
    });

    const record: WorkflowLogRecord = {
      id,
      workflowName: 'End-to-End NSE Liquidity & Stress Pipeline',
      triggerType,
      startedAt,
      completedAt: new Date().toISOString(),
      status: 'completed',
      steps,
      summary: `Pipeline completed successfully across ${equities.length} securities.`,
    };

    db.prepare(`
      INSERT INTO workflow_logs (id, workflow_name, trigger_type, started_at, completed_at, status, steps_json, summary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, record.workflowName, triggerType, startedAt, record.completedAt, 'completed', JSON.stringify(steps), record.summary);

    return record;
  } catch (err: any) {
    const record: WorkflowLogRecord = {
      id,
      workflowName: 'End-to-End NSE Liquidity & Stress Pipeline',
      triggerType,
      startedAt,
      completedAt: new Date().toISOString(),
      status: 'failed',
      steps,
      summary: `Pipeline failed: ${err?.message ?? String(err)}`,
    };
    db.prepare(`
      INSERT INTO workflow_logs (id, workflow_name, trigger_type, started_at, completed_at, status, steps_json, summary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, record.workflowName, triggerType, startedAt, record.completedAt, 'failed', JSON.stringify(steps), record.summary);
    return record;
  }
}

export function getN8nWorkflowBlueprint(appUrl: string) {
  return {
    name: 'SLIT Daily NSE Liquidity Intelligence & Stress Forecast Pipeline',
    nodes: [
      {
        id: 'cron_eod_ist',
        name: 'NSE EOD Schedule (16:15 IST Mon-Fri)',
        type: 'n8n-nodes-base.cron',
        parameters: { triggerTimes: { item: [{ hour: 16, minute: 15 }] } },
      },
      {
        id: 'http_run_pipeline',
        name: 'Trigger SLIT Full Pipeline',
        type: 'n8n-nodes-base.httpRequest',
        parameters: {
          method: 'POST',
          url: `${appUrl}/api/workflows/run`,
          sendBody: true,
          bodyParameters: { triggerType: 'n8n_webhook', fetchMarketData: true },
        },
      },
      {
        id: 'if_alerts_critical',
        name: 'Check Critical Alerts',
        type: 'n8n-nodes-base.if',
        parameters: { conditions: { number: [{ value1: '={{$json.criticalAlertsCount}}', operation: 'larger', value2: 0 }] } },
      },
    ],
    connections: {
      cron_eod_ist: { main: [[{ node: 'http_run_pipeline', type: 'main', index: 0 }]] },
      http_run_pipeline: { main: [[{ node: 'if_alerts_critical', type: 'main', index: 0 }]] },
    },
  };
}

export function getMcpToolManifest() {
  return {
    protocolVersion: '2025-03-26',
    serverInfo: {
      name: 'slit-nse-quant-mcp',
      version: '1.0.0',
    },
    tools: [
      {
        name: 'get_stock_liquidity_summary',
        description: 'Retrieve latest stored OHLCV, liquidity condition score, indicator contributions, and limitations for an NSE symbol.',
        inputSchema: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
      },
      {
        name: 'compare_session_windows',
        description: 'Compare the most recent N trading sessions against the prior N sessions for an NSE symbol.',
        inputSchema: { type: 'object', properties: { symbol: { type: 'string' }, windowDays: { type: 'integer' } }, required: ['symbol'] },
      },
      {
        name: 'get_volatility_garch_diagnostics',
        description: 'Return fitted GARCH(1,1) parameters (omega, alpha, beta, persistence), Student-t comparison, ARCH-LM test, and latest volatility.',
        inputSchema: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
      },
      {
        name: 'get_abnormal_observations',
        description: 'List the latest abnormal observations flagged by Isolation Forest anomaly score or extreme Amihud/Volume Z-scores.',
        inputSchema: { type: 'object', properties: { symbol: { type: 'string' }, limit: { type: 'integer' } }, required: ['symbol'] },
      },
      {
        name: 'get_stress_predictions',
        description: 'Retrieve latest Short-Term (1-5d) and Medium-Term (6-20d) liquidity stress probabilities and feature contributions.',
        inputSchema: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
      },
      {
        name: 'get_model_evaluation_comparison',
        description: 'Retrieve chronological out-of-sample test evaluation metrics across model families, feature ablations, and regimes.',
        inputSchema: { type: 'object', properties: { horizon: { type: 'string' } } },
      },
    ],
  };
}

export function getWorkflowLogs(): WorkflowLogRecord[] {
  const rows = db.prepare(`SELECT * FROM workflow_logs ORDER BY started_at DESC LIMIT 25`).all() as any[];
  return rows.map((r) => ({
    id: r.id,
    workflowName: r.workflow_name,
    triggerType: r.trigger_type,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    status: r.status,
    steps: JSON.parse(r.steps_json),
    summary: r.summary,
  }));
}

export function ensureSeededDataOnBoot(): Promise<void> {
  const count = (db.prepare(`SELECT COUNT(*) as c FROM indicators`).get() as { c: number }).c;
  const predCount = (db.prepare(`SELECT COUNT(*) as c FROM predictions`).get() as { c: number }).c;
  if (count > 0 && predCount > 0) {
    seedDefaultWatchlists();
    return Promise.resolve();
  }
  const obsCount = (db.prepare(`SELECT COUNT(*) as c FROM observations`).get() as { c: number }).c;
  return runFullResearchPipeline('scheduled', obsCount === 0).then(() => undefined);
}
