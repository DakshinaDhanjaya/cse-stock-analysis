import type {
  AnnouncementRecord,
  AppSettings,
  BenchmarkBasis,
  CompanyRecord,
  ConfidenceLevel,
  MomentumLabel,
  PillarKey,
  PillarRole,
  PillarScore,
  PriceBar,
  Rating,
  ScoreDriver,
  ScoreRecord,
  SectorBenchmarkRecord,
} from '../types.js';
import { applyOverridesToRating, scoreToFixedRating } from './calibration.js';
import {
  altmanZDoublePrime,
  annualizedVolatility,
  cagr,
  clamp,
  grahamNumber,
  linearScore,
  macd,
  maxDrawdown,
  mean,
  median,
  piotroskiFScore,
  rsi,
  sma,
} from './math.js';
import {
  checkStaleData,
  deriveReportLiabilities,
  deriveReportShares,
  isFinancialSector,
  isValidValuationRatio,
  selectScoringReports,
} from './validators.js';

export const CONFIDENCE_CONFIG = {
  high: { minPillars: 4, minAvgCoverage: 0.65, minVerifiedReports: 2, minPriceBars: 200 },
  medium: { minPillars: 3, minAvgCoverage: 0.45, minVerifiedReports: 1, minPriceBars: 50 },
};

export interface ScoringInput {
  company: CompanyRecord;
  reports: ReportRecord[];
  prices: PriceBar[];
  aspiPrices?: PriceBar[];
  benchmark: SectorBenchmarkRecord | null;
  marketBenchmark?: SectorBenchmarkRecord | null;
  announcements: AnnouncementRecord[];
  settings: AppSettings;
  nowIso?: string;
}

import type { ReportRecord } from '../types.js';

interface SubMetricResult {
  key: string;
  label: string;
  pillar: PillarKey;
  score: number;
  detail: string;
}

const COMPOSITE_PILLARS: PillarKey[] = ['valuation', 'quality', 'growth', 'momentum'];

const PILLAR_CATALOG: Record<
  PillarKey,
  {
    label: string;
    role: PillarRole;
    anchors: string[];
    applicableKeys: (financial: boolean) => string[];
  }
> = {
  valuation: {
    label: 'Valuation',
    role: 'fundamental',
    anchors: ['pe', 'pb', 'graham_mos'],
    applicableKeys: () => ['pe', 'pe_vs_history', 'pb', 'graham_mos', 'ey_spread', 'dividend_yield'],
  },
  quality: {
    label: 'Quality',
    role: 'fundamental',
    anchors: ['roe', 'net_margin', 'piotroski_f', 'roa'],
    applicableKeys: (financial) =>
      financial
        ? ['roe', 'accrual_quality', 'roa', 'equity_assets', 'cost_to_income']
        : ['roe', 'net_margin', 'accrual_quality', 'debt_equity', 'interest_coverage', 'piotroski_f', 'altman_z2'],
  },
  growth: {
    label: 'Growth',
    role: 'fundamental',
    anchors: ['revenue_yoy', 'eps_yoy', 'revenue_cagr_3y', 'eps_cagr_3y'],
    applicableKeys: () => ['revenue_yoy', 'eps_yoy', 'revenue_cagr_3y', 'eps_cagr_3y', 'quarterly_trend'],
  },
  momentum: {
    label: 'Momentum',
    role: 'market',
    anchors: ['price_vs_sma50', 'price_vs_sma200', 'rsi_14'],
    applicableKeys: () => [
      'price_vs_sma50',
      'price_vs_sma200',
      'rsi_14',
      'macd_hist',
      'range_52w',
      'volume_trend',
      'rel_strength_aspi',
    ],
  },
  liquidity: {
    label: 'Liquidity & Risk',
    role: 'risk_modifier',
    anchors: ['avg_turnover'],
    applicableKeys: () => ['avg_turnover', 'days_traded', 'volatility', 'max_drawdown'],
  },
};

function deriveBvps(r: ReportRecord): number | null {
  const shares = deriveReportShares(r);
  if (r.total_equity !== null && shares !== null && shares > 0) {
    return r.total_equity / shares;
  }
  return null;
}

function deriveEbit(r: ReportRecord): number | null {
  if (r.ebit !== null) return r.ebit;
  if (r.results_from_operating_activities !== null) return r.results_from_operating_activities;
  if (r.profit_before_tax !== null && r.interest_expense !== null) {
    return r.profit_before_tax + Math.abs(r.interest_expense);
  }
  if (r.profit_before_tax !== null) return r.profit_before_tax;
  return null;
}

function resolveBenchmarkBasis(
  sectorBench: SectorBenchmarkRecord | null | undefined,
  marketBench: SectorBenchmarkRecord | null | undefined
): { basis: BenchmarkBasis; ref: SectorBenchmarkRecord | null } {
  if (sectorBench && sectorBench.sample_size >= 5) {
    return { basis: 'sector', ref: sectorBench };
  }
  if (marketBench && marketBench.sample_size >= 5) {
    return { basis: 'market', ref: marketBench };
  }
  return { basis: 'absolute', ref: null };
}

function lowerConfidence(level: ConfidenceLevel): ConfidenceLevel {
  if (level === 'High') return 'Medium';
  return 'Low';
}

export { isFinancialSector };

