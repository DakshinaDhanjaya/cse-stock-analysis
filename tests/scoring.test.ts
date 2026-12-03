import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../server/db/migrations.js';
import { runTechnicalBacktest } from '../server/services/backtest.js';
import { calibrateUniverseRatings } from '../server/services/calibration.js';
import {
  altmanZDoublePrime,
  annualizedVolatility,
  cagr,
  emaSeries,
  grahamNumber,
  macd,
  maxDrawdown,
  piotroskiFScore,
  rsi,
  sharpeRatio,
  sma,
} from '../server/services/math.js';
import { computeStockScore, isFinancialSector } from '../server/services/scoring.js';
import type { PriceBar, ReportRecord, ScoreRecord } from '../server/types.js';

function makePrices(closes: number[], opts?: { volume?: number; turnover?: number; symbol?: string }): PriceBar[] {
  const start = new Date('2025-07-01T00:00:00Z').getTime();
  return closes.map((close, idx) => {
    const date = new Date(start + idx * 86400 * 1000).toISOString().slice(0, 10);
    return {
      symbol: opts?.symbol ?? 'TEST.N0000',
      date,
      open: close,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: opts?.volume ?? 50000,
      turnover: opts?.turnover ?? close * (opts?.volume ?? 50000),
    };
  });
}

function makeReport(overrides: Partial<ReportRecord>): ReportRecord {
  return {
    id: `r-${overrides.fiscal_year ?? 2025}-${overrides.period ?? 'Annual'}`,
    symbol: 'TEST.N0000',
    fiscal_year: 2025,
    period: 'Annual',
    level: 'Group',
    revenue: 1_000_000_000,
    net_profit: 180_000_000,
    total_assets: 1_500_000_000,
    total_liabilities: 500_000_000,
    total_equity: 1_000_000_000,
    eps: 18,
    operating_cash_flow: 220_000_000,
    cash_at_end: 150_000_000,
    current_assets: 600_000_000,
    current_liabilities: 250_000_000,
    long_term_debt: 150_000_000,
    interest_expense: 15_000_000,
    ebit: 230_000_000,
    retained_earnings: 450_000_000,
    dividends_per_share: 6,
    shares_outstanding: 10_000_000,
    gross_profit: 420_000_000,
    eps_diluted: 18,
    profit_attributable_to_parent: 180_000_000,
    results_from_operating_activities: 230_000_000,
    profit_before_tax: 215_000_000,
    investing_cash_flow: -40_000_000,
    financing_cash_flow: -30_000_000,
    capex: 40_000_000,
    free_cash_flow: 180_000_000,
    non_current_liabilities: 250_000_000,
    status: 'valid',
    verified_at: '2026-01-15T00:00:00Z',
    created_at: '2026-01-15T00:00:00Z',
    units_multiplier: 1,
    units_source: 'manual',
    needs_unit_confirmation: 0,
    ...overrides,
  };
}

