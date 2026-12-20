export type ModuleId =
  | 'overview'
  | 'liquidity'
  | 'stock'
  | 'volatility'
  | 'stochastic'
  | 'forecast'
  | 'regimes'
  | 'montecarlo'
  | 'research'
  | 'evaluation'
  | 'crossstock'
  | 'watchlist'
  | 'alerts'
  | 'assistant'
  | 'datacentre'
  | 'integrations'
  | 'workflows'
  | 'workspace'
  | 'account'
  | 'admin'
  | 'settings';

export type LiquidityCategory =
  | 'Normal'
  | 'Stable but weakening'
  | 'Deteriorating'
  | 'Elevated illiquidity'
  | 'Severe stress';

export interface SecurityMeta {
  symbol: string;
  yahooSymbol: string;
  companyName: string;
  sector: string;
  exchange?: string;
  currency?: string;
  isBenchmark: boolean;
  inclusionReason: string;
}

export interface OHLCVRecord {
  symbol: string;
  date: string; // YYYY-MM-DD (IST)
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose: number;
  volume: number;
  turnover: number; // INR
  turnoverIsEstimated: boolean;
  numTrades: number | null;
  deliveryQty: number | null;
  deliveryPct: number | null;
  source: string;
}

export interface ScoreContribution {
  indicator: string;
  label: string;
  rawValue: number | null;
  zScore: number;
  weight: number;
  weightedImpact: number; // positive = stress/deterioration contribution
}

export interface DailyIndicatorRecord {
  symbol: string;
  date: string;
  close: number;
  volume: number;
  turnover: number;
  turnoverIsEstimated: boolean;
  deliveryQty: number | null;
  deliveryPct: number | null;
  simpleReturn: number | null;
  logReturn: number | null;
  benchmarkReturn: number | null;
  volumeChange1d: number | null;
  volMa20: number | null;
  relVolume20: number | null;
  abnormalVolumeZ: number | null;
  turnoverMa20: number | null;
  turnoverChange20: number | null;
  turnoverDeterioration: number | null;
  activityPersistence: number | null;
  amihud: number | null;
  amihudMa20: number | null;
  amihudChange: number | null;
  amihudZ: number | null;
  realisedVol5: number | null;
  realisedVol10: number | null;
  realisedVol20: number | null;
  realisedVol60: number | null;
  garchVol: number | null;
  volShockZ: number | null;
  deliveryPctMa20: number | null;
  liquidityScore: number; // 0 (healthy) to 100 (severe stress)
  liquidityPercentile: number; // 0-100 historical percentile
  liquidityCategory: LiquidityCategory;
  contributions: ScoreContribution[];
  anomalyScore: number; // Isolation Forest anomaly score [0, 1]
  isWarmup?: boolean; // True when trailing baseline/lookback windows are still warming up
}

export interface GarchModelResult {
  symbol: string;
  omega: number;
  alpha: number;
  beta: number;
  persistence: number;
  mu: number;
  unconditionalVolAnnual: number;
  logLikelihood: number;
  studentTNu: number;
  studentTLogLikelihood: number;
  archLmStat: number;
  archLmPValue: number;
  converged: boolean;
  nObs: number;
  dates: string[];
  returns: number[];
  condVolAnnual: number[];
  stdResiduals: number[];
  sqReturnAcf: number[];
}

export interface RegimeStateStat {
  stateIndex: number;
  label: string;
  count: number;
  sharePct: number;
  meanReturnAnnual: number;
  meanVolAnnual: number;
  meanAmihud: number;
  meanRelVol: number;
  meanLiquidityScore: number;
  avgDurationSessions: number;
}

export interface RegimeModelResult {
  symbol: string;
  dates: string[];
  states: number[];
  stateProbs: number[][]; // T x K
  transitionMatrix: number[][]; // K x K
  stateStats: RegimeStateStat[];
  durationsByState: number[][];
  insufficientHistory?: boolean;
}

export type ForecastHorizon = 'short' | 'medium'; // short: 1-5 sessions, medium: 6-20 sessions
export type ModelFamily =
  | 'logistic_regression'
  | 'regularised_logistic'
  | 'random_forest'
  | 'gbdt_xgboost'
  | 'baseline_frequency'
  | 'baseline_persistence';

export type FeatureSetName =
  | 'liquidity_only'
  | 'liquidity_garch'
  | 'liquidity_regime'
  | 'combined';

