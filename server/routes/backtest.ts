import { Router } from 'express';
import { z } from 'zod';
import { getPricesBySymbol } from '../db/prices.js';
import { getSettings } from '../db/settings.js';
import { runTechnicalBacktest } from '../services/backtest.js';
import { getAspiData, getCompanyChartData } from '../services/cseClient.js';
import { canonicalizeSymbol } from '../services/symbols.js';

const router = Router();

const backtestSchema = z.object({
  symbol: z.string().trim().min(1).max(24),
  strategy: z.enum(['sma_crossover', 'rsi', 'macd', 'momentum_threshold']),
  short_window: z.coerce.number().int().min(2).max(100).optional(),
  long_window: z.coerce.number().int().min(5).max(300).optional(),
  rsi_low: z.coerce.number().min(5).max(60).optional(),
  rsi_high: z.coerce.number().min(40).max(95).optional(),
  momentum_threshold: z.coerce.number().min(10).max(95).optional(),
  transaction_cost_pct: z.coerce.number().min(0).max(0.1).optional(),
  initial_capital: z.coerce.number().positive().optional(),
});

router.post('/', async (req, res, next) => {
  try {
    const params = backtestSchema.parse(req.body);
    const symbol = canonicalizeSymbol(params.symbol);

    let stockBars = await getPricesBySymbol(symbol);
    if (stockBars.length < 30) {
      await getCompanyChartData(symbol).catch(() => null);
      stockBars = await getPricesBySymbol(symbol);
    }

    let aspiBars = await getPricesBySymbol('ASPI');
    if (aspiBars.length < 30) {
      await getAspiData().catch(() => null);
      aspiBars = await getPricesBySymbol('ASPI');
    }

    const settings = await getSettings();
    const result = runTechnicalBacktest(
      {
        ...params,
        symbol,
        transaction_cost_pct: params.transaction_cost_pct ?? settings.transaction_cost_pct,
      },
      stockBars,
      aspiBars,
      settings.risk_free_rate
    );

    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