describe('Quantitative math formulas', () => {
  it('computes SMA and EMA accurately', () => {
    expect(sma([10, 20, 30, 40, 50], 3)).toBeCloseTo(40);
    expect(sma([10, 20], 5)).toBeNull();
    const ema = emaSeries([10, 11, 12, 13, 14], 3);
    expect(ema[2]).toBeCloseTo(11);
    expect(ema[3]).toBeCloseTo(12);
    expect(ema[4]).toBeCloseTo(13);
  });

  it('computes RSI(14) and MACD accurately', () => {
    const rising = Array.from({ length: 40 }, (_, i) => 100 + i * 2);
    expect(rsi(rising, 14)).toBeCloseTo(100);
    const falling = Array.from({ length: 40 }, (_, i) => 200 - i * 2);
    expect(rsi(falling, 14)).toBeCloseTo(0);
    const macdRising = macd(rising);
    expect(macdRising).not.toBeNull();
    expect(macdRising!.macdLine).toBeGreaterThan(0);
  });

  it('computes drawdown, volatility, sharpe, and CAGR', () => {
    expect(maxDrawdown([100, 120, 90, 110])).toBeCloseTo(0.25);
    expect(cagr(100, 121, 2)).toBeCloseTo(0.1);
    const vol = annualizedVolatility([100, 102, 101, 103, 104, 102]);
    expect(vol).not.toBeNull();
    expect(vol!).toBeGreaterThan(0);
    const sr = sharpeRatio([0.01, 0.02, 0.015, 0.012], 0.05);
    expect(sr).not.toBeNull();
    expect(sr!).toBeGreaterThan(0);
  });

  it('computes Graham Number, Altman Z double-prime, and Piotroski F-Score requiring >= 6 criteria', () => {
    expect(grahamNumber(10, 40)).toBeCloseTo(Math.sqrt(22.5 * 10 * 40));
    expect(grahamNumber(-2, 40)).toBeNull();

    const z = altmanZDoublePrime({
      currentAssets: 600,
      currentLiabilities: 200,
      retainedEarnings: 300,
      ebit: 200,
      totalAssets: 1000,
      totalEquity: 600,
      totalLiabilities: 400,
    });
    expect(z).toBeCloseTo(6.56 * 0.4 + 3.26 * 0.3 + 6.72 * 0.2 + 1.05 * 1.5);

    const fCurr = {
      netProfit: 200,
      totalAssets: 1000,
      operatingCashFlow: 250,
      longTermDebt: 100,
      currentAssets: 500,
      currentLiabilities: 200,
      sharesOutstanding: 100,
      grossProfit: 450,
      revenue: 1000,
    };
    const fPrev = {
      netProfit: 120,
      totalAssets: 1000,
      operatingCashFlow: 150,
      longTermDebt: 150,
      currentAssets: 400,
      currentLiabilities: 200,
      sharesOutstanding: 100,
      grossProfit: 380,
      revenue: 900,
    };
    expect(piotroskiFScore(fCurr, fPrev)).toBe(9);

    const sparse = piotroskiFScore(
      {
        netProfit: 200,
        totalAssets: 1000,
        operatingCashFlow: 250,
        longTermDebt: null,
        currentAssets: null,
        currentLiabilities: null,
        sharesOutstanding: null,
        grossProfit: null,
        revenue: null,
      },
      {
        netProfit: 120,
        totalAssets: 1000,
        operatingCashFlow: 150,
        longTermDebt: null,
        currentAssets: null,
        currentLiabilities: null,
        sharesOutstanding: null,
        grossProfit: null,
        revenue: null,
      }
    );
    expect(sparse).toBeNull();
  });
});

