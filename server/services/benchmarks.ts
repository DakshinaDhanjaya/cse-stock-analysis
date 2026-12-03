import { listCompanies } from '../db/companies.js';
import { getLatestPrice } from '../db/prices.js';
import { listVerifiedReports } from '../db/reports.js';
import { replaceSectorBenchmarks } from '../db/sectorBenchmarks.js';
import type { ReportRecord, SectorBenchmarkRecord } from '../types.js';
import { median } from './math.js';
import {
  deriveReportLiabilities,
  deriveReportShares,
  isValidValuationRatio,
  selectScoringReports,
} from './validators.js';

interface Bucket {
  pe: number[];
  pb: number[];
  roe: number[];
  netMargin: number[];
  debtEquity: number[];
  symbols: Set<string>;
}

function emptyBucket(): Bucket {
  return {
    pe: [],
    pb: [],
    roe: [],
    netMargin: [],
    debtEquity: [],
    symbols: new Set(),
  };
}

export async function recomputeSectorBenchmarks(): Promise<SectorBenchmarkRecord[]> {
  const [companies, reports] = await Promise.all([listCompanies(), listVerifiedReports()]);
  const companyMap = new Map(companies.map((c) => [c.symbol, c]));

  const reportsBySymbol = new Map<string, ReportRecord[]>();
  for (const r of reports) {
    const arr = reportsBySymbol.get(r.symbol) || [];
    arr.push(r);
    reportsBySymbol.set(r.symbol, arr);
  }

  const sectorBuckets = new Map<string, Bucket>();
  const marketBucket = emptyBucket();

  for (const [symbol, symReports] of reportsBySymbol.entries()) {
    const bundle = selectScoringReports(symReports);
    const r = bundle.latest_annual_or_ttm;
    if (!r) continue;

    const comp = companyMap.get(symbol);
    const sector = comp?.sector || 'Unknown';
    if (!sectorBuckets.has(sector)) {
      sectorBuckets.set(sector, emptyBucket());
    }
    const bucket = sectorBuckets.get(sector)!;
    bucket.symbols.add(symbol);
    marketBucket.symbols.add(symbol);

    const latestBar = await getLatestPrice(symbol);
    const price = latestBar?.close ?? null;

    if (price !== null && price > 0 && r.eps !== null && r.eps > 0) {
      const pe = price / r.eps;
      if (isValidValuationRatio('pe', pe)) {
        bucket.pe.push(pe);
        marketBucket.pe.push(pe);
      }
    }

    const shares = deriveReportShares(r);
    if (
      price !== null &&
      price > 0 &&
      r.total_equity !== null &&
      r.total_equity > 0 &&
      shares !== null &&
      shares > 0
    ) {
      const bvps = r.total_equity / shares;
      if (bvps > 0) {
        const pb = price / bvps;
        if (isValidValuationRatio('pb', pb)) {
          bucket.pb.push(pb);
          marketBucket.pb.push(pb);
        }
      }
    }

    if (r.net_profit !== null && r.total_equity !== null && r.total_equity > 0) {
      const roe = r.net_profit / r.total_equity;
      if (isValidValuationRatio('roe', roe)) {
        bucket.roe.push(roe);
        marketBucket.roe.push(roe);
      }
    }

    if (r.net_profit !== null && r.revenue !== null && r.revenue > 0) {
      const margin = r.net_profit / r.revenue;
      if (Number.isFinite(margin) && margin >= -2 && margin <= 2) {
        bucket.netMargin.push(margin);
        marketBucket.netMargin.push(margin);
      }
    }

    const liab = deriveReportLiabilities(r);
    if (liab !== null && r.total_equity !== null && r.total_equity > 0) {
      const de = liab / r.total_equity;
      if (Number.isFinite(de) && de >= 0 && de <= 20) {
        bucket.debtEquity.push(de);
        marketBucket.debtEquity.push(de);
      }
    }
  }

  const nowIso = new Date().toISOString();
  const benchmarks: SectorBenchmarkRecord[] = [];

  for (const [sector, b] of sectorBuckets.entries()) {
    benchmarks.push({
      sector,
      median_pe: median(b.pe),
      median_pb: median(b.pb),
      median_roe: median(b.roe),
      median_net_margin: median(b.netMargin),
      median_debt_equity: median(b.debtEquity),
      sample_size: b.symbols.size,
      computed_at: nowIso,
    });
  }

  if (marketBucket.symbols.size > 0) {
    benchmarks.push({
      sector: '__MARKET__',
      median_pe: median(marketBucket.pe),
      median_pb: median(marketBucket.pb),
      median_roe: median(marketBucket.roe),
      median_net_margin: median(marketBucket.netMargin),
      median_debt_equity: median(marketBucket.debtEquity),
      sample_size: marketBucket.symbols.size,
      computed_at: nowIso,
    });
  }

  await replaceSectorBenchmarks(benchmarks);
  return benchmarks;
}
