import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { WatchlistRecord } from '../types.js';

export async function listWatchlist(): Promise<WatchlistRecord[]> {
  const db = getDb();
  return db
    .prepare('SELECT symbol, added_at FROM watchlist ORDER BY added_at DESC')
    .all() as WatchlistRecord[];
}

export async function addToWatchlist(symbol: string): Promise<WatchlistRecord> {
  const db = getDb();
  const cleanSymbol = canonicalizeSymbol(symbol);
  const addedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO watchlist (symbol, added_at) VALUES (?, ?)
     ON CONFLICT(symbol) DO NOTHING`
  ).run(cleanSymbol, addedAt);
  return db
    .prepare('SELECT symbol, added_at FROM watchlist WHERE symbol = ?')
    .get(cleanSymbol) as WatchlistRecord;
}

export async function removeFromWatchlist(symbol: string): Promise<void> {
  const db = getDb();
  db.prepare('DELETE FROM watchlist WHERE symbol = ?').run(canonicalizeSymbol(symbol));
}
