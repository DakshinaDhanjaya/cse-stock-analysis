export type Rating =
  | 'Strong Buy'
  | 'Buy'
  | 'Hold'
  | 'Sell'
  | 'Strong Sell'
  | 'Insufficient data';

export type ConfidenceLevel = 'High' | 'Medium' | 'Low';

export type AnnouncementCategory =
  | 'dividend'
  | 'rights_issue'
  | 'profit_warning'
  | 'going_concern'
  | 'mergers_acquisition'
  | 'neutral';

export type PillarKey = 'valuation' | 'quality' | 'growth' | 'momentum' | 'liquidity';
export type PillarRole = 'fundamental' | 'market' | 'risk_modifier';
export type MomentumLabel = 'Positive' | 'Neutral' | 'Negative';

export type UnitsSource = 'extracted' | 'auto' | 'manual' | 'legacy_unverified';
export type UnitMultiplier = 1 | 1000 | 1000000;
export type BenchmarkBasis = 'sector' | 'market' | 'absolute';
export type CalibrationBasis = 'fixed' | 'percentile';

export interface PillarWeights {
  valuation: number;
  quality: number;
  growth: number;
  momentum: number;
  liquidity: number;
}

export interface AppSettings {
  risk_free_rate: number;
  market_risk_premium: number;
  transaction_cost_pct: number;
  pillar_weights: PillarWeights;
  min_pillar_metrics: number;
  shrinkage_full_coverage: number;
  ingestion_delay_ms?: number;
  ingestion_daily_cap?: number;
}

export interface CompanyRecord {
  symbol: string;
  name: string;
  sector: string;
  isin?: string | null;
  last_synced_at?: string | null;
  stock_id?: number | null;
  market_cap?: number | null;
  quantity_issued?: number | null;
  is_sp_sl20?: number;
}

export interface PriceBar {
  symbol: string;
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
  turnover: number | null;
}

export interface ReportRecord {
  id: string;
  symbol: string;
  fiscal_year: number;
  period: string;
  level: string;
  revenue: number | null;
  net_profit: number | null;
  total_assets: number | null;
  total_liabilities: number | null;
  total_equity: number | null;
  eps: number | null;
  operating_cash_flow: number | null;
  cash_at_end: number | null;
  current_assets: number | null;
  current_liabilities: number | null;
  long_term_debt: number | null;
  interest_expense: number | null;
  ebit: number | null;
  retained_earnings: number | null;
  dividends_per_share: number | null;
  shares_outstanding: number | null;
  gross_profit: number | null;
  eps_diluted: number | null;
  profit_attributable_to_parent: number | null;
  results_from_operating_activities: number | null;
  profit_before_tax: number | null;
  investing_cash_flow: number | null;
  financing_cash_flow: number | null;
  capex: number | null;
  free_cash_flow: number | null;
  non_current_liabilities: number | null;
  net_interest_income?: number | null;
  npl_ratio?: number | null;
  capital_adequacy_ratio?: number | null;
  status: string;
  verified_at: string | null;
  created_at: string;
  units_multiplier?: number;
  units_source?: UnitsSource;
  unit_check_json?: string | null;
  original_values_json?: string | null;
  needs_unit_confirmation?: number;
}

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

export interface ScoreDriversPayload {
  positive: ScoreDriver[];
  negative: ScoreDriver[];
  metrics: {
    pe: number | null;
    pb: number | null;
    roe: number | null;
    net_margin: number | null;
    debt_equity: number | null;
    dividend_yield: number | null;
    graham_number: number | null;
    piotroski_f: number | null;
    altman_z2: number | null;
    rsi_14: number | null;
    sma_50: number | null;
    sma_200: number | null;
    avg_daily_turnover: number | null;
  };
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
}

export interface ScoreRecord {
  symbol: string;
  composite: number | null;
  rating: Rating;
  confidence: ConfidenceLevel;
  pillars: Record<PillarKey, PillarScore>;
  drivers: ScoreDriversPayload;
  flags: string[];
  report_period_used: string | null;
  computed_at: string;
}

export interface SectorBenchmarkRecord {
  sector: string;
  median_pe: number | null;
  median_pb: number | null;
  median_roe: number | null;
  median_net_margin: number | null;
  median_debt_equity: number | null;
  sample_size: number;
  computed_at: string;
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
  computed_at: string;
}

export interface AnnouncementRecord {
  id: string;
  symbol: string;
  published_at: string;
  title: string;
  category: AnnouncementCategory;
  raw_json: string;
}

export interface WatchlistRecord {
  symbol: string;
  added_at: string;
}

export interface HoldingRecord {
  id: string;
  symbol: string;
  quantity: number;
  buy_price: number;
  buy_date: string;
  last_seen_rating: string | null;
}

export interface ScoreExplanation {
  summary: string;
  pillar_notes: string[];
  risks: string[];
  generated_at: string;
}

export type BacktestStrategy = 'sma_crossover' | 'rsi' | 'macd' | 'momentum_threshold';

export interface BacktestParams {
  symbol: string;
  strategy: BacktestStrategy;
  short_window?: number;
  long_window?: number;
  rsi_low?: number;
  rsi_high?: number;
  momentum_threshold?: number;
  transaction_cost_pct?: number;
  initial_capital?: number;
}

export interface BacktestPoint {
  date: string;
  strategy_equity: number;
  buy_hold_equity: number;
  aspi_equity: number | null;
}

export interface BacktestResult {
  symbol: string;
  strategy: BacktestStrategy;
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
  equity_curve: BacktestPoint[];
  note: string;
}

export type IngestionJobStatus = 'pending' | 'running' | 'done' | 'failed';

export interface IngestionJobRecord {
  id: string;
  symbol: string;
  report_path: string;
  report_type: 'Annual' | 'Quarterly';
  file_text: string | null;
  fiscal_year_hint: number | null;
  period_hint: string | null;
  priority: number;
  status: IngestionJobStatus;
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
