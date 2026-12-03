import { GoogleGenAI, Type } from '@google/genai';
import { getCachedValue, setCachedValue } from '../db/extractionCache.js';
import type {
  AnnouncementCategory,
  AnnouncementRecord,
  CompanyRecord,
  ScoreExplanation,
  ScoreRecord,
} from '../types.js';

function getAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function generateWithRetry(ai: GoogleGenAI, config: any, attempt = 1): Promise<any> {
  try {
    return await ai.models.generateContent(config);
  } catch (error: any) {
    if (
      attempt <= 3 &&
      (error.status === 503 ||
        error.message?.includes('503') ||
        error.message?.includes('temporarily overloaded'))
    ) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
      return generateWithRetry(ai, config, attempt + 1);
    }
    throw error;
  }
}

export async function extractFinancialReportFromImages(
  files: Array<{ mimetype: string; buffer: Buffer }>
) {
  const ai = getAiClient();
  const parts: any[] = files.map((f) => ({
    inlineData: {
      mimeType: f.mimetype,
      data: f.buffer.toString('base64'),
    },
  }));

  const instructionPrompt = `You are extracting structured financial data from an image of a financial statement page (Income Statement, Statement of Financial Position, or Statement of Cash Flows) from a Sri Lankan company's annual or quarterly report.
Return ONLY a single valid JSON object with no markdown or explanation text.
Identify the stated reporting unit from table headers (such as "Rs.", "Rs. '000", or "Rs. Mn") and return it in "units" as exactly one of: "Rs.", "Rs. '000", or "Rs. Mn".
Extract raw numeric values as shown for "group" and "company" columns if present, otherwise omit them. Preserve signs (use negative numbers for expenses/losses/outflows shown in brackets).`;

  parts.push({ text: instructionPrompt });

  const financialSchema = {
    type: Type.OBJECT,
    properties: {
      units: {
        type: Type.STRING,
        enum: ['Rs.', "Rs. '000", 'Rs. Mn'],
      },
      total_revenue: { type: Type.NUMBER },
      cost_of_sales: { type: Type.NUMBER },
      gross_profit: { type: Type.NUMBER },
      results_from_operating_activities: { type: Type.NUMBER },
      ebit: { type: Type.NUMBER },
      interest_expense: { type: Type.NUMBER },
      profit_before_tax: { type: Type.NUMBER },
      net_profit: { type: Type.NUMBER },
      profit_attributable_to_parent: { type: Type.NUMBER },
      eps_basic: { type: Type.NUMBER },
      eps_diluted: { type: Type.NUMBER },
      dps: { type: Type.NUMBER },
      dividends_per_share: { type: Type.NUMBER },
      shares_outstanding: { type: Type.NUMBER },
      total_assets: { type: Type.NUMBER },
      total_current_assets: { type: Type.NUMBER },
      total_equity: { type: Type.NUMBER },
      retained_earnings: { type: Type.NUMBER },
      total_current_liabilities: { type: Type.NUMBER },
      total_non_current_liabilities: { type: Type.NUMBER },
      long_term_debt: { type: Type.NUMBER },
      total_liabilities: { type: Type.NUMBER },
      operating_cash_flow: { type: Type.NUMBER },
      investing_cash_flow: { type: Type.NUMBER },
      financing_cash_flow: { type: Type.NUMBER },
      capex: { type: Type.NUMBER },
      cash_at_end: { type: Type.NUMBER },
      net_interest_income: { type: Type.NUMBER },
      npl_ratio: { type: Type.NUMBER },
      capital_adequacy_ratio: { type: Type.NUMBER },
    },
  };

  const response = await generateWithRetry(ai, {
    model: 'gemini-2.5-flash',
    contents: { parts },
    config: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          units: {
            type: Type.STRING,
            enum: ['Rs.', "Rs. '000", 'Rs. Mn'],
          },
          group: financialSchema,
          company: financialSchema,
        },
      },
    },
  });

  const jsonStr = response.text?.trim() || '{}';
  return JSON.parse(jsonStr);
}

