import { getDb } from './connection.js';
import type { CalibrationBasis, CalibrationRecord, Rating } from '../types.js';

export async function getCalibration(): Promise<CalibrationRecord | null> {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT active_basis, cutoffs_json, distribution_json, computed_at FROM calibration WHERE id = 1'
    )
    .get() as
    | {
        active_basis: string;
        cutoffs_json: string;
        distribution_json: string;
        computed_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    active_basis: row.active_basis as CalibrationBasis,
    cutoffs: JSON.parse(row.cutoffs_json),
    distribution: JSON.parse(row.distribution_json) as Record<Rating, number>,
    computed_at: row.computed_at,
  };
}

export async function saveCalibration(record: CalibrationRecord): Promise<void> {
  const db = getDb();
  db.prepare(
    `INSERT INTO calibration (id, active_basis, cutoffs_json, distribution_json, computed_at)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       active_basis = excluded.active_basis,
       cutoffs_json = excluded.cutoffs_json,
       distribution_json = excluded.distribution_json,
       computed_at = excluded.computed_at`
  ).run(
    record.active_basis,
    JSON.stringify(record.cutoffs),
    JSON.stringify(record.distribution),
    record.computed_at
  );
}
