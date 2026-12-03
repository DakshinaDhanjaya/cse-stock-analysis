import { listAnnouncementsBySymbol } from '../db/announcements.js';
import { getCalibration } from '../db/calibration.js';
import { getCompanyBySymbol, listCompanies } from '../db/companies.js';
import { getPricesBySymbol } from '../db/prices.js';
import { listReportsBySymbol } from '../db/reports.js';
import { getScoreBySymbol } from '../db/scores.js';
import { getSectorBenchmark } from '../db/sectorBenchmarks.js';
import { getSettings } from '../db/settings.js';
import type { PillarKey, PriceBar, ReportRecord, ScoreRecord } from '../types.js';
import { calibrateUniverseRatings } from './calibration.js';
import {
  altmanZDoublePrime,
  annualizedVolatility,
  cagr,
  grahamNumber,
  macd,
  maxDrawdown,
  mean,
  piotroskiFScoreDetails,
  rsi,
  sma,
} from './math.js';
import { computeStockScore } from './scoring.js';
import { canonicalizeSymbol } from './symbols.js';
import {
  deriveReportLiabilities,
  deriveReportShares,
  isFinancialSector,
  selectScoringReports,
} from './validators.js';

export interface PiotroskiItemDiagnostic {
  item: number;
  name: string;
  pass: boolean | null;
  reason: string;
}

export interface AltmanDiagnostic {
  z_score: number | null;
  x1_working_capital_ta: number | null;
  x2_retained_earnings_ta: number | null;
  x3_ebit_ta: number | null;
  x4_equity_liab: number | null;
  reason: string | null;
}

export interface MetricNullReason {
  metric: string;
  pillar: PillarKey;
  present: boolean;
  value: number | string | null;
  reason: string | null;
}

export interface SymbolDebugReport {
  symbol: string;
  company: {
    symbol: string;
    name: string;
    sector: string;
    financial_sector: boolean;
  };
  raw_inputs: {
    reports_total: number;
    reports_usable: number;
    level_used: string | null;
    is_ttm: boolean;
    validation_notes: string[];
    latest_report: ReportRecord | null;
    prior_annual_report: ReportRecord | null;
    prices_count: number;
    first_price_date: string | null;
    last_price_date: string | null;
    latest_close: number | null;
    aspi_prices_count: number;
    announcements_count: number;
    sector_benchmark: unknown;
    market_benchmark: unknown;
    benchmark_basis: string;
    calibration_basis: string;
    settings: unknown;
  };
  intermediate: {
    pe: number | null;
    pb: number | null;
    bvps: number | null;
    eps: number | null;
    shares_used: number | null;
    graham_number: number | null;
    graham_margin_of_safety_pct: number | null;
    earnings_yield_spread_pct: number | null;
    dividend_yield_pct: number | null;
    roe_pct: number | null;
    net_margin_pct: number | null;
    debt_equity: number | null;
    interest_coverage: number | null;
    cfo_to_net_profit: number | null;
    piotroski_total: number | null;
    piotroski_computable: number;
    piotroski_items: PiotroskiItemDiagnostic[];
    altman: AltmanDiagnostic;
    sma50: number | null;
    sma200: number | null;
    rsi14: number | null;
    macd: { macdLine: number; signalLine: number; histogram: number } | null;
    range_52w_pct: number | null;
    volume_trend_ratio: number | null;
    rel_strength_aspi_pct: number | null;
    avg_daily_turnover: number | null;
    days_traded_pct: number | null;
    annualized_volatility_pct: number | null;
    max_drawdown_1y_pct: number | null;
  };
  metric_diagnostics: MetricNullReason[];
  pillar_scores: ScoreRecord['pillars'];
  pillar_roles: Record<PillarKey, string>;
  weights_applied: Record<PillarKey, number>;
  liquidity_penalty: number;
  rating_eligible: boolean;
  ineligibility_reason: string | null;
  technical_only: boolean;
  momentum_label: string | null;
  composite: number | null;
  pre_override_rating: string;
  post_override_rating: string;
  overrides_fired: string[];
  flags: string[];
  confidence: string;
}

