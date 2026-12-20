import { db } from '../database/db.ts';
import { getActiveUniverse } from '../data/adapters.ts';
import { getStoredIndicators } from '../liquidity/engine.ts';
import { getStoredRegimes } from '../regimes/hmm.ts';
import {
  ClassificationMetrics,
  FeatureImportanceItem,
  FeatureSetName,
  ForecastHorizon,
  ModelEvaluationResult,
  ModelFamily,
  PredictionRecord,
} from '../types.ts';

interface SampleRow {
  symbol: string;
  date: string;
  features: Record<string, number>;
  shortLabel: number | null;
  mediumLabel: number | null;
  regimeLabel: string;
  liquidityScore: number;
}

export const FEATURE_META: Array<{ key: string; label: string; group: 'liquidity' | 'garch' | 'regime' }> = [
  { key: 'relVolume20', label: 'Relative Volume (20d)', group: 'liquidity' },
  { key: 'abnormalVolumeZ', label: 'Abnormal Volume Z', group: 'liquidity' },
  { key: 'turnoverChange20', label: 'Turnover Change vs 20d MA', group: 'liquidity' },
  { key: 'turnoverDeterioration', label: 'Turnover Deterioration', group: 'liquidity' },
  { key: 'amihudZ', label: 'Amihud Price-Impact Z', group: 'liquidity' },
  { key: 'amihudChange', label: 'Amihud 20d Change', group: 'liquidity' },
  { key: 'activityPersistence', label: 'Contraction Persistence (5d)', group: 'liquidity' },
  { key: 'liquidityScore', label: 'Current Liquidity Score', group: 'liquidity' },
  { key: 'liquidityScoreDelta5', label: 'Liquidity Score 5d Trend', group: 'liquidity' },
  { key: 'garchVol', label: 'GARCH(1,1) Conditional Vol', group: 'garch' },
  { key: 'volShockZ', label: 'Realised Vol Shock Z', group: 'garch' },
  { key: 'rv5_rv20_ratio', label: 'Short/Med Vol Ratio (5d/20d)', group: 'garch' },
  { key: 'regimeStressProb', label: 'HMM Stress Regime Prob', group: 'regime' },
  { key: 'regimeElevatedProb', label: 'HMM Elevated Vol Prob', group: 'regime' },
  { key: 'anomalyScore', label: 'Isolation Forest Anomaly', group: 'regime' },
];

export function getFeatureKeysForSet(featureSet: FeatureSetName): string[] {
  return FEATURE_META.filter((f) => {
    if (featureSet === 'liquidity_only') return f.group === 'liquidity';
    if (featureSet === 'liquidity_garch') return f.group === 'liquidity' || f.group === 'garch';
    if (featureSet === 'liquidity_regime') return f.group === 'liquidity' || f.group === 'regime';
    return true;
  }).map((f) => f.key);
}

function quantile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function sigmoid(z: number): number {
  const c = Math.max(-20, Math.min(20, z));
  return 1 / (1 + Math.exp(-c));
}

function createRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Model implementations ----------

interface TrainedModel {
  predict: (vec: number[]) => { prob: number; contributions: number[] };
  importances: number[];
}

function trainLogistic(X: number[][], y: number[], l2Lambda: number): TrainedModel {
  const n = X.length;
  const d = X[0].length;
  const means = Array.from({ length: d }, (_, j) => X.reduce((s, r) => s + r[j], 0) / Math.max(n, 1));
  const stds = Array.from({ length: d }, (_, j) => {
    const v = X.reduce((s, r) => s + (r[j] - means[j]) ** 2, 0) / Math.max(n - 1, 1);
    return Math.max(Math.sqrt(v), 1e-6);
  });
  const Xs = X.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));

  const w = new Array<number>(d).fill(0);
  const posRate = Math.max(1e-4, Math.min(0.999, y.reduce((a, b) => a + b, 0) / Math.max(n, 1)));
  let b = Math.log(posRate / (1 - posRate));

  const lr = 0.08;
  const epochs = 180;
  for (let ep = 0; ep < epochs; ep++) {
    const gradW = new Array<number>(d).fill(0);
    let gradB = 0;
    for (let i = 0; i < n; i++) {
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * Xs[i][j];
      const err = sigmoid(z) - y[i];
      gradB += err;
      for (let j = 0; j < d; j++) gradW[j] += err * Xs[i][j];
    }
    b -= (lr * gradB) / n;
    for (let j = 0; j < d; j++) {
      w[j] -= lr * (gradW[j] / n + l2Lambda * w[j]);
    }
  }

  const absSum = w.reduce((s, v) => s + Math.abs(v), 0) || 1;
  const importances = w.map((v) => Math.abs(v) / absSum);

  return {
    predict: (vec: number[]) => {
      const zVec = vec.map((v, j) => (v - means[j]) / stds[j]);
      let z = b;
      const contributions = zVec.map((zv, j) => {
        const c = w[j] * zv;
        z += c;
        return c;
      });
      return { prob: sigmoid(z), contributions };
    },
    importances,
  };
}

interface CartNode {
  feature?: number;
  threshold?: number;
  left?: CartNode;
  right?: CartNode;
  value: number;
  gain?: number;
}

