import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, setDbForTests } from '../server/db/connection.js';
import {
  getDailyUsage,
  getNextPendingJob,
  getQueueCounts,
  listAllJobs,
  resetStaleRunningJobs,
  updateJobStatus,
} from '../server/db/ingestion.js';
import { upsertPricesBulk } from '../server/db/prices.js';
import { listReportsBySymbol } from '../server/db/reports.js';
import { saveSettings } from '../server/db/settings.js';
import { classifyFiling, selectCompanyFilings } from '../server/services/filings.js';
import {
  getIngestionStatus,
  processSingleIngestionJob,
  runIngestionLoop,
  syncUniverseAndEnqueueJobs,
  type IngestionDependencies,
} from '../server/services/ingestionQueue.js';

let db: Database.Database;

beforeEach(() => {
  db = createDatabase(':memory:');
  setDbForTests(db);
});

afterEach(() => {
  setDbForTests(null);
  db.close();
});

function makeMockDeps(overrides: Partial<IngestionDependencies> = {}): IngestionDependencies {
  return {
    getAllSecurityCodes: async () => [
      { id: 369, name: 'COMMERCIAL BANK OF CEYLON PLC', symbol: 'COMB.N0000', active: 1 },
      { id: 508, name: 'JOHN KEELLS HOLDINGS PLC', symbol: 'JKH.N0000', active: 1 },
      { id: 999, name: 'CORPORATE BOND 2028', symbol: 'COMB.D0100', active: 1 },
      { id: 888, name: 'DELISTED PLC', symbol: 'OLD.N0000', active: 0 },
    ],
    getSpSl20Symbols: async () => new Set(['COMB.N0000', 'JKH.N0000']),
    getTradeSummary: async () => ({
      reqTradeSummery: [
        { id: 369, symbol: 'COMB.N0000', marketCap: 150_000_000_000, price: 100 },
        { id: 508, symbol: 'JKH.N0000', marketCap: 300_000_000_000, price: 20 },
      ],
    }),
    getCompanyInfoSummary: async (symbol) => ({
      reqSymbolInfo: {
        symbol,
        quantityIssued: symbol === 'COMB.N0000' ? 1_000_000_000 : 15_000_000_000,
        marketCap: symbol === 'COMB.N0000' ? 100_000_000_000 : 300_000_000_000,
      },
    }),
    getFinancialAnnouncementsFeed: async () => [
      {
        id: 1,
        path: 'cmt/upload_report_file/comb_ann_2025.pdf',
        uploadedDate: '09 Mar 2026 02:58:52 PM',
        fileText: 'Annual Report as at 31st December 2025',
        symbol: 'COMB',
      },
      {
        id: 2,
        path: 'cmt/upload_report_file/comb_errata.pdf',
        uploadedDate: '10 Mar 2026 02:58:52 PM',
        fileText: 'Errata to Annual Report 2025',
        symbol: 'COMB',
      },
      {
        id: 3,
        path: 'cmt/upload_report_file/comb_prospectus.pdf',
        uploadedDate: '11 Mar 2026 02:58:52 PM',
        fileText: 'Prospectus - Basel III Bond',
        symbol: 'COMB',
      },
      {
        id: 4,
        path: 'cmt/upload_report_file/comb_q3_2026.pdf',
        uploadedDate: '12 Nov 2026 04:48:02 PM',
        fileText: 'Interim Financial Statements for the Quarter ended 30th September 2026',
        symbol: 'COMB',
      },
      {
        id: 5,
        path: 'cmt/upload_report_file/comb_q2_2026.pdf',
        uploadedDate: '13 Aug 2026 04:32:45 PM',
        fileText: 'Interim Financial Statements for the Quarter ended 30th June 2026',
        symbol: 'COMB',
      },
      {
        id: 6,
        path: 'cmt/upload_report_file/jkh_ann_2026.pdf',
        uploadedDate: '26 May 2026 03:28:28 PM',
        fileText: 'Annual Report as at 31st March 2026',
        symbol: 'JKH',
      },
    ],
    downloadPdfCached: async () => ({
      filePath: '/tmp/mock.pdf',
      buffer: Buffer.from('%PDF-1.7\nmock'),
      cached: true,
    }),
    extractFinancialReportFromPdf: async (_buf, opts) => ({
      readable: true,
      fiscal_year: opts.fiscalYearHint ?? 2025,
      period: opts.expectedType === 'Annual' ? 'Annual' : 'Q3',
      level: 'Group',
      units: "Rs. '000",
      total_revenue: 120_000_000,
      net_profit: 20_000_000,
      total_assets: 1_500_000_000,
      total_equity: 200_000_000,
      total_liabilities: 1_300_000_000,
      eps_basic: 20,
      shares_outstanding: 1_000_000_000,
      operating_cash_flow: 25_000_000,
      cash_at_end: 80_000_000,
      net_interest_income: 85_000_000,
    }),
    sleep: async () => {},
    ...overrides,
  };
}

