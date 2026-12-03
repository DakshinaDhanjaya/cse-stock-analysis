import { listAnnouncementsBySymbol } from '../db/announcements.js';
import { getCompanyBySymbol, listCompanies } from '../db/companies.js';
import { getPricesBySymbol } from '../db/prices.js';
import { listReportsBySymbol } from '../db/reports.js';
import { upsertScore, upsertScoresBulk } from '../db/scores.js';
import { getSectorBenchmark } from '../db/sectorBenchmarks.js';
import { getSettings } from '../db/settings.js';
import type { CalibrationRecord, ScoreRecord } from '../types.js';
import { calibrateUniverseRatings } from './calibration.js';
import { computeStockScore } from './scoring.js';
import { canonicalizeSymbol, repairOrphanSymbols } from './symbols.js';

export interface RecomputeStatus {
  running: boolean;
  processed: number;
  total: number;
  failed: number;
  errors: Array<{ symbol: string; error: string }>;
  updated_at: string | null;
}

const recomputeStatus: RecomputeStatus = {
  running: false,
  processed: 0,
  total: 0,
  failed: 0,
  errors: [],
  updated_at: null,
};

export function getRecomputeStatus(): RecomputeStatus {
  return { ...recomputeStatus, errors: [...recomputeStatus.errors] };
}

export async function recomputeScoreForSymbol(symbol: string): Promise<ScoreRecord | null> {
  const cleanSymbol = canonicalizeSymbol(symbol);
  const company = (await getCompanyBySymbol(cleanSymbol)) ?? {
    symbol: cleanSymbol,
    name: cleanSymbol,
    sector: 'Unknown',
  };

  const [reports, prices, aspiPrices, benchmark, marketBenchmark, announcements, settings] =
    await Promise.all([
      listReportsBySymbol(cleanSymbol),
      getPricesBySymbol(cleanSymbol),
      getPricesBySymbol('ASPI'),
      getSectorBenchmark(company.sector),
      getSectorBenchmark('__MARKET__'),
      listAnnouncementsBySymbol(cleanSymbol),
      getSettings(),
    ]);

  const score = computeStockScore({
    company,
    reports,
    prices,
    aspiPrices,
    benchmark,
    marketBenchmark,
    announcements,
    settings,
  });

  await upsertScore(score);
  return score;
}

export async function recomputeAllScores(): Promise<{
  count: number;
  failed: number;
  calibration: CalibrationRecord;
}> {
  recomputeStatus.running = true;
  recomputeStatus.processed = 0;
  recomputeStatus.failed = 0;
  recomputeStatus.errors = [];

  try {
    repairOrphanSymbols();

    const [companies, settings, aspiPrices, marketBenchmark] = await Promise.all([
      listCompanies(),
      getSettings(),
      getPricesBySymbol('ASPI'),
      getSectorBenchmark('__MARKET__'),
    ]);

    recomputeStatus.total = companies.length;

    const rawComputed: ScoreRecord[] = [];
    for (const company of companies) {
      try {
        const [reports, prices, benchmark, announcements] = await Promise.all([
          listReportsBySymbol(company.symbol),
          getPricesBySymbol(company.symbol),
          getSectorBenchmark(company.sector),
          listAnnouncementsBySymbol(company.symbol),
        ]);

        if (reports.length === 0 && prices.length === 0) {
          recomputeStatus.processed += 1;
          continue;
        }

        rawComputed.push(
          computeStockScore({
            company,
            reports,
            prices,
            aspiPrices,
            benchmark,
            marketBenchmark,
            announcements,
            settings,
          })
        );
      } catch (err: any) {
        recomputeStatus.failed += 1;
        const message = err?.message || String(err);
        recomputeStatus.errors.push({ symbol: company.symbol, error: message });
        console.warn(`[Recompute] Failed for ${company.symbol}:`, message);
      } finally {
        recomputeStatus.processed += 1;
      }
    }

    const { scores: calibrated, calibration } = calibrateUniverseRatings(rawComputed);
    const savedCount = await upsertScoresBulk(calibrated, calibration);
    recomputeStatus.updated_at = new Date().toISOString();
    return { count: savedCount, failed: recomputeStatus.failed, calibration };
  } finally {
    recomputeStatus.running = false;
  }
}
