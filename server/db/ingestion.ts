import crypto from 'crypto';
import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { IngestionJobRecord, IngestionJobStatus } from '../types.js';

export interface EnqueueJobInput {
  symbol: string;
  report_path: string;
  report_type: 'Annual' | 'Quarterly';
  file_text?: string | null;
  fiscal_year_hint?: number | null;
  period_hint?: string | null;
  priority?: number;
}

export function resetStaleRunningJobs(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE ingestion_jobs
       SET status = 'pending', updated_at = ?
       WHERE status = 'running'`
    )
    .run(now);
  return res.changes;
}

export function enqueueJobsBulk(inputs: EnqueueJobInput[]): number {
  if (inputs.length === 0) return 0;
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO ingestion_jobs (
      id, symbol, report_path, report_type, file_text,
      fiscal_year_hint, period_hint, priority, status, attempts, error, updated_at
    ) VALUES (
      @id, @symbol, @report_path, @report_type, @file_text,
      @fiscal_year_hint, @period_hint, @priority, 'pending', 0, NULL, @updated_at
    )`
  );

  const runTx = db.transaction((items: EnqueueJobInput[]) => {
    let inserted = 0;
    for (const item of items) {
      const res = stmt.run({
        id: crypto.randomUUID(),
        symbol: canonicalizeSymbol(item.symbol),
        report_path: item.report_path,
        report_type: item.report_type,
        file_text: item.file_text ?? null,
        fiscal_year_hint: item.fiscal_year_hint ?? null,
        period_hint: item.period_hint ?? null,
        priority: item.priority ?? 0,
        updated_at: now,
      });
      inserted += res.changes;
    }
    return inserted;
  });

  return runTx(inputs);
}

export function getNextPendingJob(): IngestionJobRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, symbol, report_path, report_type, file_text,
              fiscal_year_hint, period_hint, priority, status, attempts, error, updated_at
       FROM ingestion_jobs
       WHERE status = 'pending'
       ORDER BY priority DESC, updated_at ASC
       LIMIT 1`
    )
    .get() as IngestionJobRecord | undefined;
  return row ?? null;
}

export function updateJobStatus(
  id: string,
  status: IngestionJobStatus,
  opts: { incrementAttempts?: boolean; error?: string | null } = {}
): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE ingestion_jobs
     SET status = @status,
         attempts = attempts + @inc,
         error = @error,
         updated_at = @updated_at
     WHERE id = @id`
  ).run({
    id,
    status,
    inc: opts.incrementAttempts ? 1 : 0,
    error: opts.error === undefined ? null : opts.error,
    updated_at: now,
  });
}

export function retryFailedJobs(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE ingestion_jobs
       SET status = 'pending', error = NULL, updated_at = ?
       WHERE status = 'failed'`
    )
    .run(now);
  return res.changes;
}

export function getQueueCounts(): {
  pending: number;
  running: number;
  done: number;
  failed: number;
  total: number;
} {
  const db = getDb();
  const rows = db
    .prepare('SELECT status, COUNT(*) as cnt FROM ingestion_jobs GROUP BY status')
    .all() as Array<{ status: IngestionJobStatus; cnt: number }>;
  const map = new Map(rows.map((r) => [r.status, r.cnt]));
  const pending = map.get('pending') ?? 0;
  const running = map.get('running') ?? 0;
  const done = map.get('done') ?? 0;
  const failed = map.get('failed') ?? 0;
  return { pending, running, done, failed, total: pending + running + done + failed };
}

export function listFailedJobs(limit = 100): IngestionJobRecord[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, symbol, report_path, report_type, file_text,
              fiscal_year_hint, period_hint, priority, status, attempts, error, updated_at
       FROM ingestion_jobs
       WHERE status = 'failed'
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .all(limit) as IngestionJobRecord[];
}

export function listAllJobs(): IngestionJobRecord[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, symbol, report_path, report_type, file_text,
              fiscal_year_hint, period_hint, priority, status, attempts, error, updated_at
       FROM ingestion_jobs
       ORDER BY priority DESC, updated_at DESC`
    )
    .all() as IngestionJobRecord[];
}

export function getDailyUsage(date = new Date().toISOString().slice(0, 10)): number {
  const db = getDb();
  const row = db
    .prepare('SELECT requests_count FROM ingestion_daily_usage WHERE date = ?')
    .get(date) as { requests_count: number } | undefined;
  return row?.requests_count ?? 0;
}

export function incrementDailyUsage(date = new Date().toISOString().slice(0, 10)): number {
  const db = getDb();
  db.prepare(
    `INSERT INTO ingestion_daily_usage (date, requests_count)
     VALUES (?, 1)
     ON CONFLICT(date) DO UPDATE SET requests_count = requests_count + 1`
  ).run(date);
  return getDailyUsage(date);
}
