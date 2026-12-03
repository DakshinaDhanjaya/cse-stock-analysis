import { getCompanyBySymbol, listCompanies, syncCompaniesBulk } from '../db/companies.js';
import {
  enqueueJobsBulk,
  getDailyUsage,
  getNextPendingJob,
  getQueueCounts,
  incrementDailyUsage,
  listFailedJobs,
  resetStaleRunningJobs,
  retryFailedJobs,
  updateJobStatus,
} from '../db/ingestion.js';
import { getLatestPrice } from '../db/prices.js';
import { listAllReports, listReportsBySymbol, upsertReport } from '../db/reports.js';
import { listAllScores } from '../db/scores.js';
import { getSettings } from '../db/settings.js';
import type {
  CompanyCoverageRow,
  CompanyRecord,
  IngestionJobRecord,
  ReportRecord,
  UnitMultiplier,
  UnitsSource,
} from '../types.js';
import { extractFinancialReportFromPdf, type PdfExtractionOutput } from './ai.js';
import { recomputeSectorBenchmarks } from './benchmarks.js';
import {
  getAllSecurityCodes,
  getCompanyInfoSummary,
  getFinancialAnnouncementsFeed,
  getSpSl20Symbols,
  getTradeSummary,
  type CseFinancialAnnouncementItem,
  type CseSecurityCodeItem,
} from './cseClient.js';
import { selectCompanyFilings } from './filings.js';
import { downloadPdfCached } from './pdfCache.js';
import { recomputeAllScores, recomputeScoreForSymbol } from './recompute.js';
import { baseSymbol, canonicalizeSymbol } from './symbols.js';
import {
  detectUnitMultiplier,
  scaleMonetaryFields,
  snapshotMonetaryValues,
  unitLabelToMultiplier,
} from './units.js';
import {
  deriveReportLiabilities,
  selectScoringReports,
  validateReportForScoring,
} from './validators.js';

export interface IngestionDependencies {
  getAllSecurityCodes: () => Promise<CseSecurityCodeItem[]>;
  getSpSl20Symbols: () => Promise<Set<string>>;
  getTradeSummary: () => Promise<any>;
  getCompanyInfoSummary: (symbol: string) => Promise<any>;
  getFinancialAnnouncementsFeed: (
    fromDate: string,
    toDate: string
  ) => Promise<CseFinancialAnnouncementItem[]>;
  downloadPdfCached: (reportPath: string) => Promise<{ filePath: string; buffer: Buffer; cached: boolean }>;
  extractFinancialReportFromPdf: (
    pdfBuffer: Buffer,
    opts: {
      symbol: string;
      expectedType: 'Annual' | 'Quarterly';
      fileText?: string | null;
      fiscalYearHint?: number | null;
      periodHint?: string | null;
    }
  ) => Promise<PdfExtractionOutput>;
  sleep: (ms: number) => Promise<void>;
}

