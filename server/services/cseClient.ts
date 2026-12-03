import pLimit from 'p-limit';
import { getCompanyBySymbol, listCompanies, syncCompaniesBulk } from '../db/companies.js';
import { getLatestPrice, getPricesBySymbol, upsertPricesBulk } from '../db/prices.js';
import type { CompanyRecord, PriceBar } from '../types.js';
import { recomputeAllScores } from './recompute.js';
import { baseSymbol, canonicalizeSymbol } from './symbols.js';

const CSE_BASE_URL = 'https://www.cse.lk/api';
const SHORT_TTL_MS = 60_000;
const LONG_TTL_MS = 12 * 60 * 60 * 1000;

const cseLimit = pLimit(2);
let lastRequestAt = 0;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();

function getMemoryCache<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setMemoryCache<T>(key: string, value: T, ttlMs: number): void {
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

async function throttleCse(): Promise<void> {
  const now = Date.now();
  const diff = now - lastRequestAt;
  if (diff < 600) {
    await new Promise((resolve) => setTimeout(resolve, 600 - diff));
  }
  lastRequestAt = Date.now();
}

async function fetchCseEndpoint<T>(
  endpoint: string,
  options: {
    method?: 'GET' | 'POST';
    formBody?: Record<string, string>;
    jsonBody?: Record<string, unknown>;
    ttlMs?: number;
    cacheKey?: string;
  } = {}
): Promise<T> {
  const method = options.method || 'POST';
  const key =
    options.cacheKey ||
    `${method}:${endpoint}:${JSON.stringify(options.formBody || options.jsonBody || {})}`;
  const cached = getMemoryCache<T>(key);
  if (cached !== null) return cached;

  const result = await cseLimit(async () => {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await throttleCse();
        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
          Origin: 'https://www.cse.lk',
          Referer: 'https://www.cse.lk/',
        };

        let body: string | undefined;
        if (method === 'POST') {
          if (options.formBody) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
            const params = new URLSearchParams();
            for (const [k, v] of Object.entries(options.formBody)) {
              params.append(k, v);
            }
            body = params.toString();
          } else {
            headers['Content-Type'] = 'application/json';
            if (options.jsonBody) body = JSON.stringify(options.jsonBody);
          }
        }

        const response = await fetch(`${CSE_BASE_URL}/${endpoint}`, {
          method,
          headers,
          body,
        });

        if (!response.ok) {
          throw new Error(`CSE HTTP ${response.status}`);
        }

        const text = await response.text();
        const parsed = text ? (JSON.parse(text) as T) : ({} as T);
        setMemoryCache(key, parsed, options.ttlMs ?? SHORT_TTL_MS);
        return parsed;
      } catch (err) {
        lastErr = err;
        await new Promise((resolve) => setTimeout(resolve, Math.pow(2, attempt) * 700));
      }
    }
    throw lastErr;
  });

  return result;
}

export function normalizeSymbol(symbol: string): string {
  return canonicalizeSymbol(symbol);
}

function toIsoDate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

export function parseChartBars(symbol: string, raw: any): PriceBar[] {
  const clean = canonicalizeSymbol(symbol);
  const bars: PriceBar[] = [];

  if (Array.isArray(raw?.priceList)) {
    for (const p of raw.priceList) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const close = Number(p[1]);
      if (!Number.isFinite(close) || close <= 0) continue;
      bars.push({
        symbol: clean,
        date: toIsoDate(p[0]),
        open: null,
        high: null,
        low: null,
        close,
        volume: p[2] !== undefined ? Number(p[2]) : null,
        turnover: null,
      });
    }
  } else if (Array.isArray(raw?.chartData) || Array.isArray(raw)) {
    const list = Array.isArray(raw?.chartData) ? raw.chartData : raw;
    for (const item of list) {
      const close = Number(item?.p ?? item?.y ?? item?.v ?? item?.close ?? item?.value ?? 0);
      if (!Number.isFinite(close) || close <= 0) continue;
      bars.push({
        symbol: clean,
        date: toIsoDate(item?.d ?? item?.t ?? item?.date),
        open: item?.o !== undefined && item.o !== null ? Number(item.o) : null,
        high: item?.h !== undefined && item.h !== null ? Number(item.h) : null,
        low: item?.l !== undefined && item.l !== null ? Number(item.l) : null,
        close,
        volume:
          item?.q !== undefined && item.q !== null
            ? Number(item.q)
            : item?.v !== undefined && item?.p !== undefined
              ? Number(item.v)
              : null,
        turnover: item?.to !== undefined ? Number(item.to) : null,
      });
    }
  }

  return bars;
}

