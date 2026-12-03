export type UnitsSource = 'extracted' | 'auto' | 'manual' | 'legacy_unverified';
export type UnitMultiplier = 1 | 1000 | 1000000;
export type BenchmarkBasis = 'sector' | 'market' | 'absolute';
export type CalibrationBasis = 'fixed' | 'percentile';

export interface Company {
  symbol: string;
  name: string;
  sector: string;
  isin?: string | null;
  last_synced_at?: string | null;
}

export interface FinancialData {
  _id?: string;
  company_symbol: string;
  fiscal_year: number;
  period_type: string;
  reporting_level: string;
  units?: string;
  units_multiplier?: number;
  units_source?: UnitsSource;
  unit_check_json?: string | null;
  needs_unit_confirmation?: boolean;
  validation_issues?: string[];
  total_revenue?: number;
  cost_of_sales?: number;
  gross_profit?: number;
  results_from_operating_activities?: number;
  ebit?: number;
  interest_expense?: number;
  profit_before_tax?: number;
  net_profit?: number;
  profit_attributable_to_parent?: number;
  eps_basic?: number;
  eps_diluted?: number;
  dps?: number;
  dividends_per_share?: number;
  shares_outstanding?: number;
  total_assets?: number;
  total_current_assets?: number;
  total_equity?: number;
  retained_earnings?: number;
  total_current_liabilities?: number;
  total_non_current_liabilities?: number;
  long_term_debt?: number;
  total_liabilities?: number;
  operating_cash_flow?: number;
  investing_cash_flow?: number;
  financing_cash_flow?: number;
  capex?: number;
  free_cash_flow?: number;
  cash_at_end?: number;
  net_asset_value_per_share?: number;
  net_interest_income?: number;
  npl_ratio?: number;
  capital_adequacy_ratio?: number;
  raw_text_used?: string;
  needs_review: boolean;
}

export interface ExtractedReport {
  group?: Partial<FinancialData>;
  company?: Partial<FinancialData>;
}

export type Rating =
  | 'Strong Buy'
  | 'Buy'
  | 'Hold'
  | 'Sell'
  | 'Strong Sell'
  | 'Insufficient data';

export type ConfidenceLevel = 'High' | 'Medium' | 'Low';
export type PillarKey = 'valuation' | 'quality' | 'growth' | 'momentum' | 'liquidity';
export type PillarRole = 'fundamental' | 'market' | 'risk_modifier';
export type MomentumLabel = 'Positive' | 'Neutral' | 'Negative';

export interface PillarScore {
  key: PillarKey;
  label: string;
  role?: PillarRole;
  score: number | null;
  raw_score?: number | null;
  weight: number;
  effective_weight: number;
  usable_count?: number;
  total_count?: number;
  coverage?: number;
  coverage_weight?: number;
  anchor_present?: boolean;
  metrics: Record<string, number | string | null>;
}

export interface ScoreDriver {
  pillar: PillarKey;
  label: string;
  impact: number;
  detail: string;
}

export interface CalibrationRecord {
  active_basis: CalibrationBasis;
  cutoffs: {
    strong_buy: number;
    buy: number;
    hold: number;
    sell: number;
  };
  distribution: Record<Rating, number>;
  computed_at: string | null;
}

export interface ScoreRecord {
  symbol: string;
  composite: number | null;
  rating: Rating;
  confidence: ConfidenceLevel;
  pillars: Record<PillarKey, PillarScore>;
  drivers: {
    positive: ScoreDriver[];
    negative: ScoreDriver[];
    metrics: Record<string, number | null>;
    overrides: string[];
    data_as_of: string | null;
    benchmark_basis?: BenchmarkBasis;
    calibration_basis?: CalibrationBasis;
    pre_override_rating?: Rating;
    rating_eligible?: boolean;
    ineligibility_reason?: string | null;
    technical_only?: boolean;
    momentum_label?: MomentumLabel | null;
    liquidity_penalty?: number;
    completeness?: {
      non_null_pillars: number;
      total_pillars: number;
      usable_metrics: number;
      total_metrics: number;
      avg_coverage: number;
    };
  };
  flags: string[];
  report_period_used: string | null;
  computed_at: string;
}

