import fs from 'fs';
import path from 'path';
import { getCompanyBySymbol } from '../server/db/companies.js';
import { closeDb, getDb } from '../server/db/connection.js';
import { getLatestPrice } from '../server/db/prices.js';
import {
  getReportById,
  listAllReports,
  updateReportUnitConversion,
} from '../server/db/reports.js';
import {
  insertUnitAudit,
  listLastAutoMigrationAuditRows,
} from '../server/db/unitAudit.js';
import { BACKUPS_DIR, backupDatabase } from '../server/services/dbOps.js';
import { repairOrphanSymbols } from '../server/services/symbols.js';
import {
  detectUnitMultiplier,
  scaleMonetaryFields,
  snapshotMonetaryValues,
} from '../server/services/units.js';
import type { ReportRecord } from '../server/types.js';

function hasRecentBackup(maxAgeMs = 3600 * 1000): boolean {
  if (!fs.existsSync(BACKUPS_DIR)) return false;
  const now = Date.now();
  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.startsWith('cse-analyst-') && f.endsWith('.db'));
  return files.some((f) => {
    const stat = fs.statSync(path.join(BACKUPS_DIR, f));
    return now - stat.mtimeMs <= maxAgeMs;
  });
}

function ensureRecentBackup(): string | null {
  if (hasRecentBackup()) return null;
  return backupDatabase();
}