export async function getDailyMarketSummary() {
  try {
    const data = await fetchCseEndpoint<any>('dailyMarketSummery', { ttlMs: SHORT_TTL_MS });

    let topGainers: any[] = [];
    try {
      const gData = await fetchCseEndpoint<any>('topGainers', { ttlMs: SHORT_TTL_MS });
      if (Array.isArray(gData)) {
        topGainers = gData.map((g: any) => ({
          symbol: g.symbol,
          tradePrice: g.price,
          percentageChange:
            typeof g.changePercentage === 'number'
              ? g.changePercentage.toFixed(2)
              : g.changePercentage ?? '0.00',
        }));
      }
    } catch {
      topGainers = [];
    }

    let topLosers: any[] = [];
    try {
      const lData = await fetchCseEndpoint<any>('topLooses', { ttlMs: SHORT_TTL_MS });
      if (Array.isArray(lData)) {
        topLosers = lData.map((l: any) => ({
          symbol: l.symbol,
          tradePrice: l.price,
          percentageChange:
            typeof l.changePercentage === 'number'
              ? l.changePercentage.toFixed(2)
              : l.changePercentage ?? '0.00',
        }));
      }
    } catch {
      topLosers = [];
    }

    const today = data?.[0]?.[0] || {};
    const prev = data?.[1]?.[0] || today;
    const asiToday = Number(today.asi || 0);
    const asiPrev = Number(prev.asi || asiToday || 1);
    const sppToday = Number(today.spp || 0);
    const sppPrev = Number(prev.spp || sppToday || 1);

    const todayDate = new Date().toISOString().slice(0, 10);
    if (asiToday > 0) {
      await upsertPricesBulk([
        {
          symbol: 'ASPI',
          date: todayDate,
          open: null,
          high: null,
          low: null,
          close: asiToday,
          volume: null,
          turnover: Number(today.marketTurnover || 0) || null,
        },
      ]);
    }

    return {
      reqMarketSummery: [
        {
          id: 1,
          value: asiToday,
          change: asiToday - asiPrev,
          percentageChange: asiPrev ? ((asiToday - asiPrev) / asiPrev) * 100 : 0,
        },
        {
          id: 2,
          value: sppToday,
          change: sppToday - sppPrev,
          percentageChange: sppPrev ? ((sppToday - sppPrev) / sppPrev) * 100 : 0,
        },
      ],
      reqTurnOver: [{ id: 1, value: Number(today.marketTurnover || 0) }],
      reqTopGainerAndLoser: { topGainers, topLosers },
      gainersCount: topGainers.length,
      losersCount: topLosers.length,
      stale: false,
    };
  } catch (err) {
    const aspiLatest = await getLatestPrice('ASPI');
    if (aspiLatest) {
      return {
        reqMarketSummery: [
          { id: 1, value: aspiLatest.close, change: 0, percentageChange: 0 },
          { id: 2, value: 0, change: 0, percentageChange: 0 },
        ],
        reqTurnOver: [{ id: 1, value: aspiLatest.turnover || 0 }],
        reqTopGainerAndLoser: { topGainers: [], topLosers: [] },
        gainersCount: 0,
        losersCount: 0,
        stale: true,
      };
    }
    throw err;
  }
}

export async function getAllSectors() {
  const data = await fetchCseEndpoint<any>('allSectors', { ttlMs: SHORT_TTL_MS });
  return { reqSectors: Array.isArray(data) ? data : data?.reqSectors || [] };
}

export async function getTradeSummary() {
  const data = await fetchCseEndpoint<any>('tradeSummary', { ttlMs: SHORT_TTL_MS });
  const list = Array.isArray(data?.reqTradeSummery) ? data.reqTradeSummery : [];
  if (list.length > 0) {
    const todayDate = new Date().toISOString().slice(0, 10);
    const bars: PriceBar[] = [];
    const companies: CompanyRecord[] = [];
    for (const item of list) {
      if (!item?.symbol) continue;
      const clean = canonicalizeSymbol(String(item.symbol));
      companies.push({
        symbol: clean,
        name: item.name || clean,
        sector: item.sector || 'Listed Equity',
        stock_id: typeof item.id === 'number' ? item.id : null,
        market_cap: typeof item.marketCap === 'number' ? item.marketCap : null,
      });
      const close = Number(item.price ?? item.closingPrice ?? item.lastTradedPrice ?? 0);
      if (Number.isFinite(close) && close > 0) {
        bars.push({
          symbol: clean,
          date: todayDate,
          open: item.open !== undefined ? Number(item.open) : null,
          high: item.high !== undefined ? Number(item.high) : null,
          low: item.low !== undefined ? Number(item.low) : null,
          close,
          volume:
            item.sharevolume !== undefined
              ? Number(item.sharevolume)
              : item.qty !== undefined
                ? Number(item.qty)
                : null,
          turnover: item.turnover !== undefined ? Number(item.turnover) : null,
        });
      }
    }
    if (companies.length > 0) await syncCompaniesBulk(companies);
    if (bars.length > 0) await upsertPricesBulk(bars);
  }
  return data;
}

