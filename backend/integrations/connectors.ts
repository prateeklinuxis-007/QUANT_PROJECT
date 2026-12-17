import crypto from 'crypto';
import {
  fetchLiveBatchQuotes,
  getActiveUniverse,
  validatePublicHttpUrl,
} from '../data/adapters.ts';
import { getAllLatestIndicators } from '../liquidity/engine.ts';
import { getLatestPredictionsBySymbol } from '../prediction/mlEngine.ts';
import type { BrokerHoldingInput, BrokerProviderId } from '../../src/db/workspaceStore.ts';

const KNOWN_GLOBAL_US_TICKERS = new Set([
  'MSFT',
  'GOOGL',
  'GOOG',
  'AAPL',
  'NVDA',
  'AMZN',
  'META',
  'TSLA',
  'NFLX',
  'AMD',
  'INTC',
  'ORCL',
  'CRM',
  'IBM',
  'AVGO',
  'BRK-B',
  'JPM',
  'V',
  'MA',
  'SPY',
  'QQQ',
]);

export interface LivePositionItem {
  broker: BrokerProviderId;
  symbol: string;
  exchange: string;
  product: string;
  quantity: number;
  buyPrice: number;
  lastPrice: number;
  pnl: number;
  currency: string;
}

export interface LiveMarginSummary {
  broker: BrokerProviderId;
  availableCash: number;
  usedMargin: number;
  collateral: number;
  netAvailable: number;
  currency: string;
}

export interface LiveBrokerSyncResult {
  broker: BrokerProviderId;
  profileName: string;
  accountId: string;
  holdings: BrokerHoldingInput[];
  positions: LivePositionItem[];
  margin: LiveMarginSummary | null;
  syncedAtIso: string;
  rawSummary: string;
}

function parseCsvLine(line: string, delimiter = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function cleanNum(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[₹$,\s%]/g, '').trim();
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : 0;
}

export function resolveBrokerSymbolMeta(
  rawSymbol: string,
  explicitExchange?: string,
  explicitName?: string
): {
  symbol: string;
  yahooSymbol: string;
  exchange: string;
  currency: string;
  companyName: string;
} {
  const upper = rawSymbol.trim().toUpperCase().replace(/\s+/g, '');
  const active = getActiveUniverse();
  const match = active.find(
    (s) => s.symbol === upper || s.yahooSymbol === upper || s.symbol === upper.replace(/\.(NS|BO)$/i, '')
  );
  if (match) {
    return {
      symbol: match.symbol,
      yahooSymbol: match.yahooSymbol,
      exchange: match.exchange || (match.currency === 'USD' ? 'NASDAQ/NYSE' : 'NSE'),
      currency: match.currency || 'INR',
      companyName: explicitName || match.companyName,
    };
  }

  const ex = (explicitExchange || '').trim().toUpperCase();
  if (upper.endsWith('.NS')) {
    const clean = upper.slice(0, -3);
    return { symbol: clean, yahooSymbol: upper, exchange: 'NSE', currency: 'INR', companyName: explicitName || clean };
  }
  if (upper.endsWith('.BO')) {
    const clean = upper.slice(0, -3);
    return { symbol: clean, yahooSymbol: upper, exchange: 'BSE', currency: 'INR', companyName: explicitName || clean };
  }
  if (ex === 'NASDAQ' || ex === 'NYSE' || ex === 'US' || KNOWN_GLOBAL_US_TICKERS.has(upper)) {
    return {
      symbol: upper,
      yahooSymbol: upper,
      exchange: ex || 'NASDAQ/NYSE',
      currency: 'USD',
      companyName: explicitName || upper,
    };
  }
  if (ex === 'BSE') {
    return { symbol: upper, yahooSymbol: `${upper}.BO`, exchange: 'BSE', currency: 'INR', companyName: explicitName || upper };
  }
  return {
    symbol: upper,
    yahooSymbol: `${upper}.NS`,
    exchange: ex || 'NSE',
    currency: 'INR',
    companyName: explicitName || upper,
  };
}

