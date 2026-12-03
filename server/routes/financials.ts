import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getCompanyBySymbol, listCompanies, syncCompaniesBulk } from '../db/companies.js';
import { getLatestPrice } from '../db/prices.js';
import {
  countReportsNeedingUnitConfirmation,
  getReportById,
  listReportsBySymbol,
  updateReportUnitConversion,
  upsertReport,
} from '../db/reports.js';
import { insertUnitAudit } from '../db/unitAudit.js';
import { extractFinancialReportFromImages } from '../services/ai.js';
import { recomputeSectorBenchmarks } from '../services/benchmarks.js';
import { recomputeAllScores, recomputeScoreForSymbol } from '../services/recompute.js';
import { canonicalizeSymbol } from '../services/symbols.js';
import {
  detectUnitMultiplier,
  MONETARY_FIELDS,
  scaleMonetaryFields,
  snapshotMonetaryValues,
  unitLabelToMultiplier,
} from '../services/units.js';
import { validateReportForScoring } from '../services/validators.js';
import type { ReportRecord, UnitMultiplier, UnitsSource } from '../types.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

function mapReportToLegacyShape(r: ReportRecord) {
  const validation = validateReportForScoring(r);
  return {
    _id: r.id,
    company_symbol: r.symbol,
    fiscal_year: r.fiscal_year,
    period_type: r.period,
    reporting_level: r.level,
    total_revenue: r.revenue ?? undefined,
    cost_of_sales:
      r.revenue !== null && r.gross_profit !== null ? r.revenue - r.gross_profit : undefined,
    gross_profit: r.gross_profit ?? undefined,
    results_from_operating_activities: r.results_from_operating_activities ?? r.ebit ?? undefined,
    profit_before_tax: r.profit_before_tax ?? undefined,
    net_profit: r.net_profit ?? undefined,
    profit_attributable_to_parent: r.profit_attributable_to_parent ?? undefined,
    eps_basic: r.eps ?? undefined,
    eps_diluted: r.eps_diluted ?? undefined,
    dps: r.dividends_per_share ?? undefined,
    dividends_per_share: r.dividends_per_share ?? undefined,
    shares_outstanding: r.shares_outstanding ?? undefined,
    total_assets: r.total_assets ?? undefined,
    total_current_assets: r.current_assets ?? undefined,
    total_equity: r.total_equity ?? undefined,
    retained_earnings: r.retained_earnings ?? undefined,
    total_current_liabilities: r.current_liabilities ?? undefined,
    total_non_current_liabilities: r.non_current_liabilities ?? undefined,
    long_term_debt: r.long_term_debt ?? undefined,
    interest_expense: r.interest_expense ?? undefined,
    ebit: r.ebit ?? undefined,
    total_liabilities: r.total_liabilities ?? undefined,
    operating_cash_flow: r.operating_cash_flow ?? undefined,
    investing_cash_flow: r.investing_cash_flow ?? undefined,
    financing_cash_flow: r.financing_cash_flow ?? undefined,
    capex: r.capex ?? undefined,
    free_cash_flow: r.free_cash_flow ?? undefined,
    cash_at_end: r.cash_at_end ?? undefined,
    net_interest_income: r.net_interest_income ?? undefined,
    npl_ratio: r.npl_ratio ?? undefined,
    capital_adequacy_ratio: r.capital_adequacy_ratio ?? undefined,
    needs_review: r.status !== 'valid',
    status: r.status,
    verified_at: r.verified_at,
    created_at: r.created_at,
    units_multiplier: r.units_multiplier ?? 1,
    units_source: r.units_source ?? 'legacy_unverified',
    unit_check_json: r.unit_check_json ?? null,
    needs_unit_confirmation: r.needs_unit_confirmation === 1,
    validation_issues: validation.reasons,
  };
}

function parseUnitMultiplier(raw: unknown): UnitMultiplier {
  if (typeof raw === 'number' && (raw === 1 || raw === 1000 || raw === 1000000)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const asNum = Number(raw);
    if (asNum === 1 || asNum === 1000 || asNum === 1000000) return asNum;
    return unitLabelToMultiplier(raw);
  }
  return 1;
}

const syncCompaniesSchema = z.object({
  companies: z.array(
    z.object({
      symbol: z.string().trim().min(1),
      name: z.string().optional(),
      sector: z.string().optional(),
      isin: z.string().nullable().optional(),
    })
  ),
});

router.get('/companies', async (req, res, next) => {
  try {
    const companies = await listCompanies();
    res.json(companies);
  } catch (err) {
    next(err);
  }
});