const defaultDeps: IngestionDependencies = {
  getAllSecurityCodes,
  getSpSl20Symbols,
  getTradeSummary,
  getCompanyInfoSummary,
  getFinancialAnnouncementsFeed,
  downloadPdfCached: (reportPath) => downloadPdfCached(reportPath),
  extractFinancialReportFromPdf,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

interface WorkerRuntime {
  state: 'idle' | 'running' | 'paused';
  paused_reason: string | null;
  current_symbol: string | null;
  current_report_type: string | null;
  loopPromise: Promise<void> | null;
}

const runtime: WorkerRuntime = {
  state: 'idle',
  paused_reason: null,
  current_symbol: null,
  current_report_type: null,
  loopPromise: null,
};

function isCommonShareSymbol(symbol: string): boolean {
  return /\.(N0000|X0000)$/i.test(symbol.trim());
}

function isRetryableExtractionError(err: any): boolean {
  const status = err?.status;
  if (status === 429 || (typeof status === 'number' && status >= 500 && status < 600)) {
    return true;
  }
  const msg = String(err?.message || '');
  return /\b(429|500|502|503|504|rate limit|temporarily overloaded|quota)\b/i.test(msg);
}

export async function syncUniverseAndEnqueueJobs(
  options: { limitCompanies?: number } = {},
  deps: IngestionDependencies = defaultDeps
): Promise<{ companiesSynced: number; jobsEnqueued: number }> {
  const [securityCodes, spslSymbols, tradeSummary] = await Promise.all([
    deps.getAllSecurityCodes(),
    deps.getSpSl20Symbols().catch(() => new Set<string>()),
    deps.getTradeSummary().catch(() => null),
  ]);

  const tradeMap = new Map<string, { market_cap: number | null; stock_id: number | null }>();
  const tradeList = Array.isArray(tradeSummary?.reqTradeSummery) ? tradeSummary.reqTradeSummery : [];
  for (const item of tradeList) {
    if (!item?.symbol) continue;
    const sym = canonicalizeSymbol(String(item.symbol));
    tradeMap.set(sym, {
      market_cap: typeof item.marketCap === 'number' ? item.marketCap : null,
      stock_id: typeof item.id === 'number' ? item.id : null,
    });
  }

  const activeCommon = securityCodes.filter(
    (s) => s.active === 1 && s.symbol && isCommonShareSymbol(s.symbol)
  );

  const existingCompanies = await listCompanies();
  const existingMap = new Map(existingCompanies.map((c) => [c.symbol, c]));

  const toSync: CompanyRecord[] = activeCommon.map((item) => {
    const sym = canonicalizeSymbol(item.symbol);
    const existing = existingMap.get(sym);
    const trade = tradeMap.get(sym);
    return {
      symbol: sym,
      name: item.name || existing?.name || sym,
      sector: existing?.sector || 'Unknown',
      isin: existing?.isin ?? null,
      stock_id: trade?.stock_id ?? (typeof item.id === 'number' ? item.id : existing?.stock_id ?? null),
      market_cap: trade?.market_cap ?? existing?.market_cap ?? null,
      quantity_issued: existing?.quantity_issued ?? null,
      is_sp_sl20: spslSymbols.has(sym) ? 1 : 0,
    };
  });

  if (toSync.length > 0) {
    await syncCompaniesBulk(toSync);
  }

  const allCompanies = (await listCompanies()).filter((c) => isCommonShareSymbol(c.symbol));
  allCompanies.sort((a, b) => {
    const spDiff = (b.is_sp_sl20 ?? 0) - (a.is_sp_sl20 ?? 0);
    if (spDiff !== 0) return spDiff;
    const mcDiff = (b.market_cap ?? 0) - (a.market_cap ?? 0);
    if (mcDiff !== 0) return mcDiff;
    return a.symbol.localeCompare(b.symbol);
  });

  const targetCompanies =
    options.limitCompanies && options.limitCompanies > 0
      ? allCompanies.slice(0, options.limitCompanies)
      : allCompanies;

  const toDate = new Date().toISOString().slice(0, 10);
  const fromDate = new Date(Date.now() - 1095 * 86400 * 1000).toISOString().slice(0, 10);
  const feed = await deps.getFinancialAnnouncementsFeed(fromDate, toDate);

  const feedByBase = new Map<string, CseFinancialAnnouncementItem[]>();
  for (const item of feed) {
    const rawSym = String(item.symbol || '').trim().toUpperCase();
    if (!rawSym) continue;
    const list = feedByBase.get(rawSym) || [];
    list.push(item);
    feedByBase.set(rawSym, list);
  }

  const jobsToEnqueue: Array<{
    symbol: string;
    report_path: string;
    report_type: 'Annual' | 'Quarterly';
    file_text: string;
    fiscal_year_hint: number | null;
    period_hint: string | null;
    priority: number;
  }> = [];

  for (const company of targetCompanies) {
    const base = baseSymbol(company.symbol).toUpperCase();
    const companyFeed = feedByBase.get(base) || [];
    if (companyFeed.length === 0) continue;

    const picked = selectCompanyFilings(company.symbol, companyFeed, {
      maxAnnual: 1,
      maxQuarterly: 4,
    });
    const priority = (company.is_sp_sl20 === 1 ? 1e15 : 0) + (company.market_cap ?? 0);

    for (const f of picked) {
      jobsToEnqueue.push({
        symbol: company.symbol,
        report_path: f.report_path,
        report_type: f.report_type,
        file_text: f.file_text,
        fiscal_year_hint: f.fiscal_year_hint,
        period_hint: f.period_hint,
        priority: f.report_type === 'Annual' ? priority + 1 : priority,
      });
    }
  }

  const jobsEnqueued = enqueueJobsBulk(jobsToEnqueue);
  return { companiesSynced: toSync.length, jobsEnqueued };
}

async function extractWithBackoff(
  pdfBuffer: Buffer,
  job: IngestionJobRecord,
  deps: IngestionDependencies
): Promise<PdfExtractionOutput> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      incrementDailyUsage();
      return await deps.extractFinancialReportFromPdf(pdfBuffer, {
        symbol: job.symbol,
        expectedType: job.report_type,
        fileText: job.file_text,
        fiscalYearHint: job.fiscal_year_hint,
        periodHint: job.period_hint,
      });
    } catch (err) {
      lastErr = err;
      if (!isRetryableExtractionError(err) || attempt === 2) {
        throw err;
      }
      await deps.sleep(Math.pow(2, attempt) * 2000);
    }
  }
  throw lastErr;
}