export function parseBrokerHoldingsCsv(
  csvText: string,
  broker: 'zerodha' | 'groww' | 'upstox' | 'dhan' | 'ms_forms' | 'manual'
): { items: BrokerHoldingInput[]; warnings: string[] } {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV/TSV input must include a header row and at least one holding row.');
  }

  const delimiter = lines[0].includes('\t') && !lines[0].includes(',') ? '\t' : ',';
  const headers = parseCsvLine(lines[0], delimiter).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const findCol = (candidates: string[]) => {
    for (const c of candidates) {
      const idx = headers.findIndex((h) => h === c || h.includes(c));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const colSymbol = findCol(['instrument', 'symbol', 'ticker', 'tradingsymbol', 'stocksymbol', 'stock']);
  const colName = findCol(['stockname', 'companyname', 'company', 'name', 'securityname']);
  const colQty = findCol(['quantity', 'qty', 'shares', 'netqty', 'units']);
  const colAvg = findCol(['avgcost', 'averagecost', 'avgprice', 'averagebuyprice', 'avgbuyprice', 'buyprice', 'entryprice', 'cost']);
  const colExch = findCol(['exchange', 'market', 'exch']);
  const colNotes = findCol(['notes', 'thesis', 'comment', 'reason', 'remarks']);

  if (colSymbol < 0 && colName < 0) {
    throw new Error('Could not find a Symbol, Instrument, or Stock column in the uploaded CSV.');
  }

  const items: BrokerHoldingInput[] = [];
  const warnings: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const rawSym = (colSymbol >= 0 ? cols[colSymbol] : cols[colName])?.trim();
    if (!rawSym) continue;
    const cleanSymCandidate = rawSym.replace(/[^A-Za-z0-9.^&-]/g, '').toUpperCase();
    if (!cleanSymCandidate) {
      warnings.push(`Row ${i + 1}: skipped invalid ticker "${rawSym}".`);
      continue;
    }

    const qty = colQty >= 0 ? cleanNum(cols[colQty]) : 1;
    const avgCost = colAvg >= 0 ? cleanNum(cols[colAvg]) : 0;
    if (qty <= 0) {
      warnings.push(`Row ${i + 1} (${cleanSymCandidate}): skipped non-positive quantity.`);
      continue;
    }

    const rawName = colName >= 0 ? cols[colName]?.trim() : undefined;
    const rawExch = colExch >= 0 ? cols[colExch]?.trim() : undefined;
    const rawNotes = colNotes >= 0 ? cols[colNotes]?.trim() : undefined;
    const resolved = resolveBrokerSymbolMeta(cleanSymCandidate, rawExch, rawName);

    items.push({
      broker,
      symbol: resolved.symbol,
      yahooSymbol: resolved.yahooSymbol,
      companyName: resolved.companyName,
      exchange: resolved.exchange,
      currency: resolved.currency,
      quantity: qty,
      avgCost: avgCost > 0 ? avgCost : 0,
      assetClass: 'EQUITY',
      notes: rawNotes || `Imported via ${broker.toUpperCase()} CSV`,
    });
  }

  if (items.length === 0) {
    throw new Error('No valid positive-quantity holdings rows were parsed from the CSV.');
  }

  return { items, warnings };
}