function buildPiotroskiDiagnostics(
  curr: ReportRecord | null,
  prev: ReportRecord | null
): PiotroskiItemDiagnostic[] {
  if (!curr || !prev) {
    return Array.from({ length: 9 }, (_, i) => ({
      item: i + 1,
      name: `Piotroski #${i + 1}`,
      pass: null,
      reason: curr ? 'no prior-year consecutive annual report' : 'no usable annual report',
    }));
  }

  const currTa = curr.total_assets;
  const prevTa = prev.total_assets;
  const roaCurr =
    curr.net_profit !== null && currTa && currTa > 0 ? curr.net_profit / currTa : null;
  const roaPrev =
    prev.net_profit !== null && prevTa && prevTa > 0 ? prev.net_profit / prevTa : null;
  const ltdCurr = curr.long_term_debt ?? curr.non_current_liabilities;
  const ltdPrev = prev.long_term_debt ?? prev.non_current_liabilities;
  const sharesCurr = deriveReportShares(curr);
  const sharesPrev = deriveReportShares(prev);

  return [
    {
      item: 1,
      name: 'ROA > 0',
      pass: roaCurr !== null ? roaCurr > 0 : null,
      reason: roaCurr === null ? 'missing net_profit or total_assets' : `ROA=${(roaCurr * 100).toFixed(2)}%`,
    },
    {
      item: 2,
      name: 'CFO > 0',
      pass: curr.operating_cash_flow !== null ? curr.operating_cash_flow > 0 : null,
      reason:
        curr.operating_cash_flow === null
          ? 'missing operating_cash_flow'
          : `CFO=${curr.operating_cash_flow}`,
    },
    {
      item: 3,
      name: 'Delta ROA > 0',
      pass: roaCurr !== null && roaPrev !== null ? roaCurr > roaPrev : null,
      reason:
        roaCurr === null || roaPrev === null
          ? 'missing ROA in current or prior year'
          : `${(roaCurr * 100).toFixed(2)}% vs ${(roaPrev * 100).toFixed(2)}%`,
    },
    {
      item: 4,
      name: 'CFO > Net Profit',
      pass:
        curr.operating_cash_flow !== null && curr.net_profit !== null
          ? curr.operating_cash_flow > curr.net_profit
          : null,
      reason:
        curr.operating_cash_flow === null || curr.net_profit === null
          ? 'missing operating_cash_flow or net_profit'
          : `${curr.operating_cash_flow} vs ${curr.net_profit}`,
    },
    {
      item: 5,
      name: 'Delta Leverage <= 0',
      pass:
        ltdCurr !== null && ltdPrev !== null && currTa && prevTa && currTa > 0 && prevTa > 0
          ? ltdCurr / currTa <= ltdPrev / prevTa
          : null,
      reason:
        ltdCurr === null || ltdPrev === null
          ? 'missing long_term_debt or non_current_liabilities'
          : `${(ltdCurr / (currTa || 1)).toFixed(3)} vs ${(ltdPrev / (prevTa || 1)).toFixed(3)}`,
    },
    {
      item: 6,
      name: 'Delta Current Ratio > 0',
      pass:
        curr.current_assets !== null &&
        curr.current_liabilities &&
        curr.current_liabilities > 0 &&
        prev.current_assets !== null &&
        prev.current_liabilities &&
        prev.current_liabilities > 0
          ? curr.current_assets / curr.current_liabilities >
            prev.current_assets / prev.current_liabilities
          : null,
      reason:
        curr.current_assets === null ||
        !curr.current_liabilities ||
        prev.current_assets === null ||
        !prev.current_liabilities
          ? 'missing current_assets or current_liabilities'
          : `${(curr.current_assets / curr.current_liabilities).toFixed(2)}x vs ${(prev.current_assets / prev.current_liabilities).toFixed(2)}x`,
    },
    {
      item: 7,
      name: 'No Share Dilution',
      pass: sharesCurr !== null && sharesPrev !== null ? sharesCurr <= sharesPrev : null,
      reason:
        sharesCurr === null || sharesPrev === null
          ? 'missing shares_outstanding'
          : `${Math.round(sharesCurr)} vs ${Math.round(sharesPrev)}`,
    },
    {
      item: 8,
      name: 'Delta Gross Margin > 0',
      pass:
        curr.gross_profit !== null &&
        curr.revenue &&
        curr.revenue > 0 &&
        prev.gross_profit !== null &&
        prev.revenue &&
        prev.revenue > 0
          ? curr.gross_profit / curr.revenue > prev.gross_profit / prev.revenue
          : null,
      reason:
        curr.gross_profit === null || !curr.revenue || prev.gross_profit === null || !prev.revenue
          ? 'missing gross_profit or revenue'
          : `${((curr.gross_profit / curr.revenue) * 100).toFixed(1)}% vs ${((prev.gross_profit / prev.revenue) * 100).toFixed(1)}%`,
    },
    {
      item: 9,
      name: 'Delta Asset Turnover > 0',
      pass:
        curr.revenue !== null && prev.revenue !== null && currTa && prevTa && currTa > 0 && prevTa > 0
          ? curr.revenue / currTa > prev.revenue / prevTa
          : null,
      reason:
        curr.revenue === null || prev.revenue === null
          ? 'missing revenue'
          : `${(curr.revenue / (currTa || 1)).toFixed(2)}x vs ${(prev.revenue / (prevTa || 1)).toFixed(2)}x`,
    },
  ];
}