export async function getTodaySharePrice() {
  return fetchCseEndpoint<any>('todaySharePrice', { ttlMs: SHORT_TTL_MS });
}

export async function getAspiData() {
  const data = await fetchCseEndpoint<any>('chartData', {
    formBody: { chartId: '1', period: '5' },
    ttlMs: LONG_TTL_MS,
    cacheKey: 'chartData:ASPI:5',
  });
  const bars = parseChartBars('ASPI', data);
  if (bars.length > 0) await upsertPricesBulk(bars);
  return data;
}

export async function getSnpData() {
  return fetchCseEndpoint<any>('snpData', { ttlMs: LONG_TTL_MS });
}

async function fetchProfileSector(symbol: string): Promise<string | null> {
  try {
    const profile = await fetchCseEndpoint<any>('companyProfile', {
      formBody: { symbol: canonicalizeSymbol(symbol) },
      ttlMs: LONG_TTL_MS,
      cacheKey: `companyProfile:${canonicalizeSymbol(symbol)}`,
    });
    const sector = profile?.reqComSumInfo?.[0]?.sector;
    return typeof sector === 'string' && sector.trim() ? sector.trim() : null;
  } catch {
    return null;
  }
}

export async function getCompanyInfoSummary(symbol: string) {
  const clean = canonicalizeSymbol(symbol);
  try {
    const data = await fetchCseEndpoint<any>('companyInfoSummery', {
      formBody: { symbol: clean },
      ttlMs: SHORT_TTL_MS,
      cacheKey: `companyInfo:${clean}`,
    });

    const info = data?.reqSymbolInfo || data || {};
    const price = Number(info.closingPrice ?? info.lastTradedPrice ?? 0);
    const existing = await getCompanyBySymbol(clean);
    let resolvedSector = info.sectorName || info.sector || existing?.sector || 'Unknown';
    if (resolvedSector === 'Unknown' || resolvedSector === 'Listed Equity') {
      const profileSector = await fetchProfileSector(clean);
      if (profileSector) resolvedSector = profileSector;
    }

    if (
      info.name ||
      info.sectorName ||
      info.id ||
      info.marketCap ||
      info.quantityIssued
    ) {
      await syncCompaniesBulk([
        {
          symbol: clean,
          name: info.name || existing?.name || clean,
          sector: resolvedSector,
          isin: info.isin ?? null,
          stock_id: typeof info.id === 'number' ? info.id : existing?.stock_id ?? null,
          market_cap:
            typeof info.marketCap === 'number' ? info.marketCap : existing?.market_cap ?? null,
          quantity_issued:
            typeof info.quantityIssued === 'number'
              ? info.quantityIssued
              : existing?.quantity_issued ?? null,
        },
      ]);
    }
    if (Number.isFinite(price) && price > 0) {
      await upsertPricesBulk([
        {
          symbol: clean,
          date: new Date().toISOString().slice(0, 10),
          open: info.open !== undefined ? Number(info.open) : null,
          high: info.hiTrade !== undefined ? Number(info.hiTrade) : null,
          low: info.lowTrade !== undefined ? Number(info.lowTrade) : null,
          close: price,
          volume: info.tdyShareVolume !== undefined ? Number(info.tdyShareVolume) : null,
          turnover: info.tdyTurnover !== undefined ? Number(info.tdyTurnover) : null,
        },
      ]);
    }
    return {
      ...data,
      reqSymbolInfo: {
        ...info,
        sectorName: resolvedSector,
      },
      stale: false,
    };
  } catch (err) {
    const [comp, latestBar] = await Promise.all([
      getCompanyBySymbol(clean),
      getLatestPrice(clean),
    ]);
    if (comp || latestBar) {
      return {
        reqSymbolInfo: {
          symbol: clean,
          name: comp?.name || clean,
          sectorName: comp?.sector || 'Unknown',
          closingPrice: latestBar?.close ?? null,
          marketCap: comp?.market_cap ?? null,
          percentageChange: 0,
        },
        stale: true,
      };
    }
    throw err;
  }
}