describe('CSE filing classifier & selector', () => {
  it('classifies Annual vs Quarterly filings and rejects Errata, Prospectus, and Trust Deeds', () => {
    expect(classifyFiling('Annual Report as at 31st December 2025')).toBe('Annual');
    expect(classifyFiling('Interim Financial Statements for the Quarter ended 30th September 2026')).toBe('Quarterly');
    expect(classifyFiling('Errata to Annual Report 2024')).toBeNull();
    expect(classifyFiling('Trust Deed - Basel III Compliant Green Bond')).toBeNull();
    expect(classifyFiling("Accountants' Report & Five Year Summary")).toBeNull();
    expect(classifyFiling('Prospectus')).toBeNull();
  });

  it('selects latest 1 Annual and 4 Quarterly filings without duplicates', () => {
    const selected = selectCompanyFilings('COMB.N0000', [
      { id: 1, path: 'a1.pdf', uploadedDate: '01 Mar 2026', fileText: 'Annual Report 2025' },
      { id: 2, path: 'a0.pdf', uploadedDate: '01 Mar 2025', fileText: 'Annual Report 2024' },
      { id: 3, path: 'err.pdf', uploadedDate: '02 Mar 2026', fileText: 'Errata to Annual Report 2025' },
      { id: 4, path: 'q3_26.pdf', uploadedDate: '12 Nov 2026', fileText: 'Interim Financial Statements for the Quarter ended 30th September 2026' },
      { id: 5, path: 'q2_26.pdf', uploadedDate: '13 Aug 2026', fileText: 'Interim Financial Statements for the Quarter ended 30th June 2026' },
      { id: 6, path: 'q1_26.pdf', uploadedDate: '14 May 2026', fileText: 'Interim Financial Statements for the Quarter ended 31st March 2026' },
      { id: 7, path: 'q4_25.pdf', uploadedDate: '26 Feb 2026', fileText: 'Interim Financial Statements for the Quarter ended 31st December 2025' },
      { id: 8, path: 'q3_25.pdf', uploadedDate: '12 Nov 2025', fileText: 'Interim Financial Statements for the Quarter ended 30th September 2025' },
    ]);

    expect(selected.filter((s) => s.report_type === 'Annual')).toHaveLength(1);
    expect(selected.filter((s) => s.report_type === 'Quarterly')).toHaveLength(4);
    expect(selected[0].report_path).toBe('q3_26.pdf');
    expect(selected.some((s) => s.report_path === 'a0.pdf')).toBe(false);
    expect(selected.some((s) => s.report_path === 'q3_25.pdf')).toBe(false);
  });
});

