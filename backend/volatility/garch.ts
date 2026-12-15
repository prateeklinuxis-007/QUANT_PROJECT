import { db } from '../database/db.ts';
import { getStoredIndicators } from '../liquidity/engine.ts';
import { GarchModelResult } from '../types.ts';

function mean(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function variance(arr: number[], m?: number): number {
  if (arr.length < 2) return 1e-6;
  const mu = m ?? mean(arr);
  return Math.max(
    arr.reduce((s, v) => s + (v - mu) ** 2, 0) / (arr.length - 1),
    1e-10
  );
}

// Log Gamma approximation (Lanczos) for Student-t likelihood
function logGamma(z: number): number {
  const p = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012,
    9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < p.length; i++) x += p[i] / (z + i + 1);
  const t = z + p.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

// Chi-square survival approximation for df=5 (ARCH-LM test)
function chiSqSurvivalDf5(x: number): number {
  if (x <= 0) return 1;
  // Gamma(2.5) regularized upper incomplete approximation via series / Wilson-Hilferty
  const k = 5;
  const z = (Math.pow(x / k, 1 / 3) - (1 - 2 / (9 * k))) / Math.sqrt(2 / (9 * k));
  const erfApprox = (v: number) => {
    const sign = v < 0 ? -1 : 1;
    const av = Math.abs(v) / Math.sqrt(2);
    const t = 1 / (1 + 0.3275911 * av);
    const y =
      1 -
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
        0.254829592) *
        t *
        Math.exp(-av * av);
    return 0.5 * (1 + sign * y);
  };
  return Math.max(0, Math.min(1, 1 - erfApprox(z)));
}

// Nelder-Mead optimizer for 3D GARCH parameters (omega, alpha, beta)
function nelderMead3D(
  fn: (p: [number, number, number]) => number,
  start: [number, number, number],
  maxIter = 200
): { params: [number, number, number]; value: number; converged: boolean } {
  const simplex: Array<{ p: [number, number, number]; v: number }> = [
    { p: start, v: fn(start) },
    { p: [start[0] * 1.25 + 1e-8, start[1], start[2]], v: 0 },
    { p: [start[0], Math.min(0.4, start[1] + 0.03), start[2]], v: 0 },
    { p: [start[0], start[1], Math.max(0.1, start[2] - 0.05)], v: 0 },
  ];
  for (let i = 1; i < 4; i++) simplex[i].v = fn(simplex[i].p);

  let converged = false;
  for (let iter = 0; iter < maxIter; iter++) {
    simplex.sort((a, b) => a.v - b.v);
    const spread = Math.abs(simplex[3].v - simplex[0].v);
    if (spread < 1e-6 && iter > 20) {
      converged = true;
      break;
    }

    const centroid: [number, number, number] = [
      (simplex[0].p[0] + simplex[1].p[0] + simplex[2].p[0]) / 3,
      (simplex[0].p[1] + simplex[1].p[1] + simplex[2].p[1]) / 3,
      (simplex[0].p[2] + simplex[1].p[2] + simplex[2].p[2]) / 3,
    ];

    const reflect: [number, number, number] = [
      centroid[0] + (centroid[0] - simplex[3].p[0]),
      centroid[1] + (centroid[1] - simplex[3].p[1]),
      centroid[2] + (centroid[2] - simplex[3].p[2]),
    ];
    const vr = fn(reflect);

    if (vr < simplex[0].v) {
      const expand: [number, number, number] = [
        centroid[0] + 2 * (reflect[0] - centroid[0]),
        centroid[1] + 2 * (reflect[1] - centroid[1]),
        centroid[2] + 2 * (reflect[2] - centroid[2]),
      ];
      const ve = fn(expand);
      simplex[3] = ve < vr ? { p: expand, v: ve } : { p: reflect, v: vr };
    } else if (vr < simplex[2].v) {
      simplex[3] = { p: reflect, v: vr };
    } else {
      const contract: [number, number, number] = [
        centroid[0] + 0.5 * (simplex[3].p[0] - centroid[0]),
        centroid[1] + 0.5 * (simplex[3].p[1] - centroid[1]),
        centroid[2] + 0.5 * (simplex[3].p[2] - centroid[2]),
      ];
      const vc = fn(contract);
      if (vc < simplex[3].v) {
        simplex[3] = { p: contract, v: vc };
      } else {
        for (let i = 1; i < 4; i++) {
          simplex[i].p = [
            simplex[0].p[0] + 0.5 * (simplex[i].p[0] - simplex[0].p[0]),
            simplex[0].p[1] + 0.5 * (simplex[i].p[1] - simplex[0].p[1]),
            simplex[0].p[2] + 0.5 * (simplex[i].p[2] - simplex[0].p[2]),
          ];
          simplex[i].v = fn(simplex[i].p);
        }
      }
    }
  }
  simplex.sort((a, b) => a.v - b.v);
  return { params: simplex[0].p, value: simplex[0].v, converged };
}