export async function getCompanyChartData(symbol: string) {
  const clean = canonicalizeSymbol(symbol);
  try {
    let comp = await getCompanyBySymbol(clean);
    let stockId = comp?.stock_id ?? null;
    if (!stockId) {
      const info = await getCompanyInfoSummary(clean).catch(() => null);
      stockId = info?.reqSymbolInfo?.id ?? null;
    }

    const formBody = stockId
      ? { stockId: String(stockId), period: '5' }
      : { stockId: clean, period: '5' };

    const data = await fetchCseEndpoint<any>('companyChartDataByStock', {
      formBody,
      ttlMs: LONG_TTL_MS,
      cacheKey: `chart:${clean}:${stockId ?? 'sym'}`,
    });
    const bars = parseChartBars(clean, data);
    if (bars.length > 0) {
      await upsertPricesBulk(bars);
    }
    return { ...data, stale: false };
  } catch (err) {
    const stored = await getPricesBySymbol(clean);
    if (stored.length > 0) {
      return {
        priceList: stored.map((b) => [new Date(b.date).getTime(), b.close, b.volume ?? 0]),
        stale: true,
      };
    }
    throw err;
  }
}

export interface CseSecurityCodeItem {
  id: number;
  name: string;
  symbol: string;
  active: number;
}

export interface CseFinancialAnnouncementItem {
  id: number;
  path: string;
  manualDate?: number | null;
  uploadedDate?: string | null;
  fileText?: string | null;
  name?: string | null;
  symbol?: string | null;
  authorizedDate?: string | null;
}

export async function getAllSecurityCodes(): Promise<CseSecurityCodeItem[]> {
  const data = await fetchCseEndpoint<CseSecurityCodeItem[]>('allSecurityCode', {
    method: 'GET',
    ttlMs: LONG_TTL_MS,
    cacheKey: 'allSecurityCode',
  });
  return Array.isArray(data) ? data : [];
}

export async function getSpSl20Symbols(): Promise<Set<string>> {
  const data = await fetchCseEndpoint<any>('spsl', {
    ttlMs: LONG_TTL_MS,
    cacheKey: 'spsl',
  });
  const list = Array.isArray(data?.reqSNPIndices) ? data.reqSNPIndices : [];
  const symbols = new Set<string>();
  for (const item of list) {
    if (item?.symbol) {
      symbols.add(canonicalizeSymbol(String(item.symbol)));
    }
  }
  return symbols;
}

export async function getFinancialAnnouncementsFeed(
  fromDate: string,
  toDate: string
): Promise<CseFinancialAnnouncementItem[]> {
  const data = await fetchCseEndpoint<any>('getFinancialAnnouncement', {
    formBody: { fromDate, toDate },
    ttlMs: LONG_TTL_MS,
    cacheKey: `finAnnFeed:${fromDate}:${toDate}`,
  });
  return Array.isArray(data?.reqFinancialAnnouncemnets)
    ? data.reqFinancialAnnouncemnets
    : [];
}

export async function getFinancialAnnouncementsRaw(symbol: string) {
  const targetBase = baseSymbol(symbol).toUpperCase();
  const toDate = new Date().toISOString().slice(0, 10);
  const fromDate = new Date(Date.now() - 730 * 86400 * 1000).toISOString().slice(0, 10);
  const items = await getFinancialAnnouncementsFeed(fromDate, toDate);
  const matched = items.filter(
    (item) => String(item.symbol || '').trim().toUpperCase() === targetBase
  );
  return {
    reqFinancialAnnouncemnets: matched,
    reqFinancialFilings: matched.map((item) => ({
      heading: item.fileText || item.name || 'Financial Filing',
      broadcastDate: item.uploadedDate || item.authorizedDate || '',
      path: item.path,
      id: item.id,
    })),
  };
}

export async function syncDailyPricesForAllCompanies(): Promise<{
  companiesSynced: number;
  barsUpserted: number;
}> {
  let barsUpserted = 0;

  try {
    await getAspiData();
  } catch {
    await getDailyMarketSummary().catch(() => null);
  }

  try {
    await getTradeSummary();
  } catch {
    await getTodaySharePrice().catch(() => null);
  }

  const companies = await listCompanies();
  for (const company of companies) {
    try {
      if (company.sector === 'Unknown' || company.sector === 'Listed Equity') {
        const sector = await fetchProfileSector(company.symbol);
        if (sector) {
          await syncCompaniesBulk([{ ...company, sector }]);
        }
      }
      let stockId = company.stock_id ?? null;
      if (!stockId) {
        const info = await getCompanyInfoSummary(company.symbol).catch(() => null);
        stockId = info?.reqSymbolInfo?.id ?? null;
      }
      if (!stockId) continue;

      const chart = await fetchCseEndpoint<any>('companyChartDataByStock', {
        formBody: { stockId: String(stockId), period: '5' },
        ttlMs: LONG_TTL_MS,
        cacheKey: `chart:${company.symbol}:${stockId}`,
      });
      const bars = parseChartBars(company.symbol, chart);
      if (bars.length > 0) {
        barsUpserted += await upsertPricesBulk(bars);
      }
    } catch {
      continue;
    }
  }

  await recomputeAllScores();
  return { companiesSynced: companies.length, barsUpserted };
}
