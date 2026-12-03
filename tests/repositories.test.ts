import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getCompanyBySymbol, syncCompaniesBulk } from '../server/db/companies.js';
import { createDatabase, setDbForTests } from '../server/db/connection.js';
import { applyMigrations, migrations } from '../server/db/migrations.js';
import { getLatestPrice, getPricesBySymbol, upsertPricesBulk } from '../server/db/prices.js';
import { insertStrictReport, listReportsBySymbol, upsertReport } from '../server/db/reports.js';
import { getSettings, saveSettings } from '../server/db/settings.js';

let db: Database.Database;

beforeEach(() => {
  db = createDatabase(':memory:');
  setDbForTests(db);
});

afterEach(() => {
  setDbForTests(null);
  db.close();
});

describe('SQLite migrations and repositories', () => {
  it('applies versioned migrations in order and seeds settings', async () => {
    const version = Number(db.pragma('user_version', { simple: true }));
    expect(version).toBe(migrations[migrations.length - 1].version);

    const settings = await getSettings();
    expect(settings.risk_free_rate).toBeCloseTo(0.1);
    expect(settings.pillar_weights.valuation).toBe(30);

    await saveSettings({ risk_free_rate: 0.12 });
    const updated = await getSettings();
    expect(updated.risk_free_rate).toBeCloseTo(0.12);
  });

  it('skips already-applied migrations and applies newer ones cleanly', () => {
    const testDb = new Database(':memory:');
    const v1 = applyMigrations(testDb, [migrations[0]]);
    expect(v1).toBe(1);

    const v2 = applyMigrations(testDb, migrations);
    expect(v2).toBe(migrations.length);
    testDb.close();
  });

  it('inserts and updates daily prices using (symbol, date) conflict handling', async () => {
    const count1 = await upsertPricesBulk([
      {
        symbol: 'COMB.N0000',
        date: '2026-01-02',
        open: 100,
        high: 105,
        low: 99,
        close: 103,
        volume: 50000,
        turnover: 5150000,
      },
      {
        symbol: 'COMB.N0000',
        date: '2026-01-03',
        open: 103,
        high: 108,
        low: 102,
        close: 107,
        volume: 62000,
        turnover: 6634000,
      },
    ]);
    expect(count1).toBe(2);

    await upsertPricesBulk([
      {
        symbol: 'COMB.N0000',
        date: '2026-01-03',
        open: null,
        high: null,
        low: null,
        close: 109,
        volume: 70000,
        turnover: 7630000,
      },
    ]);

    const series = await getPricesBySymbol('COMB.N0000');
    expect(series).toHaveLength(2);
    const latest = await getLatestPrice('COMB.N0000');
    expect(latest?.close).toBe(109);
    expect(latest?.open).toBe(103);
  });

  it('enforces unique constraint on duplicate report keys and upserts cleanly', async () => {
    await insertStrictReport({
      symbol: 'JKH.N0000',
      fiscal_year: 2025,
      period: 'Annual',
      level: 'Group',
      revenue: 100000,
      net_profit: 12000,
    });

    await expect(
      insertStrictReport({
        symbol: 'JKH.N0000',
        fiscal_year: 2025,
        period: 'Annual',
        level: 'Group',
        revenue: 105000,
        net_profit: 13000,
      })
    ).rejects.toThrow(/UNIQUE constraint failed/i);

    const upserted = await upsertReport({
      symbol: 'JKH.N0000',
      fiscal_year: 2025,
      period: 'Annual',
      level: 'Group',
      revenue: 110000,
      net_profit: 15000,
    });
    expect(upserted.updated).toBe(true);

    const reports = await listReportsBySymbol('JKH.N0000');
    expect(reports).toHaveLength(1);
    expect(reports[0].revenue).toBe(110000);
  });

  it('rolls back transactions cleanly on failure', async () => {
    await syncCompaniesBulk([
      { symbol: 'HNB.N0000', name: 'Hatton National Bank', sector: 'Banks' },
    ]);

    const failingTx = db.transaction(() => {
      db.prepare('INSERT INTO companies (symbol, name, sector) VALUES (?, ?, ?)').run(
        'SAMP.N0000',
        'Sampath Bank',
        'Banks'
      );
      throw new Error('Simulated rollback error');
    });

    expect(() => failingTx()).toThrow('Simulated rollback error');
    const missing = await getCompanyBySymbol('SAMP.N0000');
    expect(missing).toBeNull();
    const existing = await getCompanyBySymbol('HNB.N0000');
    expect(existing?.name).toBe('Hatton National Bank');
  });
});
