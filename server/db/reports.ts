import crypto from 'crypto';
import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { ReportRecord, UnitsSource } from '../types.js';

export interface UpsertReportInput {
  id?: string;
  symbol: string;
  fiscal_year: number;
  period: string;
  level: string;
  revenue?: number | null;
  net_profit?: number | null;
  total_assets?: number | null;
  total_liabilities?: number | null;
  total_equity?: number | null;
  eps?: number | null;
  operating_cash_flow?: number | null;
  cash_at_end?: number | null;
  current_assets?: number | null;
  current_liabilities?: number | null;
  long_term_debt?: number | null;
  interest_expense?: number | null;
  ebit?: number | null;
  retained_earnings?: number | null;
  dividends_per_share?: number | null;
  shares_outstanding?: number | null;
  gross_profit?: number | null;
  eps_diluted?: number | null;
  profit_attributable_to_parent?: number | null;
  results_from_operating_activities?: number | null;
  profit_before_tax?: number | null;
  investing_cash_flow?: number | null;
  financing_cash_flow?: number | null;
  capex?: number | null;
  free_cash_flow?: number | null;
  non_current_liabilities?: number | null;
  net_interest_income?: number | null;
  npl_ratio?: number | null;
  capital_adequacy_ratio?: number | null;
  status?: string;
  verified_at?: string | null;
  created_at?: string;
  units_multiplier?: number;
  units_source?: UnitsSource;
  unit_check_json?: string | null;
  original_values_json?: string | null;
  needs_unit_confirmation?: number;
}

const SELECT_COLS = `id, symbol, fiscal_year, period, level, revenue, net_profit, total_assets,
  total_liabilities, total_equity, eps, operating_cash_flow, cash_at_end, current_assets,
  current_liabilities, long_term_debt, interest_expense, ebit, retained_earnings,
  dividends_per_share, shares_outstanding, gross_profit, eps_diluted,
  profit_attributable_to_parent, results_from_operating_activities, profit_before_tax,
  investing_cash_flow, financing_cash_flow, capex, free_cash_flow, non_current_liabilities,
  net_interest_income, npl_ratio, capital_adequacy_ratio,
  status, verified_at, created_at, units_multiplier, units_source, unit_check_json,
  original_values_json, needs_unit_confirmation`;

export async function listReportsBySymbol(symbol: string): Promise<ReportRecord[]> {
  const db = getDb();
  const canon = canonicalizeSymbol(symbol);
  return db
    .prepare(`SELECT ${SELECT_COLS} FROM reports WHERE symbol = ? ORDER BY fiscal_year DESC, period DESC`)
    .all(canon) as ReportRecord[];
}

export async function listAllReports(): Promise<ReportRecord[]> {
  const db = getDb();
  return db
    .prepare(`SELECT ${SELECT_COLS} FROM reports ORDER BY symbol ASC, fiscal_year DESC`)
    .all() as ReportRecord[];
}

export async function listVerifiedReports(): Promise<ReportRecord[]> {
  const db = getDb();
  return db
    .prepare(
      `SELECT ${SELECT_COLS} FROM reports WHERE status = 'valid' AND needs_unit_confirmation = 0 ORDER BY symbol ASC, fiscal_year DESC`
    )
    .all() as ReportRecord[];
}

export async function getReportById(id: string): Promise<ReportRecord | null> {
  const db = getDb();
  const row = db
    .prepare(`SELECT ${SELECT_COLS} FROM reports WHERE id = ?`)
    .get(id) as ReportRecord | undefined;
  return row ?? null;
}

export async function countReportsNeedingUnitConfirmation(): Promise<number> {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM reports WHERE needs_unit_confirmation = 1')
    .get() as { cnt: number };
  return row.cnt;
}