export async function buildSymbolDebugReport(
  symbol: string,
  precomputedScore?: ScoreRecord | null
): Promise<SymbolDebugReport> {
  const cleanSymbol = canonicalizeSymbol(symbol);
  const company = (await getCompanyBySymbol(cleanSymbol)) ?? {
    symbol: cleanSymbol,
    name: cleanSymbol,
    sector: 'Unknown',
  };

  const [reports, prices, aspiPrices, benchmark, marketBenchmark, announcements, settings, persistedScore] =
    await Promise.all([
      listReportsBySymbol(cleanSymbol),
      getPricesBySymbol(cleanSymbol),
      getPricesBySymbol('ASPI'),
      getSectorBenchmark(company.sector),
      getSectorBenchmark('__MARKET__'),
      listAnnouncementsBySymbol(cleanSymbol),
      getSettings(),
      precomputedScore ? Promise.resolve(precomputedScore) : getScoreBySymbol(cleanSymbol),
    ]);

  const freshScore = computeStockScore({
    company,
    reports,
    prices,
    aspiPrices,
    benchmark,
    marketBenchmark,
    announcements,
    settings,
  });

  const score = persistedScore ?? freshScore;

  const sortedPrices: PriceBar[] = [...prices].sort((a, b) => a.date.localeCompare(b.date));
  const closes = sortedPrices.map((p) => p.close).filter((c) => Number.isFinite(c) && c > 0);
  const latestClose = closes.length > 0 ? closes[closes.length - 1] : null;

  const bundle = selectScoringReports(reports);
  const latest = bundle.latest_annual_or_ttm;
  const annuals = bundle.annual_history;
  const priorAnnual = bundle.prior_annual;

  const sharesUsed = latest ? deriveReportShares(latest) : null;
  const bvps =
    latest && latest.total_equity !== null && sharesUsed && sharesUsed > 0
      ? latest.total_equity / sharesUsed
      : null;

  const eps = latest?.eps ?? null;
  const rawPe = latestClose && eps && eps > 0 ? latestClose / eps : null;
  const rawPb = latestClose && bvps && bvps > 0 ? latestClose / bvps : null;
  const graham = eps && eps > 0 && bvps && bvps > 0 ? grahamNumber(eps, bvps) : null;
  const grahamMos =
    graham && latestClose && graham > 0 ? ((graham - latestClose) / graham) * 100 : null;

  const liab = latest ? deriveReportLiabilities(latest) : null;
  const ebit = latest
    ? latest.ebit ??
      latest.results_from_operating_activities ??
      (latest.profit_before_tax !== null && latest.interest_expense !== null
        ? latest.profit_before_tax + Math.abs(latest.interest_expense)
        : latest.profit_before_tax)
    : null;

  const altmanVal =
    latest &&
    latest.current_assets !== null &&
    latest.current_liabilities !== null &&
    latest.retained_earnings !== null &&
    ebit !== null &&
    latest.total_assets !== null &&
    latest.total_equity !== null &&
    liab !== null
      ? altmanZDoublePrime({
          currentAssets: latest.current_assets,
          currentLiabilities: latest.current_liabilities,
          retainedEarnings: latest.retained_earnings,
          ebit,
          totalAssets: latest.total_assets,
          totalEquity: latest.total_equity,
          totalLiabilities: liab,
        })
      : null;

  const altmanDiag: AltmanDiagnostic = {
    z_score: altmanVal !== null ? Number(altmanVal.toFixed(3)) : null,
    x1_working_capital_ta:
      latest &&
      latest.current_assets !== null &&
      latest.current_liabilities !== null &&
      latest.total_assets &&
      latest.total_assets > 0
        ? Number(((latest.current_assets - latest.current_liabilities) / latest.total_assets).toFixed(4))
        : null,
    x2_retained_earnings_ta:
      latest && latest.retained_earnings !== null && latest.total_assets && latest.total_assets > 0
        ? Number((latest.retained_earnings / latest.total_assets).toFixed(4))
        : null,
    x3_ebit_ta:
      latest && ebit !== null && latest.total_assets && latest.total_assets > 0
        ? Number((ebit / latest.total_assets).toFixed(4))
        : null,
    x4_equity_liab:
      latest && latest.total_equity !== null && liab && liab > 0
        ? Number((latest.total_equity / liab).toFixed(4))
        : null,
    reason:
      altmanVal !== null
        ? null
        : !latest
          ? 'no usable financial report'
          : isFinancialSector(company.sector)
            ? 'not applicable for financial sector'
            : 'missing current_assets, current_liabilities, retained_earnings, ebit, or liabilities',
  };

  const consecutiveCurr =
    annuals.length >= 2 && annuals[0].fiscal_year === annuals[1].fiscal_year + 1 ? annuals[0] : null;
  const consecutivePrev =
    annuals.length >= 2 && annuals[0].fiscal_year === annuals[1].fiscal_year + 1 ? annuals[1] : null;
  const piotroskiItems = buildPiotroskiDiagnostics(consecutiveCurr, consecutivePrev);
  const piotroskiRes =
    consecutiveCurr && consecutivePrev
      ? piotroskiFScoreDetails(
          {
            netProfit: consecutiveCurr.net_profit,
            totalAssets: consecutiveCurr.total_assets,
            operatingCashFlow: consecutiveCurr.operating_cash_flow,
            longTermDebt: consecutiveCurr.long_term_debt ?? consecutiveCurr.non_current_liabilities,
            currentAssets: consecutiveCurr.current_assets,
            currentLiabilities: consecutiveCurr.current_liabilities,
            sharesOutstanding: deriveReportShares(consecutiveCurr),
            grossProfit: consecutiveCurr.gross_profit,
            revenue: consecutiveCurr.revenue,
          },
          {
            netProfit: consecutivePrev.net_profit,
            totalAssets: consecutivePrev.total_assets,
            operatingCashFlow: consecutivePrev.operating_cash_flow,
            longTermDebt: consecutivePrev.long_term_debt ?? consecutivePrev.non_current_liabilities,
            currentAssets: consecutivePrev.current_assets,
            currentLiabilities: consecutivePrev.current_liabilities,
            sharesOutstanding: deriveReportShares(consecutivePrev),
            grossProfit: consecutivePrev.gross_profit,
            revenue: consecutivePrev.revenue,
          }
        )
      : { score: null, passed: 0, computable: 0 };

  const sma50Val = sma(closes, 50);
  const sma200Val = sma(closes, 200);
  const rsi14Val = rsi(closes, 14);
  const macdVal = macd(closes);
  const w52 = closes.slice(-252);
  const range52w =
    w52.length >= 20 && latestClose && Math.max(...w52) > Math.min(...w52)
      ? ((latestClose - Math.min(...w52)) / (Math.max(...w52) - Math.min(...w52))) * 100
      : null;
  const vols = sortedPrices.map((p) => p.volume ?? 0);
  const avg20 = vols.length >= 60 ? mean(vols.slice(-20)) : null;
  const avg60 = vols.length >= 60 ? mean(vols.slice(-60)) : null;
  const volTrend = avg20 !== null && avg60 !== null && avg60 > 0 ? avg20 / avg60 : null;
  const aspiCloses = [...aspiPrices]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => p.close)
    .filter((c) => c > 0);
  const relStr =
    aspiCloses.length >= 60 && closes.length >= 60
      ? (closes[closes.length - 1] / closes[closes.length - 60] -
          aspiCloses[aspiCloses.length - 1] / aspiCloses[aspiCloses.length - 60]) *
        100
      : null;

  const recent90 = sortedPrices.slice(-90);
  const turnovers = recent90
    .map((p) => p.turnover ?? (p.volume !== null ? p.volume * p.close : null))
    .filter((t): t is number => t !== null && Number.isFinite(t));
  const avgTurnover = turnovers.length > 0 ? mean(turnovers) : null;
  const activeVolBars = recent90.filter((p) => p.volume !== null);
  const daysTradedPct =
    activeVolBars.length > 0
      ? (activeVolBars.filter((p) => (p.volume ?? 0) > 0).length / activeVolBars.length) * 100
      : null;
  const annVol = annualizedVolatility(w52);
  const mdd = maxDrawdown(w52);

  const metricDiagnostics: MetricNullReason[] = [
    {
      metric: 'pe',
      pillar: 'valuation',
      present: score.drivers.metrics.pe !== null,
      value: score.drivers.metrics.pe,
      reason:
        score.drivers.metrics.pe !== null
          ? null
          : rawPe !== null
            ? `outlier P/E (${rawPe.toFixed(1)}x) excluded`
            : !latest
              ? bundle.validation_notes[0] || 'no usable financial report'
              : !latestClose
                ? 'no price data'
                : 'missing or non-positive EPS',
    },
    {
      metric: 'pb',
      pillar: 'valuation',
      present: score.drivers.metrics.pb !== null,
      value: score.drivers.metrics.pb,
      reason:
        score.drivers.metrics.pb !== null
          ? null
          : rawPb !== null
            ? `outlier P/B (${rawPb.toFixed(1)}x) excluded`
            : !latest
              ? 'no usable financial report'
              : !sharesUsed
                ? 'missing shares_outstanding'
                : 'missing or non-positive total_equity',
    },
    {
      metric: 'graham_number',
      pillar: 'valuation',
      present: graham !== null,
      value: graham !== null ? Number(graham.toFixed(2)) : null,
      reason: graham !== null ? null : 'requires positive EPS and BVPS',
    },
    {
      metric: 'dividend_yield',
      pillar: 'valuation',
      present: score.drivers.metrics.dividend_yield !== null,
      value: score.drivers.metrics.dividend_yield,
      reason: score.drivers.metrics.dividend_yield !== null ? null : 'missing dividends_per_share',
    },
    {
      metric: 'roe',
      pillar: 'quality',
      present: score.drivers.metrics.roe !== null,
      value: score.drivers.metrics.roe,
      reason:
        score.drivers.metrics.roe !== null
          ? null
          : !latest
            ? 'no usable financial report'
            : 'missing net_profit, non-positive total_equity, or outlier |ROE| > 150%',
    },
    {
      metric: 'piotroski_f',
      pillar: 'quality',
      present: piotroskiRes.score !== null,
      value: piotroskiRes.score,
      reason:
        piotroskiRes.score !== null
          ? null
          : isFinancialSector(company.sector)
            ? 'not applicable for financial sector'
            : !consecutiveCurr
              ? 'no consecutive annual reports'
              : `only ${piotroskiRes.computable} of 9 criteria computable (need 6)`,
    },
    {
      metric: 'altman_z2',
      pillar: 'quality',
      present: altmanVal !== null,
      value: altmanVal !== null ? Number(altmanVal.toFixed(2)) : null,
      reason: altmanDiag.reason,
    },
    {
      metric: 'revenue_yoy',
      pillar: 'growth',
      present: Boolean(score.pillars.growth.metrics.revenue_yoy_pct !== undefined),
      value: score.pillars.growth.metrics.revenue_yoy_pct ?? null,
      reason:
        score.pillars.growth.metrics.revenue_yoy_pct !== undefined
          ? null
          : annuals.length < 2
            ? 'no prior-year annual report'
            : 'non-consecutive annual reports or missing revenue',
    },
    {
      metric: 'cagr_3y',
      pillar: 'growth',
      present: Boolean(score.pillars.growth.metrics.revenue_cagr_3y_pct !== undefined),
      value: score.pillars.growth.metrics.revenue_cagr_3y_pct ?? null,
      reason:
        score.pillars.growth.metrics.revenue_cagr_3y_pct !== undefined
          ? null
          : annuals.length < 4
            ? 'fewer than 4 annual reports'
            : 'non-positive revenue',
    },
    {
      metric: 'sma50',
      pillar: 'momentum',
      present: sma50Val !== null,
      value: sma50Val !== null ? Number(sma50Val.toFixed(2)) : null,
      reason: sma50Val !== null ? null : `only ${closes.length} price bars (need 50)`,
    },
    {
      metric: 'sma200',
      pillar: 'momentum',
      present: sma200Val !== null,
      value: sma200Val !== null ? Number(sma200Val.toFixed(2)) : null,
      reason: sma200Val !== null ? null : `only ${closes.length} price bars (need 200)`,
    },
    {
      metric: 'rsi14',
      pillar: 'momentum',
      present: rsi14Val !== null,
      value: rsi14Val !== null ? Number(rsi14Val.toFixed(1)) : null,
      reason: rsi14Val !== null ? null : `only ${closes.length} price bars (need 15)`,
    },
    {
      metric: 'macd',
      pillar: 'momentum',
      present: macdVal !== null,
      value: macdVal !== null ? Number(macdVal.histogram.toFixed(3)) : null,
      reason: macdVal !== null ? null : `only ${closes.length} price bars (need 35)`,
    },
    {
      metric: 'avg_daily_turnover',
      pillar: 'liquidity',
      present: sortedPrices.length >= 15 && avgTurnover !== null,
      value: sortedPrices.length >= 15 && avgTurnover !== null ? Math.round(avgTurnover) : null,
      reason:
        sortedPrices.length < 15
          ? `only ${sortedPrices.length} price bars (need 15)`
          : avgTurnover !== null
            ? null
            : 'no volume or turnover history in last 90 bars',
    },
  ];

  return {
    symbol: cleanSymbol,
    company: {
      symbol: company.symbol,
      name: company.name,
      sector: company.sector,
      financial_sector: isFinancialSector(company.sector),
    },
    raw_inputs: {
      reports_total: reports.length,
      reports_usable: bundle.annual_history.length + bundle.quarterly_history.length,
      level_used: bundle.level_used,
      is_ttm: bundle.is_ttm,
      validation_notes: bundle.validation_notes,
      latest_report: latest,
      prior_annual_report: priorAnnual,
      prices_count: sortedPrices.length,
      first_price_date: sortedPrices[0]?.date ?? null,
      last_price_date: sortedPrices[sortedPrices.length - 1]?.date ?? null,
      latest_close: latestClose,
      aspi_prices_count: aspiPrices.length,
      announcements_count: announcements.length,
      sector_benchmark: benchmark,
      market_benchmark: marketBenchmark,
      benchmark_basis: score.drivers.benchmark_basis ?? 'absolute',
      calibration_basis: score.drivers.calibration_basis ?? 'fixed',
      settings,
    },
    intermediate: {
      pe: score.drivers.metrics.pe,
      pb: score.drivers.metrics.pb,
      bvps: bvps !== null ? Number(bvps.toFixed(2)) : null,
      eps,
      shares_used: sharesUsed !== null ? Math.round(sharesUsed) : null,
      graham_number: graham !== null ? Number(graham.toFixed(2)) : null,
      graham_margin_of_safety_pct: grahamMos !== null ? Number(grahamMos.toFixed(1)) : null,
      earnings_yield_spread_pct:
        score.drivers.metrics.pe && score.drivers.metrics.pe > 0
          ? Number(((1 / score.drivers.metrics.pe - settings.risk_free_rate) * 100).toFixed(2))
          : null,
      dividend_yield_pct: score.drivers.metrics.dividend_yield,
      roe_pct: score.drivers.metrics.roe,
      net_margin_pct: score.drivers.metrics.net_margin,
      debt_equity: score.drivers.metrics.debt_equity,
      interest_coverage:
        latest && ebit !== null && latest.interest_expense && Math.abs(latest.interest_expense) > 0
          ? Number((ebit / Math.abs(latest.interest_expense)).toFixed(2))
          : null,
      cfo_to_net_profit:
        latest && latest.operating_cash_flow !== null && latest.net_profit && latest.net_profit > 0
          ? Number((latest.operating_cash_flow / latest.net_profit).toFixed(2))
          : null,
      piotroski_total: piotroskiRes.score,
      piotroski_computable: piotroskiRes.computable,
      piotroski_items: piotroskiItems,
      altman: altmanDiag,
      sma50: sma50Val !== null ? Number(sma50Val.toFixed(2)) : null,
      sma200: sma200Val !== null ? Number(sma200Val.toFixed(2)) : null,
      rsi14: rsi14Val !== null ? Number(rsi14Val.toFixed(1)) : null,
      macd: macdVal,
      range_52w_pct: range52w !== null ? Number(range52w.toFixed(1)) : null,
      volume_trend_ratio: volTrend !== null ? Number(volTrend.toFixed(2)) : null,
      rel_strength_aspi_pct: relStr !== null ? Number(relStr.toFixed(1)) : null,
      avg_daily_turnover: avgTurnover !== null ? Math.round(avgTurnover) : null,
      days_traded_pct: daysTradedPct !== null ? Number(daysTradedPct.toFixed(1)) : null,
      annualized_volatility_pct: annVol !== null ? Number((annVol * 100).toFixed(1)) : null,
      max_drawdown_1y_pct: mdd !== null ? Number((mdd * 100).toFixed(1)) : null,
    },
    metric_diagnostics: metricDiagnostics,
    pillar_scores: score.pillars,
    pillar_roles: {
      valuation: 'fundamental',
      quality: 'fundamental',
      growth: 'fundamental',
      momentum: 'market',
      liquidity: 'risk_modifier',
    },
    weights_applied: {
      valuation: score.pillars.valuation.effective_weight,
      quality: score.pillars.quality.effective_weight,
      growth: score.pillars.growth.effective_weight,
      momentum: score.pillars.momentum.effective_weight,
      liquidity: 0,
    },
    liquidity_penalty: score.drivers.liquidity_penalty ?? 0,
    rating_eligible: score.drivers.rating_eligible ?? score.rating !== 'Insufficient data',
    ineligibility_reason: score.drivers.ineligibility_reason ?? null,
    technical_only: score.drivers.technical_only ?? false,
    momentum_label: score.drivers.momentum_label ?? null,
    composite: score.composite,
    pre_override_rating: score.drivers.pre_override_rating ?? score.rating,
    post_override_rating: score.rating,
    overrides_fired: score.drivers.overrides,
    flags: score.flags,
    confidence: score.confidence,
  };
}