export async function processSingleIngestionJob(
  job: IngestionJobRecord,
  deps: IngestionDependencies = defaultDeps
): Promise<'done' | 'failed' | 'cap_reached' | 'skipped'> {
  const settings = await getSettings();
  const dailyCap = settings.ingestion_daily_cap ?? 200;
  if (getDailyUsage() >= dailyCap) {
    runtime.state = 'paused';
    runtime.paused_reason = `Daily Gemini request cap reached (${dailyCap})`;
    return 'cap_reached';
  }

  const missingRealApiKey =
    deps.extractFinancialReportFromPdf === extractFinancialReportFromPdf &&
    !process.env.GEMINI_API_KEY;

  updateJobStatus(job.id, 'running', { incrementAttempts: !missingRealApiKey, error: null });
  runtime.current_symbol = job.symbol;
  runtime.current_report_type = job.report_type;

  try {
    let company = await getCompanyBySymbol(job.symbol);
    if (!company || company.quantity_issued == null || company.market_cap == null) {
      await deps.getCompanyInfoSummary(job.symbol).catch(() => null);
      company = await getCompanyBySymbol(job.symbol);
    }

    const { buffer } = await deps.downloadPdfCached(job.report_path);
    if (missingRealApiKey) {
      updateJobStatus(job.id, 'pending', {
        error: 'Paused: GEMINI_API_KEY not configured',
      });
      runtime.state = 'paused';
      runtime.paused_reason = 'GEMINI_API_KEY is not configured in environment';
      return 'cap_reached';
    }

    const extracted = await extractWithBackoff(buffer, job, deps);

    if (!extracted || extracted.readable === false) {
      updateJobStatus(job.id, 'failed', {
        error: extracted?.reason || 'Unreadable or non-financial PDF',
      });
      return 'failed';
    }

    const fiscalYear =
      typeof extracted.fiscal_year === 'number' && Number.isFinite(extracted.fiscal_year)
        ? Math.round(extracted.fiscal_year)
        : job.fiscal_year_hint ?? new Date().getUTCFullYear();

    const period =
      job.report_type === 'Annual'
        ? 'Annual'
        : extracted.period && ['Q1', 'Q2', 'Q3', 'Q4'].includes(extracted.period)
          ? extracted.period
          : job.period_hint && ['Q1', 'Q2', 'Q3', 'Q4'].includes(job.period_hint)
            ? job.period_hint
            : 'Q1';

    const level = extracted.level === 'Company' ? 'Company' : 'Group';

    const existingReports = await listReportsBySymbol(job.symbol);
    const duplicate = existingReports.find(
      (r) =>
        r.fiscal_year === fiscalYear &&
        r.period === period &&
        r.level === level &&
        r.verified_at !== null
    );
    if (duplicate) {
      updateJobStatus(job.id, 'done', { error: null });
      return 'skipped';
    }

    const numOrNull = (val: unknown): number | null => {
      if (val === undefined || val === null || val === '') return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };

    const revenue = numOrNull(extracted.total_revenue);
    const costOfSales = numOrNull(extracted.cost_of_sales);
    const grossProfit =
      numOrNull(extracted.gross_profit) ??
      (revenue !== null && costOfSales !== null ? revenue - costOfSales : null);

    const coreExtractedCount = [
      revenue,
      numOrNull(extracted.net_profit),
      numOrNull(extracted.total_assets),
      numOrNull(extracted.total_equity),
      numOrNull(extracted.net_interest_income),
    ].filter((v) => v !== null).length;

    if (coreExtractedCount < 2) {
      updateJobStatus(job.id, 'failed', {
        error: 'Gemini extraction returned fewer than 2 core statement metrics',
      });
      return 'failed';
    }

    const rawMonetary: Partial<ReportRecord> = {
      revenue,
      net_profit: numOrNull(extracted.net_profit),
      total_assets: numOrNull(extracted.total_assets),
      total_liabilities: numOrNull(extracted.total_liabilities),
      total_equity: numOrNull(extracted.total_equity),
      operating_cash_flow: numOrNull(extracted.operating_cash_flow),
      cash_at_end: numOrNull(extracted.cash_at_end),
      current_assets: numOrNull(extracted.total_current_assets),
      current_liabilities: numOrNull(extracted.total_current_liabilities),
      non_current_liabilities: numOrNull(extracted.total_non_current_liabilities),
      long_term_debt: numOrNull(extracted.long_term_debt),
      interest_expense: numOrNull(extracted.interest_expense),
      ebit: numOrNull(extracted.ebit ?? extracted.results_from_operating_activities),
      retained_earnings: numOrNull(extracted.retained_earnings),
      gross_profit: grossProfit,
      profit_attributable_to_parent: numOrNull(extracted.profit_attributable_to_parent),
      results_from_operating_activities: numOrNull(extracted.results_from_operating_activities),
      profit_before_tax: numOrNull(extracted.profit_before_tax),
      investing_cash_flow: numOrNull(extracted.investing_cash_flow),
      financing_cash_flow: numOrNull(extracted.financing_cash_flow),
      capex: numOrNull(extracted.capex),
      net_interest_income: numOrNull(extracted.net_interest_income),
    };

    const eps = numOrNull(extracted.eps_basic);
    const sharesOutstanding = numOrNull(extracted.shares_outstanding);
    const latestPrice = await getLatestPrice(job.symbol);

    const unitCheck = detectUnitMultiplier({
      net_profit: rawMonetary.net_profit,
      total_equity: rawMonetary.total_equity,
      total_assets: rawMonetary.total_assets,
      eps,
      shares_outstanding: sharesOutstanding,
      quantity_issued: company?.quantity_issued ?? null,
      market_cap: company?.market_cap ?? null,
      last_price: latestPrice?.close ?? null,
      period,
    });

    const hasStatedUnits =
      extracted.units === 'Rs.' || extracted.units === "Rs. '000" || extracted.units === 'Rs. Mn';
    const statedMult = hasStatedUnits ? unitLabelToMultiplier(extracted.units) : null;

    let appliedMult: UnitMultiplier = statedMult ?? unitCheck.multiplier ?? 1;
    let unitsSource: UnitsSource = hasStatedUnits
      ? 'extracted'
      : unitCheck.status === 'detected'
        ? 'auto'
        : 'legacy_unverified';

    const unitCheckPassed =
      unitCheck.status === 'detected' &&
      unitCheck.multiplier !== null &&
      (statedMult === null || statedMult === unitCheck.multiplier);

    if (!hasStatedUnits && unitCheck.status === 'detected' && unitCheck.multiplier !== null) {
      appliedMult = unitCheck.multiplier;
      unitsSource = 'auto';
    }

    const originalSnapshot = snapshotMonetaryValues(rawMonetary);
    const scaled = scaleMonetaryFields(rawMonetary, appliedMult);
    const needsUnitConfirmation = unitCheckPassed ? 0 : 1;

    const candidateRecord: ReportRecord = {
      id: 'candidate',
      symbol: canonicalizeSymbol(job.symbol),
      fiscal_year: fiscalYear,
      period,
      level,
      revenue: scaled.revenue ?? null,
      net_profit: scaled.net_profit ?? null,
      total_assets: scaled.total_assets ?? null,
      total_liabilities: scaled.total_liabilities ?? null,
      total_equity: scaled.total_equity ?? null,
      eps,
      operating_cash_flow: scaled.operating_cash_flow ?? null,
      cash_at_end: scaled.cash_at_end ?? null,
      current_assets: scaled.current_assets ?? null,
      current_liabilities: scaled.current_liabilities ?? null,
      long_term_debt: scaled.long_term_debt ?? null,
      interest_expense: scaled.interest_expense ?? null,
      ebit: scaled.ebit ?? null,
      retained_earnings: scaled.retained_earnings ?? null,
      dividends_per_share: numOrNull(extracted.dividends_per_share),
      shares_outstanding: sharesOutstanding,
      gross_profit: scaled.gross_profit ?? null,
      eps_diluted: numOrNull(extracted.eps_diluted),
      profit_attributable_to_parent: scaled.profit_attributable_to_parent ?? null,
      results_from_operating_activities: scaled.results_from_operating_activities ?? null,
      profit_before_tax: scaled.profit_before_tax ?? null,
      investing_cash_flow: scaled.investing_cash_flow ?? null,
      financing_cash_flow: scaled.financing_cash_flow ?? null,
      capex: scaled.capex ?? null,
      free_cash_flow:
        scaled.operating_cash_flow !== null &&
        scaled.operating_cash_flow !== undefined &&
        scaled.capex !== null &&
        scaled.capex !== undefined
          ? scaled.operating_cash_flow - Math.abs(scaled.capex)
          : null,
      non_current_liabilities: scaled.non_current_liabilities ?? null,
      net_interest_income: scaled.net_interest_income ?? null,
      npl_ratio: numOrNull(extracted.npl_ratio),
      capital_adequacy_ratio: numOrNull(extracted.capital_adequacy_ratio),
      status: 'valid',
      verified_at: null,
      created_at: new Date().toISOString(),
      units_multiplier: appliedMult,
      units_source: unitsSource,
      needs_unit_confirmation: needsUnitConfirmation,
    };

    const liab = deriveReportLiabilities(candidateRecord);
    const hasBalanceSheet =
      candidateRecord.total_assets !== null &&
      candidateRecord.total_assets > 0 &&
      candidateRecord.total_equity !== null &&
      liab !== null;
    const balanceSheetPassed =
      hasBalanceSheet &&
      Math.abs(candidateRecord.total_assets! - (candidateRecord.total_equity! + liab!)) /
        candidateRecord.total_assets! <=
        0.05;

    const validation = validateReportForScoring(candidateRecord);
    const finalStatus =
      unitCheckPassed && balanceSheetPassed && validation.usable ? 'valid' : 'needs_review';

    await upsertReport({
      symbol: job.symbol,
      fiscal_year: fiscalYear,
      period,
      level,
      ...scaled,
      eps,
      eps_diluted: candidateRecord.eps_diluted,
      dividends_per_share: candidateRecord.dividends_per_share,
      shares_outstanding: candidateRecord.shares_outstanding,
      free_cash_flow: candidateRecord.free_cash_flow,
      npl_ratio: candidateRecord.npl_ratio,
      capital_adequacy_ratio: candidateRecord.capital_adequacy_ratio,
      status: finalStatus,
      verified_at: null,
      units_multiplier: appliedMult,
      units_source: unitsSource,
      unit_check_json: JSON.stringify(unitCheck),
      original_values_json: JSON.stringify(originalSnapshot),
      needs_unit_confirmation: needsUnitConfirmation,
    });

    await recomputeScoreForSymbol(job.symbol);
    updateJobStatus(job.id, 'done', { error: null });
    return 'done';
  } catch (err: any) {
    updateJobStatus(job.id, 'failed', {
      error: err?.message || String(err),
    });
    return 'failed';
  } finally {
    runtime.current_symbol = null;
    runtime.current_report_type = null;
  }
}