export function computeStockScore(input: ScoringInput): ScoreRecord {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const financialSector = isFinancialSector(input.company.sector);
  const bundle = selectScoringReports(input.reports);
  const latest = bundle.latest_annual_or_ttm;
  const annual = bundle.annual_history;
  const quarterly = bundle.quarterly_history;

  const sortedPrices = [...input.prices].sort((a, b) => a.date.localeCompare(b.date));
  const closes = sortedPrices.map((p) => p.close).filter((c) => Number.isFinite(c) && c > 0);
  const latestPrice = closes.length > 0 ? closes[closes.length - 1] : null;
  const latestPriceDate = sortedPrices.length > 0 ? sortedPrices[sortedPrices.length - 1].date : null;

  const { basis: benchmarkBasis, ref: benchmarkRef } = resolveBenchmarkBasis(
    input.benchmark,
    input.marketBenchmark
  );

  const subMetrics: SubMetricResult[] = [];
  const flags: string[] = [];

  if (bundle.has_unconfirmed_units) flags.push('Unit Unconfirmed');
  if (bundle.has_unusable_reports) flags.push('Unusable Report Excluded');

  const staleStatus = checkStaleData(sortedPrices, latest, nowIso);
  if (staleStatus.stale_price) flags.push('Stale Price');
  if (staleStatus.stale_report) flags.push('Stale Report');

  for (const ann of input.announcements) {
    if (ann.category === 'going_concern' && !flags.includes('Going Concern / Audit Flag')) {
      flags.push('Going Concern / Audit Flag');
    } else if (ann.category === 'profit_warning' && !flags.includes('Profit Warning')) {
      flags.push('Profit Warning');
    } else if (ann.category === 'rights_issue' && !flags.includes('Rights Issue')) {
      flags.push('Rights Issue');
    } else if (ann.category === 'dividend' && !flags.includes('Dividend Announcement')) {
      flags.push('Dividend Announcement');
    } else if (ann.category === 'mergers_acquisition' && !flags.includes('M&A Activity')) {
      flags.push('M&A Activity');
    }
  }

  let pe: number | null = null;
  let pb: number | null = null;
  let roe: number | null = null;
  let netMargin: number | null = null;
  let debtEquity: number | null = null;
  let dividendYield: number | null = null;
  let graham: number | null = null;
  let piotroski: number | null = null;
  let altman: number | null = null;

  const valuationMetrics: Record<string, number | string | null> = {};
  if (latest && latestPrice !== null && latestPrice > 0) {
    const eps = latest.eps;
    const bvps = deriveBvps(latest);

    if (eps !== null && eps > 0) {
      const rawPe = latestPrice / eps;
      if (isValidValuationRatio('pe', rawPe)) {
        pe = rawPe;
        valuationMetrics.pe = Number(pe.toFixed(2));
        const benchPe =
          benchmarkBasis === 'sector'
            ? benchmarkRef?.median_pe
            : benchmarkBasis === 'market'
              ? benchmarkRef?.median_pe
              : null;

        if (benchPe && benchPe > 0) {
          const rel = pe / benchPe;
          subMetrics.push({
            key: 'pe',
            label: benchmarkBasis === 'sector' ? 'P/E vs Sector Median' : 'P/E vs Market Median',
            pillar: 'valuation',
            score: linearScore(rel, 1.8, 0.55),
            detail: `P/E ${pe.toFixed(1)}x vs ${benchmarkBasis} median ${benchPe.toFixed(1)}x`,
          });
        } else {
          subMetrics.push({
            key: 'pe',
            label: 'Price-to-Earnings Ratio',
            pillar: 'valuation',
            score: linearScore(pe, 25, 6),
            detail: `P/E ${pe.toFixed(1)}x (absolute band)`,
          });
        }

        const historicalPes: number[] = [];
        for (const r of annual) {
          if (r.eps !== null && r.eps > 0) {
            const yearPrices = sortedPrices.filter((p) => p.date.startsWith(String(r.fiscal_year)));
            const refPrice = yearPrices.length > 0 ? yearPrices[yearPrices.length - 1].close : latestPrice;
            const histPe = refPrice / r.eps;
            if (isValidValuationRatio('pe', histPe)) {
              historicalPes.push(histPe);
            }
          }
        }
        const histMedPe = median(historicalPes);
        if (histMedPe !== null && historicalPes.length >= 2 && histMedPe > 0) {
          const relHist = pe / histMedPe;
          subMetrics.push({
            key: 'pe_vs_history',
            label: 'P/E vs Own History',
            pillar: 'valuation',
            score: linearScore(relHist, 1.6, 0.65),
            detail: `P/E ${pe.toFixed(1)}x vs historical ${histMedPe.toFixed(1)}x`,
          });
        }

        const eySpread = 1 / pe - input.settings.risk_free_rate;
        valuationMetrics.earnings_yield_spread = Number((eySpread * 100).toFixed(2));
        subMetrics.push({
          key: 'ey_spread',
          label: 'Earnings Yield vs Risk-Free',
          pillar: 'valuation',
          score: linearScore(eySpread, -0.06, 0.08),
          detail: `EY spread ${(eySpread * 100).toFixed(1)}% over ${(input.settings.risk_free_rate * 100).toFixed(1)}% T-bill`,
        });
      } else {
        if (!flags.includes('Outlier Valuation Ratio')) flags.push('Outlier Valuation Ratio');
      }
    }

    if (bvps !== null && bvps > 0) {
      const rawPb = latestPrice / bvps;
      if (isValidValuationRatio('pb', rawPb)) {
        pb = rawPb;
        valuationMetrics.pb = Number(pb.toFixed(2));
        const benchPb =
          benchmarkBasis === 'sector'
            ? benchmarkRef?.median_pb
            : benchmarkBasis === 'market'
              ? benchmarkRef?.median_pb
              : null;

        if (benchPb && benchPb > 0) {
          const relPb = pb / benchPb;
          subMetrics.push({
            key: 'pb',
            label: benchmarkBasis === 'sector' ? 'P/B vs Sector Median' : 'P/B vs Market Median',
            pillar: 'valuation',
            score: linearScore(relPb, 2.0, 0.5),
            detail: `P/B ${pb.toFixed(2)}x vs ${benchmarkBasis} median ${benchPb.toFixed(2)}x`,
          });
        } else {
          subMetrics.push({
            key: 'pb',
            label: 'Price-to-Book Ratio',
            pillar: 'valuation',
            score: linearScore(pb, 2.5, 0.6),
            detail: `P/B ${pb.toFixed(2)}x (absolute band)`,
          });
        }
      } else {
        if (!flags.includes('Outlier Valuation Ratio')) flags.push('Outlier Valuation Ratio');
      }
    }

    if (eps !== null && eps > 0 && bvps !== null && bvps > 0) {
      graham = grahamNumber(eps, bvps);
      if (graham !== null && graham > 0) {
        const mos = (graham - latestPrice) / graham;
        valuationMetrics.graham_number = Number(graham.toFixed(2));
        valuationMetrics.graham_mos_pct = Number((mos * 100).toFixed(1));
        subMetrics.push({
          key: 'graham_mos',
          label: 'Graham Margin of Safety',
          pillar: 'valuation',
          score: linearScore(mos, -0.4, 0.35),
          detail: `Graham Rs.${graham.toFixed(2)} vs price Rs.${latestPrice.toFixed(2)}`,
        });
      }
    }

    if (latest.dividends_per_share !== null && latest.dividends_per_share >= 0) {
      dividendYield = latest.dividends_per_share / latestPrice;
      valuationMetrics.dividend_yield = Number((dividendYield * 100).toFixed(2));
      subMetrics.push({
        key: 'dividend_yield',
        label: 'Dividend Yield',
        pillar: 'valuation',
        score: linearScore(dividendYield, 0, 0.08, 25, 95),
        detail: `Dividend yield ${(dividendYield * 100).toFixed(2)}%`,
      });
    }
  }

  const qualityMetrics: Record<string, number | string | null> = {};
  if (latest) {
    if (latest.total_equity !== null && latest.total_equity <= 0) {
      flags.push('Negative Equity');
    }

    if (latest.net_profit !== null && latest.total_equity !== null && latest.total_equity > 0) {
      const rawRoe = latest.net_profit / latest.total_equity;
      if (isValidValuationRatio('roe', rawRoe)) {
        roe = rawRoe;
        qualityMetrics.roe = Number((roe * 100).toFixed(2));
        subMetrics.push({
          key: 'roe',
          label: 'Return on Equity',
          pillar: 'quality',
          score: linearScore(roe, -0.05, 0.22),
          detail: `ROE ${(roe * 100).toFixed(1)}%`,
        });
      } else {
        flags.push('Outlier ROE');
      }
    }

    if (latest.net_profit !== null && latest.revenue !== null && latest.revenue > 0) {
      netMargin = latest.net_profit / latest.revenue;
      qualityMetrics.net_margin = Number((netMargin * 100).toFixed(2));
      if (!financialSector) {
        subMetrics.push({
          key: 'net_margin',
          label: 'Net Profit Margin',
          pillar: 'quality',
          score: linearScore(netMargin, 0, 0.2),
          detail: `Net margin ${(netMargin * 100).toFixed(1)}%`,
        });
      }
    }

    if (latest.operating_cash_flow !== null && latest.net_profit !== null && latest.net_profit > 0) {
      const accrual = latest.operating_cash_flow / latest.net_profit;
      qualityMetrics.cfo_to_net_profit = Number(accrual.toFixed(2));
      subMetrics.push({
        key: 'accrual_quality',
        label: 'Cash Flow Accrual Quality',
        pillar: 'quality',
        score: linearScore(accrual, 0.2, 1.25),
        detail: `CFO/Net Profit ${accrual.toFixed(2)}x`,
      });
    }

    if (financialSector) {
      if (latest.net_profit !== null && latest.total_assets !== null && latest.total_assets > 0) {
        const roa = latest.net_profit / latest.total_assets;
        qualityMetrics.roa = Number((roa * 100).toFixed(2));
        subMetrics.push({
          key: 'roa',
          label: 'Return on Assets',
          pillar: 'quality',
          score: linearScore(roa, 0, 0.022),
          detail: `ROA ${(roa * 100).toFixed(2)}%`,
        });
      }
      if (latest.total_equity !== null && latest.total_assets !== null && latest.total_assets > 0) {
        const eqAssets = latest.total_equity / latest.total_assets;
        qualityMetrics.equity_to_assets = Number((eqAssets * 100).toFixed(2));
        subMetrics.push({
          key: 'equity_assets',
          label: 'Equity / Assets Ratio',
          pillar: 'quality',
          score: linearScore(eqAssets, 0.05, 0.16),
          detail: `Equity/Assets ${(eqAssets * 100).toFixed(1)}%`,
        });
      }
      const opProfit = deriveEbit(latest);
      if (opProfit !== null && latest.revenue !== null && latest.revenue > 0) {
        const costToIncome = clamp((latest.revenue - opProfit) / latest.revenue, 0, 1.5);
        qualityMetrics.cost_to_income = Number((costToIncome * 100).toFixed(1));
        subMetrics.push({
          key: 'cost_to_income',
          label: 'Cost-to-Income Ratio',
          pillar: 'quality',
          score: linearScore(costToIncome, 0.85, 0.4),
          detail: `Cost-to-income ${(costToIncome * 100).toFixed(1)}%`,
        });
      }
    } else {
      const liab = deriveReportLiabilities(latest);
      if (liab !== null && latest.total_equity !== null && latest.total_equity > 0) {
        debtEquity = liab / latest.total_equity;
        qualityMetrics.debt_equity = Number(debtEquity.toFixed(2));
        subMetrics.push({
          key: 'debt_equity',
          label: 'Debt / Equity Ratio',
          pillar: 'quality',
          score: linearScore(debtEquity, 2.5, 0.25),
          detail: `Liabilities/Equity ${debtEquity.toFixed(2)}x`,
        });
      }

      const ebit = deriveEbit(latest);
      if (ebit !== null && latest.interest_expense !== null && Math.abs(latest.interest_expense) > 0) {
        const coverage = ebit / Math.abs(latest.interest_expense);
        qualityMetrics.interest_coverage = Number(coverage.toFixed(2));
        subMetrics.push({
          key: 'interest_coverage',
          label: 'Interest Coverage',
          pillar: 'quality',
          score: linearScore(coverage, 1.0, 8.0),
          detail: `EBIT/Interest ${coverage.toFixed(1)}x`,
        });
      }

      if (
        annual.length >= 2 &&
        annual[0].fiscal_year === annual[1].fiscal_year + 1 &&
        annual[0].level === annual[1].level
      ) {
        piotroski = piotroskiFScore(
          {
            netProfit: annual[0].net_profit,
            totalAssets: annual[0].total_assets,
            operatingCashFlow: annual[0].operating_cash_flow,
            longTermDebt: annual[0].long_term_debt ?? annual[0].non_current_liabilities,
            currentAssets: annual[0].current_assets,
            currentLiabilities: annual[0].current_liabilities,
            sharesOutstanding: deriveReportShares(annual[0]),
            grossProfit: annual[0].gross_profit,
            revenue: annual[0].revenue,
          },
          {
            netProfit: annual[1].net_profit,
            totalAssets: annual[1].total_assets,
            operatingCashFlow: annual[1].operating_cash_flow,
            longTermDebt: annual[1].long_term_debt ?? annual[1].non_current_liabilities,
            currentAssets: annual[1].current_assets,
            currentLiabilities: annual[1].current_liabilities,
            sharesOutstanding: deriveReportShares(annual[1]),
            grossProfit: annual[1].gross_profit,
            revenue: annual[1].revenue,
          }
        );
        if (piotroski !== null) {
          qualityMetrics.piotroski_f = piotroski;
          subMetrics.push({
            key: 'piotroski_f',
            label: 'Piotroski F-Score',
            pillar: 'quality',
            score: clamp((piotroski / 9) * 100, 0, 100),
            detail: `F-Score ${piotroski}/9`,
          });
          if (piotroski <= 2) {
            flags.push('Weak Piotroski Score');
          }
        }
      }

      if (
        latest.current_assets !== null &&
        latest.current_liabilities !== null &&
        latest.retained_earnings !== null &&
        ebit !== null &&
        latest.total_assets !== null &&
        latest.total_equity !== null &&
        liab !== null
      ) {
        altman = altmanZDoublePrime({
          currentAssets: latest.current_assets,
          currentLiabilities: latest.current_liabilities,
          retainedEarnings: latest.retained_earnings,
          ebit,
          totalAssets: latest.total_assets,
          totalEquity: latest.total_equity,
          totalLiabilities: liab,
        });
        if (altman !== null) {
          qualityMetrics.altman_z2 = Number(altman.toFixed(2));
          subMetrics.push({
            key: 'altman_z2',
            label: "Altman Z'' Score",
            pillar: 'quality',
            score: linearScore(altman, 0.8, 3.2),
            detail: `Altman Z'' ${altman.toFixed(2)}`,
          });
          if (altman < 1.1) {
            flags.push('Altman Distress Zone');
          }
        }
      }
    }
  }

  const growthMetrics: Record<string, number | string | null> = {};
  if (annual.length >= 2 && annual[0].fiscal_year === annual[1].fiscal_year + 1) {
    const curr = annual[0];
    const prev = annual[1];
    if (curr.revenue !== null && prev.revenue !== null && prev.revenue > 0) {
      const revYoy = (curr.revenue - prev.revenue) / prev.revenue;
      growthMetrics.revenue_yoy_pct = Number((revYoy * 100).toFixed(1));
      subMetrics.push({
        key: 'revenue_yoy',
        label: 'Revenue YoY Growth',
        pillar: 'growth',
        score: linearScore(revYoy, -0.15, 0.25),
        detail: `Revenue YoY ${(revYoy * 100).toFixed(1)}%`,
      });
    }
    if (curr.eps !== null && prev.eps !== null && prev.eps > 0) {
      const epsYoy = (curr.eps - prev.eps) / prev.eps;
      growthMetrics.eps_yoy_pct = Number((epsYoy * 100).toFixed(1));
      subMetrics.push({
        key: 'eps_yoy',
        label: 'EPS YoY Growth',
        pillar: 'growth',
        score: linearScore(epsYoy, -0.2, 0.3),
        detail: `EPS YoY ${(epsYoy * 100).toFixed(1)}%`,
      });
    }
  }
  if (annual.length >= 4) {
    const newest = annual[0];
    const base = annual[3];
    const yearSpan = newest.fiscal_year - base.fiscal_year;
    if (yearSpan > 0 && newest.revenue !== null && base.revenue !== null && base.revenue > 0 && newest.revenue > 0) {
      const revCagr = cagr(base.revenue, newest.revenue, yearSpan);
      if (revCagr !== null) {
        growthMetrics.revenue_cagr_3y_pct = Number((revCagr * 100).toFixed(1));
        subMetrics.push({
          key: 'revenue_cagr_3y',
          label: '3Y Revenue CAGR',
          pillar: 'growth',
          score: linearScore(revCagr, -0.05, 0.2),
          detail: `3Y Revenue CAGR ${(revCagr * 100).toFixed(1)}%`,
        });
      }
    }
    if (yearSpan > 0 && newest.eps !== null && base.eps !== null && base.eps > 0 && newest.eps > 0) {
      const epsCagr = cagr(base.eps, newest.eps, yearSpan);
      if (epsCagr !== null) {
        growthMetrics.eps_cagr_3y_pct = Number((epsCagr * 100).toFixed(1));
        subMetrics.push({
          key: 'eps_cagr_3y',
          label: '3Y EPS CAGR',
          pillar: 'growth',
          score: linearScore(epsCagr, -0.05, 0.22),
          detail: `3Y EPS CAGR ${(epsCagr * 100).toFixed(1)}%`,
        });
      }
    }
  }
  if (quarterly.length >= 2) {
    const latestQ = quarterly[0];
    const priorSameQ = quarterly.find(
      (q) => q.period === latestQ.period && q.fiscal_year === latestQ.fiscal_year - 1
    );
    if (priorSameQ && latestQ.net_profit !== null && priorSameQ.net_profit !== null && priorSameQ.net_profit > 0) {
      const qGrowth = (latestQ.net_profit - priorSameQ.net_profit) / priorSameQ.net_profit;
      growthMetrics.quarterly_profit_yoy_pct = Number((qGrowth * 100).toFixed(1));
      subMetrics.push({
        key: 'quarterly_trend',
        label: 'Quarterly Profit YoY',
        pillar: 'growth',
        score: linearScore(qGrowth, -0.2, 0.3),
        detail: `${latestQ.period} YoY profit ${(qGrowth * 100).toFixed(1)}%`,
      });
    }
  }

  const momentumMetrics: Record<string, number | string | null> = {};
  let sma50Val: number | null = null;
  let sma200Val: number | null = null;
  let rsi14Val: number | null = null;

  if (latestPrice !== null && closes.length >= 15) {
    sma50Val = sma(closes, 50);
    sma200Val = sma(closes, 200);
    rsi14Val = rsi(closes, 14);
    const macdVal = macd(closes);

    if (sma50Val !== null && sma50Val > 0) {
      momentumMetrics.sma_50 = Number(sma50Val.toFixed(2));
      const diff50 = (latestPrice - sma50Val) / sma50Val;
      subMetrics.push({
        key: 'price_vs_sma50',
        label: 'Price vs SMA50',
        pillar: 'momentum',
        score: linearScore(diff50, -0.15, 0.15),
        detail: `${(diff50 * 100).toFixed(1)}% vs SMA50`,
      });
    }

    if (sma200Val !== null && sma200Val > 0) {
      momentumMetrics.sma_200 = Number(sma200Val.toFixed(2));
      const diff200 = (latestPrice - sma200Val) / sma200Val;
      subMetrics.push({
        key: 'price_vs_sma200',
        label: 'Price vs SMA200',
        pillar: 'momentum',
        score: linearScore(diff200, -0.25, 0.25),
        detail: `${(diff200 * 100).toFixed(1)}% vs SMA200`,
      });
    }

    if (rsi14Val !== null) {
      momentumMetrics.rsi_14 = Number(rsi14Val.toFixed(1));
      const rsiScore =
        rsi14Val <= 70
          ? linearScore(rsi14Val, 25, 65, 25, 90)
          : linearScore(rsi14Val, 90, 70, 45, 75);
      subMetrics.push({
        key: 'rsi_14',
        label: 'RSI (14)',
        pillar: 'momentum',
        score: rsiScore,
        detail: `RSI(14) at ${rsi14Val.toFixed(1)}`,
      });
    }

    if (macdVal !== null) {
      momentumMetrics.macd_histogram = Number(macdVal.histogram.toFixed(3));
      const relHist = latestPrice > 0 ? macdVal.histogram / latestPrice : 0;
      subMetrics.push({
        key: 'macd_hist',
        label: 'MACD Histogram',
        pillar: 'momentum',
        score: linearScore(relHist, -0.02, 0.02),
        detail: `MACD histogram ${macdVal.histogram >= 0 ? 'positive' : 'negative'} (${macdVal.histogram.toFixed(2)})`,
      });
    }

    const window52w = closes.slice(-252);
    if (window52w.length >= 20) {
      const low52 = Math.min(...window52w);
      const high52 = Math.max(...window52w);
      if (high52 > low52) {
        const pos = (latestPrice - low52) / (high52 - low52);
        momentumMetrics.range_52w_pct = Number((pos * 100).toFixed(1));
        subMetrics.push({
          key: 'range_52w',
          label: '52-Week Range Position',
          pillar: 'momentum',
          score: linearScore(pos, 0.05, 0.85),
          detail: `At ${(pos * 100).toFixed(0)}% of 52W range`,
        });
      }
    }

    const vols = sortedPrices.map((p) => p.volume ?? 0);
    if (vols.length >= 60) {
      const avg20 = mean(vols.slice(-20));
      const avg60 = mean(vols.slice(-60));
      if (avg20 !== null && avg60 !== null && avg60 > 0) {
        const volRatio = avg20 / avg60;
        momentumMetrics.volume_trend_ratio = Number(volRatio.toFixed(2));
        subMetrics.push({
          key: 'volume_trend',
          label: 'Volume Trend (20D/60D)',
          pillar: 'momentum',
          score: linearScore(volRatio, 0.5, 1.8),
          detail: `20D/60D volume ${volRatio.toFixed(2)}x`,
        });
      }
    }

    if (input.aspiPrices && input.aspiPrices.length >= 60 && closes.length >= 60) {
      const aspiSorted = [...input.aspiPrices].sort((a, b) => a.date.localeCompare(b.date));
      const aspiCloses = aspiSorted.map((p) => p.close).filter((c) => c > 0);
      if (aspiCloses.length >= 60) {
        const stockRet = closes[closes.length - 1] / closes[closes.length - 60] - 1;
        const aspiRet = aspiCloses[aspiCloses.length - 1] / aspiCloses[aspiCloses.length - 60] - 1;
        const relStr = stockRet - aspiRet;
        momentumMetrics.rel_strength_aspi_pct = Number((relStr * 100).toFixed(1));
        subMetrics.push({
          key: 'rel_strength_aspi',
          label: 'Relative Strength vs ASPI',
          pillar: 'momentum',
          score: linearScore(relStr, -0.2, 0.2),
          detail: `${(relStr * 100).toFixed(1)}% vs ASPI (60D)`,
        });
      }
    }
  }

  const liquidityMetrics: Record<string, number | string | null> = {};
  let avgDailyTurnover: number | null = null;
  if (sortedPrices.length >= 15) {
    const recent90 = sortedPrices.slice(-90);
    const turnovers = recent90
      .map((p) => p.turnover ?? (p.volume !== null ? p.volume * p.close : null))
      .filter((t): t is number => t !== null && Number.isFinite(t));

    if (turnovers.length > 0) {
      avgDailyTurnover = mean(turnovers);
      if (avgDailyTurnover !== null) {
        liquidityMetrics.avg_daily_turnover = Math.round(avgDailyTurnover);
        subMetrics.push({
          key: 'avg_turnover',
          label: 'Average Daily Turnover',
          pillar: 'liquidity',
          score: linearScore(Math.log10(Math.max(avgDailyTurnover, 1)), 4, 7.2),
          detail: `Avg turnover Rs. ${Math.round(avgDailyTurnover).toLocaleString()}`,
        });
      }
    }

    const activeVolumeBars = recent90.filter((p) => p.volume !== null);
    let tradedFrac: number | null = null;
    if (activeVolumeBars.length > 0) {
      tradedFrac = activeVolumeBars.filter((p) => (p.volume ?? 0) > 0).length / activeVolumeBars.length;
      liquidityMetrics.days_traded_pct = Number((tradedFrac * 100).toFixed(1));
      subMetrics.push({
        key: 'days_traded',
        label: '90D Trading Frequency',
        pillar: 'liquidity',
        score: linearScore(tradedFrac, 0.25, 0.98),
        detail: `Traded ${(tradedFrac * 100).toFixed(0)}% of sessions`,
      });
    }

    const window1y = closes.slice(-252);
    const vol = annualizedVolatility(window1y);
    if (vol !== null) {
      liquidityMetrics.annualized_volatility_pct = Number((vol * 100).toFixed(1));
      subMetrics.push({
        key: 'volatility',
        label: 'Annualized Volatility',
        pillar: 'liquidity',
        score: linearScore(vol, 0.75, 0.15),
        detail: `Volatility ${(vol * 100).toFixed(1)}%`,
      });
    }

    const mdd = maxDrawdown(window1y);
    if (mdd !== null) {
      liquidityMetrics.max_drawdown_1y_pct = Number((mdd * 100).toFixed(1));
      subMetrics.push({
        key: 'max_drawdown',
        label: '1Y Max Drawdown',
        pillar: 'liquidity',
        score: linearScore(mdd, 0.55, 0.08),
        detail: `1Y max drawdown ${(mdd * 100).toFixed(1)}%`,
      });
    }

    const isVeryIlliquid =
      (tradedFrac !== null && tradedFrac < 0.35) ||
      (avgDailyTurnover !== null && avgDailyTurnover < 100_000);
    if (isVeryIlliquid) {
      flags.push('Illiquid');
    }
  }

  const minMetrics = Math.max(1, input.settings.min_pillar_metrics ?? 2);
  const fullCoverage = clamp(input.settings.shrinkage_full_coverage ?? 0.8, 0.2, 1);

  const pillarDefinitions: Array<{
    key: PillarKey;
    label: string;
    role: PillarRole;
    weight: number;
    metrics: Record<string, number | string | null>;
  }> = [
    {
      key: 'valuation',
      label: 'Valuation',
      role: 'fundamental',
      weight: input.settings.pillar_weights.valuation,
      metrics: valuationMetrics,
    },
    {
      key: 'quality',
      label: 'Quality',
      role: 'fundamental',
      weight: input.settings.pillar_weights.quality,
      metrics: qualityMetrics,
    },
    {
      key: 'growth',
      label: 'Growth',
      role: 'fundamental',
      weight: input.settings.pillar_weights.growth,
      metrics: growthMetrics,
    },
    {
      key: 'momentum',
      label: 'Momentum',
      role: 'market',
      weight: input.settings.pillar_weights.momentum,
      metrics: momentumMetrics,
    },
    {
      key: 'liquidity',
      label: 'Liquidity & Risk',
      role: 'risk_modifier',
      weight: 0,
      metrics: liquidityMetrics,
    },
  ];

  const computedPillars = new Map<
    PillarKey,
    {
      score: number | null;
      raw_score: number | null;
      usable_count: number;
      total_count: number;
      coverage: number;
      coverage_weight: number;
      anchor_present: boolean;
    }
  >();

  let totalUsableMetrics = 0;
  let totalPossibleMetrics = 0;

  for (const def of pillarDefinitions) {
    const cat = PILLAR_CATALOG[def.key];
    const applicableKeys = cat.applicableKeys(financialSector);
    const items = subMetrics.filter((m) => m.pillar === def.key && applicableKeys.includes(m.key));
    const usableCount = items.length;
    const totalCount = applicableKeys.length;
    totalUsableMetrics += usableCount;
    totalPossibleMetrics += totalCount;

    const anchorPresent = cat.anchors.some((anchorKey) => items.some((m) => m.key === anchorKey));
    const coverage = totalCount > 0 ? usableCount / totalCount : 0;
    const coverageWeight = Math.min(1, coverage / fullCoverage);

    let rawScore: number | null = usableCount > 0 ? mean(items.map((m) => m.score)) : null;
    if (def.key === 'liquidity' && rawScore !== null && flags.includes('Illiquid')) {
      rawScore = Math.min(rawScore, 25);
    }

    const isPillarComputable = usableCount >= minMetrics && anchorPresent && rawScore !== null;
    const shrunkScore =
      isPillarComputable && rawScore !== null
        ? Number(clamp(50 + coverageWeight * (rawScore - 50), 0, 100).toFixed(1))
        : null;

    computedPillars.set(def.key, {
      score: shrunkScore,
      raw_score: rawScore !== null ? Number(rawScore.toFixed(1)) : null,
      usable_count: usableCount,
      total_count: totalCount,
      coverage: Number(coverage.toFixed(2)),
      coverage_weight: Number(coverageWeight.toFixed(2)),
      anchor_present: anchorPresent,
    });
  }

  const computableComposite = pillarDefinitions.filter(
    (d) =>
      COMPOSITE_PILLARS.includes(d.key) &&
      (computedPillars.get(d.key)?.score ?? null) !== null &&
      d.weight > 0
  );
  const weightSum = computableComposite.reduce((acc, d) => acc + d.weight, 0);

  const pillars = {} as Record<PillarKey, PillarScore>;
  for (const def of pillarDefinitions) {
    const cp = computedPillars.get(def.key)!;
    const isCompositePillar = COMPOSITE_PILLARS.includes(def.key);
    const effWeight =
      isCompositePillar && cp.score !== null && weightSum > 0
        ? Number(((def.weight / weightSum) * 100).toFixed(1))
        : 0;
    pillars[def.key] = {
      key: def.key,
      label: def.label,
      role: def.role,
      score: cp.score,
      raw_score: cp.raw_score,
      weight: isCompositePillar ? def.weight : 0,
      effective_weight: effWeight,
      usable_count: cp.usable_count,
      total_count: cp.total_count,
      coverage: cp.coverage,
      coverage_weight: cp.coverage_weight,
      anchor_present: cp.anchor_present,
      metrics: def.metrics,
    };
  }

  const liqMetricForPenalty =
    computedPillars.get('liquidity')?.score ?? computedPillars.get('liquidity')?.raw_score ?? null;
  let liquidityPenalty = 0;
  if (liqMetricForPenalty !== null) {
    if (liqMetricForPenalty < 70) {
      liquidityPenalty = clamp(((70 - liqMetricForPenalty) / 70) * 15, 0, 15);
    }
    if (flags.includes('Illiquid')) {
      liquidityPenalty = Math.max(liquidityPenalty, 8);
    }
    liquidityPenalty = Number(clamp(liquidityPenalty, 0, 15).toFixed(1));
  }

  const hasFundamentalAnchor =
    pillars.valuation.score !== null || pillars.quality.score !== null;
  const hasTwoScoredPillars = computableComposite.length >= 2;
  const hasPriceHistory = latestPrice !== null && sortedPrices.length > 0;
  const ratingEligible = hasFundamentalAnchor && hasTwoScoredPillars && hasPriceHistory && weightSum > 0;

  const momScore = pillars.momentum.score;
  const momentumLabel: MomentumLabel | null =
    momScore === null
      ? null
      : momScore >= 60
        ? 'Positive'
        : momScore <= 40
          ? 'Negative'
          : 'Neutral';
  const technicalOnly = !ratingEligible && momScore !== null;

  let ineligibilityReason: string | null = null;
  if (!ratingEligible) {
    const reasons: string[] = [];
    if (input.reports.length === 0) {
      reasons.push('no reports');
    } else if (!hasFundamentalAnchor && bundle.validation_notes.length > 0) {
      reasons.push(bundle.validation_notes[0]);
    } else if (!hasFundamentalAnchor) {
      reasons.push('no usable Valuation or Quality fundamentals');
    }
    if (!hasPriceHistory) {
      reasons.push('no price history');
    } else if (staleStatus.stale_price) {
      reasons.push('stale prices');
    }
    if (reasons.length === 0 && !hasTwoScoredPillars) {
      reasons.push('fewer than 2 scored pillars');
    }
    ineligibilityReason = reasons.join('; ');
  }

  let composite: number | null = null;
  let preOverrideRating: Rating = 'Insufficient data';
  let rating: Rating = 'Insufficient data';
  let overrides: string[] = [];

  if (ratingEligible) {
    let weightedSum = 0;
    for (const def of computableComposite) {
      const s = computedPillars.get(def.key)!.score ?? 0;
      weightedSum += s * (def.weight / weightSum);
    }
    composite = Number(clamp(weightedSum - liquidityPenalty, 0, 100).toFixed(1));
    preOverrideRating = scoreToFixedRating(composite);
    const applied = applyOverridesToRating(preOverrideRating, flags);
    rating = applied.rating;
    overrides = applied.overrides;
  }

  const usableSubMetrics = subMetrics.filter((m) => {
    const p = pillars[m.pillar];
    return p && p.score !== null;
  });

  const sortedByScore = [...usableSubMetrics].sort((a, b) => b.score - a.score);
  const positiveDrivers: ScoreDriver[] = sortedByScore
    .filter((m) => m.score >= 55)
    .slice(0, 3)
    .map((m) => ({
      pillar: m.pillar,
      label: m.label,
      impact: Number((m.score - 50).toFixed(1)),
      detail: m.detail,
    }));

  const negativeDrivers: ScoreDriver[] = [...usableSubMetrics]
    .sort((a, b) => a.score - b.score)
    .filter((m) => m.score < 55)
    .slice(0, 3)
    .map((m) => ({
      pillar: m.pillar,
      label: m.label,
      impact: Number((m.score - 50).toFixed(1)),
      detail: m.detail,
    }));

  const avgCoverage =
    computableComposite.length > 0
      ? computableComposite.reduce((acc, d) => acc + computedPillars.get(d.key)!.coverage, 0) /
        computableComposite.length
      : 0;
  const verifiedCount = input.reports.filter(
    (r) => r.status === 'valid' && r.needs_unit_confirmation !== 1 && r.units_source !== 'legacy_unverified'
  ).length;

  let confidence: ConfidenceLevel = 'Low';
  if (
    ratingEligible &&
    computableComposite.length >= CONFIDENCE_CONFIG.high.minPillars &&
    avgCoverage >= CONFIDENCE_CONFIG.high.minAvgCoverage &&
    verifiedCount >= CONFIDENCE_CONFIG.high.minVerifiedReports &&
    closes.length >= CONFIDENCE_CONFIG.high.minPriceBars &&
    !staleStatus.stale_price &&
    !staleStatus.stale_report &&
    !bundle.has_unconfirmed_units
  ) {
    confidence = 'High';
  } else if (
    ratingEligible &&
    computableComposite.length >= CONFIDENCE_CONFIG.medium.minPillars &&
    avgCoverage >= CONFIDENCE_CONFIG.medium.minAvgCoverage &&
    verifiedCount >= CONFIDENCE_CONFIG.medium.minVerifiedReports &&
    closes.length >= CONFIDENCE_CONFIG.medium.minPriceBars
  ) {
    confidence = 'Medium';
  }

  if (
    confidence !== 'Low' &&
    (staleStatus.stale_price || staleStatus.stale_report || bundle.has_unconfirmed_units || bundle.has_unusable_reports)
  ) {
    confidence = lowerConfidence(confidence);
  }

  const reportPeriodUsed = latest
    ? `${latest.fiscal_year} ${latest.period} (${latest.level})`
    : null;

  return {
    symbol: input.company.symbol,
    composite,
    rating,
    confidence,
    pillars,
    drivers: {
      positive: positiveDrivers,
      negative: negativeDrivers,
      metrics: {
        pe: pe !== null ? Number(pe.toFixed(2)) : null,
        pb: pb !== null ? Number(pb.toFixed(2)) : null,
        roe: roe !== null ? Number((roe * 100).toFixed(2)) : null,
        net_margin: netMargin !== null ? Number((netMargin * 100).toFixed(2)) : null,
        debt_equity: debtEquity !== null ? Number(debtEquity.toFixed(2)) : null,
        dividend_yield: dividendYield !== null ? Number((dividendYield * 100).toFixed(2)) : null,
        graham_number: graham !== null ? Number(graham.toFixed(2)) : null,
        piotroski_f: piotroski,
        altman_z2: altman !== null ? Number(altman.toFixed(2)) : null,
        rsi_14: rsi14Val !== null ? Number(rsi14Val.toFixed(1)) : null,
        sma_50: sma50Val !== null ? Number(sma50Val.toFixed(2)) : null,
        sma_200: sma200Val !== null ? Number(sma200Val.toFixed(2)) : null,
        avg_daily_turnover: avgDailyTurnover !== null ? Math.round(avgDailyTurnover) : null,
      },
      overrides,
      data_as_of: latestPriceDate || nowIso,
      benchmark_basis: benchmarkBasis,
      calibration_basis: 'fixed',
      pre_override_rating: preOverrideRating,
      rating_eligible: ratingEligible,
      ineligibility_reason: ineligibilityReason,
      technical_only: technicalOnly,
      momentum_label: momentumLabel,
      liquidity_penalty: liquidityPenalty,
      completeness: {
        non_null_pillars: computableComposite.length,
        total_pillars: COMPOSITE_PILLARS.length,
        usable_metrics: totalUsableMetrics,
        total_metrics: totalPossibleMetrics,
        avg_coverage: Number(avgCoverage.toFixed(2)),
      },
    },
    flags,
    report_period_used: reportPeriodUsed,
    computed_at: nowIso,
  };
}
