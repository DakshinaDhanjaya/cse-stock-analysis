import { getDb } from './connection.js';

export async function getCachedValue<T>(cacheKey: string): Promise<{ value: T; created_at: string } | null> {
  const db = getDb();
  const row = db
    .prepare('SELECT value_json, created_at FROM extraction_cache WHERE cache_key = ?')
    .get(cacheKey) as { value_json: string; created_at: string } | undefined;
  if (!row) return null;
  return {
    value: JSON.parse(row.value_json) as T,
    created_at: row.created_at,
  };
}

export async function setCachedValue<T>(cacheKey: string, value: T): Promise<void> {
  const db = getDb();
  db.prepare(
    `INSERT INTO extraction_cache (cache_key, value_json, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       value_json = excluded.value_json,
       created_at = excluded.created_at`
  ).run(cacheKey, JSON.stringify(value), new Date().toISOString());
}

export async function deleteCacheByPrefix(prefix: string): Promise<void> {
  const db = getDb();
  db.prepare('DELETE FROM extraction_cache WHERE cache_key LIKE ?').run(`${prefix}%`);
}
