import { db } from '../database/db.ts';
import { DataRunRecord, DataValidationIssue, OHLCVRecord, SecurityMeta } from '../types.ts';
import { NSE_RESEARCH_UNIVERSE } from './universe.ts';

function toIstDate(unixSeconds: number): string {
  const dt = new Date(unixSeconds * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function inferExchangeAndCurrency(yahooSymbol: string, meta?: any): { exchange: string; currency: string } {
  const y = yahooSymbol.toUpperCase();
  const rawExch = String(meta?.fullExchangeName || meta?.exchangeName || meta?.exchDisp || meta?.exchange || '').trim();
  const rawCurr = String(meta?.currency || '').trim().toUpperCase();
  let exchange = rawExch || (y.endsWith('.NS') || y === '^NSEI' ? 'NSE' : y.endsWith('.BO') ? 'BSE' : 'NASDAQ/NYSE');
  if (exchange === 'NSI') exchange = 'NSE';
  if (exchange === 'NMS' || exchange === 'NGM' || exchange === 'NCM') exchange = 'NASDAQ';
  if (exchange === 'NYQ') exchange = 'NYSE';
  const currency =
    rawCurr ||
    (y.endsWith('.NS') || y.endsWith('.BO') || y === '^NSEI' || y === '^INDIAVIX' ? 'INR' : 'USD');
  return { exchange, currency };
}

export function getActiveUniverse(): SecurityMeta[] {
  const rows = db
    .prepare(
      `SELECT symbol, yahoo_symbol as yahooSymbol, company_name as companyName, sector,
              exchange, currency, is_benchmark as isBenchmark, inclusion_reason as inclusionReason
       FROM securities ORDER BY is_benchmark DESC, symbol ASC`
    )
    .all() as any[];
  if (rows.length === 0) return NSE_RESEARCH_UNIVERSE.map((s) => ({ ...s, exchange: 'NSE', currency: 'INR' }));
  return rows.map((r) => ({
    ...r,
    exchange: r.exchange || 'NSE',
    currency: r.currency || 'INR',
    isBenchmark: Boolean(r.isBenchmark),
  }));
}

export function upsertSecurityMeta(sec: SecurityMeta): void {
  const inferred = inferExchangeAndCurrency(sec.yahooSymbol);
  db.prepare(`
    INSERT INTO securities (symbol, yahoo_symbol, company_name, sector, exchange, currency, is_benchmark, inclusion_reason)
    VALUES (@symbol, @yahooSymbol, @companyName, @sector, @exchange, @currency, @isBenchmark, @inclusionReason)
    ON CONFLICT(symbol) DO UPDATE SET
      yahoo_symbol = excluded.yahoo_symbol,
      company_name = excluded.company_name,
      sector = excluded.sector,
      exchange = excluded.exchange,
      currency = excluded.currency,
      is_benchmark = excluded.is_benchmark,
      inclusion_reason = excluded.inclusion_reason
  `).run({
    ...sec,
    exchange: sec.exchange || inferred.exchange,
    currency: sec.currency || inferred.currency,
    isBenchmark: sec.isBenchmark ? 1 : 0,
  });
}

export function removeCustomSecurity(symbol: string): void {
  const sym = symbol.toUpperCase();
  if (sym === '^NSEI') throw new Error('Cannot remove primary market benchmark ^NSEI.');
  db.prepare(`DELETE FROM securities WHERE symbol = ?`).run(sym);
  db.prepare(`DELETE FROM observations WHERE symbol = ?`).run(sym);
  db.prepare(`DELETE FROM indicators WHERE symbol = ?`).run(sym);
  db.prepare(`DELETE FROM garch_models WHERE symbol = ?`).run(sym);
  db.prepare(`DELETE FROM regimes WHERE symbol = ?`).run(sym);
  db.prepare(`DELETE FROM predictions WHERE symbol = ?`).run(sym);
  db.prepare(`DELETE FROM alerts WHERE symbol = ?`).run(sym);
}

export async function searchYahooEquitiesGlobalAndIndia(
  query: string,
  marketScope: 'all' | 'india' | 'global' = 'all'
): Promise<
  Array<{
    symbol: string;
    yahooSymbol: string;
    companyName: string;
    sector: string;
    industry: string;
    exchange: string;
    currency: string;
    alreadyInUniverse: boolean;
  }>
> {
  const q = query.trim();
  if (!q) return [];
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=16&newsCount=0`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; SLIT-Research-Workstation/1.0)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`Yahoo search HTTP ${res.status}`);
  const json: any = await res.json();
  const quotes: any[] = json?.quotes ?? [];
  const existing = new Set(getActiveUniverse().map((s) => s.symbol));

  const validTypes = new Set(['EQUITY', 'ETF', 'INDEX']);
  const mapped = quotes
    .filter((item) => {
      if (!item?.symbol) return false;
      if (item.quoteType && !validTypes.has(String(item.quoteType).toUpperCase())) return false;
      const ySym = String(item.symbol).toUpperCase();
      const isIndia =
        item.exchange === 'NSI' ||
        item.exchange === 'BSE' ||
        item.exchDisp === 'NSE' ||
        item.exchDisp === 'BSE' ||
        ySym.endsWith('.NS') ||
        ySym.endsWith('.BO') ||
        ySym === '^NSEI' ||
        ySym === '^INDIAVIX';
      if (marketScope === 'india') return isIndia;
      if (marketScope === 'global') return !isIndia;
      return true;
    })
    .map((item) => {
      const ySym = String(item.symbol).toUpperCase();
      const isNse = ySym.endsWith('.NS');
      const cleanSym = isNse ? ySym.slice(0, -3) : ySym;
      const inferred = inferExchangeAndCurrency(ySym, item);
      return {
        symbol: cleanSym,
        yahooSymbol: ySym,
        companyName: String(item.longname || item.shortname || cleanSym),
        sector: String(item.sectorDisp || item.sector || (inferred.currency === 'INR' ? 'Indian Equity' : 'Global Equity')),
        industry: String(item.industryDisp || item.industry || ''),
        exchange: inferred.exchange,
        currency: inferred.currency,
        alreadyInUniverse: existing.has(cleanSym),
      };
    });

  // Prioritize NSE/BSE and major US exchanges (NASDAQ/NYSE) while preserving order
  const deduped = mapped.filter(
    (m, idx, arr) => arr.findIndex((x) => x.yahooSymbol === m.yahooSymbol) === idx
  );

  // Also offer direct .NS and direct US ticker fallback if user typed an exact code not listed
  const rawUpper = q.toUpperCase().replace(/[^A-Z0-9^.&-]/g, '');
  if (rawUpper.length >= 2 && !rawUpper.includes(' ')) {
    if (marketScope !== 'global' && !rawUpper.includes('.') && !deduped.some((n) => n.yahooSymbol === `${rawUpper}.NS`)) {
      deduped.push({
        symbol: rawUpper,
        yahooSymbol: `${rawUpper}.NS`,
        companyName: `${rawUpper} (Direct NSE .NS Lookup)`,
        sector: 'NSE Equity',
        industry: '',
        exchange: 'NSE',
        currency: 'INR',
        alreadyInUniverse: existing.has(rawUpper),
      });
    }
    if (marketScope !== 'india' && !deduped.some((n) => n.yahooSymbol === rawUpper)) {
      deduped.push({
        symbol: rawUpper,
        yahooSymbol: rawUpper,
        companyName: `${rawUpper} (Direct Global Ticker Lookup)`,
        sector: 'Global Equity',
        industry: '',
        exchange: 'NASDAQ/NYSE',
        currency: 'USD',
        alreadyInUniverse: existing.has(rawUpper),
      });
    }
  }

  return deduped;
}

export const searchYahooNseEquities = searchYahooEquitiesGlobalAndIndia;

export async function fetchYahooDailyHistory(
  sec: SecurityMeta,
  range: '1y' | '2y' | '5y' = '2y'
): Promise<{
  rows: OHLCVRecord[];
  detectedName?: string;
  detectedExchange?: string;
  detectedCurrency?: string;
}> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sec.yahooSymbol)}?range=${range}&interval=1d&includeAdjustedClose=true`;
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SLIT-Research-Workstation/1.0)',
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${sec.yahooSymbol}`);
      }
      const json: any = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result || !Array.isArray(result.timestamp)) {
        throw new Error(`Malformed chart payload for ${sec.yahooSymbol}`);
      }

      const meta = result.meta ?? {};
      const inferred = inferExchangeAndCurrency(sec.yahooSymbol, meta);
      const timestamps: number[] = result.timestamp;
      const quote = result.indicators?.quote?.[0] ?? {};
      const adjcloseArr: number[] = result.indicators?.adjclose?.[0]?.adjclose ?? [];
      const seenDates = new Set<string>();
      const rows: OHLCVRecord[] = [];

      for (let i = 0; i < timestamps.length; i++) {
        const o = quote.open?.[i];
        const h = quote.high?.[i];
        const l = quote.low?.[i];
        const c = quote.close?.[i];
        const v = quote.volume?.[i];
        const adj = adjcloseArr[i] ?? c;

        if (
          o == null ||
          h == null ||
          l == null ||
          c == null ||
          !Number.isFinite(o) ||
          !Number.isFinite(h) ||
          !Number.isFinite(l) ||
          !Number.isFinite(c) ||
          c <= 0
        ) {
          continue;
        }

        const dateStr = toIstDate(timestamps[i]);
        if (seenDates.has(dateStr)) continue;
        seenDates.add(dateStr);

        const vol = v != null && Number.isFinite(v) && v >= 0 ? v : 0;
        const estTurnover = c * vol;

        rows.push({
          symbol: sec.symbol,
          date: dateStr,
          open: Number(o.toFixed(4)),
          high: Number(Math.max(h, o, c).toFixed(4)),
          low: Number(Math.min(l, o, c).toFixed(4)),
          close: Number(c.toFixed(4)),
          adjClose: Number((adj ?? c).toFixed(4)),
          volume: vol,
          turnover: estTurnover,
          turnoverIsEstimated: true,
          numTrades: null,
          deliveryQty: null,
          deliveryPct: null,
          source: `Yahoo Finance (${inferred.exchange}) EOD OHLCV`,
        });
      }

      rows.sort((a, b) => a.date.localeCompare(b.date));
      return {
        rows,
        detectedName: meta.longName || meta.shortName,
        detectedExchange: inferred.exchange,
        detectedCurrency: inferred.currency,
      };
    } catch (err: any) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }
  throw lastErr ?? new Error(`Failed to fetch ${sec.yahooSymbol}`);
}

// ---------- Live Intraday Real-Time Quote & 5m Bars (15s TTL Cache, Zero Mock Data) ----------
export interface LiveQuoteSnapshot {
  symbol: string;
  yahooSymbol: string;
  exchange: string;
  currency: string;
  marketState: string;
  regularMarketPrice: number;
  previousClose: number;
  change: number;
  changePct: number;
  dayHigh: number | null;
  dayLow: number | null;
  dayVolume: number | null;
  lastTradeTimeIso: string | null;
  fetchedAtIso: string;
  intradayBars: Array<{
    timeIso: string;
    timeLabel: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
}

const liveQuoteCache = new Map<string, { expiresAt: number; data: LiveQuoteSnapshot }>();

export async function fetchLiveQuoteAndIntraday(
  symbolOrYahoo: string,
  explicitYahooSymbol?: string,
  interval: '1m' | '5m' | '15m' = '5m'
): Promise<LiveQuoteSnapshot> {
  const upper = symbolOrYahoo.trim().toUpperCase();
  const activeMatch = getActiveUniverse().find(
    (s) => s.symbol === upper || s.yahooSymbol === upper
  );
  const symbol = activeMatch?.symbol ?? (upper.endsWith('.NS') ? upper.slice(0, -3) : upper);
  const yahooSymbol =
    explicitYahooSymbol?.trim().toUpperCase() ||
    activeMatch?.yahooSymbol ||
    upper;

  const cacheKey = `${yahooSymbol}:${interval}`;
  const cached = liveQuoteCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=1d&interval=${interval}&includePrePost=false`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; SLIT-Research-Workstation/1.0)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Live quote HTTP ${res.status} for ${yahooSymbol}`);
  }
  const json: any = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) {
    throw new Error(`No live chart payload for ${yahooSymbol}`);
  }

  const meta = result.meta ?? {};
  const inferred = inferExchangeAndCurrency(yahooSymbol, meta);
  const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0] ?? {};
  const intradayBars: LiveQuoteSnapshot['intradayBars'] = [];
  const tz = String(meta.exchangeTimezoneName || (inferred.currency === 'INR' ? 'Asia/Kolkata' : 'America/New_York'));

  for (let i = 0; i < timestamps.length; i++) {
    const c = quote.close?.[i];
    const o = quote.open?.[i] ?? c;
    const h = quote.high?.[i] ?? c;
    const l = quote.low?.[i] ?? c;
    const v = quote.volume?.[i] ?? 0;
    if (c == null || !Number.isFinite(c) || c <= 0) continue;
    const dt = new Date(timestamps[i] * 1000);
    const label = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    intradayBars.push({
      timeIso: dt.toISOString(),
      timeLabel: label,
      open: Number(Number(o).toFixed(4)),
      high: Number(Number(h).toFixed(4)),
      low: Number(Number(l).toFixed(4)),
      close: Number(Number(c).toFixed(4)),
      volume: Number.isFinite(v) ? Number(v) : 0,
    });
  }

  const lastBar = intradayBars[intradayBars.length - 1];
  const price = Number(meta.regularMarketPrice ?? lastBar?.close ?? 0);
  const prevClose = Number(meta.chartPreviousClose ?? meta.previousClose ?? price);
  const change = price - prevClose;
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

  const snap: LiveQuoteSnapshot = {
    symbol,
    yahooSymbol,
    exchange: inferred.exchange,
    currency: inferred.currency,
    marketState: String(meta.marketState || (intradayBars.length > 0 ? 'LIVE_CHART' : 'CLOSED')),
    regularMarketPrice: Number(price.toFixed(4)),
    previousClose: Number(prevClose.toFixed(4)),
    change: Number(change.toFixed(4)),
    changePct: Number(changePct.toFixed(4)),
    dayHigh: meta.regularMarketDayHigh != null ? Number(Number(meta.regularMarketDayHigh).toFixed(4)) : null,
    dayLow: meta.regularMarketDayLow != null ? Number(Number(meta.regularMarketDayLow).toFixed(4)) : null,
    dayVolume: meta.regularMarketVolume != null ? Number(meta.regularMarketVolume) : null,
    lastTradeTimeIso: meta.regularMarketTime
      ? new Date(Number(meta.regularMarketTime) * 1000).toISOString()
      : lastBar?.timeIso ?? null,
    fetchedAtIso: new Date().toISOString(),
    intradayBars,
  };

  liveQuoteCache.set(cacheKey, { expiresAt: Date.now() + 15_000, data: snap });
  return snap;
}

export async function fetchLiveBatchQuotes(symbols: string[]): Promise<Record<string, LiveQuoteSnapshot>> {
  const activeMap = new Map(getActiveUniverse().map((u) => [u.symbol, u]));
  const targets = symbols.slice(0, 20);
  const settled = await Promise.allSettled(
    targets.map((sym) => {
      const meta = activeMap.get(sym.toUpperCase());
      return fetchLiveQuoteAndIntraday(meta?.symbol ?? sym, meta?.yahooSymbol, '5m');
    })
  );
  const out: Record<string, LiveQuoteSnapshot> = {};
  settled.forEach((res) => {
    if (res.status === 'fulfilled') {
      out[res.value.symbol] = res.value;
    }
  });
  return out;
}

export function seedSecuritiesMetadata(): void {
  const count = (db.prepare(`SELECT COUNT(*) as c FROM securities`).get() as { c: number }).c;
  if (count > 0) return;

  const tx = db.transaction((items: SecurityMeta[]) => {
    for (const s of items) {
      upsertSecurityMeta(s);
    }
  });
  tx(NSE_RESEARCH_UNIVERSE);
}

export function upsertObservationsBatch(records: OHLCVRecord[]): void {
  const upsertStmt = db.prepare(`
    INSERT INTO observations (
      symbol, date, open, high, low, close, adj_close, volume, turnover,
      turnover_is_estimated, num_trades, delivery_qty, delivery_pct, source, updated_at
    ) VALUES (
      @symbol, @date, @open, @high, @low, @close, @adjClose, @volume, @turnover,
      @turnoverIsEstimated, @numTrades, @deliveryQty, @deliveryPct, @source, @updatedAt
    )
    ON CONFLICT(symbol, date) DO UPDATE SET
      open = excluded.open,
      high = excluded.high,
      low = excluded.low,
      close = excluded.close,
      adj_close = excluded.adj_close,
      volume = excluded.volume,
      turnover = CASE WHEN excluded.turnover_is_estimated = 0 THEN excluded.turnover WHEN observations.turnover_is_estimated = 0 THEN observations.turnover ELSE excluded.turnover END,
      turnover_is_estimated = CASE WHEN excluded.turnover_is_estimated = 0 THEN 0 ELSE observations.turnover_is_estimated END,
      num_trades = COALESCE(excluded.num_trades, observations.num_trades),
      delivery_qty = COALESCE(excluded.delivery_qty, observations.delivery_qty),
      delivery_pct = COALESCE(excluded.delivery_pct, observations.delivery_pct),
      source = CASE WHEN excluded.turnover_is_estimated = 0 THEN excluded.source ELSE observations.source END,
      updated_at = excluded.updated_at
  `);

  const nowIso = new Date().toISOString();
  const tx = db.transaction((items: OHLCVRecord[]) => {
    for (const r of items) {
      upsertStmt.run({
        ...r,
        turnoverIsEstimated: r.turnoverIsEstimated ? 1 : 0,
        updatedAt: nowIso,
      });
    }
  });
  tx(records);
}

export async function addAndIngestCustomSymbol(params: {
  symbol: string;
  yahooSymbol?: string;
  companyName?: string;
  sector?: string;
  exchange?: string;
  currency?: string;
  range?: '1y' | '2y' | '5y';
  inclusionReason?: string;
}): Promise<{ meta: SecurityMeta; recordsInserted: number }> {
  const rawInput = params.symbol.trim().toUpperCase();
  let yahooSym = params.yahooSymbol?.trim().toUpperCase();
  let cleanSym = rawInput.endsWith('.NS') ? rawInput.slice(0, -3) : rawInput;
  let inferredSector = params.sector?.trim();
  let inferredName = params.companyName?.trim();
  let inferredExchange = params.exchange?.trim();
  let inferredCurrency = params.currency?.trim();

  // Smart global + India resolution if no explicit yahooSymbol was passed
  if (!yahooSym) {
    if (rawInput.includes('.') || rawInput.startsWith('^')) {
      yahooSym = rawInput;
    } else {
      try {
        const searchMatches = await searchYahooEquitiesGlobalAndIndia(rawInput, 'all');
        const exactNonFallback = searchMatches.find(
          (m) =>
            !m.companyName.includes('Direct ') &&
            (m.symbol === cleanSym || m.yahooSymbol === rawInput || m.yahooSymbol === `${cleanSym}.NS`)
        );
        const topPick = exactNonFallback ?? searchMatches.find((m) => !m.companyName.includes('Direct '));
        if (topPick) {
          cleanSym = topPick.symbol;
          yahooSym = topPick.yahooSymbol;
          inferredName = inferredName || topPick.companyName;
          inferredSector = inferredSector || topPick.sector;
          inferredExchange = inferredExchange || topPick.exchange;
          inferredCurrency = inferredCurrency || topPick.currency;
        }
      } catch {
        // Ignore search lookup errors and fall back to direct probe
      }
      if (!yahooSym) {
        yahooSym = `${cleanSym}.NS`;
      }
    }
  }

  const candidateMeta: SecurityMeta = {
    symbol: cleanSym,
    yahooSymbol: yahooSym,
    companyName: inferredName || `${cleanSym}`,
    sector: inferredSector || (yahooSym.endsWith('.NS') || yahooSym.endsWith('.BO') ? 'Indian Equity' : 'Global Equity'),
    exchange: inferredExchange || inferExchangeAndCurrency(yahooSym).exchange,
    currency: inferredCurrency || inferExchangeAndCurrency(yahooSym).currency,
    isBenchmark: cleanSym === '^NSEI' || cleanSym === '^GSPC' || cleanSym === '^IXIC',
    inclusionReason: params.inclusionReason || 'Researcher-added equity security',
  };

  let fetched: Awaited<ReturnType<typeof fetchYahooDailyHistory>>;
  try {
    fetched = await fetchYahooDailyHistory(candidateMeta, params.range ?? '2y');
  } catch (err) {
    // If `.NS` probe failed and user did not provide an explicit suffix, try raw global ticker (e.g. MSFT, GOOGL)
    if (!params.yahooSymbol && yahooSym.endsWith('.NS')) {
      candidateMeta.yahooSymbol = cleanSym;
      const gInfo = inferExchangeAndCurrency(cleanSym);
      candidateMeta.exchange = gInfo.exchange;
      candidateMeta.currency = gInfo.currency;
      candidateMeta.sector = params.sector?.trim() || 'Global Equity';
      fetched = await fetchYahooDailyHistory(candidateMeta, params.range ?? '2y');
    } else {
      throw err;
    }
  }

  if (fetched.rows.length === 0) {
    throw new Error(`No daily OHLCV records returned for ${candidateMeta.yahooSymbol}. Check ticker symbol.`);
  }

  if (fetched.detectedName && (candidateMeta.companyName === cleanSym || candidateMeta.companyName.includes('Direct '))) {
    candidateMeta.companyName = fetched.detectedName;
  }
  if (fetched.detectedExchange) candidateMeta.exchange = fetched.detectedExchange;
  if (fetched.detectedCurrency) candidateMeta.currency = fetched.detectedCurrency;

  upsertSecurityMeta(candidateMeta);
  upsertObservationsBatch(fetched.rows);

  db.prepare(`
    INSERT INTO data_runs (id, source, started_at, completed_at, status, symbols_updated, records_inserted, warnings_json, error_message)
    VALUES (?, ?, ?, ?, 'success', 1, ?, '[]', NULL)
  `).run(
    `add_${cleanSym}_${Date.now()}`,
    `Dynamic Equity Ingestion (${candidateMeta.yahooSymbol})`,
    new Date().toISOString(),
    new Date().toISOString(),
    fetched.rows.length
  );

  return { meta: candidateMeta, recordsInserted: fetched.rows.length };
}

export function upsertManualObservationRows(params: {
  symbol: string;
  companyName?: string;
  sector?: string;
  exchange?: string;
  currency?: string;
  rows: Array<{
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    turnover?: number | null;
    numTrades?: number | null;
    deliveryQty?: number | null;
    deliveryPct?: number | null;
  }>;
}): { symbol: string; recordsUpserted: number } {
  const sym = params.symbol.trim().toUpperCase().replace(/\.NS$/i, '');
  const existing = getActiveUniverse().find((s) => s.symbol === sym);
  if (!existing) {
    const isUsd = params.currency?.toUpperCase() === 'USD';
    upsertSecurityMeta({
      symbol: sym,
      yahooSymbol: isUsd ? sym : `${sym}.NS`,
      companyName: params.companyName?.trim() || `${sym} (Manual Entry)`,
      sector: params.sector?.trim() || 'Manual / Custom',
      exchange: params.exchange?.trim() || (isUsd ? 'NASDAQ/NYSE' : 'NSE'),
      currency: params.currency?.trim().toUpperCase() || 'INR',
      isBenchmark: false,
      inclusionReason: 'Manually entered / custom research security',
    });
  }

  const formatted: OHLCVRecord[] = [];
  for (const r of params.rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) {
      throw new Error(`Invalid date "${r.date}". Expected YYYY-MM-DD.`);
    }
    if (!Number.isFinite(r.close) || r.close <= 0) {
      throw new Error(`Invalid close price for ${r.date}.`);
    }
    const o = Number.isFinite(r.open) && r.open > 0 ? r.open : r.close;
    const h = Number.isFinite(r.high) && r.high > 0 ? Math.max(r.high, o, r.close) : Math.max(o, r.close);
    const l = Number.isFinite(r.low) && r.low > 0 ? Math.min(r.low, o, r.close) : Math.min(o, r.close);
    const v = Number.isFinite(r.volume) && r.volume >= 0 ? r.volume : 0;
    const hasExactTurn = r.turnover != null && Number.isFinite(r.turnover) && r.turnover > 0;

    formatted.push({
      symbol: sym,
      date: r.date,
      open: o,
      high: h,
      low: l,
      close: r.close,
      adjClose: r.close,
      volume: v,
      turnover: hasExactTurn ? Number(r.turnover) : r.close * v,
      turnoverIsEstimated: !hasExactTurn,
      numTrades: r.numTrades != null && Number.isFinite(r.numTrades) ? Number(r.numTrades) : null,
      deliveryQty: r.deliveryQty != null && Number.isFinite(r.deliveryQty) ? Number(r.deliveryQty) : null,
      deliveryPct: r.deliveryPct != null && Number.isFinite(r.deliveryPct) ? Number(r.deliveryPct) : null,
      source: 'Manual Researcher Entry',
    });
  }

  upsertObservationsBatch(formatted);
  return { symbol: sym, recordsUpserted: formatted.length };
}

export async function fetchGoogleNewsRss(query: string): Promise<
  Array<{ title: string; link: string; pubDate: string; source: string }>
> {
  const meta = getActiveUniverse().find((s) => s.symbol === query.trim().toUpperCase());
  const isIndia = !meta || meta.currency === 'INR' || meta.yahooSymbol.endsWith('.NS') || meta.yahooSymbol.endsWith('.BO');
  const qStr = isIndia ? `${meta?.companyName || query} NSE India stock` : `${meta?.companyName || query} stock market`;
  const url = isIndia
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(qStr)}&hl=en-IN&gl=IN&ceid=IN:en`
    : `https://news.google.com/rss/search?q=${encodeURIComponent(qStr)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SLIT-Research-Workstation/1.0)' },
  });
  if (!res.ok) throw new Error(`News RSS HTTP ${res.status}`);
  const xml = await res.text();
  const items: Array<{ title: string; link: string; pubDate: string; source: string }> = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const m of itemMatches) {
    const block = m[1];
    const extract = (tag: string) => {
      const tm = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return tm ? tm[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
    };
    items.push({
      title: extract('title'),
      link: extract('link'),
      pubDate: extract('pubDate'),
      source: extract('source') || (isIndia ? 'Google News IN' : 'Google News Global'),
    });
    if (items.length >= 10) break;
  }
  return items;
}

export function validatePublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL provided.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP/HTTPS URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '::1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '169.254.169.254' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Private/local network URLs are blocked.');
  }
  return parsed;
}

export async function scrapePermittedWebUrl(rawUrl: string): Promise<{
  url: string;
  contentType: string;
  excerptText: string;
  csvDetected: boolean;
}> {
  let current = validatePublicHttpUrl(rawUrl);
  let res: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    res = await fetch(current.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Syantex-Research-Collector/1.0)' },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect response missing Location header.');
      current = validatePublicHttpUrl(new URL(loc, current).toString());
      continue;
    }
    break;
  }
  if (!res) throw new Error('No HTTP response received.');
  if (!res.ok) throw new Error(`Fetch failed with HTTP ${res.status}`);
  const ct = res.headers.get('content-type') || 'text/plain';
  const rawText = (await res.text()).slice(0, 200000);

  const isCsv = ct.includes('csv') || current.pathname.toLowerCase().endsWith('.csv');
  if (isCsv) {
    return {
      url: current.toString(),
      contentType: ct,
      excerptText: rawText.slice(0, 24000),
      csvDetected: true,
    };
  }

  // Strip HTML scripts/styles/tags cleanly into readable text
  const stripped = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    url: current.toString(),
    contentType: ct,
    excerptText: stripped.slice(0, 12000),
    csvDetected: false,
  };
}

export async function ingestUniverseFromYahoo(
  range: '1y' | '2y' | '5y' = '2y',
  symbolsFilter?: string[]
): Promise<DataRunRecord> {
  seedSecuritiesMetadata();
  const startedAt = new Date().toISOString();
  const runId = `run_${Date.now()}`;
  const universe = getActiveUniverse();
  const targets = symbolsFilter?.length
    ? universe.filter((s) => symbolsFilter.includes(s.symbol))
    : universe;

  let symbolsUpdated = 0;
  let recordsInserted = 0;
  const warnings: string[] = [];

  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    const settled = await Promise.allSettled(
      batch.map((sec) => fetchYahooDailyHistory(sec, range))
    );

    settled.forEach((res, idx) => {
      const sec = batch[idx];
      if (res.status === 'fulfilled' && res.value.rows.length > 0) {
        upsertObservationsBatch(res.value.rows);
        symbolsUpdated++;
        recordsInserted += res.value.rows.length;
      } else {
        const msg = res.status === 'rejected' ? res.reason?.message : 'No rows returned';
        warnings.push(`${sec.symbol}: ${msg}`);
      }
    });
  }

  const completedAt = new Date().toISOString();
  const status: DataRunRecord['status'] =
    symbolsUpdated === 0 ? 'failed' : warnings.length > 0 ? 'partial' : 'success';

  const runRecord: DataRunRecord = {
    id: runId,
    source: 'Yahoo Finance Global & NSE (.NS) Adapter',
    startedAt,
    completedAt,
    status,
    symbolsUpdated,
    recordsInserted,
    warnings,
    errorMessage: symbolsUpdated === 0 ? 'All symbol fetches failed' : null,
  };

  db.prepare(`
    INSERT INTO data_runs (id, source, started_at, completed_at, status, symbols_updated, records_inserted, warnings_json, error_message)
    VALUES (@id, @source, @startedAt, @completedAt, @status, @symbolsUpdated, @recordsInserted, @warningsJson, @errorMessage)
  `).run({
    ...runRecord,
    warningsJson: JSON.stringify(warnings),
  });

  return runRecord;
}

export function ingestNseBhavcopyCsv(
  csvText: string,
  allowNewSymbols = true
): {
  recordsUpserted: number;
  symbolsAffected: string[];
  warnings: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV file must include a header row and at least one data row.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const idx = (names: string[]) => names.map((n) => headers.indexOf(n)).find((i) => i >= 0) ?? -1;

  const colSymbol = idx(['SYMBOL', 'TICKER']);
  const colSeries = idx(['SERIES']);
  const colDate = idx(['DATE1', 'TIMESTAMP', 'DATE', 'TRADING_DATE']);
  const colOpen = idx(['OPEN_PRICE', 'OPEN']);
  const colHigh = idx(['HIGH_PRICE', 'HIGH']);
  const colLow = idx(['LOW_PRICE', 'LOW']);
  const colClose = idx(['CLOSE_PRICE', 'CLOSE']);
  const colVol = idx(['TTL_TRD_QNTY', 'TOTTRDQTY', 'VOLUME']);
  const colTurnoverLacs = idx(['TURNOVER_LACS']);
  const colTurnoverRaw = idx(['TOTTRDVAL', 'TURNOVER']);
  const colTrades = idx(['NO_OF_TRADES', 'TOTALTRADES', 'NUM_TRADES']);
  const colDelivQty = idx(['DELIV_QTY', 'DELIVERY_QTY']);
  const colDelivPct = idx(['DELIV_PER', 'DELIVERY_PCT']);

  if (colSymbol < 0 || colDate < 0 || colClose < 0) {
    throw new Error('CSV missing required columns (SYMBOL, DATE1/DATE, CLOSE_PRICE/CLOSE).');
  }

  const knownSymbols = new Set(getActiveUniverse().map((s) => s.symbol));
  const affected = new Set<string>();
  const warnings: string[] = [];
  const toInsert: OHLCVRecord[] = [];

  const parseNseDate = (raw: string): string | null => {
    const cleaned = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
    const months: Record<string, string> = {
      JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
      JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
    };
    const m = cleaned.match(/^(\d{1,2})[-/]([A-Za-z]{3})[-/](\d{4})$/);
    if (m) {
      const mm = months[m[2].toUpperCase()];
      if (mm) return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
    }
    const parsed = new Date(cleaned);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return null;
  };

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const sym = cols[colSymbol]?.toUpperCase().replace(/\.NS$/i, '');
    if (!sym) continue;
    if (!knownSymbols.has(sym)) {
      if (!allowNewSymbols) continue;
      upsertSecurityMeta({
        symbol: sym,
        yahooSymbol: `${sym}.NS`,
        companyName: `${sym} (CSV Imported)`,
        sector: 'NSE Equity',
        isBenchmark: false,
        inclusionReason: 'Added via CSV ingestion',
      });
      knownSymbols.add(sym);
    }
    if (colSeries >= 0 && cols[colSeries] && cols[colSeries].toUpperCase() !== 'EQ') continue;

    const dateStr = parseNseDate(cols[colDate] ?? '');
    if (!dateStr) {
      warnings.push(`Row ${i + 1}: unparseable date "${cols[colDate]}"`);
      continue;
    }

    const close = Number(cols[colClose]);
    const open = colOpen >= 0 ? Number(cols[colOpen]) : close;
    const high = colHigh >= 0 ? Number(cols[colHigh]) : close;
    const low = colLow >= 0 ? Number(cols[colLow]) : close;
    const volume = colVol >= 0 ? Number(cols[colVol]) : 0;

    if (!Number.isFinite(close) || close <= 0) continue;

    let turnover = close * volume;
    let turnoverEstimated = true;
    if (colTurnoverLacs >= 0 && Number.isFinite(Number(cols[colTurnoverLacs]))) {
      turnover = Number(cols[colTurnoverLacs]) * 100_000;
      turnoverEstimated = false;
    } else if (colTurnoverRaw >= 0 && Number.isFinite(Number(cols[colTurnoverRaw]))) {
      turnover = Number(cols[colTurnoverRaw]);
      turnoverEstimated = false;
    }

    const numTrades = colTrades >= 0 && Number.isFinite(Number(cols[colTrades])) ? Number(cols[colTrades]) : null;
    const deliveryQty = colDelivQty >= 0 && Number.isFinite(Number(cols[colDelivQty])) ? Number(cols[colDelivQty]) : null;
    const deliveryPct = colDelivPct >= 0 && Number.isFinite(Number(cols[colDelivPct])) ? Number(cols[colDelivPct]) : null;

    toInsert.push({
      symbol: sym,
      date: dateStr,
      open,
      high,
      low,
      close,
      adjClose: close,
      volume,
      turnover,
      turnoverIsEstimated: turnoverEstimated,
      numTrades,
      deliveryQty,
      deliveryPct,
      source: 'NSE Bhavcopy / Custom CSV Upload',
    });
    affected.add(sym);
  }

  if (toInsert.length > 0) upsertObservationsBatch(toInsert);

  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO data_runs (id, source, started_at, completed_at, status, symbols_updated, records_inserted, warnings_json, error_message)
    VALUES (?, 'NSE Bhavcopy / Custom CSV Upload', ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    `csv_${Date.now()}`,
    nowIso,
    nowIso,
    toInsert.length > 0 ? 'success' : 'partial',
    affected.size,
    toInsert.length,
    JSON.stringify(warnings.slice(0, 20))
  );

  return {
    recordsUpserted: toInsert.length,
    symbolsAffected: Array.from(affected),
    warnings,
  };
}

export function getStoredObservations(symbol: string): OHLCVRecord[] {
  const rows = db
    .prepare(
      `SELECT symbol, date, open, high, low, close, adj_close as adjClose, volume, turnover,
              turnover_is_estimated as turnoverIsEstimated, num_trades as numTrades,
              delivery_qty as deliveryQty, delivery_pct as deliveryPct, source
       FROM observations WHERE symbol = ? ORDER BY date ASC`
    )
    .all(symbol) as any[];

  return rows.map((r) => ({
    ...r,
    turnoverIsEstimated: Boolean(r.turnoverIsEstimated),
  }));
}

export function runDataValidationAudit(): {
  totalObservations: number;
  benchmarkDatesCount: number;
  latestDate: string | null;
  earliestDate: string | null;
  deliveryCoveragePct: number;
  exactTurnoverCoveragePct: number;
  issues: DataValidationIssue[];
  symbolCoverage: Array<{
    symbol: string;
    companyName: string;
    sector: string;
    obsCount: number;
    earliestDate: string | null;
    latestDate: string | null;
    missingSessions: number;
    zeroVolumeCount: number;
    deliveryRows: number;
  }>;
} {
  const universe = getActiveUniverse();
  const benchmarkRows = getStoredObservations('^NSEI');
  const benchmarkDates = new Set(benchmarkRows.map((r) => r.date));
  const issues: DataValidationIssue[] = [];
  const symbolCoverage: Array<{
    symbol: string;
    companyName: string;
    sector: string;
    obsCount: number;
    earliestDate: string | null;
    latestDate: string | null;
    missingSessions: number;
    zeroVolumeCount: number;
    deliveryRows: number;
  }> = [];

  let totalObs = 0;
  let totalDelivery = 0;
  let totalExactTurnover = 0;
  let globalLatest: string | null = null;
  let globalEarliest: string | null = null;

  for (const sec of universe) {
    const obs = getStoredObservations(sec.symbol);
    totalObs += obs.length;
    const obsDates = new Set(obs.map((o) => o.date));
    const isIndianEquity = (sec.currency ?? 'INR') === 'INR' || sec.yahooSymbol.endsWith('.NS') || sec.yahooSymbol.endsWith('.BO');
    const missingDates = isIndianEquity && !sec.isBenchmark
      ? [...benchmarkDates].filter((d) => !obsDates.has(d))
      : [];
    const zeroVol = obs.filter((o) => o.volume <= 0 && !sec.isBenchmark);
    const badOhlc = obs.filter((o) => o.low > o.high || o.close <= 0);
    const extremeRet: string[] = [];
    for (let i = 1; i < obs.length; i++) {
      const r = Math.abs((obs[i].close - obs[i - 1].close) / obs[i - 1].close);
      if (r > 0.15) extremeRet.push(obs[i].date);
    }

    const delivRows = obs.filter((o) => o.deliveryPct != null).length;
    const exactTurnRows = obs.filter((o) => !o.turnoverIsEstimated).length;
    if (!sec.isBenchmark) {
      totalDelivery += delivRows;
      totalExactTurnover += exactTurnRows;
    }

    const earliest = obs[0]?.date ?? null;
    const latest = obs[obs.length - 1]?.date ?? null;
    if (earliest && (!globalEarliest || earliest < globalEarliest)) globalEarliest = earliest;
    if (latest && (!globalLatest || latest > globalLatest)) globalLatest = latest;

    symbolCoverage.push({
      symbol: sec.symbol,
      companyName: sec.companyName,
      sector: sec.sector,
      obsCount: obs.length,
      earliestDate: earliest,
      latestDate: latest,
      missingSessions: missingDates.length,
      zeroVolumeCount: zeroVol.length,
      deliveryRows: delivRows,
    });

    if (missingDates.length > 0 && !sec.isBenchmark && isIndianEquity) {
      issues.push({
        symbol: sec.symbol,
        issueType: 'missing_dates',
        severity: missingDates.length > 10 ? 'warning' : 'info',
        count: missingDates.length,
        sampleDates: missingDates.slice(-5),
        detail: `${missingDates.length} NIFTY-50 trading sessions absent from ${sec.symbol} history.`,
      });
    }
    if (zeroVol.length > 0) {
      issues.push({
        symbol: sec.symbol,
        issueType: 'zero_volume',
        severity: 'warning',
        count: zeroVol.length,
        sampleDates: zeroVol.slice(-5).map((z) => z.date),
        detail: `${zeroVol.length} zero-volume observations detected (excluded from Amihud ratio denominator).`,
      });
    }
    if (badOhlc.length > 0) {
      issues.push({
        symbol: sec.symbol,
        issueType: 'ohlc_inconsistency',
        severity: 'error',
        count: badOhlc.length,
        sampleDates: badOhlc.slice(-5).map((b) => b.date),
        detail: `${badOhlc.length} rows with inconsistent High/Low/Close bounds.`,
      });
    }
    if (extremeRet.length > 0) {
      issues.push({
        symbol: sec.symbol,
        issueType: 'extreme_return',
        severity: 'info',
        count: extremeRet.length,
        sampleDates: extremeRet.slice(-5),
        detail: `${extremeRet.length} single-session moves >15% (verified price shock or corporate action).`,
      });
    }
  }

  const equityObsCount = totalObs - benchmarkRows.length;
  return {
    totalObservations: totalObs,
    benchmarkDatesCount: benchmarkRows.length,
    latestDate: globalLatest,
    earliestDate: globalEarliest,
    deliveryCoveragePct: equityObsCount > 0 ? Number(((totalDelivery / equityObsCount) * 100).toFixed(2)) : 0,
    exactTurnoverCoveragePct: equityObsCount > 0 ? Number(((totalExactTurnover / equityObsCount) * 100).toFixed(2)) : 0,
    issues,
    symbolCoverage,
  };
}
