import type { PriceBar, ReportRecord } from '../types.js';

export interface ReportValidationResult {
  usable: boolean;
  reasons: string[];
}

export interface SelectedReportBundle {
  level_used: string | null;
  latest_annual_or_ttm: ReportRecord | null;
  prior_annual: ReportRecord | null;
  annual_history: ReportRecord[];
  quarterly_history: ReportRecord[];
  is_ttm: boolean;
  has_unconfirmed_units: boolean;
  has_unusable_reports: boolean;
  validation_notes: string[];
}

export interface StaleStatus {
  stale_price: boolean;
  stale_report: boolean;
  price_age_days: number | null;
  report_age_months: number | null;
}

export function isFinancialSector(sector: string): boolean {
  return /bank|diversified financial|finance|insurance/i.test(sector || '');
}

export function deriveReportLiabilities(r: ReportRecord): number | null {
  if (r.total_liabilities !== null) return r.total_liabilities;
  if (r.current_liabilities !== null || r.non_current_liabilities !== null) {
    return (r.current_liabilities ?? 0) + (r.non_current_liabilities ?? 0);
  }
  if (r.total_assets !== null && r.total_equity !== null) {
    return r.total_assets - r.total_equity;
  }
  return null;
}

export function deriveReportShares(r: ReportRecord): number | null {
  if (r.shares_outstanding !== null && r.shares_outstanding > 0) return r.shares_outstanding;
  if (r.net_profit !== null && r.eps !== null && r.eps > 0) {
    return r.net_profit / r.eps;
  }
  return null;
}

export function validateReportForScoring(r: ReportRecord): ReportValidationResult {
  const reasons: string[] = [];

  if (r.needs_unit_confirmation === 1 || r.units_source === 'legacy_unverified') {
    reasons.push('Unit unconfirmed');
  }

  if (r.status !== 'valid') {
    reasons.push(`Report status is ${r.status}`);
  }

  if (r.total_assets !== null && r.total_assets <= 0) {
    reasons.push('Total assets must be positive');
  }

  if (r.revenue !== null && r.revenue < 0) {
    reasons.push('Negative revenue');
  }

  const liab = deriveReportLiabilities(r);
  if (
    r.total_assets !== null &&
    r.total_assets > 0 &&
    r.total_equity !== null &&
    liab !== null
  ) {
    const diffRatio = Math.abs(r.total_assets - (r.total_equity + liab)) / r.total_assets;
    if (diffRatio > 0.05) {
      reasons.push(`Balance sheet mismatch (${(diffRatio * 100).toFixed(1)}%)`);
    }
  }

  if (
    r.shares_outstanding !== null &&
    r.shares_outstanding > 0 &&
    r.net_profit !== null &&
    r.net_profit !== 0 &&
    r.eps !== null &&
    r.eps !== 0
  ) {
    const expectedEps = r.net_profit / r.shares_outstanding;
    const epsDiff = Math.abs(expectedEps - r.eps) / Math.abs(r.eps);
    if (epsDiff > 0.25) {
      reasons.push(`EPS inconsistency (${(epsDiff * 100).toFixed(1)}% diff vs Net Profit/Shares)`);
    }
  }

  return {
    usable: reasons.length === 0,
    reasons,
  };
}

function synthesizeTtmReport(quarters: ReportRecord[]): ReportRecord | null {
  const byPeriod = new Map<string, ReportRecord>();
  const sorted = [...quarters].sort((a, b) => {
    if (b.fiscal_year !== a.fiscal_year) return b.fiscal_year - a.fiscal_year;
    return b.period.localeCompare(a.period);
  });

  const latestFour: ReportRecord[] = [];
  for (const q of sorted) {
    const key = `${q.fiscal_year}-${q.period}`;
    if (!byPeriod.has(key)) {
      byPeriod.set(key, q);
      latestFour.push(q);
    }
    if (latestFour.length === 4) break;
  }

  if (latestFour.length < 4) return null;
  const distinctQuarters = new Set(latestFour.map((q) => q.period));
  if (distinctQuarters.size < 4) return null;

  const latest = latestFour[0];
  const sumNullable = (field: keyof ReportRecord): number | null => {
    let total = 0;
    let count = 0;
    for (const q of latestFour) {
      const val = q[field];
      if (typeof val === 'number' && Number.isFinite(val)) {
        total += val;
        count += 1;
      }
    }
    return count === 4 ? total : null;
  };

  return {
    ...latest,
    id: `ttm-${latest.symbol}-${latest.fiscal_year}-${latest.period}`,
    period: 'TTM',
    revenue: sumNullable('revenue'),
    gross_profit: sumNullable('gross_profit'),
    ebit: sumNullable('ebit'),
    interest_expense: sumNullable('interest_expense'),
    profit_before_tax: sumNullable('profit_before_tax'),
    net_profit: sumNullable('net_profit'),
    eps: sumNullable('eps'),
    operating_cash_flow: sumNullable('operating_cash_flow'),
    dividends_per_share: sumNullable('dividends_per_share'),
  };
}

