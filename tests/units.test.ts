import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runUnitsMigration } from '../scripts/migrate-units.js';
import { syncCompaniesBulk } from '../server/db/companies.js';
import { createDatabase, setDbForTests } from '../server/db/connection.js';
import { DEFAULT_SETTINGS } from '../server/db/migrations.js';
import { upsertPricesBulk } from '../server/db/prices.js';
import {
  insertStrictReport,
  listReportsBySymbol,
  listVerifiedReports,
} from '../server/db/reports.js';
import { listUnitAuditRows } from '../server/db/unitAudit.js';
import { addToWatchlist, listWatchlist } from '../server/db/watchlist.js';
import { computeStockScore } from '../server/services/scoring.js';
import { canonicalizeSymbol, repairOrphanSymbols } from '../server/services/symbols.js';
import { detectUnitMultiplier } from '../server/services/units.js';

let db: Database.Database;

beforeEach(() => {
  db = createDatabase(':memory:');
  setDbForTests(db);
});

afterEach(() => {
  setDbForTests(null);
  db.close();
});

describe('Unit detection, reversible migration, and symbol canonicalization', () => {
  it('detects Rs., Rs. 000, and Rs. Mn reliably against market cap and EPS', () => {
    const resThousands = detectUnitMultiplier({
      net_profit: 2_000_000,
      total_equity: 20_000_000,
      total_assets: 100_000_000,
      eps: 20,
      market_cap: 12_000_000_000,
      last_price: 120,
    });
    expect(resThousands.status).toBe('detected');
    expect(resThousands.multiplier).toBe(1000);
    expect(resThousands.confidence).toBe('high');

    const resMillions = detectUnitMultiplier({
      net_profit: 2_000,
      total_equity: 20_000,
      total_assets: 100_000,
      eps: 20,
      market_cap: 12_000_000_000,
      last_price: 120,
    });
    expect(resMillions.status).toBe('detected');
    expect(resMillions.multiplier).toBe(1000000);

    const resRupees = detectUnitMultiplier({
      net_profit: 2_000_000_000,
      total_equity: 20_000_000_000,
      total_assets: 100_000_000_000,
      eps: 20,
      market_cap: 12_000_000_000,
      last_price: 120,
    });
    expect(resRupees.status).toBe('detected');
    expect(resRupees.multiplier).toBe(1);

    const missingRef = detectUnitMultiplier({
      net_profit: 1000,
      total_equity: 5000,
      total_assets: 10000,
      eps: null,
      market_cap: null,
      last_price: null,
    });
    expect(missingRef.status).toBe('legacy_unverified');
    expect(missingRef.multiplier).toBeNull();
  });

  it('supports dry-run, idempotent normalization without scaling EPS, and full undo', async () => {
    await syncCompaniesBulk([
      {
        symbol: 'COMB.N0000',
        name: 'Commercial Bank',
        sector: 'Banks',
        market_cap: 12_000_000_000,
      },
    ]);
    await upsertPricesBulk([
      {
        symbol: 'COMB.N0000',
        date: '2026-02-01',
        open: 120,
        high: 120,
        low: 120,
        close: 120,
        volume: 50000,
        turnover: 6000000,
      },
    ]);

    await insertStrictReport({
      symbol: 'COMB.N0000',
      fiscal_year: 2025,
      period: 'Annual',
      level: 'Group',
      revenue: 5_000_000,
      net_profit: 2_000_000,
      total_assets: 100_000_000,
      total_equity: 20_000_000,
      eps: 20,
      dividends_per_share: 5,
      units_multiplier: 1,
      units_source: 'legacy_unverified',
      needs_unit_confirmation: 0,
    });

    await insertStrictReport({
      symbol: 'UNKN.N0000',
      fiscal_year: 2025,
      period: 'Annual',
      level: 'Group',
      revenue: 1_000,
      net_profit: 200,
      total_assets: 5_000,
      total_equity: 2_000,
      eps: null,
      units_multiplier: 1,
      units_source: 'legacy_unverified',
      needs_unit_confirmation: 0,
    });

    const dryRes = await runUnitsMigration({ dryRun: true, skipBackup: true });
    expect(dryRes.mode).toBe('dry-run');
    if ('totals' in dryRes) {
      expect(dryRes.totals.auto_applicable).toBe(1);
      expect(dryRes.totals.legacy_unverified).toBe(1);
    }

    const beforeReports = await listReportsBySymbol('COMB.N0000');
    expect(beforeReports[0].net_profit).toBe(2_000_000);
    expect(listUnitAuditRows()).toHaveLength(0);

    const applyRes = await runUnitsMigration({ dryRun: false, skipBackup: true });
    expect(applyRes.mode).toBe('apply');

    const normalized = (await listReportsBySymbol('COMB.N0000'))[0];
    expect(normalized.units_multiplier).toBe(1000);
    expect(normalized.units_source).toBe('auto');
    expect(normalized.needs_unit_confirmation).toBe(0);
    expect(normalized.net_profit).toBe(2_000_000_000);
    expect(normalized.revenue).toBe(5_000_000_000);
    expect(normalized.eps).toBe(20);
    expect(normalized.dividends_per_share).toBe(5);
    expect(normalized.original_values_json).toBeTruthy();

    const unconfirmed = (await listReportsBySymbol('UNKN.N0000'))[0];
    expect(unconfirmed.needs_unit_confirmation).toBe(1);
    expect(unconfirmed.units_source).toBe('legacy_unverified');

    const verifiedList = await listVerifiedReports();
    expect(verifiedList.map((r) => r.symbol)).toEqual(['COMB.N0000']);

    const scoreUnconfirmed = computeStockScore({
      company: { symbol: 'UNKN.N0000', name: 'Unknown Co', sector: 'Banks' },
      reports: [unconfirmed],
      prices: [
        {
          symbol: 'UNKN.N0000',
          date: '2026-02-01',
          open: 10,
          high: 10,
          low: 10,
          close: 10,
          volume: 1000,
          turnover: 10000,
        },
      ],
      benchmark: null,
      announcements: [],
      settings: DEFAULT_SETTINGS,
      nowIso: '2026-02-02T00:00:00Z',
    });
    expect(scoreUnconfirmed.flags).toContain('Unit Unconfirmed');
    expect(scoreUnconfirmed.rating).toBe('Insufficient data');

    const secondApply = await runUnitsMigration({ dryRun: false, skipBackup: true });
    if ('totals' in secondApply) {
      expect(secondApply.totals.already_normalized).toBe(2);
      expect(secondApply.totals.auto_applicable).toBe(0);
    }
    const stillSame = (await listReportsBySymbol('COMB.N0000'))[0];
    expect(stillSame.net_profit).toBe(2_000_000_000);

    const undoRes = await runUnitsMigration({ undo: true, skipBackup: true });
    expect(undoRes.mode).toBe('undo');
    if ('restored' in undoRes) {
      expect(undoRes.restored).toBe(1);
    }
    const restored = (await listReportsBySymbol('COMB.N0000'))[0];
    expect(restored.net_profit).toBe(2_000_000);
    expect(restored.units_multiplier).toBe(1);
    expect(restored.units_source).toBe('legacy_unverified');
    expect(listUnitAuditRows().length).toBeGreaterThanOrEqual(2);
  });

  it('canonicalizes symbol strings and repairs orphan non-canonical database rows', async () => {
    expect(canonicalizeSymbol('comb')).toBe('COMB.N0000');
    expect(canonicalizeSymbol('COMB.n0000')).toBe('COMB.N0000');
    expect(canonicalizeSymbol('ASPI')).toBe('ASPI');

    await syncCompaniesBulk([{ symbol: 'COMB.N0000', name: 'Commercial Bank', sector: 'Banks' }]);
    db.prepare('INSERT INTO watchlist (symbol, added_at) VALUES (?, ?)').run(
      'COMB',
      '2026-01-01T00:00:00Z'
    );
    await addToWatchlist('JKH');

    const repaired = repairOrphanSymbols();
    expect(repaired.watchlistUpdated).toBeGreaterThanOrEqual(1);

    const wl = await listWatchlist();
    const symbols = wl.map((w) => w.symbol).sort();
    expect(symbols).toEqual(['COMB.N0000', 'JKH.N0000']);
  });
});
