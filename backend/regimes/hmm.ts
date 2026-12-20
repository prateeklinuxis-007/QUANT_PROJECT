import { db } from '../database/db.ts';
import { getStoredIndicators } from '../liquidity/engine.ts';
import { RegimeModelResult, RegimeStateStat } from '../types.ts';

function mean(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function std(arr: number[], m?: number): number {
  if (arr.length < 2) return 1;
  const mu = m ?? mean(arr);
  return Math.max(Math.sqrt(arr.reduce((s, v) => s + (v - mu) ** 2, 0) / (arr.length - 1)), 1e-6);
}

// 3-State Diagonal Gaussian Hidden Markov Model via Baum-Welch EM + Forward-Backward
export function fitGaussianHmm(symbol: string, nStates = 3): RegimeModelResult {
  const inds = getStoredIndicators(symbol).filter(
    (d) => d.logReturn != null && d.realisedVol20 != null && d.amihud != null && d.relVolume20 != null
  );
  const T = inds.length;
  if (T < 40) {
    const validScores = inds.filter((d) => !d.isWarmup).map((d) => d.liquidityScore);
    const validRets = inds.map((d) => d.logReturn ?? 0);
    const validVols = inds.map((d) => d.realisedVol20 ?? 0);
    const validAmi = inds.map((d) => d.amihud ?? 0);
    const validRv = inds.map((d) => d.relVolume20 ?? 0);
    return {
      symbol,
      dates: inds.map((d) => d.date),
      states: inds.map(() => 0),
      stateProbs: inds.map(() => [0, 0, 0]),
      transitionMatrix: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      stateStats: [
        {
          stateIndex: 0,
          label: `Insufficient History (${T}/40 sessions required)`,
          count: T,
          sharePct: T > 0 ? 100 : 0,
          meanReturnAnnual: validRets.length ? Number((mean(validRets) * 252 * 100).toFixed(2)) : 0,
          meanVolAnnual: validVols.length ? Number((mean(validVols) * 100).toFixed(2)) : 0,
          meanAmihud: validAmi.length ? Number(mean(validAmi).toFixed(5)) : 0,
          meanRelVol: validRv.length ? Number(mean(validRv).toFixed(3)) : 0,
          meanLiquidityScore: validScores.length ? Number(mean(validScores).toFixed(1)) : 0,
          avgDurationSessions: T,
        },
      ],
      durationsByState: [[T], [], []],
      insufficientHistory: true,
    };
  }

  // Feature matrix: [|return|, realisedVol20, log(amihud+1e-9), relVolume20]
  const rawFeats = inds.map((d) => [
    Math.abs(d.logReturn!),
    d.realisedVol20!,
    Math.log(Math.max(d.amihud!, 1e-9)),
    d.relVolume20!,
  ]);
  const D = 4;

  // Standardize features
  const means = Array.from({ length: D }, (_, j) => mean(rawFeats.map((r) => r[j])));
  const stds = Array.from({ length: D }, (_, j) => std(rawFeats.map((r) => r[j]), means[j]));
  const X = rawFeats.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));

  // Initialize state centroids by volatility + liquidity score quantiles
  const sortedByScore = inds.map((d, idx) => ({ score: d.liquidityScore, idx })).sort((a, b) => a.score - b.score);
  const K = nStates;
  let mu: number[][] = [];
  let vars: number[][] = [];
  for (let k = 0; k < K; k++) {
    const start = Math.floor((k * T) / K);
    const end = Math.floor(((k + 1) * T) / K);
    const chunk = sortedByScore.slice(start, end).map((item) => X[item.idx]);
    mu.push(Array.from({ length: D }, (_, j) => mean(chunk.map((c) => c[j]))));
    vars.push(Array.from({ length: D }, (_, j) => Math.max(std(chunk.map((c) => c[j])) ** 2, 0.15)));
  }

  let pi = Array(K).fill(1 / K);
  let A: number[][] = Array.from({ length: K }, (_, i) =>
    Array.from({ length: K }, (__, j) => (i === j ? 0.90 : 0.10 / (K - 1)))
  );

  const gaussianDensity = (x: number[], k: number): number => {
    let logP = 0;
    for (let j = 0; j < D; j++) {
      const v = Math.max(vars[k][j], 0.08);
      logP += -0.5 * (Math.log(2 * Math.PI * v) + ((x[j] - mu[k][j]) ** 2) / v);
    }
    return Math.exp(Math.max(logP, -50));
  };

  let gamma: number[][] = Array.from({ length: T }, () => Array(K).fill(1 / K));

  // Baum-Welch EM (25 iterations)
  for (let iter = 0; iter < 25; iter++) {
    const B: number[][] = X.map((x) => Array.from({ length: K }, (_, k) => Math.max(gaussianDensity(x, k), 1e-25)));

    // Forward pass with scaling
    const alpha: number[][] = Array.from({ length: T }, () => Array(K).fill(0));
    const cScale = new Array<number>(T).fill(1);

    for (let k = 0; k < K; k++) alpha[0][k] = pi[k] * B[0][k];
    cScale[0] = Math.max(alpha[0].reduce((a, b) => a + b, 0), 1e-30);
    for (let k = 0; k < K; k++) alpha[0][k] /= cScale[0];

    for (let t = 1; t < T; t++) {
      let sum = 0;
      for (let j = 0; j < K; j++) {
        let acc = 0;
        for (let i = 0; i < K; i++) acc += alpha[t - 1][i] * A[i][j];
        alpha[t][j] = acc * B[t][j];
        sum += alpha[t][j];
      }
      cScale[t] = Math.max(sum, 1e-30);
      for (let j = 0; j < K; j++) alpha[t][j] /= cScale[t];
    }

    // Backward pass with same scaling
    const beta: number[][] = Array.from({ length: T }, () => Array(K).fill(1));
    for (let t = T - 2; t >= 0; t--) {
      for (let i = 0; i < K; i++) {
        let acc = 0;
        for (let j = 0; j < K; j++) {
          acc += A[i][j] * B[t + 1][j] * beta[t + 1][j];
        }
        beta[t][i] = acc / Math.max(cScale[t + 1], 1e-30);
      }
    }

    // Posterior gamma and xi
    for (let t = 0; t < T; t++) {
      let denom = 0;
      for (let k = 0; k < K; k++) {
        gamma[t][k] = alpha[t][k] * beta[t][k];
        denom += gamma[t][k];
      }
      denom = Math.max(denom, 1e-30);
      for (let k = 0; k < K; k++) gamma[t][k] /= denom;
    }

    const xiSum: number[][] = Array.from({ length: K }, () => Array(K).fill(1e-4));
    const gammaSum = new Array<number>(K).fill(1e-4);
    for (let t = 0; t < T - 1; t++) {
      let denom = 0;
      const tmp: number[][] = Array.from({ length: K }, () => Array(K).fill(0));
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          tmp[i][j] = alpha[t][i] * A[i][j] * B[t + 1][j] * beta[t + 1][j];
          denom += tmp[i][j];
        }
      }
      denom = Math.max(denom, 1e-30);
      for (let i = 0; i < K; i++) {
        gammaSum[i] += gamma[t][i];
        for (let j = 0; j < K; j++) {
          xiSum[i][j] += tmp[i][j] / denom;
        }
      }
    }

    // M-step
    pi = gamma[0].map((v) => Math.max(v, 1e-4));
    const piSum = pi.reduce((a, b) => a + b, 0);
    pi = pi.map((v) => v / piSum);

    for (let i = 0; i < K; i++) {
      const rowSum = xiSum[i].reduce((a, b) => a + b, 0);
      for (let j = 0; j < K; j++) {
        A[i][j] = xiSum[i][j] / Math.max(rowSum, 1e-8);
      }
    }

    for (let k = 0; k < K; k++) {
      const wSum = Math.max(gamma.reduce((s, g) => s + g[k], 0), 1e-6);
      for (let j = 0; j < D; j++) {
        let mVal = 0;
        for (let t = 0; t < T; t++) mVal += gamma[t][k] * X[t][j];
        mu[k][j] = mVal / wSum;

        let vVal = 0;
        for (let t = 0; t < T; t++) vVal += gamma[t][k] * (X[t][j] - mu[k][j]) ** 2;
        vars[k][j] = Math.max(vVal / wSum, 0.08);
      }
    }
  }

  // Hard state assignment via posterior argmax
  const rawStates = gamma.map((g) => {
    let bestK = 0;
    for (let k = 1; k < K; k++) if (g[k] > g[bestK]) bestK = k;
    return bestK;
  });

  // Compute empirical characteristics BEFORE assigning labels, then sort states by meanLiquidityScore ascending
  const rawSummary = Array.from({ length: K }, (_, k) => {
    const idxs = rawStates.map((s, t) => (s === k ? t : -1)).filter((t) => t >= 0);
    const meanScore = idxs.length ? mean(idxs.map((t) => inds[t].liquidityScore)) : 0;
    const meanVol = idxs.length ? mean(idxs.map((t) => inds[t].realisedVol20!)) : 0;
    return { k, count: idxs.length, meanScore, meanVol };
  });
  rawSummary.sort((a, b) => a.meanScore + a.meanVol * 20 - (b.meanScore + b.meanVol * 20));

  const permMap = new Map<number, number>();
  rawSummary.forEach((item, orderedIdx) => permMap.set(item.k, orderedIdx));

  const states = rawStates.map((s) => permMap.get(s)!);
  const stateProbs = gamma.map((g) => {
    const reordered = Array(K).fill(0);
    for (let k = 0; k < K; k++) reordered[permMap.get(k)!] = Number(g[k].toFixed(4));
    return reordered;
  });
  const transitionMatrix = Array.from({ length: K }, () => Array(K).fill(0));
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < K; j++) {
      transitionMatrix[permMap.get(i)!][permMap.get(j)!] = Number(A[i][j].toFixed(4));
    }
  }

  const durationsByState: number[][] = Array.from({ length: K }, () => []);
  let curS = states[0];
  let curLen = 1;
  for (let t = 1; t < T; t++) {
    if (states[t] === curS) {
      curLen++;
    } else {
      durationsByState[curS].push(curLen);
      curS = states[t];
      curLen = 1;
    }
  }
  durationsByState[curS].push(curLen);

  const labels = [
    'Regime 0: Low-Vol / Normal Liquidity',
    'Regime 1: Transitional / Elevated Vol',
    'Regime 2: High-Stress / Deteriorating Liquidity',
  ];

  const stateStats: RegimeStateStat[] = Array.from({ length: K }, (_, k) => {
    const idxs = states.map((s, t) => (s === k ? t : -1)).filter((t) => t >= 0);
    const durs = durationsByState[k];
    return {
      stateIndex: k,
      label: labels[k] ?? `Regime ${k}`,
      count: idxs.length,
      sharePct: Number(((idxs.length / T) * 100).toFixed(1)),
      meanReturnAnnual: idxs.length ? Number((mean(idxs.map((t) => inds[t].logReturn!)) * 252 * 100).toFixed(2)) : 0,
      meanVolAnnual: idxs.length ? Number((mean(idxs.map((t) => inds[t].realisedVol20!)) * 100).toFixed(2)) : 0,
      meanAmihud: idxs.length ? Number(mean(idxs.map((t) => inds[t].amihud!)).toFixed(5)) : 0,
      meanRelVol: idxs.length ? Number(mean(idxs.map((t) => inds[t].relVolume20!)).toFixed(3)) : 0,
      meanLiquidityScore: idxs.length ? Number(mean(idxs.map((t) => inds[t].liquidityScore)).toFixed(1)) : 0,
      avgDurationSessions: durs.length ? Number(mean(durs).toFixed(1)) : 0,
    };
  });

  return {
    symbol,
    dates: inds.map((d) => d.date),
    states,
    stateProbs,
    transitionMatrix,
    stateStats,
    durationsByState,
  };
}

export function computeAndStoreRegimes(symbol: string): RegimeModelResult {
  const res = fitGaussianHmm(symbol, 3);
  db.prepare(`
    INSERT INTO regimes (symbol, payload_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(symbol) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
  `).run(symbol, JSON.stringify(res), new Date().toISOString());
  return res;
}

export function getStoredRegimes(symbol: string): RegimeModelResult | null {
  const row = db.prepare(`SELECT payload_json FROM regimes WHERE symbol = ?`).get(symbol) as
    | { payload_json: string }
    | undefined;
  return row ? JSON.parse(row.payload_json) : null;
}