router.post('/companies/sync', async (req, res, next) => {
  try {
    const parsed = syncCompaniesSchema.parse(req.body);
    const count = await syncCompaniesBulk(
      parsed.companies.map((c) => ({
        symbol: c.symbol,
        name: c.name || c.symbol,
        sector: c.sector || 'Unknown',
        isin: c.isin ?? null,
      }))
    );
    res.json({ success: true, count });
  } catch (err) {
    next(err);
  }
});

router.get('/financials/unit-status', async (_req, res, next) => {
  try {
    const count = await countReportsNeedingUnitConfirmation();
    res.json({ needs_confirmation_count: count });
  } catch (err) {
    next(err);
  }
});

router.post('/financials/check-units', async (req, res, next) => {
  try {
    const body = req.body || {};
    const symbol = canonicalizeSymbol(String(body.company_symbol || body.symbol || ''));
    const [company, latestPrice] = await Promise.all([
      getCompanyBySymbol(symbol),
      getLatestPrice(symbol),
    ]);
    const check = detectUnitMultiplier({
      net_profit: body.net_profit ?? null,
      total_equity: body.total_equity ?? null,
      total_assets: body.total_assets ?? null,
      eps: body.eps_basic ?? body.eps ?? null,
      shares_outstanding: body.shares_outstanding ?? null,
      quantity_issued: company?.quantity_issued ?? null,
      market_cap: company?.market_cap ?? null,
      last_price: latestPrice?.close ?? null,
      period: body.period_type || body.period || 'Annual',
    });
    res.json(check);
  } catch (err) {
    next(err);
  }
});

