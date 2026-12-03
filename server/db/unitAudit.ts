import { getDb } from './connection.js';

export interface ReportUnitAuditRow {
  id: number;
  report_id: string;
  changed_at: string;
  old_multiplier: number | null;
  new_multiplier: number;
  source: string;
  reason: string | null;
}

export function insertUnitAudit(input: {
  report_id: string;
  changed_at?: string;
  old_multiplier: number | null;
  new_multiplier: number;
  source: string;
  reason: string | null;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO report_unit_audit (report_id, changed_at, old_multiplier, new_multiplier, source, reason)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    input.report_id,
    input.changed_at ?? new Date().toISOString(),
    input.old_multiplier,
    input.new_multiplier,
    input.source,
    input.reason
  );
}

export function listUnitAuditRows(limit = 200): ReportUnitAuditRow[] {
  const db = getDb();
  return db
    .prepare(
      'SELECT id, report_id, changed_at, old_multiplier, new_multiplier, source, reason FROM report_unit_audit ORDER BY id DESC LIMIT ?'
    )
    .all(limit) as ReportUnitAuditRow[];
}

export function listLastAutoMigrationAuditRows(): ReportUnitAuditRow[] {
  const db = getDb();
  const latest = db
    .prepare(
      "SELECT changed_at FROM report_unit_audit WHERE source = 'auto' ORDER BY id DESC LIMIT 1"
    )
    .get() as { changed_at: string } | undefined;
  if (!latest) return [];
  const prefix = latest.changed_at.slice(0, 16);
  return db
    .prepare(
      "SELECT id, report_id, changed_at, old_multiplier, new_multiplier, source, reason FROM report_unit_audit WHERE source = 'auto' AND changed_at LIKE ? ORDER BY id DESC"
    )
    .all(`${prefix}%`) as ReportUnitAuditRow[];
}