export async function runIngestionLoop(deps: IngestionDependencies = defaultDeps): Promise<void> {
  if (runtime.loopPromise) return runtime.loopPromise;

  runtime.state = 'running';
  runtime.paused_reason = null;

  runtime.loopPromise = (async () => {
    try {
      while (runtime.state === 'running') {
        const nextJob = getNextPendingJob();
        if (!nextJob) {
          runtime.state = 'idle';
          break;
        }

        const outcome = await processSingleIngestionJob(nextJob, deps);
        if (outcome === 'cap_reached') {
          break;
        }

        if (runtime.state !== 'running') {
          break;
        }

        const settings = await getSettings();
        const delayMs = Math.max(0, settings.ingestion_delay_ms ?? 2500);
        if (delayMs > 0) {
          await deps.sleep(delayMs);
        }
      }

      await recomputeSectorBenchmarks();
      await recomputeAllScores();
    } finally {
      runtime.current_symbol = null;
      runtime.current_report_type = null;
      runtime.loopPromise = null;
      if (runtime.state === 'running') {
        runtime.state = 'idle';
      }
    }
  })();

  return runtime.loopPromise;
}

export async function startIngestion(
  options: { limitCompanies?: number; background?: boolean } = {},
  deps: IngestionDependencies = defaultDeps
): Promise<{ companiesSynced: number; jobsEnqueued: number }> {
  resetStaleRunningJobs();
  const syncRes = await syncUniverseAndEnqueueJobs(
    { limitCompanies: options.limitCompanies },
    deps
  );

  if (options.background !== false) {
    void runIngestionLoop(deps);
  } else {
    await runIngestionLoop(deps);
  }
  return syncRes;
}

