import React, { useEffect, useRef, useState } from 'react';
import { UploadCloud, CheckCircle, AlertCircle, AlertTriangle, Loader2, Edit3 } from 'lucide-react';
import { FinancialData, UnitMultiplier, UnitsSource } from '../types.js';

const FIELD_DEFINITIONS: Array<{ key: keyof FinancialData; label: string; group: 'Core' | 'Extended (Optional)' }> = [
  { key: 'total_revenue', label: 'Total Revenue', group: 'Core' },
  { key: 'gross_profit', label: 'Gross Profit', group: 'Extended (Optional)' },
  { key: 'ebit', label: 'EBIT / Operating Profit', group: 'Extended (Optional)' },
  { key: 'interest_expense', label: 'Interest Expense', group: 'Extended (Optional)' },
  { key: 'net_profit', label: 'Net Profit', group: 'Core' },
  { key: 'eps_basic', label: 'Basic EPS', group: 'Core' },
  { key: 'dividends_per_share', label: 'Dividends per Share (DPS)', group: 'Extended (Optional)' },
  { key: 'shares_outstanding', label: 'Shares Outstanding', group: 'Extended (Optional)' },
  { key: 'total_assets', label: 'Total Assets', group: 'Core' },
  { key: 'total_current_assets', label: 'Current Assets', group: 'Extended (Optional)' },
  { key: 'total_current_liabilities', label: 'Current Liabilities', group: 'Extended (Optional)' },
  { key: 'total_non_current_liabilities', label: 'Non-Current Liabilities', group: 'Core' },
  { key: 'long_term_debt', label: 'Long-Term Debt', group: 'Extended (Optional)' },
  { key: 'total_liabilities', label: 'Total Liabilities', group: 'Core' },
  { key: 'total_equity', label: 'Total Equity', group: 'Core' },
  { key: 'retained_earnings', label: 'Retained Earnings', group: 'Extended (Optional)' },
  { key: 'operating_cash_flow', label: 'Operating Cash Flow', group: 'Core' },
  { key: 'cash_at_end', label: 'Cash at End', group: 'Core' },
  { key: 'net_interest_income', label: 'Net Interest Income (Banks)', group: 'Extended (Optional)' },
  { key: 'npl_ratio', label: 'NPL Ratio % (Banks)', group: 'Extended (Optional)' },
  { key: 'capital_adequacy_ratio', label: 'Capital Adequacy Ratio % (Banks)', group: 'Extended (Optional)' },
];

const UNIT_OPTIONS: Array<{ label: string; multiplier: UnitMultiplier }> = [
  { label: 'Rs.', multiplier: 1 },
  { label: "Rs. '000", multiplier: 1000 },
  { label: 'Rs. Mn', multiplier: 1000000 },
];

function parseExtractedUnitMultiplier(raw: unknown): UnitMultiplier {
  if (typeof raw !== 'string') return 1000;
  const s = raw.toLowerCase();
  if (s.includes('mn') || s.includes('million')) return 1000000;
  if (s.includes('000') || s.includes('thousand')) return 1000;
  return 1;
}