function buildRegressionTree(
  X: number[][],
  targets: number[],
  hessians: number[] | null,
  maxDepth: number,
  minSamplesLeaf: number,
  featureSubsetRatio: number,
  regLambda: number,
  rng: () => number,
  featureGainAcc: number[]
): CartNode {
  const n = X.length;
  const d = X[0].length;

  const leafVal = (idxs: number[]): number => {
    if (hessians) {
      let gSum = 0;
      let hSum = 0;
      for (const i of idxs) {
        gSum += targets[i];
        hSum += hessians[i];
      }
      return -gSum / (hSum + regLambda);
    }
    let s = 0;
    for (const i of idxs) s += targets[i];
    return s / Math.max(idxs.length, 1);
  };

  const scoreNode = (idxs: number[]): number => {
    if (hessians) {
      let gSum = 0;
      let hSum = 0;
      for (const i of idxs) {
        gSum += targets[i];
        hSum += hessians[i];
      }
      return (gSum * gSum) / (hSum + regLambda);
    }
    let s = 0;
    for (const i of idxs) s += targets[i];
    return (s * s) / Math.max(idxs.length, 1);
  };

  const build = (idxs: number[], depth: number): CartNode => {
    const val = leafVal(idxs);
    if (depth >= maxDepth || idxs.length < minSamplesLeaf * 2) {
      return { value: val };
    }

    const parentScore = scoreNode(idxs);
    let bestGain = 1e-7;
    let bestFeat = -1;
    let bestThresh = 0;
    let bestLeft: number[] = [];
    let bestRight: number[] = [];

    const allFeats = Array.from({ length: d }, (_, j) => j);
    const nKeep = Math.max(2, Math.floor(d * featureSubsetRatio));
    for (let i = allFeats.length - 1; i > 0; i--) {
      const k = Math.floor(rng() * (i + 1));
      [allFeats[i], allFeats[k]] = [allFeats[k], allFeats[i]];
    }
    const candFeats = allFeats.slice(0, nKeep);

    for (const f of candFeats) {
      const vals = idxs.map((i) => X[i][f]).sort((a, b) => a - b);
      if (vals[vals.length - 1] - vals[0] < 1e-9) continue;

      // Test 8 quantile candidate splits for speed and robustness
      const step = Math.max(1, Math.floor(vals.length / 8));
      const tested = new Set<number>();
      for (let p = step; p < vals.length - minSamplesLeaf; p += step) {
        const thresh = vals[p];
        if (tested.has(thresh)) continue;
        tested.add(thresh);

        const left: number[] = [];
        const right: number[] = [];
        for (const i of idxs) {
          if (X[i][f] <= thresh) left.push(i);
          else right.push(i);
        }
        if (left.length < minSamplesLeaf || right.length < minSamplesLeaf) continue;

        const gain = scoreNode(left) + scoreNode(right) - parentScore;
        if (gain > bestGain) {
          bestGain = gain;
          bestFeat = f;
          bestThresh = thresh;
          bestLeft = left;
          bestRight = right;
        }
      }
    }

    if (bestFeat < 0) return { value: val };
    featureGainAcc[bestFeat] += bestGain;
    return {
      feature: bestFeat,
      threshold: bestThresh,
      value: val,
      gain: bestGain,
      left: build(bestLeft, depth + 1),
      right: build(bestRight, depth + 1),
    };
  };

  return build(Array.from({ length: n }, (_, i) => i), 0);
}

function predictTreeWithPath(
  node: CartNode,
  vec: number[],
  contribs: number[]
): number {
  if (node.feature === undefined || !node.left || !node.right) {
    return node.value;
  }
  const child = vec[node.feature] <= node.threshold! ? node.left : node.right;
  contribs[node.feature] += child.value - node.value;
  return predictTreeWithPath(child, vec, contribs);
}

function trainRandomForest(X: number[][], y: number[], nTrees = 28, maxDepth = 4): TrainedModel {
  const n = X.length;
  const d = X[0].length;
  const rng = createRng(9001);
  const trees: CartNode[] = [];
  const gains = new Array<number>(d).fill(0);

  for (let t = 0; t < nTrees; t++) {
    const bootX: number[][] = [];
    const bootY: number[] = [];
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rng() * n);
      bootX.push(X[idx]);
      bootY.push(y[idx]);
    }
    trees.push(buildRegressionTree(bootX, bootY, null, maxDepth, 12, 0.5, 1.0, rng, gains));
  }

  const gSum = gains.reduce((a, b) => a + b, 0) || 1;
  const importances = gains.map((g) => g / gSum);

  return {
    predict: (vec: number[]) => {
      const contribs = new Array<number>(d).fill(0);
      let sum = 0;
      for (const tree of trees) {
        sum += predictTreeWithPath(tree, vec, contribs);
      }
      return {
        prob: Math.max(0.005, Math.min(0.995, sum / trees.length)),
        contributions: contribs.map((c) => c / trees.length),
      };
    },
    importances,
  };
}

function trainGbdtXgboost(X: number[][], y: number[], nRounds = 32, lr = 0.14, maxDepth = 3): TrainedModel {
  const n = X.length;
  const d = X[0].length;
  const rng = createRng(4242);
  const baseRate = Math.max(1e-4, Math.min(0.999, y.reduce((a, b) => a + b, 0) / Math.max(n, 1)));
  const baseLogOdds = Math.log(baseRate / (1 - baseRate));
  const preds = new Array<number>(n).fill(baseLogOdds);
  const trees: CartNode[] = [];
  const gains = new Array<number>(d).fill(0);

  for (let r = 0; r < nRounds; r++) {
    const grads = new Array<number>(n);
    const hess = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const p = sigmoid(preds[i]);
      grads[i] = p - y[i]; // first derivative of log-loss
      hess[i] = Math.max(p * (1 - p), 1e-4); // second derivative
    }
    const tree = buildRegressionTree(X, grads, hess, maxDepth, 15, 0.75, 2.5, rng, gains);
    trees.push(tree);
    const dummyContribs = new Array<number>(d).fill(0);
    for (let i = 0; i < n; i++) {
      preds[i] += lr * predictTreeWithPath(tree, X[i], dummyContribs);
    }
  }

  const gSum = gains.reduce((a, b) => a + b, 0) || 1;
  const importances = gains.map((g) => g / gSum);

  return {
    predict: (vec: number[]) => {
      const contribs = new Array<number>(d).fill(0);
      let logOdds = baseLogOdds;
      for (const tree of trees) {
        const cTmp = new Array<number>(d).fill(0);
        logOdds += lr * predictTreeWithPath(tree, vec, cTmp);
        for (let j = 0; j < d; j++) contribs[j] += lr * cTmp[j];
      }
      return { prob: sigmoid(logOdds), contributions: contribs };
    },
    importances,
  };
}

// ---------- Evaluation math ----------

