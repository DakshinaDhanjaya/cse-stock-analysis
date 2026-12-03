import crypto from 'crypto';
import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { HoldingRecord } from '../types.js';

export async function listHoldings(): Promise<HoldingRecord[]> {
  const db = getDb();
  return db
    .prepare(
      'SELECT id, symbol, quantity, buy_price, buy_date, last_seen_rating FROM holdings ORDER BY buy_date DESC'
    )
    .all() as HoldingRecord[];
}

export async function createHolding(input: {
  symbol: string;
  quantity: number;
  buy_price: number;
  buy_date: string;
  last_seen_rating?: string | null;
}): Promise<HoldingRecord> {
  const db = getDb();
  const id = crypto.randomUUID();
  const cleanSymbol = canonicalizeSymbol(input.symbol);
  db.prepare(
    `INSERT INTO holdings (id, symbol, quantity, buy_price, buy_date, last_seen_rating)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    cleanSymbol,
    input.quantity,
    input.buy_price,
    input.buy_date,
    input.last_seen_rating ?? null
  );
  return db
    .prepare(
      'SELECT id, symbol, quantity, buy_price, buy_date, last_seen_rating FROM holdings WHERE id = ?'
    )
    .get(id) as HoldingRecord;
}

export async function updateHoldingLastSeenRating(id: string, rating: string | null): Promise<void> {
  const db = getDb();
  db.prepare('UPDATE holdings SET last_seen_rating = ? WHERE id = ?').run(rating, id);
}

export async function deleteHolding(id: string): Promise<void> {
  const db = getDb();
  db.prepare('DELETE FROM holdings WHERE id = ?').run(id);
}