describe('Deterministic scoring archetypes & pillar rules', () => {
  it('scores a profitable non-financial company accurately with High confidence', () => {
    const closes = Array.from({ length: 220 }, (_, i) => 70 + i * 0.15);
    const prices = makePrices(closes, { volume: 120000 });
    const curr = makeReport({ fiscal_year: 2025 });
    const prev = makeReport({
      fiscal_year: 2024,
      revenue: 750_000_000,
      net_profit: 110_000_000,
      eps: 11,
      gross_profit: 290_000_000,
      long_term_debt: 220_000_000,
      current_assets: 480_000_000,
      current_liabilities: 260_000_000,
      operating_cash_flow: 130_000_000,
    });

    const score = computeStockScore({
      company: { symbol: 'TEST.N0000', name: 'Test Corp', sector: 'Capital Goods' },
      reports: [curr, prev],
      prices,
      benchmark: {
        sector: 'Capital Goods',
        median_pe: 12,
        median_pb: 1.5,
        median_roe: 0.14,
        median_net_margin: 0.1,
        median_debt_equity: 0.7,
        sample_size: 5,
        computed_at: '2026-01-20T00:00:00Z',
      },
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-07T00:00:00Z',
    });

    expect(score.composite).not.toBeNull();
    expect(score.composite!).toBeGreaterThanOrEqual(60);
    expect(['Strong Buy', 'Buy']).toContain(score.rating);
    expect(score.confidence).toBe('High');
    expect(score.drivers.benchmark_basis).toBe('sector');
    expect(score.drivers.metrics.pe).toBeCloseTo(closes[closes.length - 1] / 18, 1);
    expect(score.drivers.metrics.pb).toBeCloseTo(closes[closes.length - 1] / 100, 1);
    expect(score.drivers.metrics.piotroski_f).toBe(9);
  });

  it('uses financial sector profile for Banks and removes non-financial denominator items', () => {
    expect(isFinancialSector('Banks')).toBe(true);
    expect(isFinancialSector('Diversified Financials')).toBe(true);
    expect(isFinancialSector('Capital Goods')).toBe(false);

    const prices = makePrices(Array.from({ length: 100 }, (_, i) => 90 + i * 0.1), {
      volume: 80000,
    });
    const score = computeStockScore({
      company: { symbol: 'COMB.N0000', name: 'Commercial Bank', sector: 'Banks' },
      reports: [makeReport({ symbol: 'COMB.N0000' })],
      prices,
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-01T00:00:00Z',
    });

    expect(score.pillars.quality.metrics.roa).toBeDefined();
    expect(score.pillars.quality.metrics.equity_to_assets).toBeDefined();
    expect(score.pillars.quality.metrics.altman_z2).toBeUndefined();
    expect(score.pillars.quality.total_count).toBe(5);
  });

  it('caps distressed companies at Hold and illiquid companies at Buy', () => {
    const strongCloses = Array.from({ length: 220 }, (_, i) => 60 + i * 0.2);
    const negEqScore = computeStockScore({
      company: { symbol: 'RISK.N0000', name: 'Risk Corp', sector: 'Retailing' },
      reports: [makeReport({ total_equity: -50_000_000, total_liabilities: 1_550_000_000 })],
      prices: makePrices(strongCloses, { volume: 90000 }),
      benchmark: null,
      announcements: [
        {
          id: 'a1',
          symbol: 'RISK.N0000',
          published_at: '2026-01-10',
          title: 'Auditor emphasis of matter on going concern',
          category: 'going_concern',
          raw_json: '{}',
        },
      ],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-07T00:00:00Z',
    });
    expect(negEqScore.flags).toContain('Negative Equity');
    expect(negEqScore.flags).toContain('Going Concern / Audit Flag');
    expect(['Hold', 'Sell', 'Strong Sell']).toContain(negEqScore.rating);

    const illiquidPrices = makePrices(strongCloses, { volume: 100, turnover: 5000 });
    const illiquidScore = computeStockScore({
      company: { symbol: 'ILLQ.N0000', name: 'Illiquid Corp', sector: 'Capital Goods' },
      reports: [makeReport({ symbol: 'ILLQ.N0000' })],
      prices: illiquidPrices,
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-07T00:00:00Z',
    });
    expect(illiquidScore.flags).toContain('Illiquid');
    expect(illiquidScore.pillars.liquidity.raw_score!).toBeLessThanOrEqual(25);
    expect(illiquidScore.rating).not.toBe('Strong Buy');
  });

  it('enforces anchor gates, coverage shrinkage toward 50, and Insufficient data when < 2 pillars', () => {
    const baseCloses = Array.from({ length: 20 }, (_, i) => 100 + i * 0.5);
    const singleMetric = computeStockScore({
      company: { symbol: 'MIN.N0000', name: 'Minimal Co', sector: 'Retailing' },
      reports: [
        makeReport({
          revenue: null,
          net_profit: null,
          total_assets: null,
          total_liabilities: null,
          total_equity: null,
          eps: null,
          operating_cash_flow: null,
          dividends_per_share: 10,
          shares_outstanding: null,
          current_assets: null,
          current_liabilities: null,
          retained_earnings: null,
          ebit: null,
        }),
      ],
      prices: makePrices(baseCloses, { volume: 50000 }),
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-07-22T00:00:00Z',
    });
    expect(singleMetric.pillars.valuation.score).toBeNull();
    expect(singleMetric.pillars.quality.score).toBeNull();

    const noAnchorGrowth = computeStockScore({
      company: { symbol: 'ANCH.N0000', name: 'Anchor Test', sector: 'Retailing' },
      reports: [
        makeReport({ fiscal_year: 2025, period: 'Q1', revenue: 500_000, net_profit: 120_000, eps: 2 }),
        makeReport({ fiscal_year: 2024, period: 'Q1', revenue: 500_000, net_profit: 60_000, eps: 1 }),
      ],
      prices: makePrices(baseCloses),
      benchmark: null,
      announcements: [],
      settings: { ...DEFAULT_SETTINGS, min_pillar_metrics: 1 },
      nowIso: '2025-07-22T00:00:00Z',
    });
    expect(noAnchorGrowth.pillars.growth.anchor_present).toBe(false);
    expect(noAnchorGrowth.pillars.growth.score).toBeNull();

    const twoOfSixValuation = computeStockScore({
      company: { symbol: 'COV.N0000', name: 'Coverage Co', sector: 'Retailing' },
      reports: [
        makeReport({
          total_equity: null,
          shares_outstanding: null,
          dividends_per_share: null,
          total_liabilities: null,
          current_assets: null,
          current_liabilities: null,
          retained_earnings: null,
          ebit: null,
        }),
      ],
      prices: makePrices(Array.from({ length: 60 }, () => 90)),
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-09-01T00:00:00Z',
    });
    expect(twoOfSixValuation.pillars.valuation.usable_count).toBe(2);
    expect(twoOfSixValuation.pillars.valuation.coverage_weight).toBeLessThan(1);
    const valRaw = twoOfSixValuation.pillars.valuation.raw_score!;
    const valShrunk = twoOfSixValuation.pillars.valuation.score!;
    expect(Math.abs(valShrunk - 50)).toBeLessThan(Math.abs(valRaw - 50));

    const insufficient = computeStockScore({
      company: { symbol: 'EMPTY.N0000', name: 'Empty', sector: 'Unknown' },
      reports: [],
      prices: makePrices([10, 11, 12]),
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-07-05T00:00:00Z',
    });
    expect(insufficient.rating).toBe('Insufficient data');
    expect(insufficient.composite).toBeNull();
  });

  it('implements 3-tier benchmark fallback and quarterly TTM vs single-quarter rules', () => {
    const closes = Array.from({ length: 60 }, () => 100);
    const prices = makePrices(closes);
    const smallSectorBench = {
      sector: 'Healthcare',
      median_pe: 12,
      median_pb: 1.2,
      median_roe: 0.15,
      median_net_margin: 0.1,
      median_debt_equity: 0.5,
      sample_size: 2,
      computed_at: '2026-01-01',
    };
    const marketBench = {
      sector: '__MARKET__',
      median_pe: 14,
      median_pb: 1.4,
      median_roe: 0.15,
      median_net_margin: 0.1,
      median_debt_equity: 0.6,
      sample_size: 12,
      computed_at: '2026-01-01',
    };

    const marketFallback = computeStockScore({
      company: { symbol: 'HLTH.N0000', name: 'Health Co', sector: 'Healthcare' },
      reports: [makeReport({ symbol: 'HLTH.N0000' })],
      prices,
      benchmark: smallSectorBench,
      marketBenchmark: marketBench,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-09-01T00:00:00Z',
    });
    expect(marketFallback.drivers.benchmark_basis).toBe('market');

    const absFallback = computeStockScore({
      company: { symbol: 'HLTH.N0000', name: 'Health Co', sector: 'Healthcare' },
      reports: [makeReport({ symbol: 'HLTH.N0000' })],
      prices,
      benchmark: smallSectorBench,
      marketBenchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-09-01T00:00:00Z',
    });
    expect(absFallback.drivers.benchmark_basis).toBe('absolute');

    const singleQuarterOnly = computeStockScore({
      company: { symbol: 'QTR.N0000', name: 'Quarter Only', sector: 'Retailing' },
      reports: [makeReport({ symbol: 'QTR.N0000', fiscal_year: 2025, period: 'Q1', eps: 4 })],
      prices,
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-09-01T00:00:00Z',
    });
    expect(singleQuarterOnly.drivers.metrics.pe).toBeNull();
    expect(singleQuarterOnly.report_period_used).toBeNull();

    const fourQuarters = computeStockScore({
      company: { symbol: 'TTM.N0000', name: 'TTM Corp', sector: 'Retailing' },
      reports: [
        makeReport({ symbol: 'TTM.N0000', fiscal_year: 2025, period: 'Q1', eps: 4, net_profit: 40_000_000 }),
        makeReport({ symbol: 'TTM.N0000', fiscal_year: 2025, period: 'Q2', eps: 5, net_profit: 50_000_000 }),
        makeReport({ symbol: 'TTM.N0000', fiscal_year: 2025, period: 'Q3', eps: 5, net_profit: 50_000_000 }),
        makeReport({ symbol: 'TTM.N0000', fiscal_year: 2025, period: 'Q4', eps: 6, net_profit: 60_000_000 }),
      ],
      prices,
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2025-09-01T00:00:00Z',
    });
    expect(fourQuarters.report_period_used).toContain('2025 TTM');
    expect(fourQuarters.drivers.metrics.pe).toBeCloseTo(100 / 20, 1);
  });

  it('gives Insufficient data and Technical only label when only Momentum and Liquidity are present', () => {
    const risingCloses = Array.from({ length: 220 }, (_, i) => 50 + i * 0.35);
    const prices = makePrices(risingCloses, { volume: 150000, symbol: 'TECH.N0000' });
    const score = computeStockScore({
      company: { symbol: 'TECH.N0000', name: 'Tech Only Co', sector: 'Capital Goods' },
      reports: [],
      prices,
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-07T00:00:00Z',
    });

    expect(score.pillars.momentum.score).not.toBeNull();
    expect(score.pillars.liquidity.score).not.toBeNull();
    expect(score.pillars.valuation.score).toBeNull();
    expect(score.pillars.quality.score).toBeNull();
    expect(score.composite).toBeNull();
    expect(score.rating).toBe('Insufficient data');
    expect(score.drivers.rating_eligible).toBe(false);
    expect(score.drivers.technical_only).toBe(true);
    expect(score.drivers.momentum_label).toBe('Positive');
    expect(score.drivers.ineligibility_reason).toBe('no reports');
  });

  it('ensures Liquidity never raises composite and only applies a risk penalty', () => {
    const closes = Array.from({ length: 220 }, (_, i) => 80 + i * 0.15);
    const baseReport = makeReport({ symbol: 'LIQ.N0000' });
    const prevReport = makeReport({
      symbol: 'LIQ.N0000',
      fiscal_year: 2024,
      revenue: 800_000_000,
      net_profit: 120_000_000,
      eps: 12,
    });

    const highLiq = computeStockScore({
      company: { symbol: 'LIQ.N0000', name: 'Liquid Corp', sector: 'Capital Goods' },
      reports: [baseReport, prevReport],
      prices: makePrices(closes, { volume: 500000, turnover: 50_000_000, symbol: 'LIQ.N0000' }),
      benchmark: null,
      announcements: [],
      settings: {
        ...DEFAULT_SETTINGS,
        pillar_weights: { valuation: 30, quality: 30, growth: 15, momentum: 15, liquidity: 50 },
      },
      nowIso: '2026-02-07T00:00:00Z',
    });

    expect(highLiq.pillars.liquidity.role).toBe('risk_modifier');
    expect(highLiq.pillars.liquidity.weight).toBe(0);
    expect(highLiq.pillars.liquidity.effective_weight).toBe(0);
    expect(highLiq.drivers.liquidity_penalty).toBe(0);

    const lowLiq = computeStockScore({
      company: { symbol: 'LIQ.N0000', name: 'Liquid Corp', sector: 'Capital Goods' },
      reports: [baseReport, prevReport],
      prices: makePrices(closes, { volume: 100, turnover: 4000, symbol: 'LIQ.N0000' }),
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-07T00:00:00Z',
    });

    expect(lowLiq.drivers.liquidity_penalty).toBeGreaterThan(0);
    expect(lowLiq.drivers.liquidity_penalty).toBeLessThanOrEqual(15);
    expect(lowLiq.composite!).toBeLessThan(highLiq.composite!);
  });
});