export async function insertStrictReport(input: UpsertReportInput): Promise<ReportRecord> {
  const db = getDb();
  const id = input.id || crypto.randomUUID();
  const createdAt = input.created_at || new Date().toISOString();
  const status = input.status || 'valid';
  const verifiedAt =
    input.verified_at === null
      ? null
      : status === 'valid'
        ? input.verified_at ?? createdAt
        : null;

  db.prepare(
    `INSERT INTO reports (
      id, symbol, fiscal_year, period, level, revenue, net_profit, total_assets,
      total_liabilities, total_equity, eps, operating_cash_flow, cash_at_end,
      current_assets, current_liabilities, long_term_debt, interest_expense, ebit,
      retained_earnings, dividends_per_share, shares_outstanding, gross_profit,
      eps_diluted, profit_attributable_to_parent, results_from_operating_activities,
      profit_before_tax, investing_cash_flow, financing_cash_flow, capex,
      free_cash_flow, non_current_liabilities, net_interest_income, npl_ratio,
      capital_adequacy_ratio, status, verified_at, created_at,
      units_multiplier, units_source, unit_check_json, original_values_json, needs_unit_confirmation
    ) VALUES (
      @id, @symbol, @fiscal_year, @period, @level, @revenue, @net_profit, @total_assets,
      @total_liabilities, @total_equity, @eps, @operating_cash_flow, @cash_at_end,
      @current_assets, @current_liabilities, @long_term_debt, @interest_expense, @ebit,
      @retained_earnings, @dividends_per_share, @shares_outstanding, @gross_profit,
      @eps_diluted, @profit_attributable_to_parent, @results_from_operating_activities,
      @profit_before_tax, @investing_cash_flow, @financing_cash_flow, @capex,
      @free_cash_flow, @non_current_liabilities, @net_interest_income, @npl_ratio,
      @capital_adequacy_ratio, @status, @verified_at, @created_at,
      @units_multiplier, @units_source, @unit_check_json, @original_values_json, @needs_unit_confirmation
    )`
  ).run(normalizeParams(input, id, status, verifiedAt, createdAt));

  return db
    .prepare(`SELECT ${SELECT_COLS} FROM reports WHERE id = ?`)
    .get(id) as ReportRecord;
}

export async function upsertReport(
  input: UpsertReportInput
): Promise<{ data: ReportRecord; updated: boolean }> {
  const db = getDb();
  const canon = canonicalizeSymbol(input.symbol);
  const existing = db
    .prepare(
      'SELECT id, created_at FROM reports WHERE symbol = ? AND fiscal_year = ? AND period = ? AND level = ?'
    )
    .get(canon, input.fiscal_year, input.period, input.level) as
    | { id: string; created_at: string }
    | undefined;

  const id = existing?.id || input.id || crypto.randomUUID();
  const createdAt = existing?.created_at || input.created_at || new Date().toISOString();
  const status = input.status || 'valid';
  const verifiedAt =
    input.verified_at === null
      ? null
      : status === 'valid'
        ? input.verified_at ?? new Date().toISOString()
        : null;

  db.prepare(
    `INSERT INTO reports (
      id, symbol, fiscal_year, period, level, revenue, net_profit, total_assets,
      total_liabilities, total_equity, eps, operating_cash_flow, cash_at_end,
      current_assets, current_liabilities, long_term_debt, interest_expense, ebit,
      retained_earnings, dividends_per_share, shares_outstanding, gross_profit,
      eps_diluted, profit_attributable_to_parent, results_from_operating_activities,
      profit_before_tax, investing_cash_flow, financing_cash_flow, capex,
      free_cash_flow, non_current_liabilities, net_interest_income, npl_ratio,
      capital_adequacy_ratio, status, verified_at, created_at,
      units_multiplier, units_source, unit_check_json, original_values_json, needs_unit_confirmation
    ) VALUES (
      @id, @symbol, @fiscal_year, @period, @level, @revenue, @net_profit, @total_assets,
      @total_liabilities, @total_equity, @eps, @operating_cash_flow, @cash_at_end,
      @current_assets, @current_liabilities, @long_term_debt, @interest_expense, @ebit,
      @retained_earnings, @dividends_per_share, @shares_outstanding, @gross_profit,
      @eps_diluted, @profit_attributable_to_parent, @results_from_operating_activities,
      @profit_before_tax, @investing_cash_flow, @financing_cash_flow, @capex,
      @free_cash_flow, @non_current_liabilities, @net_interest_income, @npl_ratio,
      @capital_adequacy_ratio, @status, @verified_at, @created_at,
      @units_multiplier, @units_source, @unit_check_json, @original_values_json, @needs_unit_confirmation
    )
    ON CONFLICT(symbol, fiscal_year, period, level) DO UPDATE SET
      revenue = excluded.revenue,
      net_profit = excluded.net_profit,
      total_assets = excluded.total_assets,
      total_liabilities = excluded.total_liabilities,
      total_equity = excluded.total_equity,
      eps = excluded.eps,
      operating_cash_flow = excluded.operating_cash_flow,
      cash_at_end = excluded.cash_at_end,
      current_assets = excluded.current_assets,
      current_liabilities = excluded.current_liabilities,
      long_term_debt = excluded.long_term_debt,
      interest_expense = excluded.interest_expense,
      ebit = excluded.ebit,
      retained_earnings = excluded.retained_earnings,
      dividends_per_share = excluded.dividends_per_share,
      shares_outstanding = excluded.shares_outstanding,
      gross_profit = excluded.gross_profit,
      eps_diluted = excluded.eps_diluted,
      profit_attributable_to_parent = excluded.profit_attributable_to_parent,
      results_from_operating_activities = excluded.results_from_operating_activities,
      profit_before_tax = excluded.profit_before_tax,
      investing_cash_flow = excluded.investing_cash_flow,
      financing_cash_flow = excluded.financing_cash_flow,
      capex = excluded.capex,
      free_cash_flow = excluded.free_cash_flow,
      non_current_liabilities = excluded.non_current_liabilities,
      net_interest_income = excluded.net_interest_income,
      npl_ratio = excluded.npl_ratio,
      capital_adequacy_ratio = excluded.capital_adequacy_ratio,
      status = excluded.status,
      verified_at = excluded.verified_at,
      units_multiplier = excluded.units_multiplier,
      units_source = excluded.units_source,
      unit_check_json = excluded.unit_check_json,
      original_values_json = COALESCE(excluded.original_values_json, reports.original_values_json),
      needs_unit_confirmation = excluded.needs_unit_confirmation`
  ).run(normalizeParams({ ...input, symbol: canon }, id, status, verifiedAt, createdAt));

  const row = db
    .prepare(
      `SELECT ${SELECT_COLS} FROM reports WHERE symbol = ? AND fiscal_year = ? AND period = ? AND level = ?`
    )
    .get(canon, input.fiscal_year, input.period, input.level) as ReportRecord;

  return { data: row, updated: Boolean(existing) };
}