export function fitGarch11(symbol: string, dates: string[], returns: number[]): GarchModelResult {
  const n = returns.length;
  const mu = mean(returns);
  const eps = returns.map((r) => r - mu);
  const sampleVar = variance(eps, 0);

  if (n < 30) {
    const vol = Math.sqrt(sampleVar * 252);
    return {
      symbol,
      omega: sampleVar * 0.05,
      alpha: 0.08,
      beta: 0.87,
      persistence: 0.95,
      mu,
      unconditionalVolAnnual: vol,
      logLikelihood: 0,
      studentTNu: 8,
      studentTLogLikelihood: 0,
      archLmStat: 0,
      archLmPValue: 1,
      converged: false,
      nObs: n,
      dates,
      returns,
      condVolAnnual: returns.map(() => vol),
      stdResiduals: eps.map((e) => e / Math.sqrt(sampleVar)),
      sqReturnAcf: new Array(15).fill(0),
    };
  }

  const evalGarch = (omega: number, alpha: number, beta: number): { nll: number; sigma2: number[] } => {
    if (omega <= 1e-12 || alpha < 0 || beta < 0 || alpha + beta >= 0.998) {
      return { nll: 1e12, sigma2: [] };
    }
    const sigma2 = new Array<number>(n);
    sigma2[0] = sampleVar;
    let nll = 0;
    for (let t = 0; t < n; t++) {
      if (t > 0) {
        sigma2[t] = Math.max(omega + alpha * eps[t - 1] ** 2 + beta * sigma2[t - 1], 1e-12);
      }
      nll += 0.5 * (Math.log(2 * Math.PI) + Math.log(sigma2[t]) + (eps[t] ** 2) / sigma2[t]);
    }
    return { nll, sigma2 };
  };

  // Multi-start grid over alpha, beta with variance-targeting omega
  let bestStart: [number, number, number] = [sampleVar * 0.05, 0.08, 0.87];
  let bestVal = Infinity;
  for (const a of [0.04, 0.08, 0.14]) {
    for (const b of [0.78, 0.85, 0.91]) {
      if (a + b >= 0.99) continue;
      const w = sampleVar * (1 - a - b);
      const { nll } = evalGarch(w, a, b);
      if (nll < bestVal) {
        bestVal = nll;
        bestStart = [w, a, b];
      }
    }
  }

  const opt = nelderMead3D(([w, a, b]) => evalGarch(w, a, b).nll, bestStart, 220);
  const [omega, alpha, beta] = opt.params;
  const { nll, sigma2 } = evalGarch(omega, alpha, beta);
  const persistence = alpha + beta;
  const uncondVar = persistence < 0.999 ? omega / Math.max(1 - persistence, 1e-4) : sampleVar;
  const condVolAnnual = sigma2.map((s2) => Math.sqrt(Math.max(s2, 1e-12) * 252));
  const stdResiduals = sigma2.map((s2, i) => eps[i] / Math.sqrt(Math.max(s2, 1e-12)));

  // Optimize Student-t degrees of freedom nu over conditional variance path
  let bestNu = 8;
  let bestTll = -Infinity;
  for (let nu = 3.5; nu <= 25; nu += 0.5) {
    let ll = 0;
    const c = logGamma((nu + 1) / 2) - logGamma(nu / 2) - 0.5 * Math.log(Math.PI * (nu - 2));
    for (let t = 0; t < n; t++) {
      ll += c - 0.5 * Math.log(sigma2[t]) - ((nu + 1) / 2) * Math.log(1 + (eps[t] ** 2) / ((nu - 2) * sigma2[t]));
    }
    if (ll > bestTll) {
      bestTll = ll;
      bestNu = nu;
    }
  }

  // Squared return ACF (lags 1..15)
  const sq = eps.map((e) => e * e);
  const mSq = mean(sq);
  const denom = sq.reduce((s, v) => s + (v - mSq) ** 2, 0);
  const sqReturnAcf: number[] = [];
  for (let lag = 1; lag <= 15; lag++) {
    let num = 0;
    for (let t = lag; t < n; t++) {
      num += (sq[t] - mSq) * (sq[t - lag] - mSq);
    }
    sqReturnAcf.push(denom > 1e-16 ? Number((num / denom).toFixed(4)) : 0);
  }

  // Engle ARCH-LM test approximation on standardised residuals (5 lags)
  const zSq = stdResiduals.map((z) => z * z);
  const mz = mean(zSq);
  const dz = zSq.reduce((s, v) => s + (v - mz) ** 2, 0);
  let r2Sum = 0;
  for (let lag = 1; lag <= 5; lag++) {
    let num = 0;
    for (let t = lag; t < n; t++) {
      num += (zSq[t] - mz) * (zSq[t - lag] - mz);
    }
    const acf = dz > 1e-16 ? num / dz : 0;
    r2Sum += acf * acf;
  }
  const archLmStat = Number((n * r2Sum).toFixed(3));
  const archLmPValue = Number(chiSqSurvivalDf5(archLmStat).toFixed(4));

  return {
    symbol,
    omega,
    alpha: Number(alpha.toFixed(5)),
    beta: Number(beta.toFixed(5)),
    persistence: Number(persistence.toFixed(5)),
    mu: Number(mu.toFixed(6)),
    unconditionalVolAnnual: Number(Math.sqrt(uncondVar * 252).toFixed(5)),
    logLikelihood: Number((-nll).toFixed(2)),
    studentTNu: Number(bestNu.toFixed(1)),
    studentTLogLikelihood: Number(bestTll.toFixed(2)),
    archLmStat,
    archLmPValue,
    converged: opt.converged || opt.value < bestVal,
    nObs: n,
    dates,
    returns,
    condVolAnnual: condVolAnnual.map((v) => Number(v.toFixed(5))),
    stdResiduals: stdResiduals.map((v) => Number(v.toFixed(4))),
    sqReturnAcf,
  };
}