export function selectScoringReports(reports: ReportRecord[]): SelectedReportBundle {
  const validationNotes: string[] = [];
  let hasUnconfirmedUnits = false;
  let hasUnusableReports = false;

  const usableReports: ReportRecord[] = [];
  for (const r of reports) {
    if (r.needs_unit_confirmation === 1 || r.units_source === 'legacy_unverified') {
      hasUnconfirmedUnits = true;
    }
    const v = validateReportForScoring(r);
    if (v.usable) {
      usableReports.push(r);
    } else {
      hasUnusableReports = true;
      for (const reason of v.reasons) {
        if (!validationNotes.includes(reason)) validationNotes.push(reason);
      }
    }
  }

  const hasGroup = usableReports.some((r) => r.level === 'Group');
  const levelUsed = hasGroup
    ? 'Group'
    : usableReports.length > 0
      ? usableReports[0].level
      : null;

  const levelReports = levelUsed
    ? usableReports.filter((r) => r.level === levelUsed)
    : [];

  const annualHistory = levelReports
    .filter((r) => r.period === 'Annual')
    .sort((a, b) => b.fiscal_year - a.fiscal_year);

  const quarterlyHistory = levelReports
    .filter((r) => ['Q1', 'Q2', 'Q3', 'Q4'].includes(r.period))
    .sort((a, b) => {
      if (b.fiscal_year !== a.fiscal_year) return b.fiscal_year - a.fiscal_year;
      return b.period.localeCompare(a.period);
    });

  const ttm = synthesizeTtmReport(quarterlyHistory);
  const latestAnnual = annualHistory[0] ?? null;

  let latestAnnualOrTtm: ReportRecord | null = latestAnnual;
  let isTtm = false;

  if (ttm && (!latestAnnual || ttm.fiscal_year > latestAnnual.fiscal_year)) {
    latestAnnualOrTtm = ttm;
    isTtm = true;
  }

  if (!latestAnnualOrTtm && quarterlyHistory.length > 0) {
    validationNotes.push('Only partial quarterly data available; need Annual or 4 quarters for TTM');
  }

  const priorAnnual =
    annualHistory.length >= 2 &&
    annualHistory[0].fiscal_year === annualHistory[1].fiscal_year + 1
      ? annualHistory[1]
      : null;

  return {
    level_used: levelUsed,
    latest_annual_or_ttm: latestAnnualOrTtm,
    prior_annual: priorAnnual,
    annual_history: annualHistory,
    quarterly_history: quarterlyHistory,
    is_ttm: isTtm,
    has_unconfirmed_units: hasUnconfirmedUnits,
    has_unusable_reports: hasUnusableReports,
    validation_notes: validationNotes,
  };
}

export function checkStaleData(
  prices: PriceBar[],
  latestReport: ReportRecord | null,
  nowIso: string
): StaleStatus {
  const nowMs = new Date(nowIso).getTime();
  let stalePrice = false;
  let priceAgeDays: number | null = null;

  if (prices.length > 0) {
    const sorted = [...prices].sort((a, b) => b.date.localeCompare(a.date));
    const latestDateMs = new Date(`${sorted[0].date}T00:00:00Z`).getTime();
    if (Number.isFinite(latestDateMs)) {
      priceAgeDays = Math.max(0, Math.round((nowMs - latestDateMs) / (86400 * 1000)));
      if (priceAgeDays > 8) {
        stalePrice = true;
      }
    }
  }

  let staleReport = false;
  let reportAgeMonths: number | null = null;
  if (latestReport) {
    const approxReportDate = new Date(`${latestReport.fiscal_year}-12-31T00:00:00Z`).getTime();
    reportAgeMonths = Math.max(
      0,
      Math.round((nowMs - approxReportDate) / (30.4375 * 86400 * 1000))
    );
    if (reportAgeMonths > 15) {
      staleReport = true;
    }
  }

  return {
    stale_price: stalePrice,
    stale_report: staleReport,
    price_age_days: priceAgeDays,
    report_age_months: reportAgeMonths,
  };
}

export function isValidValuationRatio(type: 'pe' | 'pb' | 'roe', value: number): boolean {
  if (!Number.isFinite(value)) return false;
  if (type === 'pe') return value > 0 && value <= 200;
  if (type === 'pb') return value > 0 && value <= 30;
  return Math.abs(value) <= 1.5;
}
