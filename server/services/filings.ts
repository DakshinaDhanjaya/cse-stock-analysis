import type { CseFinancialAnnouncementItem } from './cseClient.js';

export type FilingReportType = 'Annual' | 'Quarterly';

export interface SelectedFiling {
  symbol: string;
  report_path: string;
  report_type: FilingReportType;
  file_text: string;
  fiscal_year_hint: number | null;
  period_hint: string | null;
  sort_ts: number;
}

const EXCLUDE_PATTERN =
  /\b(errata|prospectus|trust\s+deed|articles\s+of\s+association|accountants['’]?\s+report|bond\s+framework|research\s+report|earnings\s+presentation|press\s+release|circular\s+to|notice\s+of\s+(annual|extraordinary|general))\b/i;

const ANNUAL_PATTERN = /\b(annual\s+report|audited\s+financial\s+statements)\b/i;

const QUARTERLY_PATTERN =
  /\b(interim\s+financial|quarter\s+ended|three\s+months|six\s+months|nine\s+months|1st\s+quarter|2nd\s+quarter|3rd\s+quarter|4th\s+quarter|q[1-4])\b/i;

export function classifyFiling(fileText: string | null | undefined): FilingReportType | null {
  if (!fileText) return null;
  const text = fileText.trim();
  if (!text) return null;
  if (EXCLUDE_PATTERN.test(text)) return null;
  if (ANNUAL_PATTERN.test(text)) return 'Annual';
  if (QUARTERLY_PATTERN.test(text)) return 'Quarterly';
  return null;
}

function parseTimestamp(
  uploadedDate?: string | null,
  manualDate?: number | null,
  authorizedDate?: string | null
): number {
  for (const raw of [uploadedDate, authorizedDate]) {
    if (raw) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return ms;
    }
  }
  if (typeof manualDate === 'number' && Number.isFinite(manualDate)) {
    return manualDate;
  }
  return 0;
}

export function extractFilingPeriodInfo(
  fileText: string,
  reportType: FilingReportType,
  uploadedDate?: string | null,
  manualDate?: number | null
): { fiscal_year_hint: number | null; period_hint: string | null } {
  let fiscalYearHint: number | null = null;

  const slashFy = fileText.match(/\b(20\d{2})\s*\/\s*(\d{2,4})\b/);
  if (slashFy) {
    const startYear = Number(slashFy[1]);
    const endPart = slashFy[2];
    fiscalYearHint =
      endPart.length === 2
        ? Math.floor(startYear / 100) * 100 + Number(endPart)
        : Number(endPart);
  } else {
    const yrMatch = fileText.match(/\b(20\d{2})\b/);
    if (yrMatch) {
      fiscalYearHint = Number(yrMatch[1]);
    } else {
      const ts = parseTimestamp(uploadedDate, manualDate);
      if (ts > 0) {
        fiscalYearHint = new Date(ts).getUTCFullYear();
      }
    }
  }

  if (reportType === 'Annual') {
    return { fiscal_year_hint: fiscalYearHint, period_hint: 'Annual' };
  }

  const lower = fileText.toLowerCase();
  let periodHint: string | null = null;
  if (/\bmarch\b|\bmar\b|31st\s+march|march\s+31/.test(lower)) {
    periodHint = 'Q1';
  } else if (/\bjune\b|\bjun\b|30th\s+june|june\s+30/.test(lower)) {
    periodHint = 'Q2';
  } else if (/\bseptember\b|\bsep\b|\bsept\b|30th\s+september|september\s+30/.test(lower)) {
    periodHint = 'Q3';
  } else if (/\bdecember\b|\bdec\b|31st\s+december|december\s+31/.test(lower)) {
    periodHint = 'Q4';
  } else if (/\b1st\s+quarter\b|\bfirst\s+quarter\b|\bq1\b/.test(lower)) {
    periodHint = 'Q1';
  } else if (/\b2nd\s+quarter\b|\bsecond\s+quarter\b|\bq2\b/.test(lower)) {
    periodHint = 'Q2';
  } else if (/\b3rd\s+quarter\b|\bthird\s+quarter\b|\bq3\b/.test(lower)) {
    periodHint = 'Q3';
  } else if (/\b4th\s+quarter\b|\bfourth\s+quarter\b|\bq4\b/.test(lower)) {
    periodHint = 'Q4';
  }

  return { fiscal_year_hint: fiscalYearHint, period_hint: periodHint };
}

export function selectCompanyFilings(
  symbol: string,
  items: CseFinancialAnnouncementItem[],
  opts: { maxAnnual?: number; maxQuarterly?: number } = {}
): SelectedFiling[] {
  const maxAnnual = opts.maxAnnual ?? 1;
  const maxQuarterly = opts.maxQuarterly ?? 4;
  const candidates: SelectedFiling[] = [];

  for (const item of items) {
    const path = String(item.path || '').trim();
    if (!path || !/\.pdf$/i.test(path)) continue;
    const fileText = String(item.fileText || '').trim();
    const reportType = classifyFiling(fileText);
    if (!reportType) continue;

    const { fiscal_year_hint, period_hint } = extractFilingPeriodInfo(
      fileText,
      reportType,
      item.uploadedDate,
      item.manualDate
    );

    candidates.push({
      symbol,
      report_path: path.replace(/^\/+/, ''),
      report_type: reportType,
      file_text: fileText,
      fiscal_year_hint,
      period_hint,
      sort_ts: parseTimestamp(item.uploadedDate, item.manualDate, item.authorizedDate) || item.id || 0,
    });
  }

  candidates.sort((a, b) => {
    if (b.sort_ts !== a.sort_ts) return b.sort_ts - a.sort_ts;
    const aAmended = /\bamended\b/i.test(a.file_text) ? 1 : 0;
    const bAmended = /\bamended\b/i.test(b.file_text) ? 1 : 0;
    return bAmended - aAmended;
  });

  const selected: SelectedFiling[] = [];
  const seenKeys = new Set<string>();
  const seenPaths = new Set<string>();
  let annualCount = 0;
  let quarterlyCount = 0;

  for (const c of candidates) {
    if (seenPaths.has(c.report_path)) continue;
    const periodKey = `${c.report_type}:${c.fiscal_year_hint ?? 'unk'}:${c.period_hint ?? c.file_text}`;
    if (seenKeys.has(periodKey)) continue;

    if (c.report_type === 'Annual') {
      if (annualCount >= maxAnnual) continue;
      annualCount += 1;
    } else {
      if (quarterlyCount >= maxQuarterly) continue;
      quarterlyCount += 1;
    }

    seenPaths.add(c.report_path);
    seenKeys.add(periodKey);
    selected.push(c);
  }

  return selected;
}
