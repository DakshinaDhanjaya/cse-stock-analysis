import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { PriceBar } from '../types.js';

export async function getPricesBySymbol(symbol: string, limit?: number): Promise<PriceBar[]> {
  const db = getDb();
  const canon = canonicalizeSymbol(symbol);
  if (limit && limit > 0) {
    const rows = db
      .prepare(
        'SELECT symbol, date, open, high, low, close, volume, turnover FROM prices WHERE symbol = ? ORDER BY date DESC LIMIT ?'
      )
      .all(canon, limit) as PriceBar[];
    return rows.reverse();
  }
  return db
    .prepare(
      'SELECT symbol, date, open, high, low, close, volume, turnover FROM prices WHERE symbol = ? ORDER BY date ASC'
    )
    .all(canon) as PriceBar[];
}

export async function getLatestPrice(symbol: string): Promise<PriceBar | null> {
  const db = getDb();
  const canon = canonicalizeSymbol(symbol);
  const row = db
    .prepare(
      'SELECT symbol, date, open, high, low, close, volume, turnover FROM prices WHERE symbol = ? ORDER BY date DESC LIMIT 1'
    )
    .get(canon) as PriceBar | undefined;
  return row ?? null;
}

export async function upsertPricesBulk(bars: PriceBar[]): Promise<number> {
  if (bars.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO prices (symbol, date, open, high, low, close, volume, turnover)
     VALUES (@symbol, @date, @open, @high, @low, @close, @volume, @turnover)
     ON CONFLICT(symbol, date) DO UPDATE SET
       open = COALESCE(excluded.open, prices.open),
       high = COALESCE(excluded.high, prices.high),
       low = COALESCE(excluded.low, prices.low),
       close = excluded.close,
       volume = COALESCE(excluded.volume, prices.volume),
       turnover = COALESCE(excluded.turnover, prices.turnover)`
  );
  const runTx = db.transaction((items: PriceBar[]) => {
    let count = 0;
    for (const bar of items) {
      if (!bar.symbol || !bar.date || !Number.isFinite(bar.close)) continue;
      stmt.run({
        symbol: canonicalizeSymbol(bar.symbol),
        date: bar.date,
        open: bar.open ?? null,
        high: bar.high ?? null,
        low: bar.low ?? null,
        close: bar.close,
        volume: bar.volume ?? null,
        turnover: bar.turnover ?? null,
      });
      count += 1;
    }
    return count;
  });
  return runTx(bars);
}

export async function getPriceSymbols(): Promise<string[]> {
  const db = getDb();
  const rows = db.prepare('SELECT DISTINCT symbol FROM prices ORDER BY symbol ASC').all() as Array<{
    symbol: string;
  }>;
  return rows.map((r) => r.symbol);
}