export async function enrichHoldingsWithLiveMetrics(
  holdings: Array<{
    id: number;
    broker: string;
    symbol: string;
    yahooSymbol: string;
    companyName: string;
    exchange: string;
    currency: string;
    quantity: number;
    avgCost: number;
    assetClass: string;
    notes: string | null;
    updatedAt: Date | string;
  }>
) {
  const activeUniverse = new Map(getActiveUniverse().map((u) => [u.symbol, u]));
  const latestInds = new Map(getAllLatestIndicators().map((i) => [i.symbol, i]));
  const shortPreds = new Map(getLatestPredictionsBySymbol('short', 'gbdt_xgboost').map((p) => [p.symbol, p]));

  const uniqueQuoteTargets = Array.from(
    new Set(holdings.map((h) => h.yahooSymbol || h.symbol))
  ).slice(0, 30);

  const batchQuotes = await fetchLiveBatchQuotes(holdings.map((h) => h.symbol));
  const missingYahoo = uniqueQuoteTargets.filter((y) => {
    const clean = y.replace(/\.(NS|BO)$/i, '');
    return !batchQuotes[clean] && !batchQuotes[y];
  });
  if (missingYahoo.length > 0) {
    const extra = await fetchLiveBatchQuotes(missingYahoo);
    Object.assign(batchQuotes, extra);
  }

  const enriched = holdings.map((h) => {
    const quote = batchQuotes[h.symbol] ?? batchQuotes[h.yahooSymbol] ?? null;
    const ind = latestInds.get(h.symbol);
    const pred = shortPreds.get(h.symbol);
    const meta = activeUniverse.get(h.symbol);

    const livePrice = quote?.regularMarketPrice ?? ind?.close ?? h.avgCost;
    const currency = quote?.currency ?? meta?.currency ?? h.currency ?? 'INR';
    const exchange = quote?.exchange ?? meta?.exchange ?? h.exchange ?? 'NSE';
    const dayChangePct = quote?.changePct ?? (ind?.simpleReturn != null ? ind.simpleReturn * 100 : 0);
    const marketValue = livePrice * h.quantity;
    const investedCost = h.avgCost > 0 ? h.avgCost * h.quantity : marketValue;
    const unrealisedPnl = h.avgCost > 0 ? marketValue - investedCost : 0;
    const unrealisedPnlPct = h.avgCost > 0 && investedCost > 0 ? (unrealisedPnl / investedCost) * 100 : 0;

    return {
      ...h,
      exchange,
      currency,
      livePrice: Number(livePrice.toFixed(4)),
      previousClose: quote?.previousClose ?? null,
      dayChangePct: Number(dayChangePct.toFixed(3)),
      marketState: quote?.marketState ?? (ind ? 'EOD_DB' : 'COST_BASIS'),
      marketValue: Number(marketValue.toFixed(2)),
      investedCost: Number(investedCost.toFixed(2)),
      unrealisedPnl: Number(unrealisedPnl.toFixed(2)),
      unrealisedPnlPct: Number(unrealisedPnlPct.toFixed(2)),
      inSlitUniverse: Boolean(meta),
      liquidityScore: ind?.liquidityScore ?? null,
      liquidityCategory: ind?.liquidityCategory ?? null,
      realisedVol20Pct: ind?.realisedVol20 != null ? Number((ind.realisedVol20 * 100).toFixed(2)) : null,
      shortStressProbPct: pred ? Number((pred.prob * 100).toFixed(1)) : null,
    };
  });

  const byCurrency: Record<
    string,
    { currency: string; positions: number; totalInvested: number; totalValue: number; totalPnl: number; totalPnlPct: number }
  > = {};

  for (const row of enriched) {
    if (!byCurrency[row.currency]) {
      byCurrency[row.currency] = {
        currency: row.currency,
        positions: 0,
        totalInvested: 0,
        totalValue: 0,
        totalPnl: 0,
        totalPnlPct: 0,
      };
    }
    const b = byCurrency[row.currency];
    b.positions += 1;
    b.totalInvested += row.investedCost;
    b.totalValue += row.marketValue;
    b.totalPnl += row.unrealisedPnl;
  }
  for (const b of Object.values(byCurrency)) {
    b.totalInvested = Number(b.totalInvested.toFixed(2));
    b.totalValue = Number(b.totalValue.toFixed(2));
    b.totalPnl = Number(b.totalPnl.toFixed(2));
    b.totalPnlPct = b.totalInvested > 0 ? Number(((b.totalPnl / b.totalInvested) * 100).toFixed(2)) : 0;
  }

  const slitCovered = enriched.filter((e) => e.liquidityScore != null);
  const avgPortfolioLiquidityScore = slitCovered.length
    ? Number((slitCovered.reduce((s, e) => s + e.liquidityScore!, 0) / slitCovered.length).toFixed(1))
    : null;
  const missingFromSlit = Array.from(
    new Set(enriched.filter((e) => !e.inSlitUniverse).map((e) => e.yahooSymbol))
  );

  return {
    holdings: enriched,
    currencySummaries: Object.values(byCurrency),
    avgPortfolioLiquidityScore,
    missingFromSlit,
  };
}

