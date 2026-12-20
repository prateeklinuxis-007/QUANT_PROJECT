import { getStoredIndicators } from '../liquidity/engine.ts';
import { getStoredGarch } from '../volatility/garch.ts';

function createRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalSample(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function poissonSample(lambda: number, rng: () => number): number {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L && k < 25);
  return k - 1;
}

function mean(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function std(arr: number[], m?: number): number {
  if (arr.length < 2) return 0;
  const mu = m ?? mean(arr);
  return Math.sqrt(arr.reduce((s, v) => s + (v - mu) ** 2, 0) / (arr.length - 1));
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function computePercentileEnvelopes(allPaths: number[][], steps: number, decimals = 4) {
  const p5: number[] = [];
  const p25: number[] = [];
  const p50: number[] = [];
  const p75: number[] = [];
  const p95: number[] = [];
  const meanPath: number[] = [];

  for (let d = 0; d <= steps; d++) {
    const col = allPaths.map((pt) => pt[d]).sort((a, b) => a - b);
    p5.push(Number(quantile(col, 0.05).toFixed(decimals)));
    p25.push(Number(quantile(col, 0.25).toFixed(decimals)));
    p50.push(Number(quantile(col, 0.5).toFixed(decimals)));
    p75.push(Number(quantile(col, 0.75).toFixed(decimals)));
    p95.push(Number(quantile(col, 0.95).toFixed(decimals)));
    meanPath.push(Number(mean(col).toFixed(decimals)));
  }

  return { p5, p25, p50, p75, p95, meanPath };
}

function computeTerminalDistributionMetrics(finalValues: number[], s0: number) {
  const n = Math.max(finalValues.length, 1);
  const sortedPrices = [...finalValues].sort((a, b) => a - b);
  const simpleReturnsPct = finalValues.map((v) => ((v - s0) / Math.max(s0, 1e-8)) * 100);
  const sortedRetsPct = [...simpleReturnsPct].sort((a, b) => a - b);

  const mPrice = mean(finalValues);
  const sdPrice = std(finalValues, mPrice);
  const mRet = mean(simpleReturnsPct);
  const sdRet = Math.max(std(simpleReturnsPct, mRet), 1e-8);

  const skewness =
    simpleReturnsPct.reduce((acc, r) => acc + Math.pow((r - mRet) / sdRet, 3), 0) / n;
  const excessKurtosis =
    simpleReturnsPct.reduce((acc, r) => acc + Math.pow((r - mRet) / sdRet, 4), 0) / n - 3;

  const idx95 = Math.max(0, Math.floor(sortedRetsPct.length * 0.05));
  const idx99 = Math.max(0, Math.floor(sortedRetsPct.length * 0.01));
  const var95Pct = sortedRetsPct[idx95] ?? 0;
  const var99Pct = sortedRetsPct[idx99] ?? 0;
  const cvar95Slice = sortedRetsPct.slice(0, Math.max(1, idx95 + 1));
  const cvar99Slice = sortedRetsPct.slice(0, Math.max(1, idx99 + 1));
  const cvar95Pct = mean(cvar95Slice);
  const cvar99Pct = mean(cvar99Slice);

  return {
    nPaths: n,
    s0: Number(s0.toFixed(4)),
    meanPrice: Number(mPrice.toFixed(4)),
    medianPrice: Number(quantile(sortedPrices, 0.5).toFixed(4)),
    stdPrice: Number(sdPrice.toFixed(4)),
    minPrice: Number(sortedPrices[0].toFixed(4)),
    maxPrice: Number(sortedPrices[sortedPrices.length - 1].toFixed(4)),
    p5Price: Number(quantile(sortedPrices, 0.05).toFixed(4)),
    p10Price: Number(quantile(sortedPrices, 0.1).toFixed(4)),
    p25Price: Number(quantile(sortedPrices, 0.25).toFixed(4)),
    p75Price: Number(quantile(sortedPrices, 0.75).toFixed(4)),
    p90Price: Number(quantile(sortedPrices, 0.9).toFixed(4)),
    p95Price: Number(quantile(sortedPrices, 0.95).toFixed(4)),
    meanReturnPct: Number(mRet.toFixed(3)),
    stdReturnPct: Number(sdRet.toFixed(3)),
    skewness: Number(skewness.toFixed(4)),
    excessKurtosis: Number(excessKurtosis.toFixed(4)),
    var95Pct: Number(var95Pct.toFixed(3)),
    var99Pct: Number(var99Pct.toFixed(3)),
    cvar95Pct: Number(cvar95Pct.toFixed(3)),
    cvar99Pct: Number(cvar99Pct.toFixed(3)),
    probAboveSpotPct: Number(((finalValues.filter((v) => v > s0).length / n) * 100).toFixed(2)),
    probGain10Pct: Number(((simpleReturnsPct.filter((r) => r >= 10).length / n) * 100).toFixed(2)),
    probLoss10Pct: Number(((simpleReturnsPct.filter((r) => r <= -10).length / n) * 100).toFixed(2)),
  };
}

// Empirical Ornstein-Uhlenbeck OLS/AR(1) calibration from real observed series
export function calibrateOuParameters(symbol: string, targetSeries: 'liquidityScore' | 'realisedVol20' = 'liquidityScore') {
  const inds = getStoredIndicators(symbol);
  const raw =
    targetSeries === 'liquidityScore'
      ? inds.map((d) => d.liquidityScore).filter((v): v is number => Number.isFinite(v))
      : inds.map((d) => (d.realisedVol20 != null ? d.realisedVol20 * 100 : null)).filter((v): v is number => v != null && Number.isFinite(v));

  if (raw.length < 25) {
    return null;
  }

  const dt = 1 / 252; // 1 trading day in years
  const xPrev = raw.slice(0, -1);
  const xNext = raw.slice(1);
  const mx = mean(xPrev);
  const my = mean(xNext);
  const cov = xPrev.reduce((s, x, i) => s + (x - mx) * (xNext[i] - my), 0);
  const varX = xPrev.reduce((s, x) => s + (x - mx) ** 2, 0);
  const b = varX > 1e-10 ? Math.max(0.05, Math.min(0.995, cov / varX)) : 0.95;
  const a = my - b * mx;

  const residuals = xNext.map((y, i) => y - (a + b * xPrev[i]));
  const resVar = Math.max(std(residuals) ** 2, 1e-8);
  const ssTot = xNext.reduce((s, y) => s + (y - my) ** 2, 0);
  const ssRes = residuals.reduce((s, r) => s + r * r, 0);
  const r2 = ssTot > 1e-10 ? Math.max(0, 1 - ssRes / ssTot) : 0;

  const kappa = Math.max(0.1, -Math.log(b) / dt);
  const theta = a / (1 - b);
  const sigmaOu = Math.sqrt((resVar * 2 * kappa) / (1 - b * b));
  const halfLifeYears = Math.log(2) / kappa;
  const halfLifeDays = halfLifeYears * 252;
  const latest = raw[raw.length - 1];

  return {
    symbol,
    targetSeries,
    nObs: raw.length,
    latestValue: Number(latest.toFixed(4)),
    kappa: Number(kappa.toFixed(4)),
    theta: Number(theta.toFixed(4)),
    sigma: Number(sigmaOu.toFixed(4)),
    ar1Slope: Number(b.toFixed(5)),
    rSquared: Number(r2.toFixed(4)),
    halfLifeDays: Number(halfLifeDays.toFixed(2)),
    stationarityStd: Number((sigmaOu / Math.sqrt(2 * kappa)).toFixed(4)),
  };
}

export function simulateBrownianMotion(params: {
  nPaths: number;
  nSteps: number;
  horizonYears: number;
  seed: number;
}) {
  const nPaths = Math.max(5, Math.min(300, Number.isFinite(Number(params?.nPaths)) ? Math.round(Number(params.nPaths)) : 100));
  const nSteps = Math.max(10, Math.min(500, Number.isFinite(Number(params?.nSteps)) ? Math.round(Number(params.nSteps)) : 120));
  const T = Math.max(0.05, Math.min(5, Number.isFinite(Number(params?.horizonYears)) ? Number(params.horizonYears) : 1));
  const seed = Number.isFinite(Number(params?.seed)) ? Number(params.seed) : 42;
  const dt = T / nSteps;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(seed);

  const tGrid = Array.from({ length: nSteps + 1 }, (_, i) => Number((i * dt).toFixed(5)));
  const paths: number[][] = [];
  const qvPaths: number[][] = [];
  const increments: number[] = [];

  for (let p = 0; p < nPaths; p++) {
    const path = [0];
    const qvPath = [0];
    for (let s = 1; s <= nSteps; s++) {
      const dW = sqrtDt * normalSample(rng);
      if (increments.length < 6000) increments.push(Number(dW.toFixed(5)));
      path.push(Number((path[s - 1] + dW).toFixed(5)));
      qvPath.push(Number((qvPath[s - 1] + dW * dW).toFixed(5)));
    }
    paths.push(path);
    qvPaths.push(qvPath);
  }

  const empiricalMeanByTime: number[] = [];
  const empiricalVarByTime: number[] = [];
  const empiricalQvMeanByTime: number[] = [];
  const theoreticalVarByTime = tGrid.map((t) => Number(t.toFixed(5)));

  for (let s = 0; s <= nSteps; s++) {
    const vals = paths.map((p) => p[s]);
    const qvs = qvPaths.map((q) => q[s]);
    const m = mean(vals);
    empiricalMeanByTime.push(Number(m.toFixed(5)));
    empiricalVarByTime.push(Number((std(vals, m) ** 2).toFixed(5)));
    empiricalQvMeanByTime.push(Number(mean(qvs).toFixed(5)));
  }

  const finals = paths.map((p) => p[nSteps]);
  const sortedFinals = [...finals].sort((a, b) => a - b);
  const incMean = mean(increments);
  const incStd = std(increments, incMean);

  return {
    tGrid,
    paths: paths.slice(0, 35),
    qvPaths: qvPaths.slice(0, 20),
    allFinalValues: finals,
    increments,
    empiricalMeanByTime,
    empiricalVarByTime,
    empiricalQvMeanByTime,
    theoreticalVarByTime,
    dt: Number(dt.toFixed(6)),
    theoreticalIncrementStd: Number(sqrtDt.toFixed(5)),
    empiricalIncrementStd: Number(incStd.toFixed(5)),
    empiricalIncrementMean: Number(incMean.toFixed(6)),
    terminalStats: {
      theoreticalMean: 0,
      empiricalMean: Number(mean(finals).toFixed(5)),
      theoreticalStd: Number(Math.sqrt(T).toFixed(5)),
      empiricalStd: Number(std(finals).toFixed(5)),
      p5: Number(quantile(sortedFinals, 0.05).toFixed(5)),
      p50: Number(quantile(sortedFinals, 0.5).toFixed(5)),
      p95: Number(quantile(sortedFinals, 0.95).toFixed(5)),
      meanQuadraticVariationT: empiricalQvMeanByTime[nSteps],
      theoreticalQuadraticVariationT: Number(T.toFixed(5)),
    },
  };
}

export function simulateGeneralSde(params: {
  sdeType: 'arithmetic' | 'ornstein_uhlenbeck' | 'cir' | 'gbm';
  x0: number;
  driftParam: number; // mu or kappa
  diffusionParam: number; // sigma
  meanReversionLevel?: number; // theta
  nPaths: number;
  nSteps: number;
  horizonYears: number;
  seed: number;
}) {
  const validTypes = ['arithmetic', 'ornstein_uhlenbeck', 'cir', 'gbm'] as const;
  const sdeType = validTypes.includes(params?.sdeType) ? params.sdeType : null;
  if (!sdeType) {
    throw new Error('sdeType must be one of: arithmetic, ornstein_uhlenbeck, cir, gbm.');
  }
  const x0 = Number(params?.x0);
  if (!Number.isFinite(x0)) {
    throw new Error('x0 must be a finite number.');
  }
  const nPaths = Math.max(10, Math.min(400, Number.isFinite(Number(params?.nPaths)) ? Math.round(Number(params.nPaths)) : 100));
  const nSteps = Math.max(10, Math.min(360, Number.isFinite(Number(params?.nSteps)) ? Math.round(Number(params.nSteps)) : 100));
  const T = Math.max(0.05, Math.min(5, Number.isFinite(Number(params?.horizonYears)) ? Number(params.horizonYears) : 1));
  const seed = Number.isFinite(Number(params?.seed)) ? Number(params.seed) : 42;
  const dt = T / nSteps;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(seed);
  const tGrid = Array.from({ length: nSteps + 1 }, (_, i) => Number((i * dt).toFixed(4)));
  const kappa = Number.isFinite(Number(params?.driftParam)) ? Number(params.driftParam) : 0.1;
  const theta = Number.isFinite(Number(params?.meanReversionLevel)) ? Number(params.meanReversionLevel) : x0;
  const sigma = Math.max(0, Number.isFinite(Number(params?.diffusionParam)) ? Number(params.diffusionParam) : 0.2);

  const allPaths: number[][] = [];
  for (let p = 0; p < nPaths; p++) {
    const path = [x0];
    for (let s = 1; s <= nSteps; s++) {
      const x = path[s - 1];
      const dW = sqrtDt * normalSample(rng);
      let a = 0;
      let b = 0;
      if (sdeType === 'arithmetic') {
        a = kappa;
        b = sigma;
      } else if (sdeType === 'ornstein_uhlenbeck') {
        a = kappa * (theta - x);
        b = sigma;
      } else if (sdeType === 'cir') {
        a = kappa * (theta - Math.max(x, 0));
        b = sigma * Math.sqrt(Math.max(x, 0));
      } else {
        a = kappa * x;
        b = sigma * x;
      }
      const nextX = x + a * dt + b * dW;
      const safeNext = Number.isFinite(nextX) ? nextX : x;
      path.push(
        Number(
          (sdeType === 'cir' || sdeType === 'gbm'
            ? Math.max(safeNext, 1e-6)
            : safeNext
          ).toFixed(4)
        )
      );
    }
    allPaths.push(path);
  }

  const envelopes = computePercentileEnvelopes(allPaths, nSteps, 4);
  const finals = allPaths.map((p) => p[nSteps]);
  const sortedFinals = [...finals].sort((a, b) => a - b);

  const theoreticalMeanPath = tGrid.map((t) => {
    if (sdeType === 'ornstein_uhlenbeck' || sdeType === 'cir') {
      return Number((theta + (x0 - theta) * Math.exp(-kappa * t)).toFixed(4));
    }
    if (sdeType === 'gbm') {
      return Number((x0 * Math.exp(kappa * t)).toFixed(4));
    }
    return Number((x0 + kappa * t).toFixed(4));
  });

  const m = mean(finals);
  const sd = std(finals, m);
  return {
    tGrid,
    paths: allPaths.slice(0, 30),
    envelopes,
    theoreticalMeanPath,
    finals,
    stats: {
      nPaths,
      nSteps,
      dt: Number(dt.toFixed(6)),
      x0: Number(x0.toFixed(4)),
      meanFinal: Number(m.toFixed(4)),
      medianFinal: Number(quantile(sortedFinals, 0.5).toFixed(4)),
      stdFinal: Number(sd.toFixed(4)),
      p5Final: Number(quantile(sortedFinals, 0.05).toFixed(4)),
      p25Final: Number(quantile(sortedFinals, 0.25).toFixed(4)),
      p75Final: Number(quantile(sortedFinals, 0.75).toFixed(4)),
      p95Final: Number(quantile(sortedFinals, 0.95).toFixed(4)),
      minFinal: Number(sortedFinals[0].toFixed(4)),
      maxFinal: Number(sortedFinals[sortedFinals.length - 1].toFixed(4)),
      theoreticalMeanFinal: theoreticalMeanPath[nSteps],
      halfLifeDays:
        (sdeType === 'ornstein_uhlenbeck' || sdeType === 'cir') && kappa > 0
          ? Number(((Math.log(2) / kappa) * 252).toFixed(2))
          : null,
    },
  };
}

export function simulateGbmAndIto(params: {
  s0: number;
  mu: number; // annual drift e.g. 0.12
  sigma: number; // annual vol e.g. 0.25
  horizonDays: number;
  nPaths: number;
  seed: number;
}) {
  const nPaths = Math.max(10, Math.min(1000, params.nPaths));
  const steps = Math.max(5, Math.min(504, params.horizonDays));
  const dt = 1 / 252;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(params.seed);
  const { s0, mu, sigma } = params;
  const itoLogDrift = mu - 0.5 * sigma * sigma;

  const dayGrid = Array.from({ length: steps + 1 }, (_, i) => i);
  const expectedPath = dayGrid.map((d) => Number((s0 * Math.exp(mu * d * dt)).toFixed(4)));
  const medianPath = dayGrid.map((d) => Number((s0 * Math.exp(itoLogDrift * d * dt)).toFixed(4)));

  const allPaths: number[][] = [];
  const qvLogPaths: number[][] = [];
  const finalPrices: number[] = [];
  const logReturns: number[] = [];
  const simulatedDailyLogRets: number[] = [];

  for (let p = 0; p < nPaths; p++) {
    const path = [s0];
    const qvPath = [0];
    for (let d = 1; d <= steps; d++) {
      const z = normalSample(rng);
      const rLog = itoLogDrift * dt + sigma * sqrtDt * z;
      if (simulatedDailyLogRets.length < 6000) simulatedDailyLogRets.push(rLog);
      path.push(Number((path[d - 1] * Math.exp(rLog)).toFixed(4)));
      qvPath.push(Number((qvPath[d - 1] + rLog * rLog).toFixed(6)));
    }
    allPaths.push(path);
    if (p < 25) qvLogPaths.push(qvPath);
    const fin = path[steps];
    finalPrices.push(fin);
    logReturns.push(Math.log(fin / s0));
  }

  const envelopes = computePercentileEnvelopes(allPaths, steps, 4);
  const qvTheoPath = dayGrid.map((d) => Number((sigma * sigma * d * dt).toFixed(6)));
  const qvEmpMeanPath = dayGrid.map((_, d) =>
    Number(mean(qvLogPaths.map((qp) => qp[d])).toFixed(6))
  );

  const empAnnualLogDrift = mean(logReturns) / (steps * dt);
  const empMeanPrice = mean(finalPrices);
  const theoMeanPrice = expectedPath[steps];

  return {
    dayGrid,
    paths: allPaths.slice(0, 40),
    envelopes,
    expectedPath,
    medianPath,
    finalPrices,
    logReturns,
    simulatedDailyLogRets,
    qvLogPaths,
    qvTheoPath,
    qvEmpMeanPath,
    distributionMetrics: computeTerminalDistributionMetrics(finalPrices, s0),
    itoComparison: {
      theoreticalArithmeticDrift: mu,
      itoLogDrift: Number(itoLogDrift.toFixed(6)),
      itoCorrectionTerm: Number((-0.5 * sigma * sigma).toFixed(6)),
      empiricalMeanFinalPrice: Number(empMeanPrice.toFixed(4)),
      theoreticalExpectedFinalPrice: theoMeanPrice,
      empiricalAnnualizedLogDrift: Number(empAnnualLogDrift.toFixed(6)),
      theoreticalSigmaSquaredT: qvTheoPath[steps],
      empiricalMeanQuadVarT: qvEmpMeanPath[steps],
    },
  };
}

// Merton Jump-Diffusion: dS/S = (mu - lambda * k)dt + sigma dW + (Y - 1)dN
export function simulateJumpDiffusion(params: {
  s0: number;
  mu: number;
  sigma: number;
  jumpIntensityLambda: number; // expected jumps per year (e.g. 4.0)
  jumpMeanLog: number; // mean jump log size (e.g. -0.04)
  jumpStdLog: number; // std of jump log size (e.g. 0.06)
  horizonDays: number;
  nPaths: number;
  seed: number;
}) {
  const nPaths = Math.max(20, Math.min(1000, params.nPaths));
  const steps = Math.max(5, Math.min(504, params.horizonDays));
  const dt = 1 / 252;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(params.seed);

  const { s0, mu, sigma, jumpIntensityLambda: lambda, jumpMeanLog: muJ, jumpStdLog: sigJ } = params;
  const k = Math.exp(muJ + 0.5 * sigJ * sigJ) - 1;
  const compensatedDrift = mu - lambda * k - 0.5 * sigma * sigma;

  const dayGrid = Array.from({ length: steps + 1 }, (_, i) => i);
  const allPaths: number[][] = [];
  const jumpCounts: number[] = [];

  for (let p = 0; p < nPaths; p++) {
    const path = [s0];
    let totalJumps = 0;
    for (let d = 1; d <= steps; d++) {
      const z = normalSample(rng);
      const nJumps = poissonSample(lambda * dt, rng);
      totalJumps += nJumps;
      let jumpSum = 0;
      for (let j = 0; j < nJumps; j++) {
        jumpSum += muJ + sigJ * normalSample(rng);
      }
      const rLog = compensatedDrift * dt + sigma * sqrtDt * z + jumpSum;
      path.push(Number((path[d - 1] * Math.exp(rLog)).toFixed(4)));
    }
    allPaths.push(path);
    jumpCounts.push(totalJumps);
  }

  const envelopes = computePercentileEnvelopes(allPaths, steps, 4);
  const finalPrices = allPaths.map((p) => p[steps]);
  const totalReturnsPct = finalPrices.map((v) => Number((((v - s0) / s0) * 100).toFixed(3)));

  return {
    dayGrid,
    paths: allPaths.slice(0, 35),
    envelopes,
    finalPrices,
    totalReturnsPct,
    avgJumpsPerPath: Number(mean(jumpCounts).toFixed(3)),
    jumpCompensatorK: Number(k.toFixed(5)),
    distributionMetrics: computeTerminalDistributionMetrics(finalPrices, s0),
  };
}

// Heston Stochastic Volatility: dS = mu S dt + sqrt(v) S dW1, dv = kappa (theta - v) dt + xi sqrt(v) dW2
export function simulateHestonModel(params: {
  s0: number;
  mu: number;
  v0: number; // initial variance (e.g. sigma0^2)
  theta: number; // long-run variance
  kappa: number; // mean-reversion speed
  xi: number; // vol-of-vol
  rho: number; // correlation [-0.95, 0.95] (leverage effect typically negative e.g. -0.6)
  horizonDays: number;
  nPaths: number;
  seed: number;
}) {
  const nPaths = Math.max(20, Math.min(1000, params.nPaths));
  const steps = Math.max(5, Math.min(504, params.horizonDays));
  const dt = 1 / 252;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(params.seed);

  const { s0, mu, v0, theta, kappa, xi, rho } = params;
  const clampedRho = Math.max(-0.98, Math.min(0.98, rho));
  const orthoScale = Math.sqrt(1 - clampedRho * clampedRho);
  const fellerRatio = (2 * kappa * theta) / Math.max(xi * xi, 1e-8);

  const dayGrid = Array.from({ length: steps + 1 }, (_, i) => i);
  const allPricePaths: number[][] = [];
  const allVolPathsPct: number[][] = [];

  for (let p = 0; p < nPaths; p++) {
    const pricePath = [s0];
    const volPath = [Number((Math.sqrt(Math.max(v0, 1e-8)) * 100).toFixed(3))];
    let v = Math.max(v0, 1e-6);

    for (let d = 1; d <= steps; d++) {
      const z1 = normalSample(rng);
      const z2 = normalSample(rng);
      const zVol = clampedRho * z1 + orthoScale * z2;

      const vPos = Math.max(v, 0);
      const sqrtV = Math.sqrt(vPos);
      const rLog = (mu - 0.5 * vPos) * dt + sqrtV * sqrtDt * z1;
      pricePath.push(Number((pricePath[d - 1] * Math.exp(rLog)).toFixed(4)));

      // Full truncation Euler scheme for variance positivity
      v = Math.max(1e-6, v + kappa * (theta - vPos) * dt + xi * sqrtV * sqrtDt * zVol);
      volPath.push(Number((Math.sqrt(v) * 100).toFixed(3)));
    }
    allPricePaths.push(pricePath);
    allVolPathsPct.push(volPath);
  }

  const priceEnvelopes = computePercentileEnvelopes(allPricePaths, steps, 4);
  const volEnvelopesPct = computePercentileEnvelopes(allVolPathsPct, steps, 3);
  const finalPrices = allPricePaths.map((p) => p[steps]);
  const totalReturnsPct = finalPrices.map((v) => Number((((v - s0) / s0) * 100).toFixed(3)));

  return {
    dayGrid,
    pricePaths: allPricePaths.slice(0, 30),
    volPathsPct: allVolPathsPct.slice(0, 25),
    priceEnvelopes,
    volEnvelopesPct,
    finalPrices,
    totalReturnsPct,
    fellerRatio: Number(fellerRatio.toFixed(4)),
    fellerSatisfied: fellerRatio >= 1,
    distributionMetrics: computeTerminalDistributionMetrics(finalPrices, s0),
  };
}

export function compareEmpiricalVsGbm(symbol: string, seed = 42) {
  const inds = getStoredIndicators(symbol);
  const actualRets = inds.map((d) => d.logReturn).filter((v): v is number => v != null);
  if (actualRets.length < 30) {
    return null;
  }

  const muDaily = mean(actualRets);
  const sigDaily = std(actualRets, muDaily);
  const muAnnual = muDaily * 252;
  const sigAnnual = sigDaily * Math.sqrt(252);

  const rng = createRng(seed);
  const simRets = actualRets.map(() => muDaily + sigDaily * normalSample(rng));

  const sortedAct = [...actualRets].sort((a, b) => a - b);
  const sortedSim = [...simRets].sort((a, b) => a - b);

  // Moments of actual returns
  const m = muDaily;
  const s = Math.max(sigDaily, 1e-8);
  const skew =
    actualRets.reduce((acc, r) => acc + Math.pow((r - m) / s, 3), 0) / actualRets.length;
  const excessKurtosis =
    actualRets.reduce((acc, r) => acc + Math.pow((r - m) / s, 4), 0) / actualRets.length - 3;

  // Jarque-Bera statistic
  const n = actualRets.length;
  const jarqueBera = (n / 6) * (skew * skew + (excessKurtosis * excessKurtosis) / 4);

  // Tail event comparison beyond +-2 sigma and +-3 sigma
  const act2Sig = actualRets.filter((r) => Math.abs(r - m) > 2 * s).length / n;
  const sim2Sig = simRets.filter((r) => Math.abs(r - m) > 2 * s).length / simRets.length;
  const act3Sig = actualRets.filter((r) => Math.abs(r - m) > 3 * s).length / n;
  const sim3Sig = simRets.filter((r) => Math.abs(r - m) > 3 * s).length / simRets.length;

  const actNeg1Pct = actualRets.filter((r) => r <= -0.01).length / n;
  const simNeg1Pct = simRets.filter((r) => r <= -0.01).length / simRets.length;
  const actNeg3Pct = actualRets.filter((r) => r <= -0.03).length / n;
  const simNeg3Pct = simRets.filter((r) => r <= -0.03).length / simRets.length;

  // Empirical 1-day VaR/CVaR (95%)
  const v95Idx = Math.max(0, Math.floor(sortedAct.length * 0.05));
  const empVar95 = sortedAct[v95Idx] * 100;
  const empCvar95 = mean(sortedAct.slice(0, v95Idx + 1)) * 100;
  const gbmVar95 = (muDaily - 1.64485 * sigDaily) * 100;
  const gbmCvar95 = (muDaily - 2.0627 * sigDaily) * 100;

  // Q-Q pairs at 50 quantile levels
  const qqPoints = Array.from({ length: 50 }, (_, i) => {
    const q = (i + 0.5) / 50;
    return {
      theoretical: Number((quantile(sortedSim, q) * 100).toFixed(4)),
      empirical: Number((quantile(sortedAct, q) * 100).toFixed(4)),
    };
  });

  // Kolmogorov-Smirnov max CDF divergence D
  let ksMaxD = 0;
  for (let i = 0; i < sortedAct.length; i++) {
    const fEmp = (i + 1) / sortedAct.length;
    const z = (sortedAct[i] - m) / s;
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const poly =
      t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    const normPdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    const fNorm = z >= 0 ? 1 - normPdf * poly : normPdf * poly;
    ksMaxD = Math.max(ksMaxD, Math.abs(fEmp - fNorm));
  }

  return {
    symbol,
    nObs: actualRets.length,
    muDaily: Number(muDaily.toFixed(6)),
    sigmaDaily: Number(sigDaily.toFixed(6)),
    muAnnual: Number(muAnnual.toFixed(5)),
    sigmaAnnual: Number(sigAnnual.toFixed(5)),
    actualPctReturns: actualRets.map((r) => Number((r * 100).toFixed(4))),
    simPctReturns: simRets.map((r) => Number((r * 100).toFixed(4))),
    qqPoints,
    skewness: Number(skew.toFixed(4)),
    excessKurtosis: Number(excessKurtosis.toFixed(4)),
    jarqueBeraStat: Number(jarqueBera.toFixed(2)),
    ksMaxD: Number(ksMaxD.toFixed(4)),
    tailProb2Sigma: { actual: Number((act2Sig * 100).toFixed(2)), gbm: Number((sim2Sig * 100).toFixed(2)) },
    tailProb3Sigma: { actual: Number((act3Sig * 100).toFixed(2)), gbm: Number((sim3Sig * 100).toFixed(2)) },
    drawdownDailyProbs: {
      leNeg1Pct: { actual: Number((actNeg1Pct * 100).toFixed(2)), gbm: Number((simNeg1Pct * 100).toFixed(2)) },
      leNeg3Pct: { actual: Number((actNeg3Pct * 100).toFixed(2)), gbm: Number((simNeg3Pct * 100).toFixed(2)) },
    },
    oneDayVar95: { empiricalPct: Number(empVar95.toFixed(3)), gbmNormalPct: Number(gbmVar95.toFixed(3)) },
    oneDayCvar95: { empiricalPct: Number(empCvar95.toFixed(3)), gbmNormalPct: Number(gbmCvar95.toFixed(3)) },
  };
}

export function runMonteCarloScenario(params: {
  symbol: string;
  scenarioType: 'gbm' | 'garch_dynamic' | 'high_vol_stress' | 'adverse_shock' | 'jump_diffusion';
  s0?: number;
  driftAnnual?: number;
  volAnnual?: number;
  horizonDays: number;
  nPaths: number;
  shockMagnitudePct?: number; // e.g. -8% shock on day 2
  jumpIntensityLambda?: number;
  seed: number;
}) {
  const inds = getStoredIndicators(params.symbol);
  const garch = getStoredGarch(params.symbol);
  const latestInd = inds[inds.length - 1];

  const s0 = params.s0 ?? latestInd?.close ?? 1000;
  const baseVol = params.volAnnual ?? latestInd?.realisedVol20 ?? 0.24;
  const mu = params.driftAnnual ?? 0.08;
  const steps = Math.max(5, Math.min(252, params.horizonDays));
  const nPaths = Math.max(50, Math.min(1000, params.nPaths));
  const dt = 1 / 252;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(params.seed);

  const dayGrid = Array.from({ length: steps + 1 }, (_, i) => i);
  const allPaths: number[][] = [];
  const finalVols: number[] = [];

  const omega = garch?.omega ?? ((baseVol * baseVol) / 252) * 0.05;
  const alpha = garch?.alpha ?? 0.09;
  const beta = garch?.beta ?? 0.86;
  const initCondVar = ((garch?.condVolAnnual[garch.condVolAnnual.length - 1] ?? baseVol) ** 2) / 252;

  const lambda = params.jumpIntensityLambda ?? 4.0;
  const muJ = -0.035;
  const sigJ = 0.055;
  const kJump = Math.exp(muJ + 0.5 * sigJ * sigJ) - 1;

  for (let p = 0; p < nPaths; p++) {
    const path = [s0];
    let varT = initCondVar;
    let epsPrev = 0;
    for (let d = 1; d <= steps; d++) {
      const z = normalSample(rng);
      let stepVolAnnual = baseVol;
      if (params.scenarioType === 'garch_dynamic') {
        varT = Math.max(omega + alpha * epsPrev * epsPrev + beta * varT, 1e-10);
        stepVolAnnual = Math.sqrt(varT * 252);
      } else if (params.scenarioType === 'high_vol_stress') {
        stepVolAnnual = baseVol * 1.75;
      }

      let rLog = (mu - 0.5 * stepVolAnnual * stepVolAnnual) * dt + stepVolAnnual * sqrtDt * z;
      if (params.scenarioType === 'jump_diffusion') {
        const nJumps = poissonSample(lambda * dt, rng);
        let jSum = 0;
        for (let j = 0; j < nJumps; j++) jSum += muJ + sigJ * normalSample(rng);
        rLog = (mu - lambda * kJump - 0.5 * stepVolAnnual * stepVolAnnual) * dt + stepVolAnnual * sqrtDt * z + jSum;
      } else if (params.scenarioType === 'adverse_shock' && d === 2) {
        rLog += (params.shockMagnitudePct ?? -8) / 100;
      }
      epsPrev = rLog - mu * dt;
      path.push(Number((path[d - 1] * Math.exp(rLog)).toFixed(4)));
      if (d === steps) finalVols.push(Number((stepVolAnnual * 100).toFixed(3)));
    }
    allPaths.push(path);
  }

  const percentiles = computePercentileEnvelopes(allPaths, steps, 4);
  const finalValues = allPaths.map((p) => p[steps]);
  const simTotalReturnsPct = finalValues.map((v) => Number((((v - s0) / s0) * 100).toFixed(3)));
  const distributionMetrics = computeTerminalDistributionMetrics(finalValues, s0);

  // Empirical volatility-to-liquidity relationship from actual stock history
  const empiricalVolLiqPairs = inds
    .filter((d) => d.realisedVol20 != null)
    .slice(-180)
    .map((d) => ({
      date: d.date,
      volPct: Number((d.realisedVol20! * 100).toFixed(3)),
      liquidityScore: d.liquidityScore,
      amihud: d.amihud ?? 0,
    }));

  // Simple OLS slope between historical 20d Vol (%) and LiquidityScore
  let volLiqSlope = 0;
  let volLiqIntercept = 30;
  let volLiqR2 = 0;
  if (empiricalVolLiqPairs.length >= 20) {
    const xs = empiricalVolLiqPairs.map((p) => p.volPct);
    const ys = empiricalVolLiqPairs.map((p) => p.liquidityScore);
    const mx = mean(xs);
    const my = mean(ys);
    const num = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
    const denX = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const denY = ys.reduce((s, y) => s + (y - my) ** 2, 0);
    if (denX > 1e-8) {
      volLiqSlope = num / denX;
      volLiqIntercept = my - volLiqSlope * mx;
      volLiqR2 = denY > 1e-8 ? (num * num) / (denX * denY) : 0;
    }
  }

  const meanSimVolPct = mean(finalVols);
  const impliedConditionalLiqScore = Math.max(0, Math.min(100, volLiqIntercept + volLiqSlope * meanSimVolPct));

  return {
    symbol: params.symbol,
    scenarioType: params.scenarioType,
    assumptions: {
      s0,
      driftAnnual: mu,
      baseVolAnnual: baseVol,
      horizonDays: steps,
      nPaths,
      shockMagnitudePct: params.scenarioType === 'adverse_shock' ? (params.shockMagnitudePct ?? -8) : 0,
      seed: params.seed,
    },
    dayGrid,
    samplePaths: allPaths.slice(0, 35),
    percentiles,
    finalValues,
    simTotalReturnsPct,
    finalVols,
    distributionMetrics,
    empiricalVolLiqMapping: {
      pairs: empiricalVolLiqPairs,
      slope: Number(volLiqSlope.toFixed(4)),
      intercept: Number(volLiqIntercept.toFixed(4)),
      rSquared: Number(volLiqR2.toFixed(4)),
      impliedConditionalLiquidityScore: Number(impliedConditionalLiqScore.toFixed(2)),
      disclaimer:
        'Empirical linear sensitivity mapping historical realised volatility to liquidity condition score. GBM price paths alone do not independently predict liquidity stress.',
    },
  };
}
