import fs from 'fs';
import path from 'path';
import { syncCompaniesBulk } from '../server/db/companies.js';
import { closeDb, getDb } from '../server/db/connection.js';
import { upsertReport } from '../server/db/reports.js';

interface LegacyCompany {
  symbol?: string;
  name?: string;
  sector?: string;
  isin?: string | null;
  last_synced_at?: string | null;
}

interface LegacyReport {
  company_symbol?: string;
  symbol?: string;
  fiscal_year?: number;
  period_type?: string;
  period?: string;
  reporting_level?: string;
  level?: string;
  total_revenue?: number;
  revenue?: number;
  net_profit?: number;
  total_assets?: number;
  total_liabilities?: number;
  total_equity?: number;
  eps_basic?: number;
  eps?: number;
  eps_diluted?: number;
  operating_cash_flow?: number;
  cash_at_end?: number;
  total_current_assets?: number;
  current_assets?: number;
  total_current_liabilities?: number;
  current_liabilities?: number;
  total_non_current_liabilities?: number;
  non_current_liabilities?: number;
  long_term_debt?: number;
  interest_expense?: number;
  ebit?: number;
  retained_earnings?: number;
  dividends_per_share?: number;
  dps?: number;
  shares_outstanding?: number;
  gross_profit?: number;
  profit_attributable_to_parent?: number;
  results_from_operating_activities?: number;
  profit_before_tax?: number;
  investing_cash_flow?: number;
  financing_cash_flow?: number;
  capex?: number;
  free_cash_flow?: number;
  needs_review?: boolean;
  status?: string;
  created_at?: string;
}

function resolvePayload(raw: any): { companies: LegacyCompany[]; reports: LegacyReport[] } {
  if (Array.isArray(raw)) {
    const companies: LegacyCompany[] = [];
    const reports: LegacyReport[] = [];
    for (const item of raw) {
      if (item && (item.fiscal_year !== undefined || item.company_symbol)) {
        reports.push(item);
      } else if (item && item.symbol) {
        companies.push(item);
      }
    }
    return { companies, reports };
  }
  return {
    companies: Array.isArray(raw?.companies) ? raw.companies : [],
    reports: Array.isArray(raw?.reports) ? raw.reports : Array.isArray(raw?.financials) ? raw.financials : [],
  };
}

async function run() {
  const inputPath = process.argv[2]
    ? path.resolve(process.cwd(), process.argv[2])
    : path.join(process.cwd(), '.data', 'store.json');

  if (!fs.existsSync(inputPath)) {
    console.log(`No legacy JSON file found at ${inputPath}. Nothing to import.`);
    return;
  }

  getDb();
  const parsed = JSON.parse(fs.readFileSync(inputPath, 'utf-8'));
  const { companies, reports } = resolvePayload(parsed);

  const validCompanies = companies
    .filter((c) => typeof c.symbol === 'string' && c.symbol.trim().length > 0)
    .map((c) => ({
      symbol: c.symbol!.trim().toUpperCase(),
      name: c.name || c.symbol!.trim().toUpperCase(),
      sector: c.sector || 'Unknown',
      isin: c.isin ?? null,
      last_synced_at: c.last_synced_at ?? null,
    }));

  const importedCompanies = await syncCompaniesBulk(validCompanies);
  let importedReports = 0;
  let updatedReports = 0;
  let skippedReports = 0;

  for (const r of reports) {
    const symbol = String(r.company_symbol || r.symbol || '').trim().toUpperCase();
    const fiscalYear = Number(r.fiscal_year);
    const period = String(r.period_type || r.period || '').trim();
    const level = String(r.reporting_level || r.level || '').trim();
    if (!symbol || !Number.isFinite(fiscalYear) || !period || !level) {
      skippedReports += 1;
      continue;
    }

    const res = await upsertReport({
      symbol,
      fiscal_year: fiscalYear,
      period,
      level,
      revenue: r.total_revenue ?? r.revenue ?? null,
      net_profit: r.net_profit ?? null,
      total_assets: r.total_assets ?? null,
      total_liabilities: r.total_liabilities ?? null,
      total_equity: r.total_equity ?? null,
      eps: r.eps_basic ?? r.eps ?? null,
      eps_diluted: r.eps_diluted ?? null,
      operating_cash_flow: r.operating_cash_flow ?? null,
      cash_at_end: r.cash_at_end ?? null,
      current_assets: r.total_current_assets ?? r.current_assets ?? null,
      current_liabilities: r.total_current_liabilities ?? r.current_liabilities ?? null,
      non_current_liabilities: r.total_non_current_liabilities ?? r.non_current_liabilities ?? null,
      long_term_debt: r.long_term_debt ?? r.total_non_current_liabilities ?? null,
      interest_expense: r.interest_expense ?? null,
      ebit: r.ebit ?? r.results_from_operating_activities ?? null,
      retained_earnings: r.retained_earnings ?? null,
      dividends_per_share: r.dividends_per_share ?? r.dps ?? null,
      shares_outstanding: r.shares_outstanding ?? null,
      gross_profit: r.gross_profit ?? null,
      profit_attributable_to_parent: r.profit_attributable_to_parent ?? null,
      results_from_operating_activities: r.results_from_operating_activities ?? null,
      profit_before_tax: r.profit_before_tax ?? null,
      investing_cash_flow: r.investing_cash_flow ?? null,
      financing_cash_flow: r.financing_cash_flow ?? null,
      capex: r.capex ?? null,
      free_cash_flow: r.free_cash_flow ?? null,
      status: r.status || (r.needs_review ? 'needs_review' : 'valid'),
      created_at: r.created_at,
    });
    if (res.updated) updatedReports += 1;
    else importedReports += 1;
  }

  console.log(
    JSON.stringify(
      {
        source: inputPath,
        companies_synced: importedCompanies,
        reports_inserted: importedReports,
        reports_updated: updatedReports,
        reports_skipped: skippedReports,
      },
      null,
      2
    )
  );
}

run()
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDb();
  });
