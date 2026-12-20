import { db } from '../database/db.ts';
import { getActiveUniverse, getStoredObservations } from '../data/adapters.ts';
import {
  CustomLiquidityWeights,
  DailyIndicatorRecord,
  LiquidityCategory,
  OHLCVRecord,
  ScoreContribution,
} from '../types.ts';

export const LIQUIDITY_METHODOLOGY = {
  version: 'SLIT-LIQ-v1.0',
  description:
    'Transparent composite liquidity-condition score (0 = normal/deepest historical condition, 100 = severe liquidity stress). Uses strictly trailing 126-session (or expanding >=20-session) z-scores so no future data leaks into historical scores.',
  weights: [
    { key: 'amihudZ', label: 'Amihud Price-Impact Z-Score', weight: 0.30, rationale: 'Measures absolute return per 1e7 currency units traded (₹1 Cr for INR, $10M for USD); standardized within each stock via trailing z-score.' },
    { key: 'turnoverDetZ', label: 'Turnover Deterioration Z-Score', weight: 0.25, rationale: 'Captures shrinking traded value relative to trailing 20-session baseline.' },
    { key: 'volShockZ', label: 'Realised Volatility Shock Z-Score', weight: 0.20, rationale: 'Elevated short-window volatility widens effective spreads and increases inventory risk.' },
    { key: 'abnormalVolDivZ', label: 'Abnormal Volume Divergence |Z|', weight: 0.15, rationale: 'Both sudden volume droughts and extreme panic spikes signal abnormal market conditions.' },
    { key: 'persistenceInstability', label: 'Activity Instability Penalty', weight: 0.10, rationale: 'Captures erratic session-to-session turnover contraction streaks.' },
  ],
  thresholds: [
    { category: 'Normal', range: '0 – 34.9', meaning: 'Liquidity indicators within normal historical dispersion.' },
    { category: 'Stable but weakening', range: '35.0 – 49.9', meaning: 'Early signs of turnover softening or mild price-impact expansion.' },
    { category: 'Deteriorating', range: '50.0 – 64.9', meaning: 'Multiple indicators shifting adversely relative to trailing baseline.' },
    { category: 'Elevated illiquidity', range: '65.0 – 79.9', meaning: 'Pronounced illiquidity proxy elevation or simultaneous volatility shock.' },
    { category: 'Severe stress', range: '80.0 – 100.0', meaning: 'Tail liquidity dislocation across price impact, turnover, and volatility.' },
  ],
  caveats: [
    'Daily OHLCV data does not reveal limit order-book depth, bid-ask quotes, or intraday queue position.',
    'Amihud illiquidity is a coarse daily price-impact proxy scaled per 1e7 currency units (₹1 Cr for INR, $10M for USD); compare Z-scores across currencies instead of raw Amihud.',
    'When NSE Bhavcopy CSV is not uploaded, turnover is estimated as Close * Volume and delivery percentage is marked unavailable.',
    'Initial warmup rows (until trailing baseline/lookback fills) are flagged with isWarmup and excluded from anomaly-forest calibration and ML training.',
    'Falling volume alone is not treated as poor liquidity unless accompanied by turnover deterioration or elevated price impact.',
  ],
};

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function std(arr: number[], m?: number): number {
  if (arr.length < 2) return 0;
  const mu = m ?? mean(arr);
  const variance = arr.reduce((s, v) => s + (v - mu) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(Math.max(variance, 0));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function sigmoidScore(zWeighted: number): number {
  // Maps zWeighted=0 -> ~30, zWeighted=1.5 -> ~62, zWeighted=2.5 -> ~80, zWeighted=3.5 -> ~92
  const s = 100 / (1 + Math.exp(-(zWeighted - 0.85) * 1.15));
  return clamp(Number(s.toFixed(2)), 0, 100);
}

export function classifyLiquidityScore(score: number): LiquidityCategory {
  if (score >= 80) return 'Severe stress';
  if (score >= 65) return 'Elevated illiquidity';
  if (score >= 50) return 'Deteriorating';
  if (score >= 35) return 'Stable but weakening';
  return 'Normal';
}

// Simple deterministic Isolation Forest over 5D standardized daily feature vectors
function computeIsolationForestScores(vectors: number[][], numTrees = 40, sampleSize = 128): number[] {
  const n = vectors.length;
  if (n < 15) return vectors.map(() => 0.5);

  const dims = vectors[0].length;
  const subSize = Math.min(sampleSize, n);
  const maxDepth = Math.ceil(Math.log2(subSize));
  const cFactor = (m: number) => {
    if (m <= 1) return 0;
    if (m === 2) return 1;
    const H = Math.log(m - 1) + 0.5772156649;
    return 2 * H - (2 * (m - 1)) / m;
  };
  const cN = cFactor(subSize);

  // Deterministic PRNG (Mulberry32)
  let seed = 133742;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  interface ITreeNode {
    feature?: number;
    split?: number;
    left?: ITreeNode;
    right?: ITreeNode;
    size?: number;
  }

  const buildTree = (pts: number[][], depth: number): ITreeNode => {
    if (depth >= maxDepth || pts.length <= 1) {
      return { size: pts.length };
    }
    const f = Math.floor(rand() * dims);
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of pts) {
      if (p[f] < minV) minV = p[f];
      if (p[f] > maxV) maxV = p[f];
    }
    if (maxV - minV < 1e-12) return { size: pts.length };
    const split = minV + rand() * (maxV - minV);
    const leftPts: number[][] = [];
    const rightPts: number[][] = [];
    for (const p of pts) {
      if (p[f] < split) leftPts.push(p);
      else rightPts.push(p);
    }
    return {
      feature: f,
      split,
      left: buildTree(leftPts, depth + 1),
      right: buildTree(rightPts, depth + 1),
    };
  };

  const pathLength = (pt: number[], node: ITreeNode, depth: number): number => {
    if (node.size !== undefined) {
      return depth + cFactor(node.size);
    }
    if (pt[node.feature!] < node.split!) {
      return pathLength(pt, node.left!, depth + 1);
    }
    return pathLength(pt, node.right!, depth + 1);
  };

  const forest: ITreeNode[] = [];
  for (let t = 0; t < numTrees; t++) {
    const sample: number[][] = [];
    for (let s = 0; s < subSize; s++) {
      sample.push(vectors[Math.floor(rand() * n)]);
    }
    forest.push(buildTree(sample, 0));
  }

  return vectors.map((pt) => {
    let avgDepth = 0;
    for (let t = 0; t < numTrees; t++) {
      avgDepth += pathLength(pt, forest[t], 0);
    }
    avgDepth /= numTrees;
    const score = Math.pow(2, -avgDepth / Math.max(cN, 1));
    return Number(clamp(score, 0, 1).toFixed(4));
  });
}

export interface LiquidityComputeOptions {
  weights?: Partial<CustomLiquidityWeights>;
  baselineDays?: number; // default 20
  lookbackDays?: number; // default 126
}

export function computeLiquidityIndicatorsForSymbol(
  symbol: string,
  obs: OHLCVRecord[],
  benchmarkReturnsByDate: Map<string, number>,
  garchVolByDate?: Map<string, number>,
  options?: LiquidityComputeOptions
): DailyIndicatorRecord[] {
  const n = obs.length;
  if (n === 0) return [];
  const baseWin = Math.max(5, Math.min(60, options?.baselineDays ?? 20));
  const lookWin = Math.max(30, Math.min(252, options?.lookbackDays ?? 126));
  const rawW = {
    amihudZ: options?.weights?.amihudZ ?? 0.30,
    turnoverDeterioration: options?.weights?.turnoverDeterioration ?? 0.25,
    volShockZ: options?.weights?.volShockZ ?? 0.20,
    abnormalVolumeDiv: options?.weights?.abnormalVolumeDiv ?? 0.15,
    activityPersistence: options?.weights?.activityPersistence ?? 0.10,
  };
  const wSum = Math.max(
    rawW.amihudZ + rawW.turnoverDeterioration + rawW.volShockZ + rawW.abnormalVolumeDiv + rawW.activityPersistence,
    1e-6
  );
  const wNorm: CustomLiquidityWeights = {
    amihudZ: Number((rawW.amihudZ / wSum).toFixed(4)),
    turnoverDeterioration: Number((rawW.turnoverDeterioration / wSum).toFixed(4)),
    volShockZ: Number((rawW.volShockZ / wSum).toFixed(4)),
    abnormalVolumeDiv: Number((rawW.abnormalVolumeDiv / wSum).toFixed(4)),
    activityPersistence: Number((rawW.activityPersistence / wSum).toFixed(4)),
  };

  const simpleReturns: Array<number | null> = new Array(n).fill(null);
  const logReturns: Array<number | null> = new Array(n).fill(null);
  const volChanges: Array<number | null> = new Array(n).fill(null);
  const amihuds: Array<number | null> = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    if (i > 0 && obs[i - 1].close > 0) {
      simpleReturns[i] = (obs[i].close - obs[i - 1].close) / obs[i - 1].close;
      logReturns[i] = Math.log(obs[i].close / obs[i - 1].close);
      if (obs[i - 1].volume > 0 && obs[i].volume > 0) {
        volChanges[i] = (obs[i].volume - obs[i - 1].volume) / obs[i - 1].volume;
      }
    }
    // Amihud Illiquidity scaled per 1e7 currency units (₹1 Cr for INR, $10M for USD)
    if (simpleReturns[i] != null && obs[i].turnover > 0) {
      amihuds[i] = (Math.abs(simpleReturns[i]!) / obs[i].turnover) * 1e7;
    }
  }

  const volMa20: Array<number | null> = new Array(n).fill(null);
  const relVol20: Array<number | null> = new Array(n).fill(null);
  const abnormalVolZ: Array<number | null> = new Array(n).fill(null);
  const turnoverMa20: Array<number | null> = new Array(n).fill(null);
  const turnoverChange20: Array<number | null> = new Array(n).fill(null);
  const turnoverDet: Array<number | null> = new Array(n).fill(null);
  const amihudMa20: Array<number | null> = new Array(n).fill(null);
  const amihudChange: Array<number | null> = new Array(n).fill(null);
  const amihudZ: Array<number | null> = new Array(n).fill(null);
  const rv5: Array<number | null> = new Array(n).fill(null);
  const rv10: Array<number | null> = new Array(n).fill(null);
  const rv20: Array<number | null> = new Array(n).fill(null);
  const rv60: Array<number | null> = new Array(n).fill(null);
  const volShockZ: Array<number | null> = new Array(n).fill(null);
  const delivMa20: Array<number | null> = new Array(n).fill(null);
  const persistenceArr: Array<number | null> = new Array(n).fill(null);

  const rollingRv = (idx: number, win: number): number | null => {
    if (idx < win) return null;
    const slice: number[] = [];
    for (let k = idx - win + 1; k <= idx; k++) {
      if (logReturns[k] != null) slice.push(logReturns[k]!);
    }
    if (slice.length < Math.max(3, Math.floor(win * 0.7))) return null;
    return std(slice) * Math.sqrt(252);
  };

  for (let i = 0; i < n; i++) {
    rv5[i] = rollingRv(i, 5);
    rv10[i] = rollingRv(i, 10);
    rv20[i] = rollingRv(i, 20);
    rv60[i] = rollingRv(i, 60);

    // Strictly trailing baseline [i-baseWin .. i-1] for volume & turnover comparisons
    if (i >= baseWin) {
      const prevVols = obs.slice(i - baseWin, i).map((o) => o.volume).filter((v) => v > 0);
      if (prevVols.length >= Math.max(4, Math.floor(baseWin * 0.5))) {
        const mVol = mean(prevVols);
        const sVol = std(prevVols, mVol);
        volMa20[i] = mVol;
        if (mVol > 0) relVol20[i] = obs[i].volume / mVol;
        if (sVol > 0) abnormalVolZ[i] = (obs[i].volume - mVol) / sVol;
      }

      const prevTurns = obs.slice(i - baseWin, i).map((o) => o.turnover).filter((t) => t > 0);
      if (prevTurns.length >= Math.max(4, Math.floor(baseWin * 0.5))) {
        const mTurn = mean(prevTurns);
        turnoverMa20[i] = mTurn;
        if (mTurn > 0) {
          const chg = (obs[i].turnover - mTurn) / mTurn;
          turnoverChange20[i] = chg;
          // Positive deterioration when current turnover drops below baseline
          turnoverDet[i] = Math.max(0, -chg);
        }
      }

      // Activity persistence: fraction of last 5 days with turnover below baseline average
      let belowCount = 0;
      for (let k = Math.max(baseWin, i - 4); k <= i; k++) {
        if ((turnoverChange20[k] ?? 0) < -0.1) belowCount++;
      }
      persistenceArr[i] = belowCount / 5;
    }

    if (i >= baseWin) {
      const amiSlice = amihuds.slice(i - baseWin + 1, i + 1).filter((v): v is number => v != null);
      if (amiSlice.length >= Math.max(4, Math.floor(baseWin * 0.5))) {
        amihudMa20[i] = mean(amiSlice);
      }
      if (i > baseWin && amihudMa20[i] != null && amihudMa20[i - 1] != null && amihudMa20[i - 1]! > 0) {
        amihudChange[i] = (amihudMa20[i]! - amihudMa20[i - 1]!) / amihudMa20[i - 1]!;
      }

      const delivSlice = obs.slice(i - baseWin + 1, i + 1).map((o) => o.deliveryPct).filter((v): v is number => v != null);
      if (delivSlice.length >= 4) {
        delivMa20[i] = mean(delivSlice);
      }
    }

    // Trailing lookback z-scores for Amihud and Volatility Shock (no future look-ahead!)
    const lookbackStart = Math.max(1, i - lookWin);
    if (i >= Math.max(15, baseWin + 5)) {
      const histAmi = amihuds.slice(lookbackStart, i).filter((v): v is number => v != null);
      if (histAmi.length >= 10 && amihuds[i] != null) {
        const mA = mean(histAmi);
        const sA = std(histAmi, mA);
        if (sA > 1e-12) {
          amihudZ[i] = clamp((amihuds[i]! - mA) / sA, -4, 6);
        }
      }

      const histRv = rv20.slice(lookbackStart, i).filter((v): v is number => v != null);
      if (histRv.length >= 10 && rv5[i] != null) {
        const mV = mean(histRv);
        const sV = std(histRv, mV);
        if (sV > 1e-12) {
          volShockZ[i] = clamp((rv5[i]! - mV) / sV, -4, 6);
        }
      }
    }
  }

  // Compute composite Liquidity Condition Score & Contributions
  const warmupCutoff = Math.max(15, baseWin + 5);
  const scores: number[] = new Array(n).fill(0);
  const isWarmupArr: boolean[] = new Array(n).fill(false);
  const contribsAll: ScoreContribution[][] = new Array(n).fill([]);
  const activeIsoIndices: number[] = [];
  const activeIsoVectors: number[][] = [];

  for (let i = 0; i < n; i++) {
    const zAmi = amihudZ[i] ?? 0;
    const zTurnDet = turnoverDet[i] != null ? clamp((turnoverDet[i]! - 0.1) / 0.25, -1, 4) : 0;
    const zVol = volShockZ[i] ?? 0;
    const zAbVol = abnormalVolZ[i] != null ? clamp(Math.abs(abnormalVolZ[i]!) - 0.8, -0.8, 4) : 0;
    const zPers = persistenceArr[i] != null ? clamp((persistenceArr[i]! - 0.25) * 3.0, -0.75, 2.5) : 0;

    const contributions: ScoreContribution[] = [
      {
        indicator: 'amihudZ',
        label: 'Amihud Price-Impact Z',
        rawValue: amihuds[i],
        zScore: Number(zAmi.toFixed(3)),
        weight: wNorm.amihudZ,
        weightedImpact: Number((wNorm.amihudZ * zAmi).toFixed(3)),
      },
      {
        indicator: 'turnoverDeterioration',
        label: 'Turnover Deterioration',
        rawValue: turnoverDet[i],
        zScore: Number(zTurnDet.toFixed(3)),
        weight: wNorm.turnoverDeterioration,
        weightedImpact: Number((wNorm.turnoverDeterioration * zTurnDet).toFixed(3)),
      },
      {
        indicator: 'volShockZ',
        label: 'Volatility Shock Z',
        rawValue: rv5[i],
        zScore: Number(zVol.toFixed(3)),
        weight: wNorm.volShockZ,
        weightedImpact: Number((wNorm.volShockZ * zVol).toFixed(3)),
      },
      {
        indicator: 'abnormalVolumeDiv',
        label: 'Abnormal Volume Divergence',
        rawValue: relVol20[i],
        zScore: Number(zAbVol.toFixed(3)),
        weight: wNorm.abnormalVolumeDiv,
        weightedImpact: Number((wNorm.abnormalVolumeDiv * zAbVol).toFixed(3)),
      },
      {
        indicator: 'activityPersistence',
        label: 'Contraction Persistence',
        rawValue: persistenceArr[i],
        zScore: Number(zPers.toFixed(3)),
        weight: wNorm.activityPersistence,
        weightedImpact: Number((wNorm.activityPersistence * zPers).toFixed(3)),
      },
    ];

    const totalWeighted = contributions.reduce((s, c) => s + c.weightedImpact, 0);
    const warmup = i < warmupCutoff;
    isWarmupArr[i] = warmup;
    // Neutral midpoint only during warmup; flagged via isWarmup so downstream stats exclude it
    scores[i] = warmup ? 0 : sigmoidScore(totalWeighted);
    contribsAll[i] = contributions;

    if (!warmup) {
      activeIsoIndices.push(i);
      activeIsoVectors.push([
        zAmi,
        turnoverChange20[i] ?? 0,
        abnormalVolZ[i] ?? 0,
        zVol,
        Math.abs(simpleReturns[i] ?? 0) * 100,
      ]);
    }
  }

  const anomalyScores = new Array<number>(n).fill(0);
  const activeAnom = computeIsolationForestScores(activeIsoVectors);
  for (let k = 0; k < activeIsoIndices.length; k++) {
    anomalyScores[activeIsoIndices[k]] = activeAnom[k];
  }

  const records: DailyIndicatorRecord[] = [];
  for (let i = 0; i < n; i++) {
    // Trailing historical percentile computed strictly over post-warmup sessions (no look-ahead)
    let pct = 0;
    if (!isWarmupArr[i]) {
      const start = Math.max(warmupCutoff, i - 252);
      const pastScores = scores.slice(start, i + 1);
      const belowOrEq = pastScores.filter((s) => s <= scores[i]).length;
      pct = pastScores.length > 0 ? Number(((belowOrEq / pastScores.length) * 100).toFixed(1)) : 0;
    }

    records.push({
      symbol,
      date: obs[i].date,
      close: obs[i].close,
      volume: obs[i].volume,
      turnover: obs[i].turnover,
      turnoverIsEstimated: obs[i].turnoverIsEstimated,
      deliveryQty: obs[i].deliveryQty,
      deliveryPct: obs[i].deliveryPct,
      simpleReturn: simpleReturns[i],
      logReturn: logReturns[i],
      benchmarkReturn: benchmarkReturnsByDate.get(obs[i].date) ?? null,
      volumeChange1d: volChanges[i],
      volMa20: volMa20[i],
      relVolume20: relVol20[i],
      abnormalVolumeZ: abnormalVolZ[i],
      turnoverMa20: turnoverMa20[i],
      turnoverChange20: turnoverChange20[i],
      turnoverDeterioration: turnoverDet[i],
      activityPersistence: persistenceArr[i],
      amihud: amihuds[i],
      amihudMa20: amihudMa20[i],
      amihudChange: amihudChange[i],
      amihudZ: amihudZ[i],
      realisedVol5: rv5[i],
      realisedVol10: rv10[i],
      realisedVol20: rv20[i],
      realisedVol60: rv60[i],
      garchVol: garchVolByDate?.get(obs[i].date) ?? null,
      volShockZ: volShockZ[i],
      deliveryPctMa20: delivMa20[i],
      liquidityScore: scores[i],
      liquidityPercentile: pct,
      liquidityCategory: classifyLiquidityScore(scores[i]),
      contributions: contribsAll[i],
      anomalyScore: anomalyScores[i],
      isWarmup: isWarmupArr[i],
    });
  }

  return records;
}