describe('Hybrid rating calibration', () => {
  function dummyScore(
    symbol: string,
    composite: number | null,
    flags: string[] = [],
    eligible = composite !== null
  ): ScoreRecord {
    return {
      symbol,
      composite,
      rating: !eligible || composite === null ? 'Insufficient data' : 'Hold',
      confidence: 'Medium',
      pillars: {} as ScoreRecord['pillars'],
      drivers: {
        positive: [],
        negative: [],
        metrics: {
          pe: null,
          pb: null,
          roe: null,
          net_margin: null,
          debt_equity: null,
          dividend_yield: null,
          graham_number: null,
          piotroski_f: null,
          altman_z2: null,
          rsi_14: null,
          sma_50: null,
          sma_200: null,
          avg_daily_turnover: null,
        },
        overrides: [],
        data_as_of: '2026-02-01',
        rating_eligible: eligible,
        technical_only: !eligible,
      },
      flags,
      report_period_used: null,
      computed_at: '2026-02-01T00:00:00Z',
    };
  }

  it('stays on fixed bands when distribution is balanced', () => {
    const scores = [
      dummyScore('A.N0000', 82),
      dummyScore('B.N0000', 67),
      dummyScore('C.N0000', 50),
      dummyScore('D.N0000', 33),
      dummyScore('E.N0000', 18),
    ];
    const { scores: out, calibration } = calibrateUniverseRatings(scores);
    expect(calibration.active_basis).toBe('fixed');
    expect(out.map((s) => s.rating)).toEqual(['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell']);
  });

  it('switches to percentile mode on clustered distribution, excludes ineligible companies, and applies overrides last', () => {
    const scores = [
      dummyScore('S1.N0000', 58),
      dummyScore('S2.N0000', 56, ['Negative Equity']),
      dummyScore('S3.N0000', 55),
      dummyScore('S4.N0000', 54),
      dummyScore('S5.N0000', 53),
      dummyScore('S6.N0000', 52),
      dummyScore('S7.N0000', 51),
      dummyScore('S8.N0000', 50),
      dummyScore('S9.N0000', 48),
      dummyScore('S10.N0000', 46),
      dummyScore('TECH1.N0000', null, [], false),
      dummyScore('TECH2.N0000', null, [], false),
    ];
    const { scores: out, calibration } = calibrateUniverseRatings(scores);
    expect(calibration.active_basis).toBe('percentile');
    expect(calibration.distribution['Insufficient data']).toBe(2);

    const topStock = out.find((s) => s.symbol === 'S1.N0000')!;
    expect(topStock.rating).toBe('Buy');

    const cappedStock = out.find((s) => s.symbol === 'S2.N0000')!;
    expect(cappedStock.drivers.pre_override_rating).toBe('Buy');
    expect(cappedStock.rating).toBe('Hold');
    expect(cappedStock.drivers.overrides[0]).toContain('Rating capped because');

    const bottomStock = out.find((s) => s.symbol === 'S10.N0000')!;
    expect(bottomStock.rating).toBe('Sell');

    const techStock = out.find((s) => s.symbol === 'TECH1.N0000')!;
    expect(techStock.rating).toBe('Insufficient data');
    expect(techStock.composite).toBeNull();
  });
});