export async function runUnitsMigration(options: {
  dryRun?: boolean;
  undo?: boolean;
  skipBackup?: boolean;
}) {
  const db = getDb();

  if (options.undo) {
    const auditRows = listLastAutoMigrationAuditRows();
    if (auditRows.length === 0) {
      return { mode: 'undo', restored: 0, skipped: 0 };
    }
    if (!options.skipBackup) {
      ensureRecentBackup();
    }
    let restored = 0;
    let skipped = 0;
    const nowIso = new Date().toISOString();

    for (const row of auditRows) {
      const report = await getReportById(row.report_id);
      if (!report || !report.original_values_json) {
        skipped += 1;
        continue;
      }
      const originals = JSON.parse(report.original_values_json) as Record<string, number | null>;
      const runTx = db.transaction(() => {
        const merged: ReportRecord = { ...report, ...originals };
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
            units_multiplier = 1,
            units_source = 'legacy_unverified',
            unit_check_json = NULL,
            original_values_json = NULL,
            needs_unit_confirmation = 0
          WHERE id = @id`
        ).run({
          id: merged.id,
          revenue: merged.revenue ?? null,
          net_profit: merged.net_profit ?? null,
          total_assets: merged.total_assets ?? null,
          total_liabilities: merged.total_liabilities ?? null,
          total_equity: merged.total_equity ?? null,
          operating_cash_flow: merged.operating_cash_flow ?? null,
          cash_at_end: merged.cash_at_end ?? null,
          current_assets: merged.current_assets ?? null,
          current_liabilities: merged.current_liabilities ?? null,
          long_term_debt: merged.long_term_debt ?? null,
          interest_expense: merged.interest_expense ?? null,
          ebit: merged.ebit ?? null,
          retained_earnings: merged.retained_earnings ?? null,
          gross_profit: merged.gross_profit ?? null,
          profit_attributable_to_parent: merged.profit_attributable_to_parent ?? null,
          results_from_operating_activities: merged.results_from_operating_activities ?? null,
          profit_before_tax: merged.profit_before_tax ?? null,
          investing_cash_flow: merged.investing_cash_flow ?? null,
          financing_cash_flow: merged.financing_cash_flow ?? null,
          capex: merged.capex ?? null,
          free_cash_flow: merged.free_cash_flow ?? null,
          non_current_liabilities: merged.non_current_liabilities ?? null,
        });
        insertUnitAudit({
          report_id: report.id,
          changed_at: nowIso,
          old_multiplier: report.units_multiplier ?? 1,
          new_multiplier: 1,
          source: 'undo',
          reason: `Restored original values from audit #${row.id}`,
        });
      });
      runTx();
      restored += 1;
    }

    return { mode: 'undo', restored, skipped };
  }

  if (!options.dryRun) {
    if (!options.skipBackup) {
      ensureRecentBackup();
    }
    repairOrphanSymbols();
  }

  const reports = await listAllReports();
  const rows: Array<{
    report_id: string;
    symbol: string;
    period: string;
    level: string;
    detected_multiplier: number | null;
    confidence: string;
    action: 'apply' | 'flag' | 'skip';
    reason: string;
  }> = [];

  const totals = {
    total_reports: reports.length,
    auto_applicable: 0,
    ambiguous: 0,
    legacy_unverified: 0,
    already_normalized: 0,
  };

  for (const r of reports) {
    const alreadyDone =
      r.units_source === 'extracted' ||
      r.units_source === 'auto' ||
      r.units_source === 'manual' ||
      r.needs_unit_confirmation === 1;

    if (alreadyDone) {
      totals.already_normalized += 1;
      rows.push({
        report_id: r.id,
        symbol: r.symbol,
        period: `${r.fiscal_year} ${r.period}`,
        level: r.level,
        detected_multiplier: r.units_multiplier ?? 1,
        confidence: 'existing',
        action: 'skip',
        reason: `Already processed (${r.units_source})`,
      });
      continue;
    }

    const [company, latestPrice] = await Promise.all([
      getCompanyBySymbol(r.symbol),
      getLatestPrice(r.symbol),
    ]);

    const detection = detectUnitMultiplier({
      net_profit: r.net_profit,
      total_equity: r.total_equity,
      total_assets: r.total_assets,
      eps: r.eps,
      shares_outstanding: r.shares_outstanding,
      market_cap: company?.market_cap ?? null,
      last_price: latestPrice?.close ?? null,
      period: r.period,
    });

    if (detection.status === 'detected' && detection.multiplier !== null) {
      totals.auto_applicable += 1;
      rows.push({
        report_id: r.id,
        symbol: r.symbol,
        period: `${r.fiscal_year} ${r.period}`,
        level: r.level,
        detected_multiplier: detection.multiplier,
        confidence: detection.confidence,
        action: 'apply',
        reason: detection.reason,
      });

      if (!options.dryRun) {
        const snapshot = snapshotMonetaryValues(r);
        const scaled = scaleMonetaryFields(r, detection.multiplier);
        const runTx = db.transaction(() => {
          updateReportUnitConversion(r.id, {
            ...scaled,
            units_multiplier: detection.multiplier!,
            units_source: 'auto',
            unit_check_json: JSON.stringify(detection),
            original_values_json: JSON.stringify(snapshot),
            needs_unit_confirmation: 0,
          });
          insertUnitAudit({
            report_id: r.id,
            old_multiplier: r.units_multiplier ?? 1,
            new_multiplier: detection.multiplier!,
            source: 'auto',
            reason: detection.reason,
          });
        });
        runTx();
      }
    } else {
      if (detection.status === 'legacy_unverified') totals.legacy_unverified += 1;
      else totals.ambiguous += 1;

      rows.push({
        report_id: r.id,
        symbol: r.symbol,
        period: `${r.fiscal_year} ${r.period}`,
        level: r.level,
        detected_multiplier: null,
        confidence: detection.confidence,
        action: 'flag',
        reason: detection.reason,
      });

      if (!options.dryRun) {
        db.prepare(
          `UPDATE reports SET
            units_source = ?,
            unit_check_json = ?,
            needs_unit_confirmation = 1
          WHERE id = ?`
        ).run(detection.source, JSON.stringify(detection), r.id);
      }
    }
  }

  return {
    mode: options.dryRun ? 'dry-run' : 'apply',
    totals,
    rows,
  };
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.includes('migrate-units');

if (isDirectRun) {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const undo = args.has('--undo');
  runUnitsMigration({ dryRun, undo })
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error('Unit migration failed:', err);
      process.exitCode = 1;
    })
    .finally(() => {
      closeDb();
    });
}
