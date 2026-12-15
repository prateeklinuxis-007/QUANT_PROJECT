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

export function getActiveUniverse(): SecurityMeta[] {
  const rows = db
    .prepare(
      `SELECT symbol, yahoo_symbol as yahooSymbol, company_name as companyName, sector,
              is_benchmark as isBenchmark, inclusion_reason as inclusionReason
       FROM securities ORDER BY is_benchmark DESC, symbol ASC`
    )
    .all() as any[];
  if (rows.length === 0) return NSE_RESEARCH_UNIVERSE;
  return rows.map((r) => ({ ...r, isBenchmark: Boolean(r.isBenchmark) }));
}

export function upsertSecurityMeta(sec: SecurityMeta): void {
  db.prepare(`
    INSERT INTO securities (symbol, yahoo_symbol, company_name, sector, is_benchmark, inclusion_reason)
    VALUES (@symbol, @yahooSymbol, @companyName, @sector, @isBenchmark, @inclusionReason)
    ON CONFLICT(symbol) DO UPDATE SET
      yahoo_symbol = excluded.yahoo_symbol,
      company_name = excluded.company_name,
      sector = excluded.sector,
      is_benchmark = excluded.is_benchmark,
      inclusion_reason = excluded.inclusion_reason
  `).run({ ...sec, isBenchmark: sec.isBenchmark ? 1 : 0 });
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

export async function searchYahooNseEquities(query: string): Promise<
  Array<{
    symbol: string;
    yahooSymbol: string;
    companyName: string;
    sector: string;
    industry: string;
    exchange: string;
    alreadyInUniverse: boolean;
  }>
> {
  const q = query.trim();
  if (!q) return [];
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0`;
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

  const nseQuotes = quotes
    .filter(
      (item) =>
        item.symbol &&
        (item.exchange === 'NSI' ||
          item.exchDisp === 'NSE' ||
          String(item.symbol).endsWith('.NS') ||
          String(item.symbol) === '^NSEI' ||
          String(item.symbol) === '^INDIAVIX')
    )
    .map((item) => {
      const ySym = String(item.symbol).toUpperCase();
      const cleanSym = ySym.endsWith('.NS') ? ySym.slice(0, -3) : ySym;
      return {
        symbol: cleanSym,
        yahooSymbol: ySym,
        companyName: String(item.longname || item.shortname || cleanSym),
        sector: String(item.sectorDisp || item.sector || 'NSE Equity'),
        industry: String(item.industryDisp || item.industry || ''),
        exchange: String(item.exchDisp || item.exchange || 'NSE'),
        alreadyInUniverse: existing.has(cleanSym),
      };
    });

  // Also offer direct .NS candidate if user typed an exact ticker not returned by search
  const rawUpper = q.toUpperCase().replace(/[^A-Z0-9&-]/g, '');
  if (rawUpper.length >= 2 && !nseQuotes.some((n) => n.symbol === rawUpper)) {
    nseQuotes.push({
      symbol: rawUpper,
      yahooSymbol: `${rawUpper}.NS`,
      companyName: `${rawUpper} (Direct NSE Ticker Lookup)`,
      sector: 'NSE Equity',
      industry: '',
      exchange: 'NSE',
      alreadyInUniverse: existing.has(rawUpper),
    });
  }

  return nseQuotes;
}

export async function fetchYahooDailyHistory(
  sec: SecurityMeta,
  range: '1y' | '2y' | '5y' = '2y'
): Promise<{ rows: OHLCVRecord[]; detectedName?: string; detectedExchange?: string }> {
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
          source: 'Yahoo Finance NSE (.NS) EOD OHLCV',
        });
      }

      rows.sort((a, b) => a.date.localeCompare(b.date));
      return {
        rows,
        detectedName: meta.longName || meta.shortName,
        detectedExchange: meta.fullExchangeName || meta.exchangeName,
      };
    } catch (err: any) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }
  throw lastErr ?? new Error(`Failed to fetch ${sec.yahooSymbol}`);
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
  range?: '1y' | '2y' | '5y';
  inclusionReason?: string;
}): Promise<{ meta: SecurityMeta; recordsInserted: number }> {
  const cleanSym = params.symbol.trim().toUpperCase().replace(/\.NS$/i, '');
  const yahooSym =
    params.yahooSymbol?.trim().toUpperCase() ||
    (cleanSym.startsWith('^') ? cleanSym : `${cleanSym}.NS`);

  const candidateMeta: SecurityMeta = {
    symbol: cleanSym,
    yahooSymbol: yahooSym,
    companyName: params.companyName?.trim() || `${cleanSym} (Custom NSE Security)`,
    sector: params.sector?.trim() || 'NSE Equity',
    isBenchmark: cleanSym === '^NSEI',
    inclusionReason: params.inclusionReason || 'Researcher-added NSE security',
  };

  const fetched = await fetchYahooDailyHistory(candidateMeta, params.range ?? '2y');
  if (fetched.rows.length === 0) {
    throw new Error(`No daily OHLCV records returned for ${yahooSym}. Check ticker symbol.`);
  }

  if (fetched.detectedName && candidateMeta.companyName.includes('Custom NSE')) {
    candidateMeta.companyName = fetched.detectedName;
  }

  upsertSecurityMeta(candidateMeta);
  upsertObservationsBatch(fetched.rows);

  db.prepare(`
    INSERT INTO data_runs (id, source, started_at, completed_at, status, symbols_updated, records_inserted, warnings_json, error_message)
    VALUES (?, ?, ?, ?, 'success', 1, ?, '[]', NULL)
  `).run(
    `add_${cleanSym}_${Date.now()}`,
    `Custom NSE Ingestion (${yahooSym})`,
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
    upsertSecurityMeta({
      symbol: sym,
      yahooSymbol: `${sym}.NS`,
      companyName: params.companyName?.trim() || `${sym} (Manual Entry)`,
      sector: params.sector?.trim() || 'Manual / Custom',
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
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query + ' NSE India stock')}&hl=en-IN&gl=IN&ceid=IN:en`;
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
      source: extract('source') || 'Google News IN',
    });
    if (items.length >= 10) break;
  }
  return items;
}

export async function scrapePermittedWebUrl(rawUrl: string): Promise<{
  url: string;
  contentType: string;
  excerptText: string;
  csvDetected: boolean;
}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL provided.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP/HTTPS URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host === '169.254.169.254'
  ) {
    throw new Error('Private/local network URLs are blocked.');
  }

  const res = await fetch(parsed.toString(), {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SLIT-Research-Workstation/1.0)' },
  });
  if (!res.ok) throw new Error(`Fetch failed with HTTP ${res.status}`);
  const ct = res.headers.get('content-type') || 'text/plain';
  const rawText = await res.text();

  const isCsv = ct.includes('csv') || parsed.pathname.toLowerCase().endsWith('.csv');
  if (isCsv) {
    return {
      url: parsed.toString(),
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
    url: parsed.toString(),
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
    source: 'Yahoo Finance NSE (.NS) Adapter',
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
    const missingDates = [...benchmarkDates].filter((d) => !obsDates.has(d));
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

    if (missingDates.length > 0 && !sec.isBenchmark) {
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
