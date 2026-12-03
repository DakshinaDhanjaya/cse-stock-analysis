import { getDb } from './connection.js';
import { DEFAULT_SETTINGS } from './migrations.js';
import type { AppSettings } from '../types.js';

export async function getSettings(): Promise<AppSettings> {
  const db = getDb();
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as Array<{
    key: string;
    value_json: string;
  }>;

  const map = new Map(rows.map((r) => [r.key, JSON.parse(r.value_json)]));
  return {
    risk_free_rate:
      typeof map.get('risk_free_rate') === 'number'
        ? map.get('risk_free_rate')
        : DEFAULT_SETTINGS.risk_free_rate,
    market_risk_premium:
      typeof map.get('market_risk_premium') === 'number'
        ? map.get('market_risk_premium')
        : DEFAULT_SETTINGS.market_risk_premium,
    transaction_cost_pct:
      typeof map.get('transaction_cost_pct') === 'number'
        ? map.get('transaction_cost_pct')
        : DEFAULT_SETTINGS.transaction_cost_pct,
    pillar_weights: map.get('pillar_weights') ?? DEFAULT_SETTINGS.pillar_weights,
    min_pillar_metrics:
      typeof map.get('min_pillar_metrics') === 'number'
        ? map.get('min_pillar_metrics')
        : DEFAULT_SETTINGS.min_pillar_metrics,
    shrinkage_full_coverage:
      typeof map.get('shrinkage_full_coverage') === 'number'
        ? map.get('shrinkage_full_coverage')
        : DEFAULT_SETTINGS.shrinkage_full_coverage,
    ingestion_delay_ms:
      typeof map.get('ingestion_delay_ms') === 'number'
        ? map.get('ingestion_delay_ms')
        : DEFAULT_SETTINGS.ingestion_delay_ms,
    ingestion_daily_cap:
      typeof map.get('ingestion_daily_cap') === 'number'
        ? map.get('ingestion_daily_cap')
        : DEFAULT_SETTINGS.ingestion_daily_cap,
  };
}

export async function saveSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const db = getDb();
  const current = await getSettings();
  const next: AppSettings = {
    risk_free_rate: partial.risk_free_rate ?? current.risk_free_rate,
    market_risk_premium: partial.market_risk_premium ?? current.market_risk_premium,
    transaction_cost_pct: partial.transaction_cost_pct ?? current.transaction_cost_pct,
    pillar_weights: partial.pillar_weights ?? current.pillar_weights,
    min_pillar_metrics: partial.min_pillar_metrics ?? current.min_pillar_metrics,
    shrinkage_full_coverage: partial.shrinkage_full_coverage ?? current.shrinkage_full_coverage,
    ingestion_delay_ms: partial.ingestion_delay_ms ?? current.ingestion_delay_ms,
    ingestion_daily_cap: partial.ingestion_daily_cap ?? current.ingestion_daily_cap,
  };

  const stmt = db.prepare(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
  );
  const runTx = db.transaction(() => {
    stmt.run('risk_free_rate', JSON.stringify(next.risk_free_rate));
    stmt.run('market_risk_premium', JSON.stringify(next.market_risk_premium));
    stmt.run('transaction_cost_pct', JSON.stringify(next.transaction_cost_pct));
    stmt.run('pillar_weights', JSON.stringify(next.pillar_weights));
    stmt.run('min_pillar_metrics', JSON.stringify(next.min_pillar_metrics));
    stmt.run('shrinkage_full_coverage', JSON.stringify(next.shrinkage_full_coverage));
    stmt.run('ingestion_delay_ms', JSON.stringify(next.ingestion_delay_ms));
    stmt.run('ingestion_daily_cap', JSON.stringify(next.ingestion_daily_cap));
  });
  runTx();
  return next;
}