// ---------- Real Per-User Live Broker API Implementations (Zero Fake Data) ----------
async function fetchBrokerJson(url: string, init: RequestInit): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const msg =
        json?.message ||
        json?.error_description ||
        json?.error?.message ||
        (typeof json?.error === 'string' ? json.error : null) ||
        json?.errors?.[0]?.message ||
        `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return json;
  } finally {
    clearTimeout(timeout);
  }
}

export async function exchangeZerodhaRequestToken(params: {
  apiKey: string;
  apiSecret: string;
  requestToken: string;
}): Promise<{ accessToken: string; userName: string; userId: string }> {
  const checksum = crypto
    .createHash('sha256')
    .update(`${params.apiKey.trim()}${params.requestToken.trim()}${params.apiSecret.trim()}`)
    .digest('hex');

  const body = new URLSearchParams({
    api_key: params.apiKey.trim(),
    request_token: params.requestToken.trim(),
    checksum,
  });

  const json = await fetchBrokerJson('https://api.kite.trade/session/token', {
    method: 'POST',
    headers: {
      'X-Kite-Version': '3',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const accessToken = json?.data?.access_token;
  if (!accessToken) {
    throw new Error('Zerodha Kite did not return an access_token.');
  }
  return {
    accessToken,
    userName: json?.data?.user_name || json?.data?.user_shortname || 'Kite User',
    userId: json?.data?.user_id || '',
  };
}

export async function syncLiveZerodhaWithCreds(secrets: Record<string, string>): Promise<LiveBrokerSyncResult> {
  const apiKey = secrets.apiKey?.trim();
  const accessToken = secrets.accessToken?.trim();
  if (!apiKey || !accessToken) {
    throw new Error('Zerodha API Key and Access Token are required.');
  }
  const headers = {
    'X-Kite-Version': '3',
    Authorization: `token ${apiKey}:${accessToken}`,
  };

  const [profileJson, holdingsJson, positionsJson, marginsJson] = await Promise.all([
    fetchBrokerJson('https://api.kite.trade/user/profile', { headers }),
    fetchBrokerJson('https://api.kite.trade/portfolio/holdings', { headers }),
    fetchBrokerJson('https://api.kite.trade/portfolio/positions', { headers }),
    fetchBrokerJson('https://api.kite.trade/user/margins', { headers }).catch(() => null),
  ]);

  const holdingRows: any[] = holdingsJson?.data ?? [];
  const holdings: BrokerHoldingInput[] = holdingRows
    .filter((r) => Number(r.quantity) + Number(r.t1_quantity ?? 0) > 0)
    .map((r) => {
      const totalQty = Number(r.quantity) + Number(r.t1_quantity ?? 0);
      const resolved = resolveBrokerSymbolMeta(String(r.tradingsymbol), String(r.exchange || 'NSE'));
      return {
        broker: 'zerodha',
        symbol: resolved.symbol,
        yahooSymbol: resolved.yahooSymbol,
        companyName: resolved.companyName,
        exchange: resolved.exchange,
        currency: resolved.currency,
        quantity: totalQty,
        avgCost: Number(r.average_price ?? 0),
        assetClass: 'EQUITY',
        notes: `Live Zerodha Kite (${r.exchange ?? 'NSE'})`,
      };
    });

  const netPositions: any[] = positionsJson?.data?.net ?? [];
  const positions: LivePositionItem[] = netPositions
    .filter((p) => Number(p.quantity) !== 0 || Number(p.pnl ?? 0) !== 0)
    .map((p) => ({
      broker: 'zerodha',
      symbol: String(p.tradingsymbol || ''),
      exchange: String(p.exchange || 'NSE'),
      product: String(p.product || 'CNC'),
      quantity: Number(p.quantity ?? 0),
      buyPrice: Number(p.average_price ?? 0),
      lastPrice: Number(p.last_price ?? 0),
      pnl: Number(p.pnl ?? 0),
      currency: 'INR',
    }));

  const eqMargin = marginsJson?.data?.equity;
  const margin: LiveMarginSummary | null = eqMargin
    ? {
        broker: 'zerodha',
        availableCash: Number(eqMargin.available?.cash ?? 0),
        usedMargin: Number(eqMargin.utilised?.debits ?? 0),
        collateral: Number(eqMargin.available?.collateral ?? 0),
        netAvailable: Number(eqMargin.net ?? 0),
        currency: 'INR',
      }
    : null;

  return {
    broker: 'zerodha',
    profileName: profileJson?.data?.user_name || 'Zerodha Kite',
    accountId: profileJson?.data?.user_id || '',
    holdings,
    positions,
    margin,
    syncedAtIso: new Date().toISOString(),
    rawSummary: `Zerodha Kite live sync: ${holdings.length} holdings, ${positions.length} intraday/F&O positions.`,
  };
}

export async function syncLiveUpstoxWithCreds(secrets: Record<string, string>): Promise<LiveBrokerSyncResult> {
  const accessToken = secrets.accessToken?.trim();
  if (!accessToken) {
    throw new Error('Upstox v2 Access Token is required.');
  }
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };

  const [profileJson, holdingsJson, positionsJson, fundsJson] = await Promise.all([
    fetchBrokerJson('https://api.upstox.com/v2/user/profile', { headers }),
    fetchBrokerJson('https://api.upstox.com/v2/portfolio/long-term-holdings', { headers }),
    fetchBrokerJson('https://api.upstox.com/v2/portfolio/short-term-positions', { headers }).catch(() => ({ data: [] })),
    fetchBrokerJson('https://api.upstox.com/v2/user/get-funds-and-margin', { headers }).catch(() => null),
  ]);

  const holdingRows: any[] = holdingsJson?.data ?? [];
  const holdings: BrokerHoldingInput[] = holdingRows
    .filter((r) => Number(r.quantity ?? 0) + Number(r.t1_quantity ?? 0) > 0)
    .map((r) => {
      const qty = Number(r.quantity ?? 0) + Number(r.t1_quantity ?? 0);
      const resolved = resolveBrokerSymbolMeta(
        String(r.tradingsymbol || r.trading_symbol),
        String(r.exchange || 'NSE'),
        r.company_name
      );
      return {
        broker: 'upstox',
        symbol: resolved.symbol,
        yahooSymbol: resolved.yahooSymbol,
        companyName: resolved.companyName,
        exchange: resolved.exchange,
        currency: resolved.currency,
        quantity: qty,
        avgCost: Number(r.average_price ?? 0),
        assetClass: 'EQUITY',
        notes: `Live Upstox v2 (${r.exchange ?? 'NSE'})`,
      };
    });

  const posRows: any[] = positionsJson?.data ?? [];
  const positions: LivePositionItem[] = posRows.map((p) => ({
    broker: 'upstox',
    symbol: String(p.tradingsymbol || p.trading_symbol || ''),
    exchange: String(p.exchange || 'NSE'),
    product: String(p.product || 'I'),
    quantity: Number(p.quantity ?? 0),
    buyPrice: Number(p.average_price ?? p.buy_price ?? 0),
    lastPrice: Number(p.last_price ?? 0),
    pnl: Number(p.pnl ?? p.unrealised ?? 0),
    currency: 'INR',
  }));

  const eq = fundsJson?.data?.equity;
  const margin: LiveMarginSummary | null = eq
    ? {
        broker: 'upstox',
        availableCash: Number(eq.available_margin ?? 0),
        usedMargin: Number(eq.used_margin ?? 0),
        collateral: Number(eq.adhoc_margin ?? 0),
        netAvailable: Number(eq.available_margin ?? 0),
        currency: 'INR',
      }
    : null;

  return {
    broker: 'upstox',
    profileName: profileJson?.data?.user_name || 'Upstox Investor',
    accountId: profileJson?.data?.user_id || '',
    holdings,
    positions,
    margin,
    syncedAtIso: new Date().toISOString(),
    rawSummary: `Upstox v2 live sync: ${holdings.length} holdings, ${positions.length} open positions.`,
  };
}

export async function syncLiveDhanWithCreds(secrets: Record<string, string>): Promise<LiveBrokerSyncResult> {
  const accessToken = secrets.accessToken?.trim();
  const clientId = secrets.clientId?.trim();
  if (!accessToken) {
    throw new Error('Dhan HQ Access Token is required.');
  }
  const headers: Record<string, string> = {
    'access-token': accessToken,
    Accept: 'application/json',
  };
  if (clientId) headers['client-id'] = clientId;

  const [holdingsJson, positionsJson, fundJson] = await Promise.all([
    fetchBrokerJson('https://api.dhan.co/v2/holdings', { headers }),
    fetchBrokerJson('https://api.dhan.co/v2/positions', { headers }).catch(() => []),
    fetchBrokerJson('https://api.dhan.co/v2/fundlimit', { headers }).catch(() => null),
  ]);

  const holdingRows: any[] = Array.isArray(holdingsJson) ? holdingsJson : holdingsJson?.data ?? [];
  const holdings: BrokerHoldingInput[] = holdingRows
    .filter((r) => Number(r.totalQty ?? r.dpQty ?? 0) > 0)
    .map((r) => {
      const resolved = resolveBrokerSymbolMeta(String(r.tradingSymbol || r.securityId), String(r.exchange || 'NSE'));
      return {
        broker: 'dhan',
        symbol: resolved.symbol,
        yahooSymbol: resolved.yahooSymbol,
        companyName: resolved.companyName,
        exchange: resolved.exchange,
        currency: resolved.currency,
        quantity: Number(r.totalQty ?? r.dpQty ?? 0),
        avgCost: Number(r.avgCostPrice ?? 0),
        assetClass: 'EQUITY',
        notes: `Live Dhan HQ (${r.exchange ?? 'NSE'})`,
      };
    });

  const posRows: any[] = Array.isArray(positionsJson) ? positionsJson : positionsJson?.data ?? [];
  const positions: LivePositionItem[] = posRows.map((p) => ({
    broker: 'dhan',
    symbol: String(p.tradingSymbol || ''),
    exchange: String(p.exchangeSegment || 'NSE_EQ'),
    product: String(p.productType || 'CNC'),
    quantity: Number(p.netQty ?? 0),
    buyPrice: Number(p.buyAvg ?? 0),
    lastPrice: Number(p.costPrice ?? 0),
    pnl: Number(p.realizedProfit ?? 0) + Number(p.unrealizedProfit ?? 0),
    currency: 'INR',
  }));

  const margin: LiveMarginSummary | null = fundJson
    ? {
        broker: 'dhan',
        availableCash: Number(fundJson.availabelBalance ?? fundJson.availableBalance ?? 0),
        usedMargin: Number(fundJson.utilizedAmount ?? 0),
        collateral: Number(fundJson.collateralAmount ?? 0),
        netAvailable: Number(fundJson.availabelBalance ?? fundJson.availableBalance ?? 0),
        currency: 'INR',
      }
    : null;

  return {
    broker: 'dhan',
    profileName: clientId ? `Dhan (${clientId})` : 'Dhan HQ Account',
    accountId: clientId || '',
    holdings,
    positions,
    margin,
    syncedAtIso: new Date().toISOString(),
    rawSummary: `Dhan HQ live sync: ${holdings.length} holdings, ${positions.length} positions.`,
  };
}

export async function syncLiveGrowwWithCreds(secrets: Record<string, string>): Promise<LiveBrokerSyncResult> {
  const accessToken = secrets.accessToken?.trim();
  if (!accessToken) {
    throw new Error('Groww Trade API Access Token is required.');
  }
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    'X-API-VERSION': '1.0',
  };

  const [holdingsJson, positionsJson, marginJson] = await Promise.all([
    fetchBrokerJson('https://api.groww.in/v1/holdings/user', { headers }),
    fetchBrokerJson('https://api.groww.in/v1/positions/user', { headers }).catch(() => ({ payload: { positions: [] } })),
    fetchBrokerJson('https://api.groww.in/v1/margins/detail/user', { headers }).catch(() => null),
  ]);

  const holdingRows: any[] = holdingsJson?.payload?.holdings ?? holdingsJson?.holdings ?? [];
  const holdings: BrokerHoldingInput[] = holdingRows
    .filter((r) => Number(r.quantity ?? r.demat_free_quantity ?? 0) > 0)
    .map((r) => {
      const resolved = resolveBrokerSymbolMeta(String(r.trading_symbol || r.isin), 'NSE');
      return {
        broker: 'groww',
        symbol: resolved.symbol,
        yahooSymbol: resolved.yahooSymbol,
        companyName: resolved.companyName,
        exchange: resolved.exchange,
        currency: resolved.currency,
        quantity: Number(r.quantity ?? r.demat_free_quantity ?? 0),
        avgCost: Number(r.average_price ?? 0),
        assetClass: 'EQUITY',
        notes: 'Live Groww Trade API',
      };
    });

  const posRows: any[] = positionsJson?.payload?.positions ?? positionsJson?.positions ?? [];
  const positions: LivePositionItem[] = posRows.map((p) => ({
    broker: 'groww',
    symbol: String(p.trading_symbol || ''),
    exchange: String(p.exchange || 'NSE'),
    product: String(p.product || 'CNC'),
    quantity: Number(p.quantity ?? 0),
    buyPrice: Number(p.credit_price ?? p.net_price ?? 0),
    lastPrice: Number(p.net_price ?? 0),
    pnl: Number(p.realised_pnl ?? 0),
    currency: 'INR',
  }));

  const m = marginJson?.payload ?? marginJson;
  const margin: LiveMarginSummary | null = m
    ? {
        broker: 'groww',
        availableCash: Number(m.clear_cash ?? m.available_margin ?? 0),
        usedMargin: Number(m.margin_used ?? 0),
        collateral: Number(m.collateral_available ?? 0),
        netAvailable: Number(m.net_margin_available ?? m.clear_cash ?? 0),
        currency: 'INR',
      }
    : null;

  return {
    broker: 'groww',
    profileName: 'Groww Trading Account',
    accountId: '',
    holdings,
    positions,
    margin,
    syncedAtIso: new Date().toISOString(),
    rawSummary: `Groww API live sync: ${holdings.length} holdings, ${positions.length} positions.`,
  };
}

export async function testLiveMarketApiKey(
  provider: 'alphavantage' | 'finnhub',
  secrets: Record<string, string>,
  testSymbol = 'RELIANCE.NS'
): Promise<{ provider: string; symbol: string; price: number | null; note: string }> {
  const apiKey = secrets.apiKey?.trim();
  if (!apiKey) throw new Error(`${provider} API Key is required.`);

  if (provider === 'finnhub') {
    const cleanSym = testSymbol.replace('.NS', '');
    const json = await fetchBrokerJson(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(cleanSym)}&token=${encodeURIComponent(apiKey)}`,
      { method: 'GET' }
    );
    if (json?.error) throw new Error(String(json.error));
    return {
      provider: 'finnhub',
      symbol: cleanSym,
      price: typeof json?.c === 'number' && json.c > 0 ? json.c : null,
      note: `Finnhub live quote verified (${cleanSym}: ${json?.c ?? 'N/A'})`,
    };
  }

  const json = await fetchBrokerJson(
    `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(testSymbol)}&apikey=${encodeURIComponent(apiKey)}`,
    { method: 'GET' }
  );
  if (json?.['Error Message'] || json?.Information || json?.Note) {
    throw new Error(String(json['Error Message'] || json.Information || json.Note));
  }
  const q = json?.['Global Quote'];
  const price = q?.['05. price'] ? Number(q['05. price']) : null;
  return {
    provider: 'alphavantage',
    symbol: testSymbol,
    price: Number.isFinite(price) ? price : null,
    note: `Alpha Vantage live feed verified (${testSymbol}: ${price ?? 'OK'})`,
  };
}