export async function runUniverseAudit() {
  const [companies, settings, aspiPrices, marketBenchmark] = await Promise.all([
    listCompanies(),
    getSettings(),
    getPricesBySymbol('ASPI'),
    getSectorBenchmark('__MARKET__'),
  ]);

  const rawScores: ScoreRecord[] = [];
  for (const c of companies) {
    const [reports, prices, benchmark, announcements] = await Promise.all([
      listReportsBySymbol(c.symbol),
      getPricesBySymbol(c.symbol),
      getSectorBenchmark(c.sector),
      listAnnouncementsBySymbol(c.symbol),
    ]);
    rawScores.push(
      computeStockScore({
        company: c,
        reports,
        prices,
        aspiPrices,
        benchmark,
        marketBenchmark,
        announcements,
        settings,
      })
    );
  }

  const { scores: calibratedScores, calibration } = calibrateUniverseRatings(rawScores);
  const calibratedMap = new Map(calibratedScores.map((s) => [s.symbol, s]));
  const storedCalibration = (await getCalibration()) ?? calibration;

  const ratingDist: Record<string, number> = {
    'Strong Buy': 0,
    Buy: 0,
    Hold: 0,
    Sell: 0,
    'Strong Sell': 0,
    'Insufficient data': 0,
  };

  const pillarKeys: PillarKey[] = ['valuation', 'quality', 'growth', 'momentum', 'liquidity'];
  const pillarValues: Record<PillarKey, number[]> = {
    valuation: [],
    quality: [],
    growth: [],
    momentum: [],
    liquidity: [],
  };
  const pillarCoverages: Record<PillarKey, number[]> = {
    valuation: [],
    quality: [],
    growth: [],
    momentum: [],
    liquidity: [],
  };
  const pillarSkipped: Record<PillarKey, number> = {
    valuation: 0,
    quality: 0,
    growth: 0,
    momentum: 0,
    liquidity: 0,
  };

  const metricNullCounts = new Map<string, number>();
  let eligibleCount = 0;
  let technicalOnlyCount = 0;
  let ineligibleNoReports = 0;
  const liquidityPenalties: number[] = [];
  const suspicious: Array<{
    symbol: string;
    sector: string;
    reasons: string[];
    composite: number | null;
    rating: string;
    pe: number | null;
    pb: number | null;
    roe: number | null;
  }> = [];

  for (const c of companies) {
    const dbg = await buildSymbolDebugReport(c.symbol, calibratedMap.get(c.symbol) ?? null);
    ratingDist[dbg.post_override_rating] = (ratingDist[dbg.post_override_rating] ?? 0) + 1;
    if (dbg.rating_eligible) eligibleCount += 1;
    if (dbg.technical_only) technicalOnlyCount += 1;
    if (!dbg.rating_eligible && dbg.raw_inputs.reports_total === 0) ineligibleNoReports += 1;
    liquidityPenalties.push(dbg.liquidity_penalty);

    for (const k of pillarKeys) {
      const p = dbg.pillar_scores[k];
      pillarCoverages[k].push(p.coverage ?? 0);
      if (p.score === null) {
        pillarSkipped[k] += 1;
      } else {
        pillarValues[k].push(p.score);
      }
    }

    for (const m of dbg.metric_diagnostics) {
      if (!m.present) {
        metricNullCounts.set(m.metric, (metricNullCounts.get(m.metric) ?? 0) + 1);
      }
    }

    const reasons: string[] = [];
    if (dbg.composite === 0 || dbg.composite === 100) {
      reasons.push(`composite=${dbg.composite}`);
    }
    const compositePillarKeys: PillarKey[] = ['valuation', 'quality', 'growth', 'momentum'];
    const nonNullPillarScores = compositePillarKeys
      .map((k) => dbg.pillar_scores[k].score)
      .filter((v): v is number => v !== null);
    if (nonNullPillarScores.length >= 2 && new Set(nonNullPillarScores).size === 1) {
      reasons.push(`all_pillars_equal=${nonNullPillarScores[0]}`);
    }
    if (dbg.intermediate.pe !== null && (dbg.intermediate.pe > 200 || dbg.intermediate.pe < 0)) {
      reasons.push(`extreme_pe=${dbg.intermediate.pe}`);
    }
    if (dbg.intermediate.pb !== null && (dbg.intermediate.pb > 30 || dbg.intermediate.pb < 0)) {
      reasons.push(`extreme_pb=${dbg.intermediate.pb}`);
    }
    if (dbg.intermediate.roe_pct !== null && Math.abs(dbg.intermediate.roe_pct) > 150) {
      reasons.push(`extreme_roe=${dbg.intermediate.roe_pct}%`);
    }

    if (reasons.length > 0) {
      suspicious.push({
        symbol: c.symbol,
        sector: c.sector,
        reasons,
        composite: dbg.composite,
        rating: dbg.post_override_rating,
        pe: dbg.intermediate.pe,
        pb: dbg.intermediate.pb,
        roe: dbg.intermediate.roe_pct,
      });
    }
  }

  const calcStats = (vals: number[], covs: number[]) => {
    const avgCov = covs.length > 0 ? Number(((covs.reduce((a, b) => a + b, 0) / covs.length) * 100).toFixed(1)) : 0;
    if (vals.length === 0) return { min: null, median: null, max: null, count: 0, avg_coverage_pct: avgCov };
    const sorted = [...vals].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const med = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    return {
      min: sorted[0],
      median: Number(med.toFixed(1)),
      max: sorted[sorted.length - 1],
      count: sorted.length,
      avg_coverage_pct: avgCov,
    };
  };

  const total = companies.length;
  const nullRates: Record<string, { null_count: number; null_pct: number }> = {};
  for (const [metric, count] of metricNullCounts.entries()) {
    nullRates[metric] = {
      null_count: count,
      null_pct: total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0,
    };
  }

  return {
    total_companies: total,
    rating_eligible_count: eligibleCount,
    technical_only_count: technicalOnlyCount,
    insufficient_data_count: ratingDist['Insufficient data'] ?? 0,
    no_reports_count: ineligibleNoReports,
    calibration: storedCalibration,
    rating_distribution: ratingDist,
    pillar_roles: {
      valuation: 'fundamental',
      quality: 'fundamental',
      growth: 'fundamental',
      momentum: 'market',
      liquidity: 'risk_modifier (0 to -15 pt penalty)',
    },
    pillar_stats: {
      valuation: calcStats(pillarValues.valuation, pillarCoverages.valuation),
      quality: calcStats(pillarValues.quality, pillarCoverages.quality),
      growth: calcStats(pillarValues.growth, pillarCoverages.growth),
      momentum: calcStats(pillarValues.momentum, pillarCoverages.momentum),
      liquidity: calcStats(pillarValues.liquidity, pillarCoverages.liquidity),
    },
    liquidity_penalty_stats: calcStats(liquidityPenalties, []),
    pillar_skipped_counts: pillarSkipped,
    metric_null_rates: nullRates,
    suspicious_top_20: suspicious.slice(0, 20),
  };
}
