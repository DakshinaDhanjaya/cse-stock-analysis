import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { AnnouncementRecord } from '../types.js';

export async function listAnnouncementsBySymbol(symbol: string): Promise<AnnouncementRecord[]> {
  const db = getDb();
  const canon = canonicalizeSymbol(symbol);
  return db
    .prepare(
      'SELECT id, symbol, published_at, title, category, raw_json FROM announcements WHERE symbol = ? ORDER BY published_at DESC LIMIT 30'
    )
    .all(canon) as AnnouncementRecord[];
}

export async function upsertAnnouncementsBulk(items: AnnouncementRecord[]): Promise<number> {
  if (items.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO announcements (id, symbol, published_at, title, category, raw_json)
     VALUES (@id, @symbol, @published_at, @title, @category, @raw_json)
     ON CONFLICT(id) DO UPDATE SET
       category = excluded.category,
       raw_json = excluded.raw_json`
  );
  const runTx = db.transaction((rows: AnnouncementRecord[]) => {
    for (const row of rows) {
      stmt.run({ ...row, symbol: canonicalizeSymbol(row.symbol) });
    }
    return rows.length;
  });
  return runTx(items);
}