export function persistIndicators(symbol: string, records: DailyIndicatorRecord[]): void {
  const del = db.prepare(`DELETE FROM indicators WHERE symbol = ?`);
  const ins = db.prepare(`INSERT INTO indicators (symbol, date, payload_json) VALUES (?, ?, ?)`);
  const tx = db.transaction(() => {
    del.run(symbol);
    for (const r of records) {
      ins.run(symbol, r.date, JSON.stringify(r));
    }
  });
  tx();
}

export function getStoredIndicators(symbol: string): DailyIndicatorRecord[] {
  const rows = db
    .prepare(`SELECT payload_json FROM indicators WHERE symbol = ? ORDER BY date ASC`)
    .all(symbol) as Array<{ payload_json: string }>;
  return rows.map((r) => JSON.parse(r.payload_json));
}

export function getAllLatestIndicators(): DailyIndicatorRecord[] {
  const latestList: DailyIndicatorRecord[] = [];
  for (const sec of getActiveUniverse()) {
    if (sec.isBenchmark) continue;
    const row = db
      .prepare(`SELECT payload_json FROM indicators WHERE symbol = ? ORDER BY date DESC LIMIT 1`)
      .get(sec.symbol) as { payload_json: string } | undefined;
    if (row) latestList.push(JSON.parse(row.payload_json));
  }
  return latestList;
}

export function getBenchmarkReturnsMap(): Map<string, number> {
  const benchObs = getStoredObservations('^NSEI');
  const map = new Map<string, number>();
  for (let i = 1; i < benchObs.length; i++) {
    if (benchObs[i - 1].close > 0) {
      map.set(benchObs[i].date, (benchObs[i].close - benchObs[i - 1].close) / benchObs[i - 1].close);
    }
  }
  return map;
}
