import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { applyMigrations } from './migrations.js';

export const DEFAULT_DB_PATH = path.join(process.cwd(), 'data', 'cse-analyst.db');

let dbInstance: Database.Database | null = null;

export function createDatabase(dbPath: string = DEFAULT_DB_PATH): Database.Database {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  applyMigrations(db);
  return db;
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    dbInstance = createDatabase(DEFAULT_DB_PATH);
  }
  return dbInstance;
}

export function setDbForTests(db: Database.Database | null): void {
  dbInstance = db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
