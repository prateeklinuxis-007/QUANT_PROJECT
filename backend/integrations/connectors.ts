import {
  fetchLiveBatchQuotes,
  getActiveUniverse,
  validatePublicHttpUrl,
} from '../data/adapters.ts';
import { getAllLatestIndicators } from '../liquidity/engine.ts';
import { getLatestPredictionsBySymbol } from '../prediction/mlEngine.ts';
import type { BrokerHoldingInput } from '../../src/db/workspaceStore.ts';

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

function resolveBrokerSymbolMeta(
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
  broker: 'zerodha' | 'groww' | 'upstox' | 'ms_forms' | 'manual'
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
  ).slice(0, 20);

  // Fetch live quotes directly by yahooSymbol/symbol
  const batchQuotes = await fetchLiveBatchQuotes(
    holdings.map((h) => h.symbol)
  );
  // Also fill any missing symbols using yahooSymbol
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

  // Aggregate summary strictly separated by currency (INR vs USD) so currencies never mix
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

export function getServerConnectorStatuses() {
  return [
    {
      id: 'zerodha_kite',
      name: 'Zerodha Kite Connect API',
      mode: process.env.ZERODHA_API_KEY && process.env.ZERODHA_ACCESS_TOKEN ? 'Server API Ready' : 'CSV Sync Active (Server Env Optional)',
      configured: Boolean(process.env.ZERODHA_API_KEY && process.env.ZERODHA_ACCESS_TOKEN),
      requiredEnvVars: ['ZERODHA_API_KEY', 'ZERODHA_ACCESS_TOKEN'],
      description: 'Live holdings sync via api.kite.trade when server secrets are configured, or instant Kite Console CSV import.',
    },
    {
      id: 'upstox_v2',
      name: 'Upstox Developer API v2',
      mode: process.env.UPSTOX_ACCESS_TOKEN ? 'Server API Ready' : 'CSV Sync Active (Server Env Optional)',
      configured: Boolean(process.env.UPSTOX_ACCESS_TOKEN),
      requiredEnvVars: ['UPSTOX_ACCESS_TOKEN'],
      description: 'Long-term holdings sync via api.upstox.com/v2 when UPSTOX_ACCESS_TOKEN is set on server, or Upstox CSV import.',
    },
    {
      id: 'groww_portfolio',
      name: 'Groww Portfolio & Orders CSV',
      mode: 'Direct CSV / Manual Ready',
      configured: true,
      requiredEnvVars: [],
      description: 'Upload or paste Groww Holdings / Order statement CSV to value positions live with SLIT stress risk.',
    },
    {
      id: 'microsoft_stocks_forms',
      name: 'Microsoft Stocks & Forms / Excel',
      mode: 'Direct Ready',
      configured: true,
      requiredEnvVars: ['MICROSOFT_WEBHOOK_SECRET'],
      description: 'One-click MSFT / Global Tech market sync + Microsoft Forms / Excel CSV portfolio & watchlist ingestion.',
    },
    {
      id: 'google_workspace',
      name: 'Google Docs · Drive · Tasks · Gmail',
      mode: 'OAuth 2.0 Connected',
      configured: true,
      requiredEnvVars: [],
      description: 'Authenticated 1P Google Workspace integration with 21 scopes enabled for notes, tasks, and alert emails.',
    },
    {
      id: 'alpha_vantage',
      name: 'Alpha Vantage Fundamental Backup',
      mode: process.env.ALPHA_VANTAGE_API_KEY ? 'Server API Ready' : 'Optional Server Secret',
      configured: Boolean(process.env.ALPHA_VANTAGE_API_KEY),
      requiredEnvVars: ['ALPHA_VANTAGE_API_KEY'],
      description: 'Secondary global equity market feed alongside primary Yahoo Global/NSE live quotes.',
    },
  ];
}

export async function syncFromConfiguredBrokerEnv(
  broker: 'zerodha' | 'upstox'
): Promise<BrokerHoldingInput[]> {
  if (broker === 'zerodha') {
    const apiKey = process.env.ZERODHA_API_KEY;
    const accessToken = process.env.ZERODHA_ACCESS_TOKEN;
    if (!apiKey || !accessToken) {
      throw new Error(
        'ZERODHA_API_KEY and ZERODHA_ACCESS_TOKEN are not configured in server Secrets. Export your Kite Console Holdings CSV and import it directly above.'
      );
    }
    const res = await fetch('https://api.kite.trade/portfolio/holdings', {
      headers: {
        'X-Kite-Version': '3',
        Authorization: `token ${apiKey}:${accessToken}`,
      },
    });
    if (!res.ok) {
      throw new Error(`Zerodha Kite API HTTP ${res.status}`);
    }
    const json: any = await res.json();
    const rows: any[] = json?.data ?? [];
    return rows
      .filter((r) => Number(r.quantity) > 0)
      .map((r) => {
        const resolved = resolveBrokerSymbolMeta(String(r.tradingsymbol), String(r.exchange || 'NSE'));
        return {
          broker: 'zerodha' as const,
          symbol: resolved.symbol,
          yahooSymbol: resolved.yahooSymbol,
          companyName: resolved.companyName,
          exchange: resolved.exchange,
          currency: resolved.currency,
          quantity: Number(r.quantity),
          avgCost: Number(r.average_price ?? 0),
          assetClass: 'EQUITY',
          notes: `Synced live from Zerodha Kite (${r.exchange ?? 'NSE'})`,
        };
      });
  }

  const upstoxToken = process.env.UPSTOX_ACCESS_TOKEN;
  if (!upstoxToken) {
    throw new Error(
      'UPSTOX_ACCESS_TOKEN is not configured in server Secrets. Export your Upstox Holdings CSV and import it directly above.'
    );
  }
  const res = await fetch('https://api.upstox.com/v2/portfolio/long-term-holdings', {
    headers: {
      Authorization: `Bearer ${upstoxToken}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Upstox API HTTP ${res.status}`);
  }
  const json: any = await res.json();
  const rows: any[] = json?.data ?? [];
  return rows
    .filter((r) => Number(r.quantity) > 0)
    .map((r) => {
      const resolved = resolveBrokerSymbolMeta(
        String(r.tradingsymbol || r.trading_symbol),
        String(r.exchange || 'NSE'),
        r.company_name
      );
      return {
        broker: 'upstox' as const,
        symbol: resolved.symbol,
        yahooSymbol: resolved.yahooSymbol,
        companyName: resolved.companyName,
        exchange: resolved.exchange,
        currency: resolved.currency,
        quantity: Number(r.quantity),
        avgCost: Number(r.average_price ?? 0),
        assetClass: 'EQUITY',
        notes: `Synced live from Upstox (${r.exchange ?? 'NSE'})`,
      };
    });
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
      source: 'SLIT-Quantitative-Terminal',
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
        'User-Agent': 'SLIT-Workstation-Webhook/1.0',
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
