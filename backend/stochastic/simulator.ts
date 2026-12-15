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

export function simulateBrownianMotion(params: {
  nPaths: number;
  nSteps: number;
  horizonYears: number;
  seed: number;
}) {
  const nPaths = Math.max(2, Math.min(200, params.nPaths));
  const nSteps = Math.max(10, Math.min(500, params.nSteps));
  const T = Math.max(0.05, Math.min(5, params.horizonYears));
  const dt = T / nSteps;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(params.seed);

  const tGrid = Array.from({ length: nSteps + 1 }, (_, i) => Number((i * dt).toFixed(5)));
  const paths: number[][] = [];
  const increments: number[] = [];

  for (let p = 0; p < nPaths; p++) {
    const path = [0];
    for (let s = 1; s <= nSteps; s++) {
      const dW = sqrtDt * normalSample(rng);
      if (increments.length < 5000) increments.push(Number(dW.toFixed(5)));
      path.push(Number((path[s - 1] + dW).toFixed(5)));
    }
    paths.push(path);
  }

  const empiricalMeanByTime: number[] = [];
  const empiricalVarByTime: number[] = [];
  const theoreticalVarByTime = tGrid.map((t) => Number(t.toFixed(5)));

  for (let s = 0; s <= nSteps; s++) {
    const vals = paths.map((p) => p[s]);
    const m = mean(vals);
    empiricalMeanByTime.push(Number(m.toFixed(5)));
    empiricalVarByTime.push(Number((std(vals, m) ** 2).toFixed(5)));
  }

  return {
    tGrid,
    paths: paths.slice(0, 30),
    allFinalValues: paths.map((p) => p[nSteps]),
    increments,
    empiricalMeanByTime,
    empiricalVarByTime,
    theoreticalVarByTime,
    dt,
    theoreticalIncrementStd: Number(sqrtDt.toFixed(5)),
    empiricalIncrementStd: Number(std(increments).toFixed(5)),
  };
}