export function pauseIngestion(): void {
  if (runtime.state === 'running') {
    runtime.state = 'paused';
    runtime.paused_reason = 'Paused by user';
  }
}

export function resumeIngestion(
  options: { background?: boolean } = {},
  deps: IngestionDependencies = defaultDeps
): void {
  resetStaleRunningJobs();
  if (options.background !== false) {
    void runIngestionLoop(deps);
  }
}

export function retryFailedAndResume(
  options: { background?: boolean } = {},
  deps: IngestionDependencies = defaultDeps
): number {
  const retried = retryFailedJobs();
  if (retried > 0 && options.background !== false) {
    void runIngestionLoop(deps);
  }
  return retried;
}

export async function getDataCoverageRows(): Promise<CompanyCoverageRow[]> {
  const [companies, reports, scores] = await Promise.all([
    listCompanies(),
    listAllReports(),
    listAllScores(),
  ]);

  const reportsBySym = new Map<string, ReportRecord[]>();
  for (const r of reports) {
    const list = reportsBySym.get(r.symbol) || [];
    list.push(r);
    reportsBySym.set(r.symbol, list);
  }

  const scoreMap = new Map(scores.map((s) => [s.symbol, s]));
  const rows: CompanyCoverageRow[] = [];

  for (const company of companies) {
    if (!isCommonShareSymbol(company.symbol)) continue;
    const symReports = reportsBySym.get(company.symbol) || [];
    const annualCount = symReports.filter((r) => r.period === 'Annual').length;
    const quarterlyCount = symReports.filter((r) => ['Q1', 'Q2', 'Q3', 'Q4'].includes(r.period)).length;
    const unitsConfirmed = symReports.filter(
      (r) => r.needs_unit_confirmation === 0 && r.units_source !== 'legacy_unverified'
    ).length;
    const validCount = symReports.filter((r) => r.status === 'valid').length;
    const reviewCount = symReports.filter((r) => r.status !== 'valid').length;
    const bundle = selectScoringReports(symReports);
    const ttmAvailable =
      bundle.is_ttm ||
      (bundle.quarterly_history.length >= 4 &&
        new Set(bundle.quarterly_history.slice(0, 4).map((q) => q.period)).size >= 4);

    const score = scoreMap.get(company.symbol);
    rows.push({
      symbol: company.symbol,
      name: company.name,
      sector: company.sector,
      is_sp_sl20: company.is_sp_sl20 === 1,
      market_cap: company.market_cap ?? null,
      annual_reports_saved: annualCount,
      quarterly_reports_saved: quarterlyCount,
      ttm_available: ttmAvailable,
      units_confirmed_count: unitsConfirmed,
      valid_reports_count: validCount,
      needs_review_count: reviewCount,
      rating_eligible: Boolean(score?.drivers?.rating_eligible),
      technical_only: Boolean(score?.drivers?.technical_only),
      rating: score?.rating ?? 'Insufficient data',
      momentum_label: score?.drivers?.momentum_label ?? null,
    });
  }

  rows.sort((a, b) => {
    if (a.is_sp_sl20 !== b.is_sp_sl20) return a.is_sp_sl20 ? -1 : 1;
    if ((b.market_cap ?? 0) !== (a.market_cap ?? 0)) {
      return (b.market_cap ?? 0) - (a.market_cap ?? 0);
    }
    return a.symbol.localeCompare(b.symbol);
  });

  return rows;
}