export function forecastGarchTermStructure(
  garch: GarchModelResult,
  horizons: number[] = [1, 5, 10, 20, 30, 60, 90]
): Array<{ horizon: number; forecastVolAnnual: number }> {
  const lastVol = garch.condVolAnnual[garch.condVolAnnual.length - 1] ?? garch.unconditionalVolAnnual;
  const lastDailyVar = (lastVol * lastVol) / 252;
  const vl = garch.persistence < 0.998 ? garch.omega / (1 - garch.persistence) : lastDailyVar;
  return horizons.map((h) => {
    // Average variance over h-day horizon
    let sumVar = 0;
    for (let k = 1; k <= h; k++) {
      const varK = vl + Math.pow(garch.persistence, k - 1) * (lastDailyVar - vl);
      sumVar += Math.max(varK, 1e-12);
    }
    return {
      horizon: h,
      forecastVolAnnual: Number(Math.sqrt((sumVar / h) * 252).toFixed(5)),
    };
  });
}

export function computeVolatilitySurface(symbol: string): {
  windows: number[];
  horizons: number[];
  zMatrix: number[][]; // [windowIdx][horizonIdx] annualised volatility %
  definition: string;
} {
  const inds = getStoredIndicators(symbol);
  const garch = getStoredGarch(symbol);
  const windows = [5, 10, 20, 30, 60, 90];
  const horizons = [1, 5, 10, 20, 40, 60];
  const logRets = inds.map((d) => d.logReturn).filter((v): v is number => v != null);

  const zMatrix: number[][] = windows.map((w) => {
    const slice = logRets.slice(-Math.min(w, logRets.length));
    const rv = Math.sqrt(variance(slice) * 252);
    const rvDailyVar = (rv * rv) / 252;
    const vl = garch && garch.persistence < 0.998 ? garch.omega / (1 - garch.persistence) : rvDailyVar;
    const pers = garch?.persistence ?? 0.92;

    return horizons.map((h) => {
      let avgVar = 0;
      for (let k = 1; k <= h; k++) {
        avgVar += vl + Math.pow(pers, k - 1) * (rvDailyVar - vl);
      }
      return Number((Math.sqrt((avgVar / h) * 252) * 100).toFixed(2));
    });
  });

  return {
    windows,
    horizons,
    zMatrix,
    definition:
      'GARCH(1,1) Mean-Reverting Horizon-Window Volatility Surface: V(W, H) = sqrt(252 * mean_{k=1..H}[V_L + (alpha+beta)^{k-1} * (RV(W)^2/252 - V_L)]). Not an options implied volatility surface.',
  };
}

