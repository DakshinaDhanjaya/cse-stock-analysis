import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type {
  CalibrationRecord,
  ConfidenceLevel,
  PillarKey,
  PillarScore,
  Rating,
  ScoreDriversPayload,
  ScoreRecord,
} from '../types.js';

interface RawScoreRow {
  symbol: string;
  composite: number | null;
  rating: string;
  confidence: string;
  pillars_json: string;
  drivers_json: string;
  flags_json: string;
  report_period_used: string | null;
  computed_at: string;
}

function hydrateScore(row: RawScoreRow): ScoreRecord {
  return {
    symbol: row.symbol,
    composite: row.composite,
    rating: row.rating as Rating,
    confidence: row.confidence as ConfidenceLevel,
    pillars: JSON.parse(row.pillars_json) as Record<PillarKey, PillarScore>,
    drivers: JSON.parse(row.drivers_json) as ScoreDriversPayload,
    flags: JSON.parse(row.flags_json) as string[],
    report_period_used: row.report_period_used,
    computed_at: row.computed_at,
  };
}

export async function getScoreBySymbol(symbol: string): Promise<ScoreRecord | null> {
  const db = getDb();
  const canon = canonicalizeSymbol(symbol);
  const row = db
    .prepare(
      'SELECT symbol, composite, rating, confidence, pillars_json, drivers_json, flags_json, report_period_used, computed_at FROM scores WHERE symbol = ?'
    )
    .get(canon) as RawScoreRow | undefined;
  return row ? hydrateScore(row) : null;
}

export async function listAllScores(): Promise<ScoreRecord[]> {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT symbol, composite, rating, confidence, pillars_json, drivers_json, flags_json, report_period_used, computed_at FROM scores ORDER BY COALESCE(composite, -1) DESC'
    )
    .all() as RawScoreRow[];
  return rows.map(hydrateScore);
}

export async function upsertScore(score: ScoreRecord): Promise<void> {
  const db = getDb();
  const canon = canonicalizeSymbol(score.symbol);
  db.prepare(
    `INSERT INTO scores (symbol, composite, rating, confidence, pillars_json, drivers_json, flags_json, report_period_used, computed_at)
     VALUES (@symbol, @composite, @rating, @confidence, @pillars_json, @drivers_json, @flags_json, @report_period_used, @computed_at)
     ON CONFLICT(symbol) DO UPDATE SET
       composite = excluded.composite,
       rating = excluded.rating,
       confidence = excluded.confidence,
       pillars_json = excluded.pillars_json,
       drivers_json = excluded.drivers_json,
       flags_json = excluded.flags_json,
       report_period_used = excluded.report_period_used,
       computed_at = excluded.computed_at`
  ).run({
    symbol: canon,
    composite: score.composite,
    rating: score.rating,
    confidence: score.confidence,
    pillars_json: JSON.stringify(score.pillars),
    drivers_json: JSON.stringify(score.drivers),
    flags_json: JSON.stringify(score.flags),
    report_period_used: score.report_period_used,
    computed_at: score.computed_at,
  });
}

export async function upsertScoresBulk(
  scores: ScoreRecord[],
  calibration?: CalibrationRecord
): Promise<number> {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO scores (symbol, composite, rating, confidence, pillars_json, drivers_json, flags_json, report_period_used, computed_at)
     VALUES (@symbol, @composite, @rating, @confidence, @pillars_json, @drivers_json, @flags_json, @report_period_used, @computed_at)
     ON CONFLICT(symbol) DO UPDATE SET
       composite = excluded.composite,
       rating = excluded.rating,
       confidence = excluded.confidence,
       pillars_json = excluded.pillars_json,
       drivers_json = excluded.drivers_json,
       flags_json = excluded.flags_json,
       report_period_used = excluded.report_period_used,
       computed_at = excluded.computed_at`
  );
  const calStmt = db.prepare(
    `INSERT INTO calibration (id, active_basis, cutoffs_json, distribution_json, computed_at)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       active_basis = excluded.active_basis,
       cutoffs_json = excluded.cutoffs_json,
       distribution_json = excluded.distribution_json,
       computed_at = excluded.computed_at`
  );
  const runTx = db.transaction((items: ScoreRecord[]) => {
    for (const score of items) {
      stmt.run({
        symbol: canonicalizeSymbol(score.symbol),
        composite: score.composite,
        rating: score.rating,
        confidence: score.confidence,
        pillars_json: JSON.stringify(score.pillars),
        drivers_json: JSON.stringify(score.drivers),
        flags_json: JSON.stringify(score.flags),
        report_period_used: score.report_period_used,
        computed_at: score.computed_at,
      });
    }
    if (calibration) {
      calStmt.run(
        calibration.active_basis,
        JSON.stringify(calibration.cutoffs),
        JSON.stringify(calibration.distribution),
        calibration.computed_at
      );
    }
    return items.length;
  });
  return runTx(scores);
}
