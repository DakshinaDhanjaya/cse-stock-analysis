import { Router } from 'express';
import { z } from 'zod';
import { getCompanyBySymbol } from '../db/companies.js';
import {
  createHolding,
  deleteHolding,
  listHoldings,
  updateHoldingLastSeenRating,
} from '../db/holdings.js';
import { getLatestPrice } from '../db/prices.js';
import { getScoreBySymbol } from '../db/scores.js';
import { addToWatchlist, listWatchlist, removeFromWatchlist } from '../db/watchlist.js';
import { getCompanyInfoSummary } from '../services/cseClient.js';
import { recomputeScoreForSymbol } from '../services/recompute.js';
import { canonicalizeSymbol } from '../services/symbols.js';

const router = Router();

const createHoldingSchema = z.object({
  symbol: z.string().trim().min(1).max(24),
  quantity: z.coerce.number().positive(),
  buy_price: z.coerce.number().positive(),
  buy_date: z.string().trim().min(4).max(32),
});

const watchlistSchema = z.object({
  symbol: z.string().trim().min(1).max(24),
});

router.get('/', async (req, res, next) => {
  try {
    const [holdings, watchlist] = await Promise.all([listHoldings(), listWatchlist()]);

    const enrichedHoldings = await Promise.all(
      holdings.map(async (h) => {
        const [comp, latestPrice, score] = await Promise.all([
          getCompanyBySymbol(h.symbol),
          getLatestPrice(h.symbol),
          getScoreBySymbol(h.symbol),
        ]);
        const currentPrice = latestPrice?.close ?? h.buy_price;
        const costBasis = h.quantity * h.buy_price;
        const marketValue = h.quantity * currentPrice;
        const pnl = marketValue - costBasis;
        const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
        const currentRating = score?.rating ?? 'Insufficient data';
        const ratingChanged =
          Boolean(h.last_seen_rating) &&
          h.last_seen_rating !== currentRating &&
          currentRating !== 'Insufficient data';

        return {
          ...h,
          name: comp?.name ?? h.symbol,
          sector: comp?.sector ?? 'Unknown',
          current_price: currentPrice,
          cost_basis: Number(costBasis.toFixed(2)),
          market_value: Number(marketValue.toFixed(2)),
          pnl: Number(pnl.toFixed(2)),
          pnl_pct: Number(pnlPct.toFixed(2)),
          current_rating: currentRating,
          composite: score?.composite ?? null,
          rating_changed: ratingChanged,
        };
      })
    );

    const enrichedWatchlist = await Promise.all(
      watchlist.map(async (w) => {
        const [comp, latestPrice, score] = await Promise.all([
          getCompanyBySymbol(w.symbol),
          getLatestPrice(w.symbol),
          getScoreBySymbol(w.symbol),
        ]);
        return {
          ...w,
          name: comp?.name ?? w.symbol,
          sector: comp?.sector ?? 'Unknown',
          current_price: latestPrice?.close ?? null,
          current_rating: score?.rating ?? 'Insufficient data',
          composite: score?.composite ?? null,
        };
      })
    );

    const alerts = enrichedHoldings
      .filter((h) => h.rating_changed)
      .map((h) => ({
        holding_id: h.id,
        symbol: h.symbol,
        previous_rating: h.last_seen_rating,
        current_rating: h.current_rating,
      }));

    res.json({
      holdings: enrichedHoldings,
      watchlist: enrichedWatchlist,
      alerts,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/holdings', async (req, res, next) => {
  try {
    const parsed = createHoldingSchema.parse(req.body);
    const symbol = canonicalizeSymbol(parsed.symbol);

    const latestPrice = await getLatestPrice(symbol);
    if (!latestPrice) {
      await getCompanyInfoSummary(symbol).catch(() => null);
    }

    let score = await getScoreBySymbol(symbol);
    if (!score) {
      score = await recomputeScoreForSymbol(symbol);
    }

    const created = await createHolding({
      symbol,
      quantity: parsed.quantity,
      buy_price: parsed.buy_price,
      buy_date: parsed.buy_date,
      last_seen_rating: score?.rating ?? null,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.post('/holdings/:id/ack', async (req, res, next) => {
  try {
    const holdings = await listHoldings();
    const target = holdings.find((h) => h.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Holding not found' });
      return;
    }
    const score = await getScoreBySymbol(target.symbol);
    await updateHoldingLastSeenRating(target.id, score?.rating ?? target.last_seen_rating);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/holdings/:id', async (req, res, next) => {
  try {
    await deleteHolding(req.params.id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/watchlist', async (req, res, next) => {
  try {
    const parsed = watchlistSchema.parse(req.body);
    const symbol = canonicalizeSymbol(parsed.symbol);
    const item = await addToWatchlist(symbol);
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
});

router.delete('/watchlist/:symbol', async (req, res, next) => {
  try {
    await removeFromWatchlist(req.params.symbol);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