export async function updateReportUnitConversion(
  id: string,
  converted: Partial<ReportRecord> & {
    units_multiplier: number;
    units_source: UnitsSource;
    unit_check_json: string | null;
    original_values_json: string | null;
    needs_unit_confirmation: number;
  }
): Promise<ReportRecord | null> {
  const db = getDb();
  db.prepare(
    `UPDATE reports SET
      revenue = @revenue,
      net_profit = @net_profit,
      total_assets = @total_assets,
      total_liabilities = @total_liabilities,
      total_equity = @total_equity,
      operating_cash_flow = @operating_cash_flow,
      cash_at_end = @cash_at_end,
      current_assets = @current_assets,
      current_liabilities = @current_liabilities,
      long_term_debt = @long_term_debt,
      interest_expense = @interest_expense,
      ebit = @ebit,
      retained_earnings = @retained_earnings,
      gross_profit = @gross_profit,
      profit_attributable_to_parent = @profit_attributable_to_parent,
      results_from_operating_activities = @results_from_operating_activities,
      profit_before_tax = @profit_before_tax,
      investing_cash_flow = @investing_cash_flow,
      financing_cash_flow = @financing_cash_flow,
      capex = @capex,
      free_cash_flow = @free_cash_flow,
      non_current_liabilities = @non_current_liabilities,
      net_interest_income = @net_interest_income,
      units_multiplier = @units_multiplier,
      units_source = @units_source,
      unit_check_json = @unit_check_json,
      original_values_json = @original_values_json,
      needs_unit_confirmation = @needs_unit_confirmation
    WHERE id = @id`
  ).run({
    id,
    revenue: converted.revenue ?? null,
    net_profit: converted.net_profit ?? null,
    total_assets: converted.total_assets ?? null,
    total_liabilities: converted.total_liabilities ?? null,
    total_equity: converted.total_equity ?? null,
    operating_cash_flow: converted.operating_cash_flow ?? null,
    cash_at_end: converted.cash_at_end ?? null,
    current_assets: converted.current_assets ?? null,
    current_liabilities: converted.current_liabilities ?? null,
    long_term_debt: converted.long_term_debt ?? null,
    interest_expense: converted.interest_expense ?? null,
    ebit: converted.ebit ?? null,
    retained_earnings: converted.retained_earnings ?? null,
    gross_profit: converted.gross_profit ?? null,
    profit_attributable_to_parent: converted.profit_attributable_to_parent ?? null,
    results_from_operating_activities: converted.results_from_operating_activities ?? null,
    profit_before_tax: converted.profit_before_tax ?? null,
    investing_cash_flow: converted.investing_cash_flow ?? null,
    financing_cash_flow: converted.financing_cash_flow ?? null,
    capex: converted.capex ?? null,
    free_cash_flow: converted.free_cash_flow ?? null,
    non_current_liabilities: converted.non_current_liabilities ?? null,
    net_interest_income: converted.net_interest_income ?? null,
    units_multiplier: converted.units_multiplier,
    units_source: converted.units_source,
    unit_check_json: converted.unit_check_json,
    original_values_json: converted.original_values_json,
    needs_unit_confirmation: converted.needs_unit_confirmation,
  });

  return getReportById(id);
}

