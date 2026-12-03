export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function stddev(values: number[]): number | null {
  if (values.length < 2) return null;
  const avg = mean(values);
  if (avg === null) return null;
  let sq = 0;
  for (const v of values) {
    const d = v - avg;
    sq += d * d;
  }
  return Math.sqrt(sq / (values.length - 1));
}

export function sma(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) {
    sum += values[i];
  }
  return sum / period;
}

export function emaSeries(values: number[], period: number): number[] {
  if (period <= 0 || values.length < period) return [];
  const k = 2 / (period + 1);
  let initial = 0;
  for (let i = 0; i < period; i += 1) {
    initial += values[i];
  }
  initial /= period;
  const out: number[] = new Array(values.length).fill(NaN);
  out[period - 1] = initial;
  let prev = initial;
  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function macd(closes: number[]): {
  macdLine: number;
  signalLine: number;
  histogram: number;
} | null {
  if (closes.length < 35) return null;
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const diffSeries: number[] = [];
  for (let i = 0; i < closes.length; i += 1) {
    if (Number.isFinite(ema12[i]) && Number.isFinite(ema26[i])) {
      diffSeries.push(ema12[i] - ema26[i]);
    }
  }
  if (diffSeries.length < 9) return null;
  const signalSeries = emaSeries(diffSeries, 9);
  const lastIdx = diffSeries.length - 1;
  const signal = signalSeries[lastIdx];
  if (!Number.isFinite(signal)) return null;
  const macdLine = diffSeries[lastIdx];
  return {
    macdLine,
    signalLine: signal,
    histogram: macdLine - signal,
  };
}

export function maxDrawdown(series: number[]): number | null {
  if (series.length < 2) return null;
  let peak = series[0];
  let worst = 0;
  for (const val of series) {
    if (val > peak) peak = val;
    if (peak > 0) {
      const dd = (peak - val) / peak;
      if (dd > worst) worst = dd;
    }
  }
  return worst;
}

export function dailyReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    if (closes[i - 1] > 0) {
      out.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
  }
  return out;
}

export function annualizedVolatility(closes: number[]): number | null {
  const rets = dailyReturns(closes);
  const sd = stddev(rets);
  if (sd === null) return null;
  return sd * Math.sqrt(252);
}

export function sharpeRatio(rets: number[], annualRiskFree = 0): number | null {
  const sd = stddev(rets);
  const avg = mean(rets);
  if (sd === null || avg === null || sd === 0) return null;
  const dailyRf = annualRiskFree / 252;
  return ((avg - dailyRf) / sd) * Math.sqrt(252);
}

export function cagr(startValue: number, endValue: number, years: number): number | null {
  if (startValue <= 0 || endValue <= 0 || years <= 0) return null;
  return Math.pow(endValue / startValue, 1 / years) - 1;
}

export function grahamNumber(eps: number, bvps: number): number | null {
  if (eps <= 0 || bvps <= 0) return null;
  return Math.sqrt(22.5 * eps * bvps);
}

export function altmanZDoublePrime(input: {
  currentAssets: number;
  currentLiabilities: number;
  retainedEarnings: number;
  ebit: number;
  totalAssets: number;
  totalEquity: number;
  totalLiabilities: number;
}): number | null {
  if (input.totalAssets <= 0 || input.totalLiabilities <= 0) return null;
  const x1 = (input.currentAssets - input.currentLiabilities) / input.totalAssets;
  const x2 = input.retainedEarnings / input.totalAssets;
  const x3 = input.ebit / input.totalAssets;
  const x4 = input.totalEquity / input.totalLiabilities;
  return 6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4;
}

export interface PiotroskiInput {
  netProfit: number | null;
  totalAssets: number | null;
  operatingCashFlow: number | null;
  longTermDebt: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  sharesOutstanding: number | null;
  grossProfit: number | null;
  revenue: number | null;
}

export function piotroskiFScoreDetails(
  curr: PiotroskiInput,
  prev: PiotroskiInput
): { score: number | null; passed: number; computable: number } {
  let passed = 0;
  let computable = 0;

  const currRoa =
    curr.netProfit !== null && curr.totalAssets !== null && curr.totalAssets > 0
      ? curr.netProfit / curr.totalAssets
      : null;
  const prevRoa =
    prev.netProfit !== null && prev.totalAssets !== null && prev.totalAssets > 0
      ? prev.netProfit / prev.totalAssets
      : null;

  if (currRoa !== null) {
    computable += 1;
    if (currRoa > 0) passed += 1;
  }

  if (curr.operatingCashFlow !== null) {
    computable += 1;
    if (curr.operatingCashFlow > 0) passed += 1;
  }

  if (currRoa !== null && prevRoa !== null) {
    computable += 1;
    if (currRoa > prevRoa) passed += 1;
  }

  if (curr.operatingCashFlow !== null && curr.netProfit !== null) {
    computable += 1;
    if (curr.operatingCashFlow > curr.netProfit) passed += 1;
  }

  if (
    curr.longTermDebt !== null &&
    prev.longTermDebt !== null &&
    curr.totalAssets !== null &&
    curr.totalAssets > 0 &&
    prev.totalAssets !== null &&
    prev.totalAssets > 0
  ) {
    computable += 1;
    if (curr.longTermDebt / curr.totalAssets <= prev.longTermDebt / prev.totalAssets) {
      passed += 1;
    }
  }

  if (
    curr.currentAssets !== null &&
    curr.currentLiabilities !== null &&
    curr.currentLiabilities > 0 &&
    prev.currentAssets !== null &&
    prev.currentLiabilities !== null &&
    prev.currentLiabilities > 0
  ) {
    computable += 1;
    if (curr.currentAssets / curr.currentLiabilities > prev.currentAssets / prev.currentLiabilities) {
      passed += 1;
    }
  }

  if (curr.sharesOutstanding !== null && prev.sharesOutstanding !== null) {
    computable += 1;
    if (curr.sharesOutstanding <= prev.sharesOutstanding) {
      passed += 1;
    }
  }

  if (
    curr.grossProfit !== null &&
    curr.revenue !== null &&
    curr.revenue > 0 &&
    prev.grossProfit !== null &&
    prev.revenue !== null &&
    prev.revenue > 0
  ) {
    computable += 1;
    if (curr.grossProfit / curr.revenue > prev.grossProfit / prev.revenue) {
      passed += 1;
    }
  }

  if (
    curr.revenue !== null &&
    prev.revenue !== null &&
    curr.totalAssets !== null &&
    curr.totalAssets > 0 &&
    prev.totalAssets !== null &&
    prev.totalAssets > 0
  ) {
    computable += 1;
    if (curr.revenue / curr.totalAssets > prev.revenue / prev.totalAssets) {
      passed += 1;
    }
  }

  if (computable < 6) {
    return { score: null, passed, computable };
  }

  const normalized = computable === 9 ? passed : Math.round((passed / computable) * 9);
  return { score: normalized, passed, computable };
}

export function piotroskiFScore(curr: PiotroskiInput, prev: PiotroskiInput): number | null {
  return piotroskiFScoreDetails(curr, prev).score;
}

export function linearScore(
  value: number,
  badValue: number,
  goodValue: number,
  minScore = 10,
  maxScore = 95
): number {
  if (goodValue === badValue) return (minScore + maxScore) / 2;
  const ratio = (value - badValue) / (goodValue - badValue);
  return clamp(minScore + ratio * (maxScore - minScore), minScore, maxScore);
}