describe('Resumable ingestion queue & validation flow', () => {
  it('syncs common universe, prioritizes S&P SL20 + market cap, deduplicates jobs, and preserves verified_at = null', async () => {
    const deps = makeMockDeps();
    await saveSettings({ ingestion_delay_ms: 0, ingestion_daily_cap: 50 });

    await upsertPricesBulk(
      Array.from({ length: 30 }, (_, i) => ({
        symbol: 'COMB.N0000',
        date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
        open: 100,
        high: 101,
        low: 99,
        close: 100,
        volume: 100_000,
        turnover: 10_000_000,
      }))
    );

    const first = await syncUniverseAndEnqueueJobs({}, deps);
    expect(first.companiesSynced).toBe(2);
    expect(first.jobsEnqueued).toBe(4);

    const second = await syncUniverseAndEnqueueJobs({}, deps);
    expect(second.jobsEnqueued).toBe(0);

    const jobs = listAllJobs();
    expect(jobs[0].symbol).toBe('JKH.N0000');

    const combAnnualJob = jobs.find((j) => j.symbol === 'COMB.N0000' && j.report_type === 'Annual')!;
    const outcome = await processSingleIngestionJob(combAnnualJob, deps);
    expect(outcome).toBe('done');

    const reports = await listReportsBySymbol('COMB.N0000');
    expect(reports).toHaveLength(1);
    expect(reports[0].status).toBe('valid');
    expect(reports[0].verified_at).toBeNull();
    expect(reports[0].units_multiplier).toBe(1000);
    expect(reports[0].net_profit).toBe(20_000_000_000);
    expect(reports[0].net_interest_income).toBe(85_000_000_000);

    const status = await getIngestionStatus();
    const combRow = status.coverage.find((c) => c.symbol === 'COMB.N0000')!;
    expect(combRow.annual_reports_saved).toBe(1);
    expect(combRow.units_confirmed_count).toBe(1);
    expect(combRow.rating_eligible).toBe(true);
  });

  it('flags needs_review on balance sheet or unit check mismatch without marking valid', async () => {
    const deps = makeMockDeps({
      extractFinancialReportFromPdf: async () => ({
        readable: true,
        fiscal_year: 2025,
        period: 'Annual',
        level: 'Group',
        units: "Rs. '000",
        total_revenue: 100_000,
        net_profit: 10_000,
        total_assets: 1_000_000,
        total_equity: 200_000,
        total_liabilities: 300_000,
        eps_basic: 10,
      }),
    });

    await syncUniverseAndEnqueueJobs({}, deps);
    const job = listAllJobs().find((j) => j.symbol === 'COMB.N0000' && j.report_type === 'Annual')!;
    await processSingleIngestionJob(job, deps);

    const reports = await listReportsBySymbol('COMB.N0000');
    expect(reports[0].status).toBe('needs_review');
    expect(reports[0].verified_at).toBeNull();
  });

  it('handles unreadable PDF, 429 exponential backoff, crash reset, and daily cap pausing cleanly', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const deps = makeMockDeps({
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      extractFinancialReportFromPdf: async (_buf, opts) => {
        calls += 1;
        if (opts.symbol === 'JKH.N0000') {
          if (calls === 1) {
            throw Object.assign(new Error('429 Too Many Requests'), { status: 429 });
          }
          return { readable: false, reason: 'Scanned image PDF with no extractable tables' };
        }
        return {
          readable: true,
          fiscal_year: 2025,
          period: 'Annual',
          level: 'Group',
          units: "Rs. '000",
          net_profit: 20_000_000,
          total_assets: 1_500_000_000,
          total_equity: 200_000_000,
          total_liabilities: 1_300_000_000,
          eps_basic: 20,
          shares_outstanding: 1_000_000_000,
        };
      },
    });

    await saveSettings({ ingestion_delay_ms: 0, ingestion_daily_cap: 10 });
    await syncUniverseAndEnqueueJobs({}, deps);

    const firstPending = getNextPendingJob()!;
    updateJobStatus(firstPending.id, 'running');
    expect(resetStaleRunningJobs()).toBe(1);

    await processSingleIngestionJob(getNextPendingJob()!, deps);
    expect(sleeps).toContain(2000);
    expect(getQueueCounts().failed).toBe(1);
    expect(getDailyUsage()).toBe(2);

    await saveSettings({ ingestion_delay_ms: 0, ingestion_daily_cap: 2 });
    await runIngestionLoop(deps);
    const status = await getIngestionStatus();
    expect(status.worker.state).toBe('paused');
    expect(status.worker.paused_reason).toContain('Daily Gemini request cap reached');
    expect(status.queue_counts.pending).toBe(3);
  });
});