export function getServerConnectorStatuses(userSavedCreds: Array<{ broker: string; status: string; maskedPreview: string; lastSyncAt: Date | string | null; lastError: string | null; accountLabel: string }> = []) {
  const byBroker = new Map(userSavedCreds.map((c) => [c.broker, c]));
  const statusFor = (broker: string, label: string, description: string, authType: string) => {
    const saved = byBroker.get(broker);
    return {
      id: broker,
      name: label,
      authType,
      configured: Boolean(saved),
      status: saved?.status ?? 'not_connected',
      maskedPreview: saved?.maskedPreview ?? null,
      accountLabel: saved?.accountLabel ?? null,
      lastSyncAt: saved?.lastSyncAt ?? null,
      lastError: saved?.lastError ?? null,
      description,
    };
  };

  return [
    statusFor(
      'zerodha',
      'Zerodha Kite Connect v3',
      'Live holdings, F&O/intraday positions, and equity margins via api.kite.trade using your Kite API Key & Access Token (or Request Token exchange).',
      'API Key + Access Token / Request Token'
    ),
    statusFor(
      'upstox',
      'Upstox Developer API v2',
      'Live long-term holdings, short-term positions, and funds via api.upstox.com/v2 using your OAuth Access Token.',
      'Bearer Access Token'
    ),
    statusFor(
      'dhan',
      'Dhan HQ Trading API v2',
      'Live DP holdings, active positions, and fund limits via api.dhan.co/v2 using your Dhan Client ID & Access Token.',
      'Client ID + Access Token'
    ),
    statusFor(
      'groww',
      'Groww Trade API & CSV',
      'Live holdings, positions, and margin detail via api.groww.in/v1 with your Groww Trade Token, or direct Groww Holdings CSV upload.',
      'Trade Access Token / CSV'
    ),
    statusFor(
      'finnhub',
      'Finnhub Real-Time Quotes API',
      'Secondary real-time global equity quotes and market status using your Finnhub API key.',
      'API Key'
    ),
    statusFor(
      'alphavantage',
      'Alpha Vantage Market Data API',
      'Live global quotes and fundamental endpoints authenticated with your personal Alpha Vantage key.',
      'API Key'
    ),
  ];
}