export default function ReportExtractor({ symbol, onSaved }: { symbol: string; onSaved: () => void }) {
  const [fiscalYear, setFiscalYear] = useState(new Date().getFullYear() - 1);
  const [periodType, setPeriodType] = useState('Annual');
  const [reportingLevel, setReportingLevel] = useState('Group');
  const [unitsMultiplier, setUnitsMultiplier] = useState<UnitMultiplier>(1000);
  const [unitsSource, setUnitsSource] = useState<UnitsSource>('manual');
  const [unitWarning, setUnitWarning] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [extractedData, setExtractedData] = useState<Partial<FinancialData> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!extractedData) {
      setUnitWarning(null);
      return;
    }
    const np = extractedData.net_profit;
    const eps = extractedData.eps_basic;
    if (np === undefined || eps === undefined || eps === 0) {
      setUnitWarning(null);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/financials/check-units', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol,
            period: periodType,
            net_profit: extractedData.net_profit,
            total_equity: extractedData.total_equity,
            total_assets: extractedData.total_assets,
            eps: extractedData.eps_basic,
            shares_outstanding: extractedData.shares_outstanding,
          }),
        });
        if (!res.ok) return;
        const check = await res.json();
        if (check.status === 'detected' && check.multiplier && check.multiplier !== unitsMultiplier) {
          const detectedLabel = UNIT_OPTIONS.find((u) => u.multiplier === check.multiplier)?.label ?? `x${check.multiplier}`;
          const selectedLabel = UNIT_OPTIONS.find((u) => u.multiplier === unitsMultiplier)?.label ?? `x${unitsMultiplier}`;
          setUnitWarning(
            `Unit sanity check suggests ${detectedLabel} instead of ${selectedLabel} (${check.reason}).`
          );
        } else {
          setUnitWarning(null);
        }
      } catch {
        setUnitWarning(null);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [
    symbol,
    periodType,
    unitsMultiplier,
    extractedData?.net_profit,
    extractedData?.total_equity,
    extractedData?.total_assets,
    extractedData?.eps_basic,
    extractedData?.shares_outstanding,
  ]);

  const handleExtract = async () => {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    setExtractedData(null);

    const formData = new FormData();
    files.forEach((f) => formData.append('images', f));

    try {
      const res = await fetch('/api/extract-report', {
        method: 'POST',
        body: formData,
      });
      let data: any;
      try {
        data = await res.json();
      } catch {
        throw new Error(`API Error: ${res.status}`);
      }

      if (!res.ok) {
        throw new Error(data.error || data.details || `API Error: ${res.status}`);
      }
      if (data.error) throw new Error(data.error || data.details);

      const extracted = reportingLevel === 'Group' ? data.group : data.company;
      if (!extracted) {
        throw new Error(`Gemini did not return data for the ${reportingLevel} column.`);
      }

      const detectedMult = parseExtractedUnitMultiplier(extracted.units);
      setUnitsMultiplier(detectedMult);
      setUnitsSource(extracted.units ? 'extracted' : 'manual');

      setExtractedData({
        ...extracted,
        dividends_per_share: extracted.dividends_per_share ?? extracted.dps,
        ebit: extracted.ebit ?? extracted.results_from_operating_activities,
      });
    } catch (err: any) {
      setError(err.message || 'Failed to extract data');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extractedData) return;
    setSaving(true);
    setError(null);

    let needsReview = false;
    const a = Number(extractedData.total_assets) || 0;
    const eVal = Number(extractedData.total_equity) || 0;
    const cl = Number(extractedData.total_current_liabilities) || 0;
    const ncl = Number(extractedData.total_non_current_liabilities) || 0;
    const explicitL = Number(extractedData.total_liabilities) || 0;
    const l = explicitL > 0 ? explicitL : cl + ncl;

    if (a > 0 && l > 0 && Math.abs(a - (eVal + l)) / a > 0.05) {
      needsReview = true;
    }

    const payload = {
      ...extractedData,
      company_symbol: symbol,
      fiscal_year: fiscalYear,
      period_type: periodType,
      reporting_level: reportingLevel,
      units_multiplier: unitsMultiplier,
      units_source: unitsSource,
      needs_review: needsReview,
    };

    try {
      const res = await fetch('/api/financials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const text = await res.text();
      let resData: any;
      try {
        resData = JSON.parse(text);
      } catch {
        throw new Error('Invalid response from server when saving');
      }

      if (!res.ok || resData.error) throw new Error(resData.error || 'Failed to save report');

      setExtractedData(null);
      setFiles([]);
      setUnitWarning(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      onSaved();
    } catch (err: any) {
      setError(err.message || 'Failed to save data to DB');
    } finally {
      setSaving(false);
    }
  };

  const updateField = (key: keyof FinancialData, raw: string) => {
    setExtractedData((prev) => {
      const next: Partial<FinancialData> = { ...(prev || {}) };
      if (raw.trim() === '') {
        delete next[key];
      } else {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          (next as any)[key] = parsed;
        }
      }
      return next;
    });
  };

  return (
    <div className="bg-white border border-gray-200 shadow-sm flex flex-col col-span-1">
      <div className="p-3 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
        <h2 className="text-xs font-bold text-gray-700 uppercase">Ingestion: Report Extraction &amp; Entry</h2>
        {!extractedData && (
          <button
            type="button"
            onClick={() => {
              setUnitsSource('manual');
              setExtractedData({});
            }}
            className="flex items-center gap-1 text-[10px] font-bold uppercase text-[#1A73E8] hover:underline"
          >
            <Edit3 size={12} />
            Manual Entry
          </button>
        )}
      </div>

      <div className="p-4 flex flex-col gap-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="text-[10px] text-gray-500 font-bold uppercase mb-1 block">Fiscal Year</label>
            <input
              type="number"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
              className="border border-gray-300 rounded px-2 py-1.5 text-xs font-mono w-full outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="text-[10px] text-gray-500 font-bold uppercase mb-1 block">Period</label>
            <select
              value={periodType}
              onChange={(e) => setPeriodType(e.target.value)}
              className="border border-gray-300 rounded px-2 py-1.5 text-xs font-mono w-full outline-none focus:border-blue-500"
            >
              <option>Annual</option>
              <option>Q1</option>
              <option>Q2</option>
              <option>Q3</option>
              <option>Q4</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-gray-500 font-bold uppercase mb-1 block">Level</label>
            <select
              value={reportingLevel}
              onChange={(e) => setReportingLevel(e.target.value)}
              className="border border-gray-300 rounded px-2 py-1.5 text-xs font-mono w-full outline-none focus:border-blue-500"
            >
              <option>Group</option>
              <option>Company</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-gray-500 font-bold uppercase mb-1 block">
              Statement Units *
            </label>
            <select
              value={unitsMultiplier}
              onChange={(e) => {
                setUnitsMultiplier(Number(e.target.value) as UnitMultiplier);
                setUnitsSource('manual');
              }}
              className="border border-gray-300 rounded px-2 py-1.5 text-xs font-mono w-full outline-none focus:border-blue-500 bg-white"
            >
              {UNIT_OPTIONS.map((u) => (
                <option key={u.multiplier} value={u.multiplier}>
                  {u.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          className="border-2 border-dashed border-gray-200 bg-gray-50 rounded-lg p-6 flex flex-col items-center justify-center cursor-pointer hover:bg-gray-100 transition-colors"
          onClick={() => fileInputRef.current?.click()}
        >
          <input
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            ref={fileInputRef}
            onChange={(e) => setFiles(Array.from(e.target.files || []))}
          />
          {files.length > 0 ? (
            <p className="font-bold text-[#1A73E8] font-mono text-xs">{files.length} FILE(s) SELECTED</p>
          ) : (
            <>
              <div className="text-xs text-gray-400 font-bold uppercase mb-1 flex items-center gap-2">
                <UploadCloud size={16} /> Drop Statement Screenshots
              </div>
              <div className="text-[10px] text-gray-300 italic font-mono uppercase">
                PNG/JPG only. Gemini Vision Engine.
              </div>
            </>
          )}
        </div>

        {files.length > 0 && !extractedData && (
          <button
            onClick={handleExtract}
            disabled={uploading}
            className="bg-gray-800 text-white px-4 py-3 text-[11px] font-bold uppercase tracking-widest rounded w-full flex justify-center items-center gap-2 hover:bg-gray-900 disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 size={16} className="animate-spin" /> EXECUTING EXTRACTION...
              </>
            ) : (
              'EXECUTE EXTRACTION'
            )}
          </button>
        )}

        {error && (
          <div className="p-3 bg-red-50 text-red-700 flex items-start gap-2 border border-red-200 font-mono text-[11px]">
            <AlertCircle size={14} className="shrink-0 mt-0.5 text-red-600" />
            <p className="font-bold uppercase tracking-wide">{error}</p>
          </div>
        )}

        {extractedData && (
          <form onSubmit={handleSave} className="border-t border-gray-200 pt-4 mt-2">
            <div className="flex justify-between items-center mb-3">
              <h4 className="font-bold text-[11px] text-green-600 uppercase flex items-center gap-1">
                <CheckCircle size={14} /> Review &amp; Complete Fields (Scaled by x{unitsMultiplier.toLocaleString()} to full Rs. on save)
              </h4>
              <button
                type="button"
                onClick={() => setExtractedData(null)}
                className="text-[10px] text-gray-400 font-mono uppercase hover:text-gray-600"
              >
                Clear Form
              </button>
            </div>

            {unitWarning && (
              <div className="mb-3 p-3 bg-amber-50 border border-amber-300 text-amber-900 font-mono text-[11px] flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
                <span>{unitWarning}</span>
              </div>
            )}

            {(['Core', 'Extended (Optional)'] as const).map((groupName) => (
              <div key={groupName} className="mb-4">
                <div className="text-[10px] font-bold uppercase text-gray-400 border-b border-gray-200 pb-1 mb-2">
                  {groupName}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                  {FIELD_DEFINITIONS.filter((f) => f.group === groupName).map((field) => {
                    const val = (extractedData as any)[field.key];
                    return (
                      <div
                        key={String(field.key)}
                        className="flex justify-between items-center text-[11px] border-b border-gray-100 pb-1"
                      >
                        <label className="font-mono text-gray-600 uppercase font-bold">
                          {field.label}
                        </label>
                        <input
                          type="number"
                          step="any"
                          placeholder="Optional"
                          value={val === undefined || val === null ? '' : val}
                          onChange={(e) => updateField(field.key, e.target.value)}
                          className="text-right font-mono font-bold w-32 border border-gray-200 bg-gray-50 focus:bg-white focus:border-blue-400 px-2 py-1 outline-none rounded"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="bg-[#1A73E8] text-white px-5 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded shadow hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {saving ? 'COMMITTING...' : 'SAVE TO DATABASE'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