export interface FeatureImportanceItem {
  feature: string;
  label: string;
  importance: number;
  meanAbsContribution: number;
}

export interface PredictionRecord {
  horizon: ForecastHorizon;
  modelName: ModelFamily;
  featureSet: FeatureSetName;
  symbol: string;
  date: string;
  prob: number;
  actualLabel: number | null;
  threshold: number;
  predictedLabel: number;
  baseRate: number;
  split: 'train' | 'validation' | 'test' | 'live';
  contributions: Array<{
    feature: string;
    label: string;
    value: number;
    contribution: number; // positive increases stress probability
  }>;
  modelVersion: string;
}

export interface ClassificationMetrics {
  precision: number;
  recall: number;
  f1: number;
  prAuc: number;
  rocAuc: number;
  brierScore: number;
  falsePositiveRate: number;
  calibrationError: number;
  baseRate: number;
  nSamples: number;
  nPositives: number;
  accuracy?: number;
  logLoss?: number;
  mcc?: number;
}

export interface ModelEvaluationResult {
  horizon: ForecastHorizon;
  modelName: ModelFamily;
  featureSet: FeatureSetName;
  split: 'validation' | 'test';
  metrics: ClassificationMetrics;
  rocCurve: Array<{ fpr: number; tpr: number; threshold: number }>;
  prCurve: Array<{ recall: number; precision: number; threshold: number }>;
  calibrationCurve: Array<{ binCenter: number; meanPredicted: number; observedFreq: number; count: number }>;
  confusionMatrix: { tp: number; fp: number; tn: number; fn: number };
  probHistogram: Array<{ binStart: number; binEnd: number; countNeg: number; countPos: number }>;
  featureImportance: FeatureImportanceItem[];
  regimePerformance: Array<{ regimeLabel: string; nSamples: number; positiveRate: number; rocAuc: number; brier: number; recall: number; precision: number }>;
  periodPerformance: Array<{ period: string; nSamples: number; positiveRate: number; precision: number; recall: number; brier: number }>;
}

export interface AlertItem {
  id: string;
  symbol: string;
  createdAt: string;
  dataDate: string;
  alertType:
    | 'liquidity_deterioration'
    | 'abnormal_volume'
    | 'amihud_spike'
    | 'turnover_deterioration'
    | 'volatility_shock'
    | 'stress_prob_high'
    | 'data_quality';
  severity: 'info' | 'warning' | 'critical';
  metricName: string;
  metricValue: number;
  threshold: number;
  explanation: string;
  targetModule: ModuleId;
  acknowledged: boolean;
}

export interface Watchlist {
  id: string;
  name: string;
  description: string;
  symbols: string[];
  createdAt: string;
}

export interface DataValidationIssue {
  symbol: string;
  issueType: 'missing_dates' | 'duplicate_date' | 'ohlc_inconsistency' | 'zero_volume' | 'extreme_return' | 'missing_delivery';
  severity: 'info' | 'warning' | 'error';
  count: number;
  sampleDates: string[];
  detail: string;
}

export interface DataRunRecord {
  id: string;
  source: string;
  startedAt: string;
  completedAt: string;
  status: 'success' | 'partial' | 'failed';
  symbolsUpdated: number;
  recordsInserted: number;
  warnings: string[];
  errorMessage: string | null;
}

export interface WorkflowLogRecord {
  id: string;
  workflowName: string;
  triggerType: 'manual' | 'scheduled' | 'n8n_webhook' | 'mcp';
  startedAt: string;
  completedAt: string;
  status: 'completed' | 'failed';
  steps: Array<{
    role: string;
    action: string;
    status: 'done' | 'warning' | 'failed';
    durationMs: number;
    outputSummary: string;
  }>;
  summary: string;
}

export interface CustomLiquidityWeights {
  amihudZ: number;
  turnoverDeterioration: number;
  volShockZ: number;
  abnormalVolumeDiv: number;
  activityPersistence: number;
}

export interface TerminalSettings {
  shortStressAlertThreshold: number;
  mediumStressAlertThreshold: number;
  liquidityDeteriorationThreshold: number;
  amihudZThreshold: number;
  relVolAbnormalThreshold: number;
  activeModelFamily: ModelFamily;
  activeLayoutPreset: 'default' | 'market_monitor' | 'quant_research' | 'prediction_research';
  annualisationDays: number;
  customWeights?: CustomLiquidityWeights;
  customBaselineDays?: number;
  customLookbackDays?: number;
}