export interface PdfExtractionOutput {
  readable: boolean;
  reason?: string;
  fiscal_year?: number;
  period?: 'Annual' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
  level?: 'Group' | 'Company';
  units?: 'Rs.' | "Rs. '000" | 'Rs. Mn';
  total_revenue?: number;
  cost_of_sales?: number;
  gross_profit?: number;
  results_from_operating_activities?: number;
  ebit?: number;
  interest_expense?: number;
  profit_before_tax?: number;
  net_profit?: number;
  profit_attributable_to_parent?: number;
  eps_basic?: number;
  eps_diluted?: number;
  dividends_per_share?: number;
  shares_outstanding?: number;
  total_assets?: number;
  total_current_assets?: number;
  total_equity?: number;
  retained_earnings?: number;
  total_current_liabilities?: number;
  total_non_current_liabilities?: number;
  long_term_debt?: number;
  total_liabilities?: number;
  operating_cash_flow?: number;
  investing_cash_flow?: number;
  financing_cash_flow?: number;
  capex?: number;
  cash_at_end?: number;
  net_interest_income?: number;
  npl_ratio?: number;
  capital_adequacy_ratio?: number;
}

export async function extractFinancialReportFromPdf(
  pdfBuffer: Buffer,
  opts: {
    symbol: string;
    expectedType: 'Annual' | 'Quarterly';
    fileText?: string | null;
    fiscalYearHint?: number | null;
    periodHint?: string | null;
  }
): Promise<PdfExtractionOutput> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const ai = getAiClient();
  const prompt = `Extract all structured financial statement numbers for Sri Lankan company ${opts.symbol} from this ${opts.expectedType} CSE filing PDF ("${opts.fileText || ''}").
Hints (verify against document headers): fiscal_year=${opts.fiscalYearHint ?? 'unknown'}, period=${opts.periodHint ?? opts.expectedType}.

CRITICAL RULES:
1. If the PDF is unreadable, blank, scanned without OCR text/tables, or does not contain financial statements, return readable=false with reason.
2. Otherwise set readable=true and extract EVERY visible figure from the Consolidated ("Group") Income Statement, Statement of Financial Position, and Statement of Cash Flows for the CURRENT period (do NOT leave numeric fields null if the value appears anywhere in the financial statements). If Group columns do not exist, use "Company" and set level="Company".
3. Identify the stated reporting unit from statement headers (e.g., "Rs. '000", "LKR '000", "Rs. Mn", "Rs.") and set "units" to one of "Rs.", "Rs. '000", or "Rs. Mn". Return numeric values in that exact stated scale without multiplying (EXCEPT per-share fields eps_basic, eps_diluted, dividends_per_share which are always in Rs. per share, and shares_outstanding in actual share count).
4. For Quarterly / Interim filings, ALWAYS extract the standalone 3-month quarter Income Statement column (e.g., "Three months ended") when both 3-month and 6/9/12-month cumulative columns appear; set "period" to "Q1", "Q2", "Q3", or "Q4" matching the company's fiscal year. For Annual reports set "period" to "Annual".
5. Set "fiscal_year" as a 4-digit integer representing the ending year of the fiscal year (e.g., year ended 31 March 2026 -> 2026; year ended 31 Dec 2025 -> 2025).
6. For banks/finance companies, extract total_revenue (Total Operating Income or Interest Income + Fee Income), net_interest_income, npl_ratio (%), and capital_adequacy_ratio (%).
7. Preserve negative signs for losses or cash outflows shown in brackets. Set genuinely absent items to null.`;

  const response = await generateWithRetry(ai, {
    model: 'gemini-2.5-flash',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: pdfBuffer.toString('base64'),
          },
        },
        { text: prompt },
      ],
    },
    config: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          readable: { type: Type.BOOLEAN },
          reason: { type: Type.STRING, nullable: true },
          fiscal_year: { type: Type.INTEGER },
          period: { type: Type.STRING, enum: ['Annual', 'Q1', 'Q2', 'Q3', 'Q4'] },
          level: { type: Type.STRING, enum: ['Group', 'Company'] },
          units: { type: Type.STRING, enum: ['Rs.', "Rs. '000", 'Rs. Mn'] },
          total_revenue: { type: Type.NUMBER, nullable: true, description: 'Revenue, Turnover, or Total Operating Income' },
          cost_of_sales: { type: Type.NUMBER, nullable: true },
          gross_profit: { type: Type.NUMBER, nullable: true },
          results_from_operating_activities: { type: Type.NUMBER, nullable: true, description: 'Operating profit / Results from operating activities' },
          ebit: { type: Type.NUMBER, nullable: true, description: 'EBIT or Operating profit' },
          interest_expense: { type: Type.NUMBER, nullable: true, description: 'Finance costs / Interest expense' },
          profit_before_tax: { type: Type.NUMBER, nullable: true },
          net_profit: { type: Type.NUMBER, nullable: true, description: 'Profit for the period / Profit after tax' },
          profit_attributable_to_parent: { type: Type.NUMBER, nullable: true, description: 'Profit attributable to equity holders of the parent' },
          eps_basic: { type: Type.NUMBER, nullable: true, description: 'Basic earnings per share in Rs.' },
          eps_diluted: { type: Type.NUMBER, nullable: true },
          dividends_per_share: { type: Type.NUMBER, nullable: true },
          shares_outstanding: { type: Type.NUMBER, nullable: true, description: 'Number of issued shares (actual count)' },
          total_assets: { type: Type.NUMBER, nullable: true },
          total_current_assets: { type: Type.NUMBER, nullable: true },
          total_equity: { type: Type.NUMBER, nullable: true, description: 'Total equity (including non-controlling interest if shown)' },
          retained_earnings: { type: Type.NUMBER, nullable: true },
          total_current_liabilities: { type: Type.NUMBER, nullable: true },
          total_non_current_liabilities: { type: Type.NUMBER, nullable: true },
          long_term_debt: { type: Type.NUMBER, nullable: true },
          total_liabilities: { type: Type.NUMBER, nullable: true },
          operating_cash_flow: { type: Type.NUMBER, nullable: true, description: 'Net cash generated from / used in operating activities' },
          investing_cash_flow: { type: Type.NUMBER, nullable: true },
          financing_cash_flow: { type: Type.NUMBER, nullable: true },
          capex: { type: Type.NUMBER, nullable: true, description: 'Purchase of property, plant, equipment / additions to PPE' },
          cash_at_end: { type: Type.NUMBER, nullable: true, description: 'Cash and cash equivalents at the end of the period' },
          net_interest_income: { type: Type.NUMBER, nullable: true },
          npl_ratio: { type: Type.NUMBER, nullable: true },
          capital_adequacy_ratio: { type: Type.NUMBER, nullable: true },
        },
        required: [
          'readable',
          'fiscal_year',
          'period',
          'level',
          'units',
          'total_revenue',
          'gross_profit',
          'ebit',
          'profit_before_tax',
          'net_profit',
          'eps_basic',
          'total_assets',
          'total_current_assets',
          'total_equity',
          'total_current_liabilities',
          'total_non_current_liabilities',
          'total_liabilities',
          'operating_cash_flow',
          'cash_at_end',
        ],
      },
    },
  });

  const jsonStr = response.text?.trim() || '{}';
  return JSON.parse(jsonStr) as PdfExtractionOutput;
}