function normalizeParams(
  input: UpsertReportInput,
  id: string,
  status: string,
  verifiedAt: string | null,
  createdAt: string
) {
  const numOrNull = (val: unknown): number | null => {
    if (val === undefined || val === null || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };
  const currentLiabilities = numOrNull(input.current_liabilities);
  const nonCurrentLiabilities = numOrNull(input.non_current_liabilities);
  const explicitLiabilities = numOrNull(input.total_liabilities);
  const computedLiabilities =
    explicitLiabilities !== null
      ? explicitLiabilities
      : currentLiabilities !== null || nonCurrentLiabilities !== null
        ? (currentLiabilities ?? 0) + (nonCurrentLiabilities ?? 0)
        : null;

  return {
    id,
    symbol: canonicalizeSymbol(input.symbol),
    fiscal_year: Number(input.fiscal_year),
    period: input.period,
    level: input.level,
    revenue: numOrNull(input.revenue),
    net_profit: numOrNull(input.net_profit),
    total_assets: numOrNull(input.total_assets),
    total_liabilities: computedLiabilities,
    total_equity: numOrNull(input.total_equity),
    eps: numOrNull(input.eps),
    operating_cash_flow: numOrNull(input.operating_cash_flow),
    cash_at_end: numOrNull(input.cash_at_end),
    current_assets: numOrNull(input.current_assets),
    current_liabilities: currentLiabilities,
    long_term_debt: numOrNull(input.long_term_debt),
    interest_expense: numOrNull(input.interest_expense),
    ebit: numOrNull(input.ebit),
    retained_earnings: numOrNull(input.retained_earnings),
    dividends_per_share: numOrNull(input.dividends_per_share),
    shares_outstanding: numOrNull(input.shares_outstanding),
    gross_profit: numOrNull(input.gross_profit),
    eps_diluted: numOrNull(input.eps_diluted),
    profit_attributable_to_parent: numOrNull(input.profit_attributable_to_parent),
    results_from_operating_activities: numOrNull(input.results_from_operating_activities),
    profit_before_tax: numOrNull(input.profit_before_tax),
    investing_cash_flow: numOrNull(input.investing_cash_flow),
    financing_cash_flow: numOrNull(input.financing_cash_flow),
    capex: numOrNull(input.capex),
    free_cash_flow: numOrNull(input.free_cash_flow),
    non_current_liabilities: nonCurrentLiabilities,
    net_interest_income: numOrNull(input.net_interest_income),
    npl_ratio: numOrNull(input.npl_ratio),
    capital_adequacy_ratio: numOrNull(input.capital_adequacy_ratio),
    status,
    verified_at: verifiedAt,
    created_at: createdAt,
    units_multiplier: input.units_multiplier ?? 1,
    units_source: input.units_source ?? 'legacy_unverified',
    unit_check_json: input.unit_check_json ?? null,
    original_values_json: input.original_values_json ?? null,
    needs_unit_confirmation: input.needs_unit_confirmation ?? 0,
  };
}