export function simulateGeneralSde(params: {
  sdeType: 'arithmetic' | 'ornstein_uhlenbeck' | 'cir' | 'gbm';
  x0: number;
  driftParam: number; // mu or theta
  diffusionParam: number; // sigma
  meanReversionLevel?: number;
  nPaths: number;
  nSteps: number;
  horizonYears: number;
  seed: number;
}) {
  const nPaths = Math.max(2, Math.min(100, params.nPaths));
  const nSteps = Math.max(10, Math.min(300, params.nSteps));
  const dt = params.horizonYears / nSteps;
  const sqrtDt = Math.sqrt(dt);
  const rng = createRng(params.seed);
  const tGrid = Array.from({ length: nSteps + 1 }, (_, i) => Number((i * dt).toFixed(4)));
  const kappa = params.driftParam;
  const theta = params.meanReversionLevel ?? params.x0;
  const sigma = params.diffusionParam;

  const paths: number[][] = [];
  for (let p = 0; p < nPaths; p++) {
    const path = [params.x0];
    for (let s = 1; s <= nSteps; s++) {
      const x = path[s - 1];
      const dW = sqrtDt * normalSample(rng);
      let a = 0;
      let b = 0;
      if (params.sdeType === 'arithmetic') {
        a = kappa;
        b = sigma;
      } else if (params.sdeType === 'ornstein_uhlenbeck') {
        a = kappa * (theta - x);
        b = sigma;
      } else if (params.sdeType === 'cir') {
        a = kappa * (theta - Math.max(x, 0));
        b = sigma * Math.sqrt(Math.max(x, 0));
      } else {
        a = kappa * x;
        b = sigma * x;
      }
      const nextX = x + a * dt + b * dW;
      path.push(Number((params.sdeType === 'cir' || params.sdeType === 'gbm' ? Math.max(nextX, 1e-6) : nextX).toFixed(4)));
    }
    paths.push(path);
  }

  return { tGrid, paths: paths.slice(0, 25), finals: paths.map((p) => p[nSteps]) };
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
  const expectedPath = dayGrid.map((d) => Number((s0 * Math.exp(mu * d * dt)).toFixed(2)));
  const medianPath = dayGrid.map((d) => Number((s0 * Math.exp(itoLogDrift * d * dt)).toFixed(2)));

  const paths: number[][] = [];
  const finalPrices: number[] = [];
  const logReturns: number[] = [];
  const simulatedDailyLogRets: number[] = [];

  for (let p = 0; p < nPaths; p++) {
    const path = [s0];
    for (let d = 1; d <= steps; d++) {
      const z = normalSample(rng);
      const rLog = itoLogDrift * dt + sigma * sqrtDt * z;
      if (simulatedDailyLogRets.length < 6000) simulatedDailyLogRets.push(rLog);
      path.push(Number((path[d - 1] * Math.exp(rLog)).toFixed(2)));
    }
    if (p < 40) paths.push(path);
    const fin = path[steps];
    finalPrices.push(fin);
    logReturns.push(Math.log(fin / s0));
  }

  const empAnnualLogDrift = mean(logReturns) / (steps * dt);
  const empMeanPrice = mean(finalPrices);
  const theoMeanPrice = expectedPath[steps];

  return {
    dayGrid,
    paths,
    expectedPath,
    medianPath,
    finalPrices,
    logReturns,
    simulatedDailyLogRets,
    itoComparison: {
      theoreticalArithmeticDrift: mu,
      itoLogDrift: Number(itoLogDrift.toFixed(6)),
      itoCorrectionTerm: Number((-0.5 * sigma * sigma).toFixed(6)),
      empiricalMeanFinalPrice: Number(empMeanPrice.toFixed(2)),
      theoreticalExpectedFinalPrice: theoMeanPrice,
      empiricalAnnualizedLogDrift: Number(empAnnualLogDrift.toFixed(5)),
    },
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

  // Tail event comparison beyond +-2 sigma and +-3 sigma
  const act2Sig = actualRets.filter((r) => Math.abs(r - m) > 2 * s).length / actualRets.length;
  const sim2Sig = simRets.filter((r) => Math.abs(r - m) > 2 * s).length / simRets.length;
  const act3Sig = actualRets.filter((r) => Math.abs(r - m) > 3 * s).length / actualRets.length;
  const sim3Sig = simRets.filter((r) => Math.abs(r - m) > 3 * s).length / simRets.length;

  // Q-Q pairs at 50 quantile levels
  const qqPoints = Array.from({ length: 50 }, (_, i) => {
    const q = (i + 0.5) / 50;
    return {
      theoretical: Number((quantile(sortedSim, q) * 100).toFixed(3)),
      empirical: Number((quantile(sortedAct, q) * 100).toFixed(3)),
    };
  });

  return {
    symbol,
    nObs: actualRets.length,
    muAnnual: Number(muAnnual.toFixed(4)),
    sigmaAnnual: Number(sigAnnual.toFixed(4)),
    actualPctReturns: actualRets.map((r) => Number((r * 100).toFixed(3))),
    simPctReturns: simRets.map((r) => Number((r * 100).toFixed(3))),
    qqPoints,
    skewness: Number(skew.toFixed(3)),
    excessKurtosis: Number(excessKurtosis.toFixed(3)),
    tailProb2Sigma: { actual: Number((act2Sig * 100).toFixed(2)), gbm: Number((sim2Sig * 100).toFixed(2)) },
    tailProb3Sigma: { actual: Number((act3Sig * 100).toFixed(2)), gbm: Number((sim3Sig * 100).toFixed(2)) },
  };
}

export function runMonteCarloScenario(params: {
  symbol: string;
  scenarioType: 'gbm' | 'garch_dynamic' | 'high_vol_stress' | 'adverse_shock';
  s0?: number;
  driftAnnual?: number;
  volAnnual?: number;
  horizonDays: number;
  nPaths: number;
  shockMagnitudePct?: number; // e.g. -8% shock on day 2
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
      if (params.scenarioType === 'adverse_shock' && d === 2) {
        rLog += (params.shockMagnitudePct ?? -8) / 100;
      }
      epsPrev = rLog - mu * dt;
      path.push(Number((path[d - 1] * Math.exp(rLog)).toFixed(2)));
      if (d === steps) finalVols.push(Number((stepVolAnnual * 100).toFixed(2)));
    }
    allPaths.push(path);
  }

  // Compute percentile fan across paths at each day
  const p5: number[] = [];
  const p25: number[] = [];
  const p50: number[] = [];
  const p75: number[] = [];
  const p95: number[] = [];

  for (let d = 0; d <= steps; d++) {
    const col = allPaths.map((pt) => pt[d]).sort((a, b) => a - b);
    p5.push(Number(quantile(col, 0.05).toFixed(2)));
    p25.push(Number(quantile(col, 0.25).toFixed(2)));
    p50.push(Number(quantile(col, 0.5).toFixed(2)));
    p75.push(Number(quantile(col, 0.75).toFixed(2)));
    p95.push(Number(quantile(col, 0.95).toFixed(2)));
  }

  const finalValues = allPaths.map((p) => p[steps]);
  const simTotalReturnsPct = finalValues.map((v) => Number((((v - s0) / s0) * 100).toFixed(2)));

  // Empirical volatility-to-liquidity relationship from actual stock history
  const empiricalVolLiqPairs = inds
    .filter((d) => d.realisedVol20 != null)
    .slice(-180)
    .map((d) => ({
      date: d.date,
      volPct: Number((d.realisedVol20! * 100).toFixed(2)),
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
    percentiles: { p5, p25, p50, p75, p95 },
    finalValues,
    simTotalReturnsPct,
    finalVols,
    empiricalVolLiqMapping: {
      pairs: empiricalVolLiqPairs,
      slope: Number(volLiqSlope.toFixed(3)),
      rSquared: Number(volLiqR2.toFixed(3)),
      impliedConditionalLiquidityScore: Number(impliedConditionalLiqScore.toFixed(1)),
      disclaimer:
        'Empirical linear sensitivity mapping historical realised volatility to liquidity condition score. GBM price paths alone do not independently predict liquidity stress.',
    },
  };
}
