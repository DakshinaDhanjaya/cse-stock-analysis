import type Database from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const DEFAULT_SETTINGS = {
  risk_free_rate: 0.1,
  market_risk_premium: 0.06,
  transaction_cost_pct: 0.0112,
  pillar_weights: {
    valuation: 30,
    quality: 30,
    growth: 15,
    momentum: 15,
    liquidity: 0,
  },
  min_pillar_metrics: 2,
  shrinkage_full_coverage: 0.8,
  ingestion_delay_ms: 2500,
  ingestion_daily_cap: 200,
};

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS companies (
          symbol TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          sector TEXT NOT NULL DEFAULT 'Unknown',
          isin TEXT,
          last_synced_at TEXT
        );

        CREATE TABLE IF NOT EXISTS prices (
          symbol TEXT NOT NULL,
          date TEXT NOT NULL,
          open REAL,
          high REAL,
          low REAL,
          close REAL NOT NULL,
          volume REAL,
          turnover REAL,
          PRIMARY KEY (symbol, date)
        );

        CREATE INDEX IF NOT EXISTS idx_prices_symbol_date ON prices(symbol, date DESC);

        CREATE TABLE IF NOT EXISTS reports (
          id TEXT PRIMARY KEY,
          symbol TEXT NOT NULL,
          fiscal_year INTEGER NOT NULL,
          period TEXT NOT NULL,
          level TEXT NOT NULL,
          revenue REAL,
          net_profit REAL,
          total_assets REAL,
          total_liabilities REAL,
          total_equity REAL,
          eps REAL,
          operating_cash_flow REAL,
          cash_at_end REAL,
          current_assets REAL,
          current_liabilities REAL,
          long_term_debt REAL,
          interest_expense REAL,
          ebit REAL,
          retained_earnings REAL,
          dividends_per_share REAL,
          shares_outstanding REAL,
          gross_profit REAL,
          eps_diluted REAL,
          profit_attributable_to_parent REAL,
          results_from_operating_activities REAL,
          profit_before_tax REAL,
          investing_cash_flow REAL,
          financing_cash_flow REAL,
          capex REAL,
          free_cash_flow REAL,
          non_current_liabilities REAL,
          status TEXT NOT NULL DEFAULT 'valid',
          verified_at TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (symbol, fiscal_year, period, level)
        );

        CREATE INDEX IF NOT EXISTS idx_reports_symbol_year ON reports(symbol, fiscal_year DESC);

        CREATE TABLE IF NOT EXISTS scores (
          symbol TEXT PRIMARY KEY,
          composite REAL,
          rating TEXT NOT NULL,
          confidence TEXT NOT NULL,
          pillars_json TEXT NOT NULL,
          drivers_json TEXT NOT NULL,
          flags_json TEXT NOT NULL,
          report_period_used TEXT,
          computed_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS watchlist (
          symbol TEXT PRIMARY KEY,
          added_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS holdings (
          id TEXT PRIMARY KEY,
          symbol TEXT NOT NULL,
          quantity REAL NOT NULL,
          buy_price REAL NOT NULL,
          buy_date TEXT NOT NULL,
          last_seen_rating TEXT
        );

        CREATE TABLE IF NOT EXISTS announcements (
          id TEXT PRIMARY KEY,
          symbol TEXT NOT NULL,
          published_at TEXT NOT NULL,
          title TEXT NOT NULL,
          category TEXT NOT NULL,
          raw_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_announcements_symbol_pub ON announcements(symbol, published_at DESC);

        CREATE TABLE IF NOT EXISTS extraction_cache (
          cache_key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sector_benchmarks (
          sector TEXT PRIMARY KEY,
          median_pe REAL,
          median_pb REAL,
          median_roe REAL,
          median_net_margin REAL,
          median_debt_equity REAL,
          sample_size INTEGER NOT NULL,
          computed_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: 'seed_default_settings',
    up: (db) => {
      const insert = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)'
      );
      insert.run('risk_free_rate', JSON.stringify(DEFAULT_SETTINGS.risk_free_rate));
      insert.run('market_risk_premium', JSON.stringify(DEFAULT_SETTINGS.market_risk_premium));
      insert.run('transaction_cost_pct', JSON.stringify(DEFAULT_SETTINGS.transaction_cost_pct));
      insert.run('pillar_weights', JSON.stringify(DEFAULT_SETTINGS.pillar_weights));
    },
  },
  {
    version: 3,
    name: 'units_calibration_and_company_metadata',
    up: (db) => {
      db.exec(`
        ALTER TABLE companies ADD COLUMN stock_id INTEGER;
        ALTER TABLE companies ADD COLUMN market_cap REAL;

        ALTER TABLE reports ADD COLUMN units_multiplier INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE reports ADD COLUMN units_source TEXT NOT NULL DEFAULT 'legacy_unverified';
        ALTER TABLE reports ADD COLUMN unit_check_json TEXT;
        ALTER TABLE reports ADD COLUMN original_values_json TEXT;
        ALTER TABLE reports ADD COLUMN needs_unit_confirmation INTEGER NOT NULL DEFAULT 0;

        CREATE TABLE IF NOT EXISTS report_unit_audit (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          report_id TEXT NOT NULL,
          changed_at TEXT NOT NULL,
          old_multiplier INTEGER,
          new_multiplier INTEGER NOT NULL,
          source TEXT NOT NULL,
          reason TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_unit_audit_report ON report_unit_audit(report_id, changed_at DESC);

        CREATE TABLE IF NOT EXISTS calibration (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          active_basis TEXT NOT NULL,
          cutoffs_json TEXT NOT NULL,
          distribution_json TEXT NOT NULL,
          computed_at TEXT NOT NULL
        );
      `);

      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)'
      );
      insertSetting.run('min_pillar_metrics', JSON.stringify(DEFAULT_SETTINGS.min_pillar_metrics));
      insertSetting.run(
        'shrinkage_full_coverage',
        JSON.stringify(DEFAULT_SETTINGS.shrinkage_full_coverage)
      );
    },
  },
  {
    version: 4,
    name: 'bulk_ingestion_and_universe_metadata',
    up: (db) => {
      db.exec(`
        ALTER TABLE companies ADD COLUMN quantity_issued REAL;
        ALTER TABLE companies ADD COLUMN is_sp_sl20 INTEGER NOT NULL DEFAULT 0;

        ALTER TABLE reports ADD COLUMN net_interest_income REAL;
        ALTER TABLE reports ADD COLUMN npl_ratio REAL;
        ALTER TABLE reports ADD COLUMN capital_adequacy_ratio REAL;

        CREATE TABLE IF NOT EXISTS ingestion_jobs (
          id TEXT PRIMARY KEY,
          symbol TEXT NOT NULL,
          report_path TEXT NOT NULL,
          report_type TEXT NOT NULL,
          file_text TEXT,
          fiscal_year_hint INTEGER,
          period_hint TEXT,
          priority REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          attempts INTEGER NOT NULL DEFAULT 0,
          error TEXT,
          updated_at TEXT NOT NULL,
          UNIQUE(symbol, report_path)
        );

        CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_status_prio
          ON ingestion_jobs(status, priority DESC, updated_at ASC);

        CREATE TABLE IF NOT EXISTS ingestion_daily_usage (
          date TEXT PRIMARY KEY,
          requests_count INTEGER NOT NULL DEFAULT 0
        );
      `);

      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)'
      );
      insertSetting.run('ingestion_delay_ms', JSON.stringify(DEFAULT_SETTINGS.ingestion_delay_ms));
      insertSetting.run('ingestion_daily_cap', JSON.stringify(DEFAULT_SETTINGS.ingestion_daily_cap));
    },
  },
];

export function applyMigrations(
  db: Database.Database,
  migrationList: Migration[] = migrations
): number {
  const sorted = [...migrationList].sort((a, b) => a.version - b.version);
  let currentVersion = Number(db.pragma('user_version', { simple: true }) ?? 0);

  for (const migration of sorted) {
    if (migration.version <= currentVersion) {
      continue;
    }
    const runMigration = db.transaction(() => {
      migration.up(db);
      db.pragma(`user_version = ${migration.version}`);
    });
    runMigration();
    currentVersion = migration.version;
  }

  return currentVersion;
}