export async function getIngestionStatus() {
  const [settings, coverage] = await Promise.all([getSettings(), getDataCoverageRows()]);
  const queueCounts = getQueueCounts();
  const failedJobs = listFailedJobs(100);
  const today = new Date().toISOString().slice(0, 10);
  const requestsCount = getDailyUsage(today);

  return {
    worker: {
      state: runtime.state,
      paused_reason: runtime.paused_reason,
      current_symbol: runtime.current_symbol,
      current_report_type: runtime.current_report_type,
    },
    queue_counts: queueCounts,
    daily_usage: {
      date: today,
      requests_count: requestsCount,
      daily_cap: settings.ingestion_daily_cap ?? 200,
      delay_ms: settings.ingestion_delay_ms ?? 2500,
    },
    summary: {
      total_companies: coverage.length,
      annual_reports_saved: coverage.reduce((acc, r) => acc + r.annual_reports_saved, 0),
      quarterly_reports_saved: coverage.reduce((acc, r) => acc + r.quarterly_reports_saved, 0),
      ttm_available_companies: coverage.filter((r) => r.ttm_available).length,
      units_confirmed_reports: coverage.reduce((acc, r) => acc + r.units_confirmed_count, 0),
      rating_eligible_companies: coverage.filter((r) => r.rating_eligible).length,
      technical_only_companies: coverage.filter((r) => r.technical_only).length,
    },
    coverage,
    failed_jobs: failedJobs,
  };
}