router.post('/financials/:id/confirm-units', async (req, res, next) => {
  try {
    const id = req.params.id;
    const body = z
      .object({
        units_multiplier: z.union([z.literal(1), z.literal(1000), z.literal(1000000)]),
      })
      .parse(req.body);

    const existing = await getReportById(id);
    if (!existing) {
      res.status(404).json({ error: 'Report not found' });
      return;
    }

    let rawSnapshot: Record<string, number | null>;
    if (existing.original_values_json) {
      rawSnapshot = JSON.parse(existing.original_values_json) as Record<string, number | null>;
    } else {
      const oldMult = existing.units_multiplier && existing.units_multiplier > 0 ? existing.units_multiplier : 1;
      rawSnapshot = {};
      for (const field of MONETARY_FIELDS) {
        const val = existing[field];
        rawSnapshot[field] =
          typeof val === 'number' && Number.isFinite(val) ? val / oldMult : null;
      }
    }

    const scaled = scaleMonetaryFields(rawSnapshot, body.units_multiplier);
    const updated = await updateReportUnitConversion(id, {
      ...scaled,
      units_multiplier: body.units_multiplier,
      units_source: 'manual',
      unit_check_json: existing.unit_check_json ?? null,
      original_values_json: JSON.stringify(rawSnapshot),
      needs_unit_confirmation: 0,
    });

    insertUnitAudit({
      report_id: id,
      old_multiplier: existing.units_multiplier ?? 1,
      new_multiplier: body.units_multiplier,
      source: 'manual',
      reason: `User confirmed unit multiplier x${body.units_multiplier}`,
    });

    await recomputeSectorBenchmarks();
    await recomputeAllScores();

    res.json({
      success: true,
      data: updated ? mapReportToLegacyShape(updated) : null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/financials/:symbol', async (req, res, next) => {
  try {
    const symbol = canonicalizeSymbol(req.params.symbol);
    const needsUnitConfirmation = req.query.needsUnitConfirmation === 'true';
    const rows = await listReportsBySymbol(symbol);
    const filtered = needsUnitConfirmation
      ? rows.filter((r) => r.needs_unit_confirmation === 1 || r.units_source === 'legacy_unverified')
      : rows;
    res.json(filtered.map(mapReportToLegacyShape));
  } catch (err) {
    next(err);
  }
});

router.post('/financials', async (req, res, next) => {
  try {
    const body = req.body || {};
    const symbol = canonicalizeSymbol(String(body.company_symbol || body.symbol || ''));
    const fiscalYear = Number(body.fiscal_year);
    const period = String(body.period_type || body.period || '').trim();
    const level = String(body.reporting_level || body.level || '').trim();

    if (!symbol || !Number.isFinite(fiscalYear) || !period || !level) {
      res.status(400).json({
        error: 'Missing required fields: company_symbol, fiscal_year, period_type, reporting_level',
      });
      return;
    }

    const numOrNull = (val: unknown): number | null => {
      if (val === undefined || val === null || val === '') return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };

    const revenue = numOrNull(body.total_revenue ?? body.revenue);
    const costOfSales = numOrNull(body.cost_of_sales);
    const grossProfit =
      numOrNull(body.gross_profit) ??
      (revenue !== null && costOfSales !== null ? revenue - costOfSales : null);

    const status = body.needs_review === true ? 'needs_review' : 'valid';
    const isVerificationToggleOnly = body._verify_only === true && Boolean(body._id);

    if (isVerificationToggleOnly) {
      const existing = await getReportById(String(body._id));
      if (existing) {
        const { data, updated } = await upsertReport({
          ...existing,
          status,
        });
        await recomputeSectorBenchmarks();
        await recomputeScoreForSymbol(symbol);
        await recomputeAllScores();
        res.json({ success: true, data: mapReportToLegacyShape(data), updated });
        return;
      }
    }

    const unitsMultiplier = parseUnitMultiplier(body.units_multiplier ?? body.units);
    const unitsSource: UnitsSource =
      body.units_source === 'extracted' || body.units_source === 'manual'
        ? body.units_source
        : 'manual';

    const rawMonetary: Partial<ReportRecord> = {
      revenue,
      net_profit: numOrNull(body.net_profit),
      total_assets: numOrNull(body.total_assets),
      total_liabilities: numOrNull(body.total_liabilities),
      total_equity: numOrNull(body.total_equity),
      operating_cash_flow: numOrNull(body.operating_cash_flow),
      cash_at_end: numOrNull(body.cash_at_end),
      current_assets: numOrNull(body.total_current_assets ?? body.current_assets),
      current_liabilities: numOrNull(body.total_current_liabilities ?? body.current_liabilities),
      non_current_liabilities: numOrNull(
        body.total_non_current_liabilities ?? body.non_current_liabilities
      ),
      long_term_debt: numOrNull(body.long_term_debt ?? body.total_non_current_liabilities),
      interest_expense: numOrNull(body.interest_expense),
      ebit: numOrNull(body.ebit ?? body.results_from_operating_activities),
      retained_earnings: numOrNull(body.retained_earnings),
      gross_profit: grossProfit,
      profit_attributable_to_parent: numOrNull(body.profit_attributable_to_parent),
      results_from_operating_activities: numOrNull(body.results_from_operating_activities),
      profit_before_tax: numOrNull(body.profit_before_tax),
      investing_cash_flow: numOrNull(body.investing_cash_flow),
      financing_cash_flow: numOrNull(body.financing_cash_flow),
      capex: numOrNull(body.capex),
      free_cash_flow: numOrNull(body.free_cash_flow),
      net_interest_income: numOrNull(body.net_interest_income),
    };

    const originalSnapshot = snapshotMonetaryValues(rawMonetary);
    const scaled = scaleMonetaryFields(rawMonetary, unitsMultiplier);

    const [company, latestPrice] = await Promise.all([
      getCompanyBySymbol(symbol),
      getLatestPrice(symbol),
    ]);
    const eps = numOrNull(body.eps_basic ?? body.eps);
    const unitCheck = detectUnitMultiplier({
      net_profit: rawMonetary.net_profit,
      total_equity: rawMonetary.total_equity,
      total_assets: rawMonetary.total_assets,
      eps,
      shares_outstanding: numOrNull(body.shares_outstanding),
      quantity_issued: company?.quantity_issued ?? null,
      market_cap: company?.market_cap ?? null,
      last_price: latestPrice?.close ?? null,
      period,
    });

    const { data, updated } = await upsertReport({
      symbol,
      fiscal_year: fiscalYear,
      period,
      level,
      ...scaled,
      eps,
      dividends_per_share: numOrNull(body.dividends_per_share ?? body.dps),
      shares_outstanding: numOrNull(body.shares_outstanding),
      eps_diluted: numOrNull(body.eps_diluted),
      npl_ratio: numOrNull(body.npl_ratio),
      capital_adequacy_ratio: numOrNull(body.capital_adequacy_ratio),
      status,
      units_multiplier: unitsMultiplier,
      units_source: unitsSource,
      unit_check_json: JSON.stringify(unitCheck),
      original_values_json: JSON.stringify(originalSnapshot),
      needs_unit_confirmation: 0,
    });

    await recomputeSectorBenchmarks();
    await recomputeScoreForSymbol(symbol);
    await recomputeAllScores();

    res.json({
      success: true,
      data: mapReportToLegacyShape(data),
      updated,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/extract-report', upload.array('images'), async (req, res) => {
  try {
    const files = req.files as Express.Multer.File[];
    if (!files || files.length === 0) {
      res.status(400).json({ error: 'No images uploaded' });
      return;
    }
    const parsed = await extractFinancialReportFromImages(
      files.map((f) => ({ mimetype: f.mimetype, buffer: f.buffer }))
    );
    res.json(parsed);
  } catch (err: any) {
    let status = 500;
    let msg = 'Failed to extract data';
    if (err.status === 503 || err.message?.includes('503')) {
      status = 503;
      msg = 'Gemini Model is currently experiencing high demand. Please try again in a few minutes.';
    }
    res.status(status).json({ error: msg, details: err.message });
  }
});

export default router;