function computeMetricsAndCurves(
  probs: number[],
  labels: number[],
  threshold: number
): {
  metrics: ClassificationMetrics;
  rocCurve: Array<{ fpr: number; tpr: number; threshold: number }>;
  prCurve: Array<{ recall: number; precision: number; threshold: number }>;
  calibrationCurve: Array<{ binCenter: number; meanPredicted: number; observedFreq: number; count: number }>;
  confusionMatrix: { tp: number; fp: number; tn: number; fn: number };
  probHistogram: Array<{ binStart: number; binEnd: number; countNeg: number; countPos: number }>;
} {
  const n = probs.length;
  const nPos = labels.filter((y) => y === 1).length;
  const nNeg = n - nPos;

  let tp = 0, fp = 0, tn = 0, fn = 0;
  let brierSum = 0;
  let logLossSum = 0;
  for (let i = 0; i < n; i++) {
    const pClip = Math.max(1e-6, Math.min(1 - 1e-6, probs[i]));
    const pred = probs[i] >= threshold ? 1 : 0;
    if (pred === 1 && labels[i] === 1) tp++;
    else if (pred === 1 && labels[i] === 0) fp++;
    else if (pred === 0 && labels[i] === 0) tn++;
    else fn++;
    brierSum += (probs[i] - labels[i]) ** 2;
    logLossSum += -(labels[i] * Math.log(pClip) + (1 - labels[i]) * Math.log(1 - pClip));
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const brier = n > 0 ? brierSum / n : 0;
  const accuracy = n > 0 ? (tp + tn) / n : 0;
  const logLoss = n > 0 ? logLossSum / n : 0;
  const mccDen = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = mccDen > 0 ? (tp * tn - fp * fn) / mccDen : 0;

  // ROC and PR curves across 41 thresholds
  const thresholds = Array.from({ length: 41 }, (_, i) => Number((i / 40).toFixed(3)));
  const rocCurve: Array<{ fpr: number; tpr: number; threshold: number }> = [];
  const prCurve: Array<{ recall: number; precision: number; threshold: number }> = [];

  for (const th of thresholds) {
    let cTp = 0, cFp = 0, cTn = 0, cFn = 0;
    for (let i = 0; i < n; i++) {
      const pred = probs[i] >= th ? 1 : 0;
      if (pred === 1 && labels[i] === 1) cTp++;
      else if (pred === 1 && labels[i] === 0) cFp++;
      else if (pred === 0 && labels[i] === 0) cTn++;
      else cFn++;
    }
    const cTpr = cTp + cFn > 0 ? cTp / (cTp + cFn) : 0;
    const cFpr = cFp + cTn > 0 ? cFp / (cFp + cTn) : 0;
    const cPrec = cTp + cFp > 0 ? cTp / (cTp + cFp) : (nPos > 0 ? nPos / n : 0);
    rocCurve.push({ fpr: Number(cFpr.toFixed(4)), tpr: Number(cTpr.toFixed(4)), threshold: th });
    prCurve.push({ recall: Number(cTpr.toFixed(4)), precision: Number(cPrec.toFixed(4)), threshold: th });
  }

  // Deterministic tie-broken trapezoidal AUCs
  const rocSorted = [...rocCurve].sort((a, b) => (a.fpr !== b.fpr ? a.fpr - b.fpr : a.tpr - b.tpr));
  let rocAuc = 0;
  for (let i = 1; i < rocSorted.length; i++) {
    rocAuc += 0.5 * (rocSorted[i].tpr + rocSorted[i - 1].tpr) * (rocSorted[i].fpr - rocSorted[i - 1].fpr);
  }

  const prSorted = [...prCurve].sort((a, b) => (a.recall !== b.recall ? a.recall - b.recall : b.precision - a.precision));
  let prAuc = 0;
  for (let i = 1; i < prSorted.length; i++) {
    prAuc += 0.5 * (prSorted[i].precision + prSorted[i - 1].precision) * (prSorted[i].recall - prSorted[i - 1].recall);
  }

  // Calibration curve (8 bins) & ECE
  const nBins = 8;
  const calibrationCurve: Array<{ binCenter: number; meanPredicted: number; observedFreq: number; count: number }> = [];
  let ece = 0;
  const probHistogram: Array<{ binStart: number; binEnd: number; countNeg: number; countPos: number }> = [];

  for (let b = 0; b < nBins; b++) {
    const lo = b / nBins;
    const hi = (b + 1) / nBins;
    const idxs: number[] = [];
    for (let i = 0; i < n; i++) {
      if (probs[i] >= lo && (b === nBins - 1 ? probs[i] <= hi : probs[i] < hi)) {
        idxs.push(i);
      }
    }
    const countPos = idxs.filter((i) => labels[i] === 1).length;
    const countNeg = idxs.length - countPos;
    probHistogram.push({ binStart: Number(lo.toFixed(2)), binEnd: Number(hi.toFixed(2)), countNeg, countPos });

    if (idxs.length > 0) {
      const meanPred = idxs.reduce((s, i) => s + probs[i], 0) / idxs.length;
      const obsFreq = countPos / idxs.length;
      ece += (idxs.length / Math.max(n, 1)) * Math.abs(obsFreq - meanPred);
      calibrationCurve.push({
        binCenter: Number(((lo + hi) / 2).toFixed(3)),
        meanPredicted: Number(meanPred.toFixed(4)),
        observedFreq: Number(obsFreq.toFixed(4)),
        count: idxs.length,
      });
    }
  }

  return {
    metrics: {
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      prAuc: Number(prAuc.toFixed(4)),
      rocAuc: Number(rocAuc.toFixed(4)),
      brierScore: Number(brier.toFixed(4)),
      falsePositiveRate: Number(fpr.toFixed(4)),
      calibrationError: Number(ece.toFixed(4)),
      baseRate: Number((nPos / Math.max(n, 1)).toFixed(4)),
      nSamples: n,
      nPositives: nPos,
      accuracy: Number(accuracy.toFixed(4)),
      logLoss: Number(logLoss.toFixed(4)),
      mcc: Number(mcc.toFixed(4)),
    },
    rocCurve,
    prCurve,
    calibrationCurve,
    confusionMatrix: { tp, fp, tn, fn },
    probHistogram,
  };
}

// ---------- Full Training + Chronological Walk-Forward Pipeline ----------

export function trainAndEvaluatePredictionEngine(): {
  totalSamples: number;
  trainDates: [string, string];
  valDates: [string, string];
  testDates: [string, string];
  shortThresholds: { amihudQ95: number; turnQ10: number; volQ85: number; scoreQ85: number };
  mediumThresholds: { scoreQ80: number; amihudQ80: number };
} {
  const equities = getActiveUniverse().filter((s) => !s.isBenchmark);
  const allDatesSet = new Set<string>();
  const indBySym = new Map<string, ReturnType<typeof getStoredIndicators>>();
  const regBySym = new Map<string, ReturnType<typeof getStoredRegimes>>();

  for (const sec of equities) {
    const inds = getStoredIndicators(sec.symbol);
    indBySym.set(sec.symbol, inds);
    regBySym.set(sec.symbol, getStoredRegimes(sec.symbol));
    for (const r of inds) allDatesSet.add(r.date);
  }

  const sortedDates = Array.from(allDatesSet).sort();
  if (sortedDates.length < 80) {
    throw new Error('Insufficient historical dates (<80 sessions) to train chronological stress prediction models.');
  }

  // Chronological splits with 20-session purge gap to prevent overlapping label leakage
  const nDates = sortedDates.length;
  const trainEndIdx = Math.floor(nDates * 0.56);
  const purge1EndIdx = Math.min(nDates - 30, trainEndIdx + 20);
  const valEndIdx = Math.min(nDates - 15, purge1EndIdx + Math.floor(nDates * 0.18));
  const purge2EndIdx = Math.min(nDates - 10, valEndIdx + 20);

  const trainCutoff = sortedDates[trainEndIdx];
  const valStart = sortedDates[purge1EndIdx];
  const valEnd = sortedDates[valEndIdx];
  const testStart = sortedDates[purge2EndIdx];

  // Step 1: Estimate stress-label thresholds STRICTLY on training period
  const trainAmihudZ: number[] = [];
  const trainTurnChg: number[] = [];
  const trainVolShockZ: number[] = [];
  const trainLiqScore: number[] = [];
  const trainAmihudByCurr = new Map<string, number[]>();

  for (const sec of equities) {
    const curr = sec.currency ?? 'INR';
    const inds = indBySym.get(sec.symbol) ?? [];
    for (const r of inds) {
      if (!r.isWarmup && r.date <= trainCutoff && r.amihudZ != null && r.turnoverChange20 != null && r.volShockZ != null) {
        trainAmihudZ.push(r.amihudZ);
        trainTurnChg.push(r.turnoverChange20);
        trainVolShockZ.push(r.volShockZ);
        trainLiqScore.push(r.liquidityScore);
        if (r.amihud != null) {
          if (!trainAmihudByCurr.has(curr)) trainAmihudByCurr.set(curr, []);
          trainAmihudByCurr.get(curr)!.push(r.amihud);
        }
      }
    }
  }

  const amihudQ95 = quantile(trainAmihudZ, 0.95);
  const turnQ10 = quantile(trainTurnChg, 0.10);
  const volQ85 = quantile(trainVolShockZ, 0.85);
  const scoreQ85 = quantile(trainLiqScore, 0.85);
  const scoreQ80 = quantile(trainLiqScore, 0.80);
  const amihudQ80ByCurr = new Map<string, number>();
  for (const [curr, arr] of trainAmihudByCurr.entries()) {
    amihudQ80ByCurr.set(curr, quantile(arr, 0.80));
  }
  const amihudQ80 = amihudQ80ByCurr.get('INR') ?? quantile(Array.from(trainAmihudByCurr.values()).flat(), 0.80);

  // Step 2: Construct observation rows & separate horizon labels
  const samples: Array<SampleRow & { split: 'train' | 'validation' | 'test' | 'live' }> = [];

  for (const sec of equities) {
    const curr = sec.currency ?? 'INR';
    const symAmihudQ80 = amihudQ80ByCurr.get(curr) ?? amihudQ80;
    const inds = indBySym.get(sec.symbol) ?? [];
    const reg = regBySym.get(sec.symbol);
    const regMap = new Map<string, { stateLabel: string; pElev: number; pStress: number }>();
    if (reg && !reg.insufficientHistory) {
      for (let i = 0; i < reg.dates.length; i++) {
        const sIdx = reg.states[i] ?? 0;
        const probs = reg.stateProbs[i] ?? [0, 0, 0];
        regMap.set(reg.dates[i], {
          stateLabel: reg.stateStats[sIdx]?.label ?? `Regime ${sIdx}`,
          pElev: probs[1] ?? 0,
          pStress: probs[2] ?? 0,
        });
      }
    }

    for (let i = 26; i < inds.length; i++) {
      const cur = inds[i];
      if (
        cur.isWarmup ||
        cur.relVolume20 == null ||
        cur.abnormalVolumeZ == null ||
        cur.turnoverChange20 == null ||
        cur.amihudZ == null ||
        cur.volShockZ == null ||
        cur.realisedVol5 == null ||
        cur.realisedVol20 == null
      ) {
        continue;
      }

      // Short-term future window: [i+1 .. i+5]
      // Selective stress definition: tail price-impact spike (Q95), >=2 elevated score days (Q85),
      // or simultaneous turnover contraction (Q10) + volatility shock (Q85)
      let shortLabel: number | null = null;
      if (i + 5 < inds.length) {
        const win = inds.slice(i + 1, i + 6);
        const maxAmiZ = Math.max(...win.map((w) => w.amihudZ ?? -99));
        const highScoreDays = win.filter((w) => w.liquidityScore >= scoreQ85).length;
        const minTurn = Math.min(...win.map((w) => w.turnoverChange20 ?? 99));
        const maxVolZ = Math.max(...win.map((w) => w.volShockZ ?? -99));
        shortLabel = highScoreDays >= 2 || maxAmiZ >= amihudQ95 || (minTurn <= turnQ10 && maxVolZ >= volQ85) ? 1 : 0;
      }

      // Medium-term future window: [i+6 .. i+20] (currency-normalized Amihud threshold)
      let mediumLabel: number | null = null;
      if (i + 20 < inds.length) {
        const win = inds.slice(i + 6, i + 21);
        const highScoreDays = win.filter((w) => w.liquidityScore >= scoreQ80).length;
        const avgWinTurn = win.reduce((s, w) => s + w.turnover, 0) / win.length;
        const avgWinAmi = win.reduce((s, w) => s + (w.amihud ?? 0), 0) / win.length;
        const baseTurn = cur.turnoverMa20 ?? cur.turnover;
        const sustainedTurnDrop = baseTurn > 0 ? (avgWinTurn - baseTurn) / baseTurn <= -0.20 : false;
        mediumLabel = highScoreDays >= 5 || (sustainedTurnDrop && avgWinAmi >= symAmihudQ80) ? 1 : 0;
      }

      const prev5Score = inds[Math.max(0, i - 5)].liquidityScore;
      const regInfo = regMap.get(cur.date);

      let split: 'train' | 'validation' | 'test' | 'live' = 'live';
      if (cur.date <= trainCutoff) split = 'train';
      else if (cur.date >= valStart && cur.date <= valEnd) split = 'validation';
      else if (cur.date >= testStart) split = 'test';
      else continue; // inside purge/embargo gap!

      samples.push({
        symbol: sec.symbol,
        date: cur.date,
        split,
        regimeLabel: regInfo?.stateLabel ?? 'Unclassified',
        liquidityScore: cur.liquidityScore,
        shortLabel,
        mediumLabel,
        features: {
          relVolume20: cur.relVolume20,
          abnormalVolumeZ: cur.abnormalVolumeZ,
          turnoverChange20: cur.turnoverChange20,
          turnoverDeterioration: cur.turnoverDeterioration ?? 0,
          amihudZ: cur.amihudZ,
          amihudChange: cur.amihudChange ?? 0,
          activityPersistence: cur.activityPersistence ?? 0,
          liquidityScore: cur.liquidityScore,
          liquidityScoreDelta5: cur.liquidityScore - prev5Score,
          garchVol: cur.garchVol ?? cur.realisedVol20,
          volShockZ: cur.volShockZ,
          rv5_rv20_ratio: cur.realisedVol20 > 1e-6 ? cur.realisedVol5 / cur.realisedVol20 : 1,
          regimeStressProb: regInfo?.pStress ?? 0.1,
          regimeElevatedProb: regInfo?.pElev ?? 0.2,
          anomalyScore: cur.anomalyScore,
        },
      });
    }
  }

  // Clear previous predictions & evaluations
  db.prepare(`DELETE FROM predictions`).run();
  db.prepare(`DELETE FROM evaluations`).run();

  const insPred = db.prepare(`
    INSERT INTO predictions (
      horizon, model_name, feature_set, symbol, date, prob, actual_label, threshold,
      predicted_label, base_rate, split, contributions_json, model_version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insEval = db.prepare(`
    INSERT INTO evaluations (horizon, model_name, feature_set, split, payload_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const horizons: ForecastHorizon[] = ['short', 'medium'];
  const modelFamilies: ModelFamily[] = [
    'baseline_frequency',
    'baseline_persistence',
    'logistic_regression',
    'regularised_logistic',
    'random_forest',
    'gbdt_xgboost',
  ];
  const featureSets: FeatureSetName[] = [
    'liquidity_only',
    'liquidity_garch',
    'liquidity_regime',
    'combined',
  ];

  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    for (const horizon of horizons) {
      const getLabel = (s: SampleRow) => (horizon === 'short' ? s.shortLabel : s.mediumLabel);

      const trainRows = samples.filter((s) => s.split === 'train' && getLabel(s) != null);
      const valRows = samples.filter((s) => s.split === 'validation' && getLabel(s) != null);
      const testRows = samples.filter((s) => s.split === 'test' && getLabel(s) != null);
      const liveRows = samples.filter((s) => s.split === 'test' || s.split === 'live');
      const trainY = trainRows.map((s) => getLabel(s)!);
      const baseRate = trainY.reduce((a, b) => a + b, 0) / Math.max(trainY.length, 1);

      const selectValThreshold = (m: TrainedModel, fKeysLocal: string[]): number => {
        if (valRows.length === 0) return Number(Math.max(0.15, Math.min(0.85, baseRate)).toFixed(2));
        const vProbs = valRows.map((r) => m.predict(fKeysLocal.map((k) => r.features[k] ?? 0)).prob);
        const vLabels = valRows.map((r) => getLabel(r)!);
        let bestTh = Math.max(0.15, Math.min(0.85, baseRate));
        let bestScore = -1;
        for (let step = 15; step <= 85; step += 2) {
          const th = step / 100;
          let tp = 0, fp = 0, fn = 0, tn = 0;
          for (let i = 0; i < vProbs.length; i++) {
            const p = vProbs[i] >= th ? 1 : 0;
            if (p === 1 && vLabels[i] === 1) tp++;
            else if (p === 1 && vLabels[i] === 0) fp++;
            else if (p === 0 && vLabels[i] === 1) fn++;
            else tn++;
          }
          // Prefer thresholds with meaningful positive precision/recall balance (Youden J + F1 hybrid)
          const sens = tp + fn > 0 ? tp / (tp + fn) : 0;
          const spec = tn + fp > 0 ? tn / (tn + fp) : 0;
          const prec = tp + fp > 0 ? tp / (tp + fp) : 0;
          const f1 = prec + sens > 0 ? (2 * prec * sens) / (prec + sens) : 0;
          const score = 0.55 * (sens + spec - 1) + 0.45 * f1;
          if (score > bestScore && tp > 0 && tn > 0) {
            bestScore = score;
            bestTh = th;
          }
        }
        return Number(bestTh.toFixed(2));
      };

      for (const featureSet of featureSets) {
        const fKeys = getFeatureKeysForSet(featureSet);
        const fLabels = fKeys.map((k) => FEATURE_META.find((m) => m.key === k)?.label ?? k);
        const trainX = trainRows.map((s) => fKeys.map((k) => s.features[k] ?? 0));

        for (const modelName of modelFamilies) {
          // For baselines, only evaluate once under 'combined' to save redundant rows (and alias if queried)
          if (
            (modelName === 'baseline_frequency' || modelName === 'baseline_persistence') &&
            featureSet !== 'combined'
          ) {
            continue;
          }

          let model: TrainedModel;
          if (modelName === 'baseline_frequency') {
            model = {
              predict: () => ({ prob: baseRate, contributions: fKeys.map(() => 0) }),
              importances: fKeys.map(() => 0),
            };
          } else if (modelName === 'baseline_persistence') {
            // 1D logistic calibration strictly on train split using only current liquidityScore
            const idxScore = fKeys.indexOf('liquidityScore');
            const scoreX = trainRows.map((s) => [s.liquidityScore]);
            const cal1D = trainLogistic(scoreX, trainY, 0.01);
            model = {
              predict: (vec) => {
                const sc = idxScore >= 0 ? vec[idxScore] : 30;
                const { prob, contributions } = cal1D.predict([sc]);
                return {
                  prob,
                  contributions: fKeys.map((_, j) => (j === idxScore ? contributions[0] : 0)),
                };
              },
              importances: fKeys.map((k) => (k === 'liquidityScore' ? 1 : 0)),
            };
          } else if (modelName === 'logistic_regression') {
            model = trainLogistic(trainX, trainY, 0.0005);
          } else if (modelName === 'regularised_logistic') {
            model = trainLogistic(trainX, trainY, 0.08);
          } else if (modelName === 'random_forest') {
            model = trainRandomForest(trainX, trainY);
          } else {
            model = trainGbdtXgboost(trainX, trainY);
          }

          const threshold =
            modelName === 'baseline_frequency'
              ? Number(Math.max(0.15, Math.min(0.85, baseRate)).toFixed(2))
              : selectValThreshold(model, fKeys);

          const evalSplit = (splitName: 'validation' | 'test', rows: typeof samples) => {
            const evalProbs: number[] = [];
            const evalLabels: number[] = [];
            const regimeGroups = new Map<string, { probs: number[]; labels: number[] }>();
            const periodGroups = new Map<string, { probs: number[]; labels: number[] }>();

            for (const row of rows) {
              const y = getLabel(row);
              if (y == null) continue;
              const vec = fKeys.map((k) => row.features[k] ?? 0);
              const { prob } = model.predict(vec);
              evalProbs.push(prob);
              evalLabels.push(y);

              if (!regimeGroups.has(row.regimeLabel)) {
                regimeGroups.set(row.regimeLabel, { probs: [], labels: [] });
              }
              regimeGroups.get(row.regimeLabel)!.probs.push(prob);
              regimeGroups.get(row.regimeLabel)!.labels.push(y);

              const quarter = `${row.date.slice(0, 4)}-Q${Math.floor((Number(row.date.slice(5, 7)) - 1) / 3) + 1}`;
              if (!periodGroups.has(quarter)) periodGroups.set(quarter, { probs: [], labels: [] });
              periodGroups.get(quarter)!.probs.push(prob);
              periodGroups.get(quarter)!.labels.push(y);
            }

            const curveRes = computeMetricsAndCurves(evalProbs, evalLabels, threshold);
            const featureImportance: FeatureImportanceItem[] = fKeys
              .map((k, j) => ({
                feature: k,
                label: fLabels[j],
                importance: Number((model.importances[j] ?? 0).toFixed(4)),
                meanAbsContribution: Number((model.importances[j] ?? 0).toFixed(4)),
              }))
              .sort((a, b) => b.importance - a.importance);

            const regimePerformance = Array.from(regimeGroups.entries()).map(([regimeLabel, grp]) => {
              const r = computeMetricsAndCurves(grp.probs, grp.labels, threshold);
              return {
                regimeLabel,
                nSamples: grp.labels.length,
                positiveRate: r.metrics.baseRate,
                rocAuc: r.metrics.rocAuc,
                brier: r.metrics.brierScore,
                recall: r.metrics.recall,
                precision: r.metrics.precision,
              };
            });

            const periodPerformance = Array.from(periodGroups.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([period, grp]) => {
                const r = computeMetricsAndCurves(grp.probs, grp.labels, threshold);
                return {
                  period,
                  nSamples: grp.labels.length,
                  positiveRate: r.metrics.baseRate,
                  precision: r.metrics.precision,
                  recall: r.metrics.recall,
                  brier: r.metrics.brierScore,
                };
              });

            const evalPayload: ModelEvaluationResult = {
              horizon,
              modelName,
              featureSet,
              split: splitName,
              ...curveRes,
              featureImportance,
              regimePerformance,
              periodPerformance,
            };

            insEval.run(horizon, modelName, featureSet, splitName, JSON.stringify(evalPayload), nowIso);
          };

          evalSplit('validation', valRows);
          evalSplit('test', testRows);

          // Store individual predictions for test + live rows for all trained model families on primary featureSet ('combined')
          if (featureSet === 'combined') {
            for (const row of liveRows) {
              const vec = fKeys.map((k) => row.features[k] ?? 0);
              const { prob, contributions } = model.predict(vec);
              const actual = getLabel(row);
              const contribArr = fKeys
                .map((k, j) => ({
                  feature: k,
                  label: fLabels[j],
                  value: Number(vec[j].toFixed(4)),
                  contribution: Number((contributions[j] ?? 0).toFixed(4)),
                }))
                .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
                .slice(0, 8);

              insPred.run(
                horizon,
                modelName,
                featureSet,
                row.symbol,
                row.date,
                Number(prob.toFixed(4)),
                actual,
                threshold,
                prob >= threshold ? 1 : 0,
                Number(baseRate.toFixed(4)),
                actual == null ? 'live' : row.split,
                JSON.stringify(contribArr),
                `SLIT-${horizon.toUpperCase()}-${modelName}-v1`
              );
            }
          }
        }
      }
    }
  });

  tx();

  return {
    totalSamples: samples.length,
    trainDates: [sortedDates[26], trainCutoff],
    valDates: [valStart, valEnd],
    testDates: [testStart, sortedDates[nDates - 1]],
    shortThresholds: {
      amihudQ95: Number(amihudQ95.toFixed(3)),
      turnQ10: Number(turnQ10.toFixed(3)),
      volQ85: Number(volQ85.toFixed(3)),
      scoreQ85: Number(scoreQ85.toFixed(2)),
    },
    mediumThresholds: {
      scoreQ80: Number(scoreQ80.toFixed(2)),
      amihudQ80: Number(amihudQ80.toFixed(5)),
    },
  };
}

export function getPredictions(params: {
  horizon: ForecastHorizon;
  modelName?: ModelFamily;
  symbol?: string;
  limit?: number;
}): PredictionRecord[] {
  const model = params.modelName ?? 'gbdt_xgboost';
  const rows = params.symbol
    ? (db
        .prepare(
          `SELECT * FROM predictions WHERE horizon = ? AND model_name = ? AND symbol = ? ORDER BY date DESC LIMIT ?`
        )
        .all(params.horizon, model, params.symbol, params.limit ?? 250) as any[])
    : (db
        .prepare(
          `SELECT * FROM predictions WHERE horizon = ? AND model_name = ? ORDER BY date DESC LIMIT ?`
        )
        .all(params.horizon, model, params.limit ?? 500) as any[]);

  return rows
    .map((r) => ({
      horizon: r.horizon,
      modelName: r.model_name,
      featureSet: r.feature_set,
      symbol: r.symbol,
      date: r.date,
      prob: r.prob,
      actualLabel: r.actual_label,
      threshold: r.threshold,
      predictedLabel: r.predicted_label,
      baseRate: r.base_rate,
      split: r.split,
      contributions: JSON.parse(r.contributions_json),
      modelVersion: r.model_version,
    }))
    .reverse();
}

export function getLatestPredictionsBySymbol(
  horizon: ForecastHorizon,
  modelName: ModelFamily = 'gbdt_xgboost'
): PredictionRecord[] {
  const rows = db
    .prepare(
      `SELECT p.* FROM predictions p
       INNER JOIN (
         SELECT symbol, MAX(date) as max_date
         FROM predictions WHERE horizon = ? AND model_name = ?
         GROUP BY symbol
       ) m ON p.symbol = m.symbol AND p.date = m.max_date
       WHERE p.horizon = ? AND p.model_name = ?
       ORDER BY p.prob DESC`
    )
    .all(horizon, modelName, horizon, modelName) as any[];

  return rows.map((r) => ({
    horizon: r.horizon,
    modelName: r.model_name,
    featureSet: r.feature_set,
    symbol: r.symbol,
    date: r.date,
    prob: r.prob,
    actualLabel: r.actual_label,
    threshold: r.threshold,
    predictedLabel: r.predicted_label,
    baseRate: r.base_rate,
    split: r.split,
    contributions: JSON.parse(r.contributions_json),
    modelVersion: r.model_version,
  }));
}

export function getAllEvaluations(split: 'validation' | 'test' = 'test'): ModelEvaluationResult[] {
  const rows = db
    .prepare(`SELECT payload_json FROM evaluations WHERE split = ?`)
    .all(split) as Array<{ payload_json: string }>;
  return rows.map((r) => JSON.parse(r.payload_json));
}

export interface CustomMlExperimentParams {
  scope: 'universe' | string; // 'universe' or specific ticker symbol
  modelName: ModelFamily;
  featureKeys?: string[];
  forwardDays?: number; // 1..30 sessions ahead
  trainRatio?: number; // 0.40..0.85
  purgeDays?: number; // 0..40 sessions gap
  threshold?: number; // 0.10..0.90 (auto if omitted)
  l2Lambda?: number; // for logistic models
  nTrees?: number; // for RF / GBDT
  maxDepth?: number; // for RF / GBDT
  learningRate?: number; // for GBDT
}

// Non-destructive, on-demand ML training & chronological out-of-sample testing lab
export function runCustomMlExperiment(params: CustomMlExperimentParams) {
  const validModels: ModelFamily[] = [
    'logistic_regression',
    'regularised_logistic',
    'random_forest',
    'gbdt_xgboost',
    'baseline_frequency',
    'baseline_persistence',
  ];
  const modelName: ModelFamily = validModels.includes(params?.modelName) ? params.modelName : 'gbdt_xgboost';
  const forwardDays = Math.max(1, Math.min(30, Math.round(Number(params?.forwardDays ?? 5)) || 5));
  const trainRatio = Math.max(0.4, Math.min(0.85, Number(params?.trainRatio ?? 0.65) || 0.65));
  const purgeDays = Math.max(0, Math.min(40, Math.round(Number(params?.purgeDays ?? forwardDays)) || 0));
  const l2Lambda = Math.max(0.0001, Math.min(2.0, Number(params?.l2Lambda ?? (modelName === 'regularised_logistic' ? 0.08 : 0.0005))));
  const nTrees = Math.max(5, Math.min(80, Math.round(Number(params?.nTrees ?? 28)) || 28));
  const maxDepth = Math.max(2, Math.min(6, Math.round(Number(params?.maxDepth ?? (modelName === 'random_forest' ? 4 : 3))) || 3));
  const learningRate = Math.max(0.01, Math.min(0.5, Number(params?.learningRate ?? 0.14) || 0.14));

  const validFeatureKeys = new Set(FEATURE_META.map((f) => f.key));
  const fKeys = Array.isArray(params?.featureKeys) && params.featureKeys.length > 0
    ? params.featureKeys.filter((k) => validFeatureKeys.has(k))
    : FEATURE_META.map((f) => f.key);
  if (fKeys.length === 0) {
    throw new Error('Select at least one valid feature.');
  }
  const fLabels = fKeys.map((k) => FEATURE_META.find((m) => m.key === k)?.label ?? k);

  const scopeUpper = String(params?.scope ?? 'universe').trim().toUpperCase();
  const universeEquities = getActiveUniverse().filter((s) => !s.isBenchmark);
  const targets =
    scopeUpper === 'UNIVERSE' || !scopeUpper
      ? universeEquities
      : universeEquities.filter((s) => s.symbol === scopeUpper);

  if (targets.length === 0) {
    throw new Error(`Symbol "${scopeUpper}" is not in the active database yet.`);
  }

  const allDatesSet = new Set<string>();
  const indBySym = new Map<string, ReturnType<typeof getStoredIndicators>>();
  const regBySym = new Map<string, ReturnType<typeof getStoredRegimes>>();
  for (const sec of targets) {
    const inds = getStoredIndicators(sec.symbol);
    indBySym.set(sec.symbol, inds);
    regBySym.set(sec.symbol, getStoredRegimes(sec.symbol));
    for (const r of inds) {
      if (!r.isWarmup) allDatesSet.add(r.date);
    }
  }

  const sortedDates = Array.from(allDatesSet).sort();
  if (sortedDates.length < 60) {
    throw new Error(`Insufficient post-warmup history (${sortedDates.length} sessions; need at least 60).`);
  }

  const trainEndIdx = Math.max(20, Math.min(sortedDates.length - 20, Math.floor(sortedDates.length * trainRatio)));
  const testStartIdx = Math.min(sortedDates.length - 10, trainEndIdx + purgeDays);
  const trainCutoff = sortedDates[trainEndIdx];
  const testStart = sortedDates[testStartIdx];

  // Thresholds fitted strictly on training dates (zero look-ahead)
  const trainAmihudZ: number[] = [];
  const trainTurnChg: number[] = [];
  const trainVolShockZ: number[] = [];
  const trainLiqScore: number[] = [];
  for (const sec of targets) {
    for (const r of indBySym.get(sec.symbol) ?? []) {
      if (!r.isWarmup && r.date <= trainCutoff && r.amihudZ != null && r.turnoverChange20 != null && r.volShockZ != null) {
        trainAmihudZ.push(r.amihudZ);
        trainTurnChg.push(r.turnoverChange20);
        trainVolShockZ.push(r.volShockZ);
        trainLiqScore.push(r.liquidityScore);
      }
    }
  }
  const amihudQ95 = quantile(trainAmihudZ, 0.95);
  const turnQ10 = quantile(trainTurnChg, 0.10);
  const volQ85 = quantile(trainVolShockZ, 0.85);
  const scoreQ85 = quantile(trainLiqScore, 0.85);
  const scoreQ80 = quantile(trainLiqScore, 0.80);

  const rows: Array<{
    symbol: string;
    date: string;
    split: 'train' | 'test';
    vec: number[];
    label: number;
    liqScore: number;
    regimeLabel: string;
  }> = [];

  for (const sec of targets) {
    const inds = indBySym.get(sec.symbol) ?? [];
    const reg = regBySym.get(sec.symbol);
    const regMap = new Map<string, { label: string; pElev: number; pStress: number }>();
    if (reg && !reg.insufficientHistory) {
      for (let i = 0; i < reg.dates.length; i++) {
        const sIdx = reg.states[i] ?? 0;
        const probs = reg.stateProbs[i] ?? [0, 0, 0];
        regMap.set(reg.dates[i], {
          label: reg.stateStats[sIdx]?.label ?? `Regime ${sIdx}`,
          pElev: probs[1] ?? 0,
          pStress: probs[2] ?? 0,
        });
      }
    }

    for (let i = 26; i + forwardDays < inds.length; i++) {
      const cur = inds[i];
      if (
        cur.isWarmup ||
        cur.relVolume20 == null ||
        cur.abnormalVolumeZ == null ||
        cur.turnoverChange20 == null ||
        cur.amihudZ == null ||
        cur.volShockZ == null ||
        cur.realisedVol5 == null ||
        cur.realisedVol20 == null
      ) {
        continue;
      }

      let split: 'train' | 'test';
      if (cur.date <= trainCutoff) split = 'train';
      else if (cur.date >= testStart) split = 'test';
      else continue;

      const win = inds.slice(i + 1, i + 1 + forwardDays);
      let label = 0;
      if (forwardDays <= 7) {
        const maxAmiZ = Math.max(...win.map((w) => w.amihudZ ?? -99));
        const highScoreDays = win.filter((w) => w.liquidityScore >= scoreQ85).length;
        const minTurn = Math.min(...win.map((w) => w.turnoverChange20 ?? 99));
        const maxVolZ = Math.max(...win.map((w) => w.volShockZ ?? -99));
        label = highScoreDays >= 2 || maxAmiZ >= amihudQ95 || (minTurn <= turnQ10 && maxVolZ >= volQ85) ? 1 : 0;
      } else {
        const highDays = win.filter((w) => w.liquidityScore >= scoreQ80).length;
        const maxAmiZ = Math.max(...win.map((w) => w.amihudZ ?? -99));
        label = highDays >= Math.max(3, Math.floor(forwardDays * 0.30)) || maxAmiZ >= amihudQ95 + 0.25 ? 1 : 0;
      }

      const prev5Score = inds[Math.max(0, i - 5)].liquidityScore;
      const regInfo = regMap.get(cur.date);
      const featMap: Record<string, number> = {
        relVolume20: cur.relVolume20,
        abnormalVolumeZ: cur.abnormalVolumeZ,
        turnoverChange20: cur.turnoverChange20,
        turnoverDeterioration: cur.turnoverDeterioration ?? 0,
        amihudZ: cur.amihudZ,
        amihudChange: cur.amihudChange ?? 0,
        activityPersistence: cur.activityPersistence ?? 0,
        liquidityScore: cur.liquidityScore,
        liquidityScoreDelta5: cur.liquidityScore - prev5Score,
        garchVol: cur.garchVol ?? cur.realisedVol20,
        volShockZ: cur.volShockZ,
        rv5_rv20_ratio: cur.realisedVol20 > 1e-6 ? cur.realisedVol5 / cur.realisedVol20 : 1,
        regimeStressProb: regInfo?.pStress ?? 0,
        regimeElevatedProb: regInfo?.pElev ?? 0,
        anomalyScore: cur.anomalyScore,
      };

      rows.push({
        symbol: sec.symbol,
        date: cur.date,
        split,
        vec: fKeys.map((k) => featMap[k] ?? 0),
        label,
        liqScore: cur.liquidityScore,
        regimeLabel: regInfo?.label ?? 'Unclassified',
      });
    }
  }

  const trainRows = rows.filter((r) => r.split === 'train');
  const testRows = rows.filter((r) => r.split === 'test');
  if (trainRows.length < 30 || testRows.length < 15) {
    throw new Error(`Not enough train/test samples (train=${trainRows.length}, test=${testRows.length}). Adjust train ratio or purge gap.`);
  }

  const trainX = trainRows.map((r) => r.vec);
  const trainY = trainRows.map((r) => r.label);
  const trainBaseRate = trainY.reduce((a, b) => a + b, 0) / trainY.length;
  const threshold = Number.isFinite(Number(params?.threshold))
    ? Math.max(0.05, Math.min(0.95, Number(params.threshold)))
    : Number(Math.max(0.15, Math.min(0.85, trainBaseRate)).toFixed(2));

  let model: TrainedModel;
  if (modelName === 'baseline_frequency') {
    model = {
      predict: () => ({ prob: trainBaseRate, contributions: fKeys.map(() => 0) }),
      importances: fKeys.map(() => 0),
    };
  } else if (modelName === 'baseline_persistence') {
    const idxScore = fKeys.indexOf('liquidityScore');
    const scoreX = trainRows.map((r) => [r.liqScore]);
    const cal1D = trainLogistic(scoreX, trainY, 0.01);
    model = {
      predict: (vec) => {
        const sc = idxScore >= 0 ? vec[idxScore] : 30;
        const { prob, contributions } = cal1D.predict([sc]);
        return { prob, contributions: fKeys.map((_, j) => (j === idxScore ? contributions[0] : 0)) };
      },
      importances: fKeys.map((k) => (k === 'liquidityScore' ? 1 : 0)),
    };
  } else if (modelName === 'logistic_regression') {
    model = trainLogistic(trainX, trainY, l2Lambda);
  } else if (modelName === 'regularised_logistic') {
    model = trainLogistic(trainX, trainY, l2Lambda);
  } else if (modelName === 'random_forest') {
    model = trainRandomForest(trainX, trainY, nTrees, maxDepth);
  } else {
    model = trainGbdtXgboost(trainX, trainY, nTrees, learningRate, maxDepth);
  }

  const testProbs = testRows.map((r) => model.predict(r.vec).prob);
  const testLabels = testRows.map((r) => r.label);
  const evalOut = computeMetricsAndCurves(testProbs, testLabels, threshold);

  // Also compute constant base-rate baseline on the exact same test split for honest comparison
  const baseProbs = testRows.map(() => trainBaseRate);
  const baseOut = computeMetricsAndCurves(baseProbs, testLabels, threshold);

  const featureImportance = fKeys
    .map((k, j) => ({
      feature: k,
      label: fLabels[j],
      importance: Number((model.importances[j] ?? 0).toFixed(4)),
    }))
    .sort((a, b) => b.importance - a.importance);

  const timeline =
    targets.length === 1
      ? testRows.slice(-120).map((r, i) => ({
          date: r.date,
          prob: Number(testProbs[Math.max(0, testRows.length - 120) + i].toFixed(4)),
          actualLabel: r.label,
        }))
      : [];

  return {
    config: {
      scope: scopeUpper === 'UNIVERSE' || !scopeUpper ? `Universe (${targets.length} stocks)` : targets[0].symbol,
      symbolsCount: targets.length,
      modelName,
      forwardDays,
      trainRatio,
      purgeDays,
      threshold,
      l2Lambda,
      nTrees,
      maxDepth,
      learningRate,
      featureKeys: fKeys,
    },
    splits: {
      trainSamples: trainRows.length,
      trainPositives: trainY.filter((y) => y === 1).length,
      trainBaseRate: Number(trainBaseRate.toFixed(4)),
      trainDateRange: [sortedDates[0], trainCutoff],
      testSamples: testRows.length,
      testPositives: testLabels.filter((y) => y === 1).length,
      testBaseRate: evalOut.metrics.baseRate,
      testDateRange: [testStart, sortedDates[sortedDates.length - 1]],
    },
    trainThresholds: {
      amihudQ95: Number(amihudQ95.toFixed(3)),
      turnQ10: Number(turnQ10.toFixed(3)),
      volQ85: Number(volQ85.toFixed(3)),
      scoreQ85: Number(scoreQ85.toFixed(2)),
      scoreQ80: Number(scoreQ80.toFixed(2)),
    },
    metrics: evalOut.metrics,
    baselineMetrics: baseOut.metrics,
    confusionMatrix: evalOut.confusionMatrix,
    rocCurve: evalOut.rocCurve,
    prCurve: evalOut.prCurve,
    calibrationCurve: evalOut.calibrationCurve,
    probHistogram: evalOut.probHistogram,
    featureImportance,
    timeline,
  };
}