export async function classifyAnnouncementsWithGemini(
  items: Array<{ id: string; title: string }>
): Promise<Map<string, AnnouncementCategory>> {
  const result = new Map<string, AnnouncementCategory>();
  if (items.length === 0 || !process.env.GEMINI_API_KEY) {
    return result;
  }

  const ai = getAiClient();
  const prompt = `Classify each Colombo Stock Exchange company announcement title into exactly one category:
- dividend
- rights_issue
- profit_warning
- going_concern
- mergers_acquisition
- neutral

Announcements:
${items.map((item) => `${item.id}: ${item.title}`).join('\n')}`;

  try {
    const response = await generateWithRetry(ai, {
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            classifications: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  category: {
                    type: Type.STRING,
                    enum: [
                      'dividend',
                      'rights_issue',
                      'profit_warning',
                      'going_concern',
                      'mergers_acquisition',
                      'neutral',
                    ],
                  },
                },
                required: ['id', 'category'],
              },
            },
          },
          required: ['classifications'],
        },
      },
    });

    const parsed = JSON.parse(response.text?.trim() || '{}') as {
      classifications?: Array<{ id: string; category: AnnouncementCategory }>;
    };
    for (const c of parsed.classifications || []) {
      result.set(c.id, c.category);
    }
  } catch {
    return result;
  }
  return result;
}