export function computeAndStoreGarch(symbol: string): GarchModelResult {
  const inds = getStoredIndicators(symbol);
  const valid = inds.filter((d) => d.logReturn != null);
  const dates = valid.map((d) => d.date);
  const rets = valid.map((d) => d.logReturn!);
  const result = fitGarch11(symbol, dates, rets);

  db.prepare(`
    INSERT INTO garch_models (symbol, payload_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(symbol) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
  `).run(symbol, JSON.stringify(result), new Date().toISOString());

  return result;
}

export function getStoredGarch(symbol: string): GarchModelResult | null {
  const row = db.prepare(`SELECT payload_json FROM garch_models WHERE symbol = ?`).get(symbol) as
    | { payload_json: string }
    | undefined;
  return row ? JSON.parse(row.payload_json) : null;
}

export function evaluateCustomGarchPath(params: {
  symbol: string;
  omega: number;
  alpha: number;
  beta: number;
  windowObs?: number;
}) {
  const inds = getStoredIndicators(params.symbol);
  const validAll = inds.filter((d) => d.logReturn != null);
  const win = params.windowObs && params.windowObs >= 30 ? Math.min(validAll.length, params.windowObs) : validAll.length;
  const valid = validAll.slice(-win);
  const dates = valid.map((d) => d.date);
  const returns = valid.map((d) => d.logReturn!);
  const n = returns.length;
  const mu = mean(returns);
  const eps = returns.map((r) => r - mu);
  const sampleVar = variance(eps, 0);

  const omega = Math.max(1e-10, params.omega);
  const alpha = Math.max(0, Math.min(0.6, params.alpha));
  const beta = Math.max(0, Math.min(0.98, params.beta));
  const persistence = alpha + beta;

  const sigma2 = new Array<number>(n);
  sigma2[0] = sampleVar;
  let nll = 0;
  for (let t = 0; t < n; t++) {
    if (t > 0) {
      sigma2[t] = Math.max(omega + alpha * eps[t - 1] ** 2 + beta * sigma2[t - 1], 1e-12);
    }
    nll += 0.5 * (Math.log(2 * Math.PI) + Math.log(sigma2[t]) + (eps[t] ** 2) / sigma2[t]);
  }
  const condVolAnnual = sigma2.map((s2) => Number((Math.sqrt(s2 * 252) * 100).toFixed(2)));
  const uncondVar = persistence < 0.998 ? omega / (1 - persistence) : sampleVar;
  const latestCondAnnual = condVolAnnual[condVolAnnual.length - 1] ?? Number((Math.sqrt(sampleVar * 252) * 100).toFixed(2));
  const lastDailyVar = ((latestCondAnnual / 100) ** 2) / 252;
  const vl = persistence < 0.998 ? omega / (1 - persistence) : lastDailyVar;
  const termStructure = [5, 10, 20, 30, 60, 90].map((h) => {
    let sumVar = 0;
    for (let k = 1; k <= h; k++) {
      sumVar += Math.max(vl + Math.pow(persistence, k - 1) * (lastDailyVar - vl), 1e-12);
    }
    return { horizon: h, forecastVolAnnual: Number(Math.sqrt((sumVar / h) * 252).toFixed(5)) };
  });

  return {
    symbol: params.symbol,
    nObs: n,
    omega,
    alpha,
    beta,
    persistence: Number(persistence.toFixed(5)),
    unconditionalVolAnnualPct: Number((Math.sqrt(uncondVar * 252) * 100).toFixed(2)),
    latestCondVolAnnualPct: latestCondAnnual,
    logLikelihood: Number((-nll).toFixed(2)),
    dates,
    condVolAnnualPct: condVolAnnual,
    termStructure,
  };
}