export interface ScoreExplanation {
  summary: string;
  pillar_notes: string[];
  risks: string[];
  generated_at: string;
}

export interface AnnouncementItem {
  id: string;
  symbol: string;
  published_at: string;
  title: string;
  category: string;
}

export interface ScreenerRow {
  symbol: string;
  name: string;
  sector: string;
  price: number | null;
  price_date: string | null;
  composite: number | null;
  rating: Rating;
  rating_eligible: boolean;
  ineligibility_reason: string | null;
  technical_only: boolean;
  momentum_label: MomentumLabel | null;
  liquidity_penalty: number;
  confidence: ConfidenceLevel;
  pillars: Record<PillarKey, PillarScore> | null;
  pe: number | null;
  pb: number | null;
  dividend_yield: number | null;
  illiquid: boolean;
  flags: string[];
  computed_at: string | null;
}

export interface AppSettings {
  risk_free_rate: number;
  market_risk_premium: number;
  transaction_cost_pct: number;
  min_pillar_metrics: number;
  shrinkage_full_coverage: number;
  pillar_weights: Record<PillarKey, number>;
  ingestion_delay_ms?: number;
  ingestion_daily_cap?: number;
}

export interface IngestionJobItem {
  id: string;
  symbol: string;
  report_path: string;
  report_type: 'Annual' | 'Quarterly';
  file_text: string | null;
  fiscal_year_hint: number | null;
  period_hint: string | null;
  priority: number;
  status: 'pending' | 'running' | 'done' | 'failed';
  attempts: number;
  error: string | null;
  updated_at: string;
}

export interface CompanyCoverageRow {
  symbol: string;
  name: string;
  sector: string;
  is_sp_sl20: boolean;
  market_cap: number | null;
  annual_reports_saved: number;
  quarterly_reports_saved: number;
  ttm_available: boolean;
  units_confirmed_count: number;
  valid_reports_count: number;
  needs_review_count: number;
  rating_eligible: boolean;
  technical_only: boolean;
  rating: Rating;
  momentum_label: MomentumLabel | null;
}

export interface IngestionStatusResponse {
  worker: {
    state: 'idle' | 'running' | 'paused';
    paused_reason: string | null;
    current_symbol: string | null;
    current_report_type: string | null;
  };
  queue_counts: {
    pending: number;
    running: number;
    done: number;
    failed: number;
    total: number;
  };
  daily_usage: {
    date: string;
    requests_count: number;
    daily_cap: number;
    delay_ms: number;
  };
  summary: {
    total_companies: number;
    annual_reports_saved: number;
    quarterly_reports_saved: number;
    ttm_available_companies: number;
    units_confirmed_reports: number;
    rating_eligible_companies: number;
    technical_only_companies: number;
  };
  coverage: CompanyCoverageRow[];
  failed_jobs: IngestionJobItem[];
}

export interface HoldingItem {
  id: string;
  symbol: string;
  name: string;
  sector: string;
  quantity: number;
  buy_price: number;
  buy_date: string;
  current_price: number;
  cost_basis: number;
  market_value: number;
  pnl: number;
  pnl_pct: number;
  last_seen_rating: string | null;
  current_rating: Rating;
  composite: number | null;
  rating_changed: boolean;
}

export interface WatchlistItem {
  symbol: string;
  name: string;
  sector: string;
  added_at: string;
  current_price: number | null;
  current_rating: Rating;
  composite: number | null;
}

export interface PortfolioAlert {
  holding_id: string;
  symbol: string;
  previous_rating: string | null;
  current_rating: Rating;
}

export interface BacktestResult {
  symbol: string;
  strategy: string;
  start_date: string;
  end_date: string;
  total_return: number;
  cagr: number;
  max_drawdown: number;
  sharpe: number;
  win_rate: number;
  num_trades: number;
  buy_hold_return: number;
  aspi_return: number | null;
  equity_curve: Array<{
    date: string;
    strategy_equity: number;
    buy_hold_equity: number;
    aspi_equity: number | null;
  }>;
  note: string;
}
