import { getDb } from './connection.js';
import type { SectorBenchmarkRecord } from '../types.js';

export async function listSectorBenchmarks(): Promise<SectorBenchmarkRecord[]> {
  const db = getDb();
  return db
    .prepare(
      'SELECT sector, median_pe, median_pb, median_roe, median_net_margin, median_debt_equity, sample_size, computed_at FROM sector_benchmarks ORDER BY sector ASC'
    )
    .all() as SectorBenchmarkRecord[];
}

export async function getSectorBenchmark(sector: string): Promise<SectorBenchmarkRecord | null> {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT sector, median_pe, median_pb, median_roe, median_net_margin, median_debt_equity, sample_size, computed_at FROM sector_benchmarks WHERE sector = ?'
    )
    .get(sector) as SectorBenchmarkRecord | undefined;
  return row ?? null;
}

export async function replaceSectorBenchmarks(benchmarks: SectorBenchmarkRecord[]): Promise<void> {
  const db = getDb();
  const runTx = db.transaction(() => {
    db.prepare('DELETE FROM sector_benchmarks').run();
    const stmt = db.prepare(
      `INSERT INTO sector_benchmarks (sector, median_pe, median_pb, median_roe, median_net_margin, median_debt_equity, sample_size, computed_at)
       VALUES (@sector, @median_pe, @median_pb, @median_roe, @median_net_margin, @median_debt_equity, @sample_size, @computed_at)`
    );
    for (const b of benchmarks) {
      stmt.run(b);
    }
  });
  runTx();
}
