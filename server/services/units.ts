import type { ReportRecord, UnitMultiplier, UnitsSource } from '../types.js';

export const MONETARY_FIELDS = [
  'revenue',
  'net_profit',
  'total_assets',
  'total_liabilities',
  'total_equity',
  'operating_cash_flow',
  'cash_at_end',
  'current_assets',
  'current_liabilities',
  'long_term_debt',
  'interest_expense',
  'ebit',
  'retained_earnings',
  'gross_profit',
  'profit_attributable_to_parent',
  'results_from_operating_activities',
  'profit_before_tax',
  'investing_cash_flow',
  'financing_cash_flow',
  'capex',
  'free_cash_flow',
  'non_current_liabilities',
  'net_interest_income',
] as const;

export type UnitLabel = 'Rs.' | "Rs. '000" | 'Rs. Mn';

export interface CandidateCheckResult {
  multiplier: UnitMultiplier;
  passed: boolean;
  implied_shares: number | null;
  reference_shares: number | null;
  shares_diff_pct: number | null;
  pb: number | null;
  roa_pct: number | null;
  failure_reasons: string[];
}

export interface UnitDetectionResult {
  status: 'detected' | 'ambiguous' | 'legacy_unverified';
  multiplier: UnitMultiplier | null;
  confidence: 'high' | 'low';
  source: UnitsSource;
  reason: string;
  candidates: CandidateCheckResult[];
}

export function unitLabelToMultiplier(label: string | undefined | null): UnitMultiplier {
  if (!label) return 1;
  const normalized = label.trim().toLowerCase();
  if (normalized.includes('mn') || normalized.includes('million')) return 1000000;
  if (normalized.includes('000') || normalized.includes('thousand')) return 1000;
  return 1;
}

export function multiplierToUnitLabel(multiplier: number | null | undefined): UnitLabel {
  if (multiplier === 1000000) return 'Rs. Mn';
  if (multiplier === 1000) return "Rs. '000";
  return 'Rs.';
}

export function snapshotMonetaryValues(
  report: Partial<ReportRecord>
): Record<string, number | null> {
  const snap: Record<string, number | null> = {};
  for (const field of MONETARY_FIELDS) {
    const val = report[field];
    snap[field] = typeof val === 'number' && Number.isFinite(val) ? val : null;
  }
  return snap;
}

export function scaleMonetaryFields<T extends Partial<ReportRecord>>(
  report: T,
  factor: number
): T {
  if (factor === 1) return { ...report };
  const next: Record<string, unknown> = { ...report };
  for (const field of MONETARY_FIELDS) {
    const val = next[field];
    if (typeof val === 'number' && Number.isFinite(val)) {
      next[field] = val * factor;
    }
  }
  return next as T;
}

export function detectUnitMultiplier(input: {
  net_profit: number | null | undefined;
  total_equity: number | null | undefined;
  total_assets: number | null | undefined;
  eps: number | null | undefined;
  shares_outstanding?: number | null;
  quantity_issued?: number | null;
  market_cap?: number | null;
  last_price?: number | null;
  period?: string;
}): UnitDetectionResult {
  const eps = input.eps ?? null;
  const netProfit = input.net_profit ?? null;
  const equity = input.total_equity ?? null;
  const assets = input.total_assets ?? null;
  const marketCap = input.market_cap ?? null;
  const lastPrice = input.last_price ?? null;

  const refShares =
    input.shares_outstanding && input.shares_outstanding > 0
      ? input.shares_outstanding
      : input.quantity_issued && input.quantity_issued > 0
        ? input.quantity_issued
        : marketCap && marketCap > 0 && lastPrice && lastPrice > 0
          ? marketCap / lastPrice
          : null;

  const refMarketCap =
    marketCap && marketCap > 0
      ? marketCap
      : refShares && lastPrice && lastPrice > 0
        ? refShares * lastPrice
        : null;

  if ((eps === null || eps === 0) && refShares === null && refMarketCap === null) {
    return {
      status: 'legacy_unverified',
      multiplier: null,
      confidence: 'low',
      source: 'legacy_unverified',
      reason: 'Missing EPS and market cap / shares reference',
      candidates: [],
    };
  }

  if (
    eps === null ||
    eps === 0 ||
    netProfit === null ||
    netProfit === 0 ||
    refShares === null ||
    refShares <= 0
  ) {
    return {
      status: 'ambiguous',
      multiplier: null,
      confidence: 'low',
      source: 'legacy_unverified',
      reason: 'Missing EPS, net profit, or reference share count for share-implied check',
      candidates: [],
    };
  }

  const roa =
    assets !== null && assets > 0 && netProfit !== null ? netProfit / assets : null;
  const roaPct = roa !== null ? Number((roa * 100).toFixed(2)) : null;

  const candidatesList: UnitMultiplier[] = [1, 1000, 1000000];
  const checked: CandidateCheckResult[] = [];

  for (const m of candidatesList) {
    const failureReasons: string[] = [];
    const impliedShares = (netProfit * m) / eps;
    const sharesDiffPct =
      impliedShares > 0 ? Math.abs(impliedShares - refShares) / refShares : Number.POSITIVE_INFINITY;

    if (!Number.isFinite(sharesDiffPct) || sharesDiffPct > 0.15) {
      failureReasons.push(
        `implied_shares(${Math.round(impliedShares)}) differs ${(sharesDiffPct * 100).toFixed(1)}% from ref(${Math.round(refShares)})`
      );
    }

    let pb: number | null = null;
    if (equity !== null && equity > 0 && refMarketCap !== null && refMarketCap > 0) {
      pb = refMarketCap / (equity * m);
      if (pb < 0.05 || pb > 30) {
        failureReasons.push(`pb(${pb.toFixed(2)}) outside [0.05, 30]`);
      }
    }

    if (roa !== null && (roa < -0.5 || roa > 0.5)) {
      failureReasons.push(`roa(${(roa * 100).toFixed(1)}%) outside [-50%, 50%]`);
    }

    checked.push({
      multiplier: m,
      passed: failureReasons.length === 0,
      implied_shares: Number.isFinite(impliedShares) ? Math.round(impliedShares) : null,
      reference_shares: Math.round(refShares),
      shares_diff_pct: Number.isFinite(sharesDiffPct)
        ? Number((sharesDiffPct * 100).toFixed(2))
        : null,
      pb: pb !== null ? Number(pb.toFixed(3)) : null,
      roa_pct: roaPct,
      failure_reasons: failureReasons,
    });
  }

  const passing = checked.filter((c) => c.passed);
  if (passing.length === 1) {
    return {
      status: 'detected',
      multiplier: passing[0].multiplier,
      confidence: 'high',
      source: 'auto',
      reason: `Unambiguous match for x${passing[0].multiplier} (${passing[0].shares_diff_pct}% share variance)`,
      candidates: checked,
    };
  }

  return {
    status: 'ambiguous',
    multiplier: null,
    confidence: 'low',
    source: 'legacy_unverified',
    reason:
      passing.length === 0
        ? 'No candidate multiplier [1, 1000, 1000000] passed all sanity checks'
        : `Multiple candidates (${passing.map((p) => p.multiplier).join(', ')}) passed`,
    candidates: checked,
  };
}
