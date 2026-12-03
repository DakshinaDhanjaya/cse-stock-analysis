import { Router } from 'express';
import { z } from 'zod';
import { getSettings, saveSettings } from '../db/settings.js';
import { recomputeAllScores } from '../services/recompute.js';

const router = Router();

const settingsSchema = z.object({
  risk_free_rate: z.coerce.number().min(0).max(1).optional(),
  market_risk_premium: z.coerce.number().min(0).max(1).optional(),
  transaction_cost_pct: z.coerce.number().min(0).max(0.1).optional(),
  min_pillar_metrics: z.coerce.number().int().min(1).max(5).optional(),
  shrinkage_full_coverage: z.coerce.number().min(0.2).max(1).optional(),
  ingestion_delay_ms: z.coerce.number().int().min(200).max(60000).optional(),
  ingestion_daily_cap: z.coerce.number().int().min(1).max(10000).optional(),
  pillar_weights: z
    .object({
      valuation: z.coerce.number().min(0).max(100),
      quality: z.coerce.number().min(0).max(100),
      growth: z.coerce.number().min(0).max(100),
      momentum: z.coerce.number().min(0).max(100),
      liquidity: z.coerce.number().min(0).max(100).optional(),
    })
    .optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const settings = await getSettings();
    res.json(settings);
  } catch (err) {
    next(err);
  }
});

router.put('/', async (req, res, next) => {
  try {
    const parsed = settingsSchema.parse(req.body);
    if (parsed.pillar_weights) {
      const sum =
        parsed.pillar_weights.valuation +
        parsed.pillar_weights.quality +
        parsed.pillar_weights.growth +
        parsed.pillar_weights.momentum;
      if (sum <= 0) {
        res.status(400).json({ error: 'Composite pillar weights sum must be greater than 0.' });
        return;
      }
      parsed.pillar_weights = {
        ...parsed.pillar_weights,
        liquidity: 0,
      };
    }
    const updated = await saveSettings(parsed as any);
    await recomputeAllScores();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