describe('Technical backtester', () => {
  it('applies transaction costs without look-ahead bias and compares to benchmarks', () => {
    const closes = [
      ...Array.from({ length: 30 }, (_, i) => 100 - i * 0.4),
      ...Array.from({ length: 60 }, (_, i) => 88 + i * 0.6),
    ];
    const bars = makePrices(closes);
    const aspiBars = bars.map((b, idx) => ({
      ...b,
      symbol: 'ASPI',
      close: 10000 + idx * 10,
    }));

    const zeroCost = runTechnicalBacktest(
      {
        symbol: 'TEST.N0000',
        strategy: 'sma_crossover',
        short_window: 10,
        long_window: 25,
        transaction_cost_pct: 0,
      },
      bars,
      aspiBars
    );

    const withCost = runTechnicalBacktest(
      {
        symbol: 'TEST.N0000',
        strategy: 'sma_crossover',
        short_window: 10,
        long_window: 25,
        transaction_cost_pct: 0.0112,
      },
      bars,
      aspiBars
    );

    expect(zeroCost.num_trades).toBeGreaterThan(0);
    expect(zeroCost.total_return).toBeGreaterThan(withCost.total_return);
    expect(withCost.aspi_return).not.toBeNull();
    expect(withCost.equity_curve).toHaveLength(bars.length);
  });
});
