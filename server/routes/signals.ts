import { Router } from 'express';
import { z } from 'zod';
import { getCalibration } from '../db/calibration.js';
import { getCompanyBySymbol } from '../db/companies.js';
import { getPricesBySymbol } from '../db/prices.js';
import { countReportsNeedingUnitConfirmation, listReportsBySymbol } from '../db/reports.js';
import { getScoreBySymbol } from '../db/scores.js';
import { getSectorBenchmark } from '../db/sectorBenchmarks.js';
import { explainScoreWithGemini } from '../services/ai.js';
import { syncAndClassifyAnnouncements } from '../services/announcementsSync.js';
import { emptyDistribution, FIXED_RATING_CUTOFFS } from '../services/calibration.js';
import { getCompanyChartData, getCompanyInfoSummary } from '../services/cseClient.js';
import { buildSymbolDebugReport } from '../services/diagnostics.js';
import { getRecomputeStatus, recomputeScoreForSymbol } from '../services/recompute.js';
import { canonicalizeSymbol } from '../services/symbols.js';

const router = Router();
const symbolSchema = z.string().trim().min(1).max(24);

router.get('/debug', async (_req, res, next) => {
  try {
    const [calibration, needsUnitConfirmationCount] = await Promise.all([
      getCalibration(),
      countReportsNeedingUnitConfirmation(),
    ]);
    res.json({
      active_basis: calibration?.active_basis ?? 'fixed',
      cutoffs: calibration?.cutoffs ?? FIXED_RATING_CUTOFFS,
      distribution: calibration?.distribution ?? emptyDistribution(),
      computed_at: calibration?.computed_at ?? null,
      needs_unit_confirmation_count: needsUnitConfirmationCount,
      recompute_status: getRecomputeStatus(),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:symbol/debug', async (req, res, next) => {
  try {
    const symbol = canonicalizeSymbol(symbolSchema.parse(req.params.symbol));
    const debugReport = await buildSymbolDebugReport(symbol);
    res.json(debugReport);
  } catch (err) {
    next(err);
  }
});

router.get('/:symbol', async (req, res, next) => {
  try {
    const symbol = canonicalizeSymbol(symbolSchema.parse(req.params.symbol));
    let stale = false;

    const existingPrices = await getPricesBySymbol(symbol, 1);
    if (existingPrices.length === 0) {
      try {
        const info = await getCompanyInfoSummary(symbol);
        if (info?.stale) stale = true;
      } catch {
        stale = true;
      }
      try {
        const chart = await getCompanyChartData(symbol);
        if (chart?.stale) stale = true;
      } catch {
        stale = true;
      }
    }

    const announcements = await syncAndClassifyAnnouncements(symbol);
    let score = await getScoreBySymbol(symbol);
    if (!score) {
      score = await recomputeScoreForSymbol(symbol);
    }

    const [company, reports, calibration] = await Promise.all([
      getCompanyBySymbol(symbol),
      listReportsBySymbol(symbol),
      getCalibration(),
    ]);
    const benchmark = company ? await getSectorBenchmark(company.sector) : null;

    res.json({
      score,
      company: company ?? { symbol, name: symbol, sector: 'Unknown' },
      benchmark,
      calibration,
      announcements,
      reports_count: reports.length,
      stale,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:symbol/recompute', async (req, res, next) => {
  try {
    const symbol = canonicalizeSymbol(symbolSchema.parse(req.params.symbol));
    await syncAndClassifyAnnouncements(symbol);
    const score = await recomputeScoreForSymbol(symbol);
    res.json({ score });
  } catch (err) {
    next(err);
  }
});

router.post('/:symbol/explain', async (req, res, next) => {
  try {
    const symbol = canonicalizeSymbol(symbolSchema.parse(req.params.symbol));
    let score = await getScoreBySymbol(symbol);
    if (!score) {
      score = await recomputeScoreForSymbol(symbol);
    }
    if (!score) {
      res.status(404).json({ error: 'No score available for symbol' });
      return;
    }
    const [company, announcements] = await Promise.all([
      getCompanyBySymbol(symbol),
      syncAndClassifyAnnouncements(symbol),
    ]);
    const explanation = await explainScoreWithGemini(
      company ?? { symbol, name: symbol, sector: 'Unknown' },
      score,
      announcements
    );
    res.json({ explanation });
  } catch (err) {
    next(err);
  }
});

export default router;
