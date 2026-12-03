import { getDb } from '../db/connection.js';

const INDEX_SYMBOLS = new Set(['ASPI', 'SNP', 'SNP20']);

export function baseSymbol(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  if (INDEX_SYMBOLS.has(clean)) return clean;
  return clean.includes('.') ? clean.split('.')[0] : clean;
}

export function canonicalizeSymbol(raw: string, knownSymbols?: Iterable<string>): string {
  const clean = raw.trim().toUpperCase();
  if (!clean) return clean;
  if (INDEX_SYMBOLS.has(clean)) return clean;
  if (clean.includes('.')) return clean;

  if (knownSymbols) {
    const set = new Set(Array.from(knownSymbols, (s) => s.trim().toUpperCase()));
    const preferred = `${clean}.N0000`;
    if (set.has(preferred)) return preferred;
    for (const candidate of set) {
      if (candidate.startsWith(`${clean}.`)) return candidate;
    }
  }

  return `${clean}.N0000`;
}

export function repairOrphanSymbols(): {
  watchlistUpdated: number;
  holdingsUpdated: number;
  reportsUpdated: number;
  pricesUpdated: number;
  announcementsUpdated: number;
  scoresUpdated: number;
} {
  const db = getDb();
  const companyRows = db.prepare('SELECT symbol FROM companies').all() as Array<{ symbol: string }>;
  const known = companyRows.map((r) => r.symbol);

  const stats = {
    watchlistUpdated: 0,
    holdingsUpdated: 0,
    reportsUpdated: 0,
    pricesUpdated: 0,
    announcementsUpdated: 0,
    scoresUpdated: 0,
  };

  const runTx = db.transaction(() => {
    const watchlistRows = db.prepare('SELECT symbol, added_at FROM watchlist').all() as Array<{
      symbol: string;
      added_at: string;
    }>;
    for (const row of watchlistRows) {
      const canon = canonicalizeSymbol(row.symbol, known);
      if (canon !== row.symbol) {
        db.prepare('INSERT OR IGNORE INTO watchlist (symbol, added_at) VALUES (?, ?)').run(
          canon,
          row.added_at
        );
        db.prepare('DELETE FROM watchlist WHERE symbol = ?').run(row.symbol);
        stats.watchlistUpdated += 1;
      }
    }

    const holdingRows = db.prepare('SELECT id, symbol FROM holdings').all() as Array<{
      id: string;
      symbol: string;
    }>;
    for (const row of holdingRows) {
      const canon = canonicalizeSymbol(row.symbol, known);
      if (canon !== row.symbol) {
        db.prepare('UPDATE holdings SET symbol = ? WHERE id = ?').run(canon, row.id);
        stats.holdingsUpdated += 1;
      }
    }

    const reportRows = db
      .prepare('SELECT id, symbol, fiscal_year, period, level FROM reports')
      .all() as Array<{
      id: string;
      symbol: string;
      fiscal_year: number;
      period: string;
      level: string;
    }>;
    for (const row of reportRows) {
      const canon = canonicalizeSymbol(row.symbol, known);
      if (canon !== row.symbol) {
        const conflict = db
          .prepare(
            'SELECT id FROM reports WHERE symbol = ? AND fiscal_year = ? AND period = ? AND level = ?'
          )
          .get(canon, row.fiscal_year, row.period, row.level) as { id: string } | undefined;
        if (!conflict) {
          db.prepare('UPDATE reports SET symbol = ? WHERE id = ?').run(canon, row.id);
        } else {
          db.prepare('DELETE FROM reports WHERE id = ?').run(row.id);
        }
        stats.reportsUpdated += 1;
      }
    }

    const priceRows = db
      .prepare('SELECT DISTINCT symbol FROM prices')
      .all() as Array<{ symbol: string }>;
    for (const row of priceRows) {
      const canon = canonicalizeSymbol(row.symbol, known);
      if (canon !== row.symbol) {
        const bars = db
          .prepare(
            'SELECT date, open, high, low, close, volume, turnover FROM prices WHERE symbol = ?'
          )
          .all(row.symbol) as Array<{
          date: string;
          open: number | null;
          high: number | null;
          low: number | null;
          close: number;
          volume: number | null;
          turnover: number | null;
        }>;
        const upsertPrice = db.prepare(
          `INSERT INTO prices (symbol, date, open, high, low, close, volume, turnover)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(symbol, date) DO NOTHING`
        );
        for (const bar of bars) {
          upsertPrice.run(
            canon,
            bar.date,
            bar.open,
            bar.high,
            bar.low,
            bar.close,
            bar.volume,
            bar.turnover
          );
        }
        db.prepare('DELETE FROM prices WHERE symbol = ?').run(row.symbol);
        stats.pricesUpdated += 1;
      }
    }

    const annRows = db
      .prepare('SELECT id, symbol FROM announcements')
      .all() as Array<{ id: string; symbol: string }>;
    for (const row of annRows) {
      const canon = canonicalizeSymbol(row.symbol, known);
      if (canon !== row.symbol) {
        db.prepare('UPDATE announcements SET symbol = ? WHERE id = ?').run(canon, row.id);
        stats.announcementsUpdated += 1;
      }
    }

    const scoreRows = db.prepare('SELECT symbol FROM scores').all() as Array<{ symbol: string }>;
    for (const row of scoreRows) {
      const canon = canonicalizeSymbol(row.symbol, known);
      if (canon !== row.symbol) {
        db.prepare('DELETE FROM scores WHERE symbol = ?').run(row.symbol);
        stats.scoresUpdated += 1;
      }
    }
  });

  runTx();
  return stats;
}
