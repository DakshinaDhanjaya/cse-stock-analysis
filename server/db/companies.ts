import { getDb } from './connection.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import type { CompanyRecord } from '../types.js';

export async function listCompanies(): Promise<CompanyRecord[]> {
  const db = getDb();
  return db
    .prepare(
      'SELECT symbol, name, sector, isin, last_synced_at, stock_id, market_cap, quantity_issued, is_sp_sl20 FROM companies ORDER BY symbol ASC'
    )
    .all() as CompanyRecord[];
}

export async function getCompanyBySymbol(symbol: string): Promise<CompanyRecord | null> {
  const db = getDb();
  const canon = canonicalizeSymbol(symbol);
  const row = db
    .prepare(
      'SELECT symbol, name, sector, isin, last_synced_at, stock_id, market_cap, quantity_issued, is_sp_sl20 FROM companies WHERE symbol = ?'
    )
    .get(canon) as CompanyRecord | undefined;
  return row ?? null;
}

export async function upsertCompany(company: CompanyRecord): Promise<void> {
  const db = getDb();
  const canon = canonicalizeSymbol(company.symbol);
  const hasExplicitSpsl = company.is_sp_sl20 === 0 || company.is_sp_sl20 === 1;
  db.prepare(
    `INSERT INTO companies (symbol, name, sector, isin, last_synced_at, stock_id, market_cap, quantity_issued, is_sp_sl20)
     VALUES (@symbol, @name, @sector, @isin, @last_synced_at, @stock_id, @market_cap, @quantity_issued, COALESCE(@sp_sl20_explicit, 0))
     ON CONFLICT(symbol) DO UPDATE SET
       name = excluded.name,
       sector = CASE WHEN excluded.sector != '' AND excluded.sector != 'Unknown' AND excluded.sector != 'Listed Equity' THEN excluded.sector ELSE companies.sector END,
       isin = COALESCE(excluded.isin, companies.isin),
       last_synced_at = COALESCE(excluded.last_synced_at, companies.last_synced_at),
       stock_id = COALESCE(excluded.stock_id, companies.stock_id),
       market_cap = COALESCE(excluded.market_cap, companies.market_cap),
       quantity_issued = COALESCE(excluded.quantity_issued, companies.quantity_issued),
       is_sp_sl20 = CASE WHEN @sp_sl20_explicit IS NOT NULL THEN @sp_sl20_explicit ELSE companies.is_sp_sl20 END`
  ).run({
    symbol: canon,
    name: company.name || canon,
    sector: company.sector || 'Unknown',
    isin: company.isin ?? null,
    last_synced_at: company.last_synced_at ?? new Date().toISOString(),
    stock_id: company.stock_id ?? null,
    market_cap: company.market_cap ?? null,
    quantity_issued: company.quantity_issued ?? null,
    sp_sl20_explicit: hasExplicitSpsl ? company.is_sp_sl20 : null,
  });
}

export async function syncCompaniesBulk(companies: CompanyRecord[]): Promise<number> {
  if (companies.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO companies (symbol, name, sector, isin, last_synced_at, stock_id, market_cap, quantity_issued, is_sp_sl20)
     VALUES (@symbol, @name, @sector, @isin, @last_synced_at, @stock_id, @market_cap, @quantity_issued, COALESCE(@sp_sl20_explicit, 0))
     ON CONFLICT(symbol) DO UPDATE SET
       name = excluded.name,
       sector = CASE WHEN excluded.sector != '' AND excluded.sector != 'Unknown' AND excluded.sector != 'Listed Equity' THEN excluded.sector ELSE companies.sector END,
       isin = COALESCE(excluded.isin, companies.isin),
       last_synced_at = COALESCE(excluded.last_synced_at, companies.last_synced_at),
       stock_id = COALESCE(excluded.stock_id, companies.stock_id),
       market_cap = COALESCE(excluded.market_cap, companies.market_cap),
       quantity_issued = COALESCE(excluded.quantity_issued, companies.quantity_issued),
       is_sp_sl20 = CASE WHEN @sp_sl20_explicit IS NOT NULL THEN @sp_sl20_explicit ELSE companies.is_sp_sl20 END`
  );
  const now = new Date().toISOString();
  const runTx = db.transaction((items: CompanyRecord[]) => {
    let count = 0;
    for (const c of items) {
      if (!c.symbol) continue;
      const canon = canonicalizeSymbol(c.symbol);
      const hasExplicitSpsl = c.is_sp_sl20 === 0 || c.is_sp_sl20 === 1;
      stmt.run({
        symbol: canon,
        name: c.name || canon,
        sector: c.sector || 'Unknown',
        isin: c.isin ?? null,
        last_synced_at: c.last_synced_at ?? now,
        stock_id: c.stock_id ?? null,
        market_cap: c.market_cap ?? null,
        quantity_issued: c.quantity_issued ?? null,
        sp_sl20_explicit: hasExplicitSpsl ? c.is_sp_sl20 : null,
      });
      count += 1;
    }
    return count;
  });
  return runTx(companies);
}
