import fs from 'fs';
import path from 'path';
import { closeDb, DEFAULT_DB_PATH, getDb } from '../db/connection.js';

export const BACKUPS_DIR = path.join(process.cwd(), 'data', 'backups');

export function backupDatabase(dbPath: string = DEFAULT_DB_PATH): string | null {
  if (!fs.existsSync(dbPath)) return null;
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }

  const db = getDb();
  db.pragma('wal_checkpoint(TRUNCATE)');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUPS_DIR, `cse-analyst-${stamp}.db`);
  fs.copyFileSync(dbPath, dest);

  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.startsWith('cse-analyst-') && f.endsWith('.db'))
    .sort();

  while (files.length > 10) {
    const oldest = files.shift();
    if (oldest) {
      fs.unlinkSync(path.join(BACKUPS_DIR, oldest));
    }
  }

  return dest;
}

export function optimizeDatabase(): void {
  const db = getDb();
  db.pragma('optimize');
}

export function getDatabaseStats(dbPath: string = DEFAULT_DB_PATH): {
  fileSizeBytes: number;
  tables: Record<string, number>;
} {
  const db = getDb();
  const tableNames = [
    'companies',
    'prices',
    'reports',
    'scores',
    'settings',
    'watchlist',
    'holdings',
    'announcements',
    'extraction_cache',
    'sector_benchmarks',
  ];

  const tables: Record<string, number> = {};
  for (const name of tableNames) {
    const row = db.prepare(`SELECT COUNT(*) as cnt FROM ${name}`).get() as { cnt: number };
    tables[name] = row.cnt;
  }

  const fileSizeBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  return { fileSizeBytes, tables };
}

export function resetDatabase(dbPath: string = DEFAULT_DB_PATH): void {
  closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${dbPath}${suffix}`;
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
  getDb();
}
