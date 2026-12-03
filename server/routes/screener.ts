import { Router } from 'express';
import { z } from 'zod';
import { getCalibration } from '../db/calibration.js';
import { listCompanies } from '../db/companies.js';
import { getLatestPrice } from '../db/prices.js';
import { listAllScores } from '../db/scores.js';
import { listSectorBenchmarks } from '../db/sectorBenchmarks.js';
import { recomputeSectorBenchmarks } from '../services/benchmarks.js';
import { syncDailyPricesForAllCompanies } from '../services/cseClient.js';
import { getRecomputeStatus, recomputeAllScores } from '../services/recompute.js';

const router = Router();

const querySchema = z.object({
  rating: z.string().optional(),
  sector: z.string().optional(),
  minScore: z.coerce.number().optional(),
  hideIlliquid: z.enum(['true', 'false']).optional(),
  hideLowConfidence: z.enum(['true', 'false']).optional(),
  search: z.string().optional(),
  sortBy: z.string().optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const q = querySchema.parse(req.query);
    let [companies, scores, benchmarks, calibration] = await Promise.all([
      listCompanies(),
      listAllScores(),
      listSectorBenchmarks(),
      getCalibration(),
    ]);

    if (scores.length === 0 && companies.length > 0) {
      await recomputeAllScores();
      [scores, calibration] = await Promise.all([listAllScores(), getCalibration()]);
    }

    const scoreMap = new Map(scores.map((s) => [s.symbol, s]));
    const rows = await Promise.all(
      companies.map(async (c) => {
        const score = scoreMap.get(c.symbol) ?? null;
        const latestPrice = await getLatestPrice(c.symbol);
        const illiquid = score ? score.flags.includes('Illiquid') : false;
        const ratingEligible =
          score?.drivers?.rating_eligible ?? (score !== null && score.rating !== 'Insufficient data');
        const technicalOnly =
          score?.drivers?.technical_only ??
          (!ratingEligible && (score?.pillars?.momentum?.score ?? null) !== null);
        const defaultReason =
          latestPrice === null ? 'no reports, no price history' : 'no reports';
        return {
          symbol: c.symbol,
          name: c.name,
          sector: c.sector,
          price: latestPrice?.close ?? null,
          price_date: latestPrice?.date ?? null,
          composite: ratingEligible ? score?.composite ?? null : null,
          rating: ratingEligible ? score?.rating ?? 'Insufficient data' : 'Insufficient data',
          rating_eligible: ratingEligible,
          ineligibility_reason: ratingEligible
            ? null
            : score?.drivers?.ineligibility_reason ?? defaultReason,
          technical_only: technicalOnly,
          momentum_label: score?.drivers?.momentum_label ?? null,
          liquidity_penalty: score?.drivers?.liquidity_penalty ?? 0,
          confidence: score?.confidence ?? 'Low',
          pillars: score?.pillars ?? null,
          pe: score?.drivers.metrics.pe ?? null,
          pb: score?.drivers.metrics.pb ?? null,
          dividend_yield: score?.drivers.metrics.dividend_yield ?? null,
          illiquid,
          flags: score?.flags ?? [],
          computed_at: score?.computed_at ?? null,
        };
      })
    );

    const sectors = Array.from(new Set(companies.map((c) => c.sector).filter(Boolean))).sort();

    let filtered = rows;
    if (q.rating && q.rating !== 'ALL') {
      if (q.rating === 'Technical only') {
        filtered = filtered.filter((r) => r.technical_only);
      } else {
        filtered = filtered.filter((r) => r.rating === q.rating);
      }
    }
    if (q.sector && q.sector !== 'ALL') {
      filtered = filtered.filter((r) => r.sector === q.sector);
    }
    if (q.minScore !== undefined && Number.isFinite(q.minScore)) {
      filtered = filtered.filter((r) => (r.composite ?? -1) >= q.minScore!);
    }
    if (q.hideIlliquid === 'true') {
      filtered = filtered.filter((r) => !r.illiquid);
    }
    if (q.hideLowConfidence === 'true') {
      filtered = filtered.filter((r) => r.confidence !== 'Low');
    }
    if (q.search && q.search.trim()) {
      const term = q.search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.symbol.toLowerCase().includes(term) ||
          r.name.toLowerCase().includes(term) ||
          r.sector.toLowerCase().includes(term)
      );
    }

    const dir = q.sortDir === 'asc' ? 1 : -1;
    const sortBy = q.sortBy || 'composite';
    filtered.sort((a, b) => {
      const getVal = (item: typeof a): number | string => {
        if (sortBy === 'symbol') return item.symbol;
        if (sortBy === 'sector') return item.sector;
        if (sortBy === 'price') return item.price ?? -1;
        if (sortBy === 'pe') return item.pe ?? 999999;
        if (sortBy === 'pb') return item.pb ?? 999999;
        if (sortBy === 'dividend_yield') return item.dividend_yield ?? -1;
        return item.composite ?? -1;
      };
      const av = getVal(a);
      const bv = getVal(b);
      if (typeof av === 'string' && typeof bv === 'string') {
        return av.localeCompare(bv) * dir;
      }
      return ((av as number) - (bv as number)) * dir;
    });

    res.json({
      items: filtered,
      sectors,
      benchmarks: benchmarks.filter((b) => b.sector !== '__MARKET__'),
      calibration,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/sync', async (_req, res, next) => {
  try {
    const result = await syncDailyPricesForAllCompanies();
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/recompute-all', async (_req, res, next) => {
  try {
    await recomputeSectorBenchmarks();
    const result = await recomputeAllScores();
    res.json({ success: true, ...result, status: getRecomputeStatus() });
  } catch (err) {
    next(err);
  }
});

router.get('/recompute-status', async (_req, res, next) => {
  try {
    res.json(getRecomputeStatus());
  } catch (err) {
    next(err);
  }
});

export default router;