export async function explainScoreWithGemini(
  company: CompanyRecord,
  score: ScoreRecord,
  announcements: AnnouncementRecord[]
): Promise<ScoreExplanation> {
  const cacheKey = `explain:${score.symbol}:${score.computed_at}`;
  const cached = await getCachedValue<ScoreExplanation>(cacheKey);
  if (cached) return cached.value;

  const fallback: ScoreExplanation = {
    summary: `${company.symbol} holds a ${score.rating} rating with a composite score of ${score.composite ?? 'N/A'} (${score.confidence} confidence).`,
    pillar_notes: Object.values(score.pillars).map(
      (p) => `${p.label}: ${p.score !== null ? `${p.score}/100` : 'Not computable'}`
    ),
    risks: score.flags.length > 0 ? score.flags : ['No critical risk flags triggered.'],
    generated_at: new Date().toISOString(),
  };

  if (!process.env.GEMINI_API_KEY) {
    return fallback;
  }

  const ai = getAiClient();
  const payload = {
    symbol: company.symbol,
    name: company.name,
    sector: company.sector,
    rating: score.rating,
    composite: score.composite,
    confidence: score.confidence,
    report_period_used: score.report_period_used,
    pillars: Object.values(score.pillars).map((p) => ({
      label: p.label,
      score: p.score,
      effective_weight_pct: p.effective_weight,
      coverage: p.coverage,
      metrics: p.metrics,
    })),
    positive_drivers: score.drivers.positive,
    negative_drivers: score.drivers.negative,
    flags: score.flags,
    overrides: score.drivers.overrides,
    recent_announcements: announcements.slice(0, 5).map((a) => ({
      date: a.published_at,
      category: a.category,
      title: a.title,
    })),
  };

  const prompt = `You are a quantitative financial analyst writing a concise plain-language summary of an already-computed stock score.
STRICT RULES:
1. Never alter, question, or recalculate the rating or any number.
2. Never invent any figures, dates, ratios, or facts not present in the JSON below.
3. If a metric is null or missing, explicitly note it was unavailable.
4. Keep the tone objective and educational.

Computed quantitative output:
${JSON.stringify(payload)}`;

  const response = await generateWithRetry(ai, {
    model: 'gemini-2.5-flash',
    contents: prompt,
    config: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          pillar_notes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          risks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['summary', 'pillar_notes', 'risks'],
      },
    },
  });

  const parsed = JSON.parse(response.text?.trim() || '{}') as {
    summary?: string;
    pillar_notes?: string[];
    risks?: string[];
  };

  const explanation: ScoreExplanation = {
    summary: parsed.summary || fallback.summary,
    pillar_notes: parsed.pillar_notes || fallback.pillar_notes,
    risks: parsed.risks || fallback.risks,
    generated_at: new Date().toISOString(),
  };

  await setCachedValue(cacheKey, explanation);
  return explanation;
}
