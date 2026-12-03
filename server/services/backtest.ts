import type { BacktestParams, BacktestPoint, BacktestResult, PriceBar } from '../types.js';
import { cagr, dailyReturns, emaSeries, linearScore, maxDrawdown, mean, rsi, sharpeRatio, sma } from './math.js';

function computeSignalAtIndex(
  closes: number[],
  idx: number,
  params: BacktestParams
): boolean {
  const slice = closes.slice(0, idx + 1);
  if (params.strategy === 'sma_crossover') {
    const shortWin = params.short_window ?? 20;
    const longWin = params.long_window ?? 50;
    const shortSma = sma(slice, shortWin);
    const longSma = sma(slice, longWin);
    if (shortSma === null || longSma === null) return false;
    return shortSma > longSma;
  }

  if (params.strategy === 'rsi') {
    const low = params.rsi_low ?? 35;
    const high = params.rsi_high ?? 70;
    const val = rsi(slice, 14);
    if (val === null) return false;
    return val >= low && val <= high;
  }

  if (params.strategy === 'macd') {
    if (slice.length < 35) return false;
    const ema12 = emaSeries(slice, 12);
    const ema26 = emaSeries(slice, 26);
    const diffs: number[] = [];
    for (let i = 0; i < slice.length; i += 1) {
      if (Number.isFinite(ema12[i]) && Number.isFinite(ema26[i])) {
        diffs.push(ema12[i] - ema26[i]);
      }
    }
    if (diffs.length < 9) return false;
    const sig = emaSeries(diffs, 9);
    const lastSig = sig[diffs.length - 1];
    if (!Number.isFinite(lastSig)) return false;
    return diffs[diffs.length - 1] - lastSig > 0;
  }

  const threshold = params.momentum_threshold ?? 60;
  const sma50 = sma(slice, 50);
  const rsi14 = rsi(slice, 14);
  const parts: number[] = [];
  if (sma50 !== null && sma50 > 0) {
    parts.push(linearScore((slice[slice.length - 1] - sma50) / sma50, -0.15, 0.15));
  }
  if (rsi14 !== null) {
    parts.push(
      rsi14 <= 70 ? linearScore(rsi14, 25, 65, 25, 90) : linearScore(rsi14, 90, 70, 45, 75)
    );
  }
  const avg = mean(parts);
  return avg !== null && avg >= threshold;
}

export function runTechnicalBacktest(
  params: BacktestParams,
  stockBars: PriceBar[],
  aspiBars: PriceBar[] = [],
  annualRiskFree = 0.1
): BacktestResult {
  const sorted = [...stockBars]
    .filter((b) => Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (sorted.length < 2) {
    throw new Error('Insufficient price history for backtesting (need at least 2 daily bars).');
  }

  const initialCapital = params.initial_capital ?? 100_000;
  const txCost = params.transaction_cost_pct ?? 0.0112;
  const closes = sorted.map((b) => b.close);
  const aspiByDate = new Map(aspiBars.map((a) => [a.date, a.close]));
  const firstAspi = sorted.map((b) => aspiByDate.get(b.date)).find((v) => v && v > 0) ?? null;

  let strategyEquity = initialCapital;
  let buyHoldEquity = initialCapital;
  let inPosition = false;
  let entryEquity = initialCapital;
  let trades = 0;
  let wins = 0;
  let lastAspiClose = firstAspi;

  const equityCurve: BacktestPoint[] = [
    {
      date: sorted[0].date,
      strategy_equity: Number(strategyEquity.toFixed(2)),
      buy_hold_equity: Number(buyHoldEquity.toFixed(2)),
      aspi_equity: firstAspi ? initialCapital : null,
    },
  ];

  const strategyDailyReturns: number[] = [];

  for (let i = 1; i < sorted.length; i += 1) {
    const prevClose = closes[i - 1];
    const currClose = closes[i];
    const barRet = prevClose > 0 ? (currClose - prevClose) / prevClose : 0;

    const signalPrevDay = computeSignalAtIndex(closes, i - 1, params);
    let dailyStratRet = 0;

    if (signalPrevDay && !inPosition) {
      strategyEquity *= 1 - txCost;
      entryEquity = strategyEquity;
      inPosition = true;
      trades += 1;
    } else if (!signalPrevDay && inPosition) {
      strategyEquity *= 1 - txCost;
      if (strategyEquity > entryEquity) wins += 1;
      inPosition = false;
      trades += 1;
    }

    if (inPosition) {
      const before = strategyEquity;
      strategyEquity *= 1 + barRet;
      dailyStratRet = before > 0 ? (strategyEquity - before) / before : 0;
    }

    buyHoldEquity *= 1 + barRet;
    strategyDailyReturns.push(dailyStratRet);

    const aspiClose = aspiByDate.get(sorted[i].date);
    if (aspiClose && aspiClose > 0) lastAspiClose = aspiClose;
    const aspiEquity =
      firstAspi && lastAspiClose ? Number(((lastAspiClose / firstAspi) * initialCapital).toFixed(2)) : null;

    equityCurve.push({
      date: sorted[i].date,
      strategy_equity: Number(strategyEquity.toFixed(2)),
      buy_hold_equity: Number(buyHoldEquity.toFixed(2)),
      aspi_equity: aspiEquity,
    });
  }

  if (inPosition && strategyEquity > entryEquity) {
    wins += 1;
  }

  const totalReturn = (strategyEquity - initialCapital) / initialCapital;
  const buyHoldReturn = (buyHoldEquity - initialCapital) / initialCapital;
  const lastAspiEquity = equityCurve[equityCurve.length - 1]?.aspi_equity;
  const aspiReturn =
    lastAspiEquity !== null && lastAspiEquity !== undefined
      ? (lastAspiEquity - initialCapital) / initialCapital
      : null;

  const years = Math.max(
    (new Date(sorted[sorted.length - 1].date).getTime() - new Date(sorted[0].date).getTime()) /
      (365.25 * 24 * 60 * 60 * 1000),
    1 / 252
  );
  const stratCagr = cagr(initialCapital, strategyEquity, years) ?? 0;
  const mdd = maxDrawdown(equityCurve.map((p) => p.strategy_equity)) ?? 0;
  const sharpe = sharpeRatio(strategyDailyReturns, annualRiskFree) ?? 0;
  const completedRoundTrips = Math.max(1, Math.ceil(trades / 2));
  const winRate = trades > 0 ? wins / completedRoundTrips : 0;

  return {
    symbol: params.symbol,
    strategy: params.strategy,
    start_date: sorted[0].date,
    end_date: sorted[sorted.length - 1].date,
    total_return: Number((totalReturn * 100).toFixed(2)),
    cagr: Number((stratCagr * 100).toFixed(2)),
    max_drawdown: Number((mdd * 100).toFixed(2)),
    sharpe: Number(sharpe.toFixed(2)),
    win_rate: Number((Math.min(1, winRate) * 100).toFixed(1)),
    num_trades: trades,
    buy_hold_return: Number((buyHoldReturn * 100).toFixed(2)),
    aspi_return: aspiReturn !== null ? Number((aspiReturn * 100).toFixed(2)) : null,
    equity_curve: equityCurve,
    note: 'Technical/momentum rules only. Historical fundamentals are not backtested due to absence of point-in-time filing timestamps.',
  };
}

export function extractDailyReturns(closes: number[]): number[] {
  return dailyReturns(closes);
}