export async function dispatchWebhookNotification(params: {
  appType: string;
  endpointUrl: string;
  title: string;
  summary: string;
  items?: Array<{ symbol: string; metric: string; severity?: string }>;
}): Promise<{ ok: boolean; statusCode: number; responseExcerpt: string }> {
  const parsed = validatePublicHttpUrl(params.endpointUrl);
  const lines = (params.items ?? [])
    .slice(0, 8)
    .map((it) => `• ${it.symbol}: ${it.metric}${it.severity ? ` [${it.severity}]` : ''}`)
    .join('\n');
  const fullText = `*${params.title}*\n${params.summary}${lines ? `\n${lines}` : ''}`;

  let payload: Record<string, any>;
  if (params.appType === 'discord') {
    payload = {
      content: `**${params.title}**\n${params.summary}`,
      embeds: [
        {
          title: params.title,
          description: lines || params.summary,
          color: 15844367,
          timestamp: new Date().toISOString(),
        },
      ],
    };
  } else if (params.appType === 'slack') {
    payload = { text: fullText };
  } else if (params.appType === 'msteams') {
    payload = {
      '@type': 'MessageCard',
      '@context': 'https://schema.org/extensions',
      summary: params.title,
      themeColor: '00B5AD',
      title: params.title,
      text: `${params.summary}\n\n${lines}`.trim(),
    };
  } else {
    payload = {
      source: 'Syantex-Markets-Platform',
      timestamp: new Date().toISOString(),
      title: params.title,
      summary: params.summary,
      items: params.items ?? [],
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Syantex-Webhook/1.0',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text().catch(() => '');
    return {
      ok: res.ok,
      statusCode: res.status,
      responseExcerpt: text.slice(0, 240),
    };
  } finally {
    clearTimeout(timeout);
  }
}
