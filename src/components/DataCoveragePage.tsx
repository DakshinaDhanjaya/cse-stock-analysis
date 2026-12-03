import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle,
  Database,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import type { AppSettings, CompanyCoverageRow, IngestionStatusResponse } from '../types.js';

interface DataCoveragePageProps {
  onOpenExplorer: (symbol: string) => void;
}

export default function DataCoveragePage({ onOpenExplorer }: DataCoveragePageProps) {
  const [status, setStatus] = useState<IngestionStatusResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [delayMs, setDelayMs] = useState<number>(2500);
  const [dailyCap, setDailyCap] = useState<number>(200);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'eligible' | 'technical' | 'review' | 'spsl20'>('all');

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/ingestion/status');
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to load ingestion status');
      setStatus(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load ingestion status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d: AppSettings) => {
        setSettings(d);
        if (typeof d.ingestion_delay_ms === 'number') setDelayMs(d.ingestion_delay_ms);
        if (typeof d.ingestion_daily_cap === 'number') setDailyCap(d.ingestion_daily_cap);
      })
      .catch(() => null);
  }, []);

  useEffect(() => {
    if (status?.worker.state !== 'running') return;
    const timer = setInterval(fetchStatus, 2000);
    return () => clearInterval(timer);
  }, [status?.worker.state]);

  const handleSaveLimits = async () => {
    if (!settings) return;
    setBusyAction('settings');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...settings,
          ingestion_delay_ms: delayMs,
          ingestion_daily_cap: dailyCap,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to save ingestion limits');
      setSettings(data);
      setMessage('Ingestion throttle & daily cap saved.');
      await fetchStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to save ingestion limits');
    } finally {
      setBusyAction(null);
    }
  };

  const runAction = async (endpoint: string, actionKey: string, body?: Record<string, unknown>) => {
    setBusyAction(actionKey);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/ingestion/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : '{}',
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || `Failed to ${actionKey}`);
      if (data.status) {
        setStatus(data.status);
      } else {
        await fetchStatus();
      }
      if (typeof data.jobsEnqueued === 'number') {
        setMessage(`Synced ${data.companiesSynced} companies and queued ${data.jobsEnqueued} new filings.`);
      } else if (typeof data.retried === 'number') {
        setMessage(`Re-queued ${data.retried} failed jobs.`);
      }
    } catch (err: any) {
      setError(err.message || `Action ${actionKey} failed`);
    } finally {
      setBusyAction(null);
    }
  };

  const coverageRows: CompanyCoverageRow[] = (status?.coverage || []).filter((row) => {
    if (filterMode === 'eligible' && !row.rating_eligible) return false;
    if (filterMode === 'technical' && row.rating_eligible) return false;
    if (filterMode === 'review' && row.needs_review_count === 0) return false;
    if (filterMode === 'spsl20' && !row.is_sp_sl20) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      row.symbol.toLowerCase().includes(q) ||
      row.name.toLowerCase().includes(q) ||
      row.sector.toLowerCase().includes(q)
    );
  });

  const qCounts = status?.queue_counts ?? { pending: 0, running: 0, done: 0, failed: 0, total: 0 };
  const completedCount = qCounts.done + qCounts.failed;
  const pctDone = qCounts.total > 0 ? Math.round((completedCount / qCounts.total) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-gray-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-800 flex items-center gap-2">
            <Database size={16} className="text-[#1A73E8]" />
            Bulk Filings Ingestion &amp; Data Coverage
          </h2>
          <p className="text-[11px] font-mono text-gray-500 mt-0.5">
            Fetches official CSE annual &amp; quarterly PDFs, extracts with Gemini 2.5 Flash, validates units &amp; balance sheets, and recomputes ratings.
          </p>
        </div>
        <button
          onClick={fetchStatus}
          disabled={loading}
          className="px-3 py-1.5 border border-gray-300 bg-white text-[10px] font-bold uppercase tracking-wider text-gray-700 hover:bg-gray-50 flex items-center gap-1.5"
        >
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      {status && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white border border-gray-200 p-3 shadow-sm">
            <div className="text-[10px] font-bold uppercase text-gray-400">Universe</div>
            <div className="text-xl font-mono font-bold text-gray-800 mt-0.5">
              {status.summary.total_companies}
            </div>
            <div className="text-[10px] font-mono text-gray-500">Active Common</div>
          </div>
          <div className="bg-white border border-gray-200 p-3 shadow-sm">
            <div className="text-[10px] font-bold uppercase text-gray-400">Annual Saved</div>
            <div className="text-xl font-mono font-bold text-[#1A73E8] mt-0.5">
              {status.summary.annual_reports_saved}
            </div>
            <div className="text-[10px] font-mono text-gray-500">Reports</div>
          </div>
          <div className="bg-white border border-gray-200 p-3 shadow-sm">
            <div className="text-[10px] font-bold uppercase text-gray-400">Quarterly Saved</div>
            <div className="text-xl font-mono font-bold text-[#1A73E8] mt-0.5">
              {status.summary.quarterly_reports_saved}
            </div>
            <div className="text-[10px] font-mono text-gray-500">Interim Filings</div>
          </div>
          <div className="bg-white border border-gray-200 p-3 shadow-sm">
            <div className="text-[10px] font-bold uppercase text-gray-400">TTM Available</div>
            <div className="text-xl font-mono font-bold text-emerald-700 mt-0.5">
              {status.summary.ttm_available_companies}
            </div>
            <div className="text-[10px] font-mono text-gray-500">4-Quarter Series</div>
          </div>
          <div className="bg-white border border-gray-200 p-3 shadow-sm">
            <div className="text-[10px] font-bold uppercase text-gray-400">Units Confirmed</div>
            <div className="text-xl font-mono font-bold text-gray-800 mt-0.5">
              {status.summary.units_confirmed_reports}
            </div>
            <div className="text-[10px] font-mono text-gray-500">Checked Reports</div>
          </div>
          <div className="bg-white border border-gray-200 p-3 shadow-sm">
            <div className="text-[10px] font-bold uppercase text-gray-400">Rating Eligible</div>
            <div className="text-xl font-mono font-bold text-emerald-700 mt-0.5">
              {status.summary.rating_eligible_companies}
            </div>
            <div className="text-[10px] font-mono text-gray-500">
              {status.summary.technical_only_companies} Technical Only
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 shadow-sm p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => runAction('start', 'startTop10', { limitCompanies: 10 })}
              disabled={busyAction !== null || status?.worker.state === 'running'}
              className="px-3 py-2 bg-[#1A73E8] text-white text-[10px] font-bold uppercase tracking-wider hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
            >
              <Play size={12} /> Start Top 10 (S&amp;P SL20)
            </button>
            <button
              onClick={() => runAction('start', 'startFull')}
              disabled={busyAction !== null || status?.worker.state === 'running'}
              className="px-3 py-2 bg-gray-800 text-white text-[10px] font-bold uppercase tracking-wider hover:bg-gray-900 disabled:opacity-50 flex items-center gap-1.5"
            >
              <Play size={12} /> Start Full Universe
            </button>
            <button
              onClick={() => runAction('pause', 'pause')}
              disabled={status?.worker.state !== 'running'}
              className="px-3 py-2 border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-bold uppercase tracking-wider hover:bg-amber-100 disabled:opacity-40 flex items-center gap-1.5"
            >
              <Pause size={12} /> Pause
            </button>
            <button
              onClick={() => runAction('resume', 'resume')}
              disabled={status?.worker.state === 'running' || qCounts.pending === 0}
              className="px-3 py-2 border border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px] font-bold uppercase tracking-wider hover:bg-emerald-100 disabled:opacity-40 flex items-center gap-1.5"
            >
              <Play size={12} /> Resume ({qCounts.pending})
            </button>
            <button
              onClick={() => runAction('retry-failed', 'retry')}
              disabled={status?.worker.state === 'running' || qCounts.failed === 0}
              className="px-3 py-2 border border-red-300 bg-red-50 text-red-700 text-[10px] font-bold uppercase tracking-wider hover:bg-red-100 disabled:opacity-40 flex items-center gap-1.5"
            >
              <RotateCcw size={12} /> Retry Failed ({qCounts.failed})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <label className="flex items-center gap-1.5 text-gray-600">
              <span>Delay (ms)</span>
              <input
                type="number"
                min={0}
                max={60000}
                value={delayMs}
                onChange={(e) => setDelayMs(Number(e.target.value))}
                className="w-20 border border-gray-300 px-2 py-1 text-right bg-white"
              />
            </label>
            <label className="flex items-center gap-1.5 text-gray-600">
              <span>Daily Cap</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={dailyCap}
                onChange={(e) => setDailyCap(Number(e.target.value))}
                className="w-20 border border-gray-300 px-2 py-1 text-right bg-white"
              />
            </label>
            <button
              onClick={handleSaveLimits}
              disabled={busyAction === 'settings'}
              className="px-2.5 py-1 border border-gray-300 bg-gray-50 hover:bg-gray-100 text-[10px] font-bold uppercase"
            >
              Apply
            </button>
          </div>
        </div>

        {status && (
          <div className="space-y-2 border-t border-gray-100 pt-3">
            <div className="flex flex-wrap items-center justify-between text-[11px] font-mono gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase border ${
                    status.worker.state === 'running'
                      ? 'bg-blue-50 text-[#1A73E8] border-blue-200'
                      : status.worker.state === 'paused'
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-gray-100 text-gray-700 border-gray-300'
                  }`}
                >
                  Worker: {status.worker.state}
                </span>
                {status.worker.current_symbol && (
                  <span className="text-gray-700 font-bold">
                    Processing {status.worker.current_symbol} ({status.worker.current_report_type})
                  </span>
                )}
                {status.worker.paused_reason && (
                  <span className="text-amber-800">{status.worker.paused_reason}</span>
                )}
              </div>
              <div className="text-gray-600">
                Today&apos;s Gemini Requests:{' '}
                <strong
                  className={
                    status.daily_usage.requests_count >= status.daily_usage.daily_cap
                      ? 'text-red-600'
                      : 'text-gray-900'
                  }
                >
                  {status.daily_usage.requests_count} / {status.daily_usage.daily_cap}
                </strong>
              </div>
            </div>

            <div className="w-full h-2.5 bg-gray-100 border border-gray-200 overflow-hidden">
              <div
                className="h-full bg-[#1A73E8] transition-all duration-300"
                style={{ width: `${pctDone}%` }}
              />
            </div>

            <div className="flex flex-wrap gap-4 text-[10px] font-mono uppercase text-gray-500">
              <span>Total Jobs: {qCounts.total}</span>
              <span>Pending: {qCounts.pending}</span>
              <span>Running: {qCounts.running}</span>
              <span className="text-emerald-700 font-bold">Done: {qCounts.done}</span>
              <span className="text-red-600 font-bold">Failed: {qCounts.failed}</span>
              <span>Progress: {pctDone}%</span>
            </div>
          </div>
        )}

        {error && (
          <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-[11px] font-mono flex items-center gap-2">
            <AlertCircle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-mono flex items-center gap-2">
            <CheckCircle size={14} className="shrink-0" />
            <span>{message}</span>
          </div>
        )}
      </div>

      {status && status.failed_jobs.length > 0 && (
        <div className="bg-white border border-red-200 shadow-sm overflow-hidden">
          <div className="p-3 bg-red-50 border-b border-red-200 flex justify-between items-center">
            <h3 className="text-xs font-bold uppercase text-red-800">
              Failed Ingestion Jobs ({status.failed_jobs.length})
            </h3>
          </div>
          <div className="overflow-x-auto max-h-60">
            <table className="w-full text-left">
              <thead className="bg-gray-50 text-[10px] uppercase font-bold text-gray-500 border-b border-gray-200">
                <tr>
                  <th className="px-3 py-2">Symbol</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Filing</th>
                  <th className="px-3 py-2 text-right">Attempts</th>
                  <th className="px-3 py-2">Error</th>
                </tr>
              </thead>
              <tbody className="text-[11px] font-mono divide-y divide-gray-100">
                {status.failed_jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-red-50/40">
                    <td className="px-3 py-2 font-bold text-[#1A73E8]">{job.symbol}</td>
                    <td className="px-3 py-2">{job.report_type}</td>
                    <td className="px-3 py-2 max-w-xs truncate text-gray-700">
                      {job.file_text || job.report_path}
                    </td>
                    <td className="px-3 py-2 text-right">{job.attempts}</td>
                    <td className="px-3 py-2 text-red-700">{job.error}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 shadow-sm overflow-hidden">
        <div className="p-3 border-b border-gray-200 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 border border-gray-300 bg-white px-2.5 py-1.5 rounded w-full sm:w-72">
            <Search size={14} className="text-gray-400" />
            <input
              type="text"
              placeholder="Filter symbol, company, sector..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="text-xs font-mono outline-none w-full"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'spsl20', label: 'S&P SL20' },
                { id: 'eligible', label: 'Rating Eligible' },
                { id: 'technical', label: 'Ineligible / Tech' },
                { id: 'review', label: 'Needs Review' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                onClick={() => setFilterMode(f.id)}
                className={`px-2.5 py-1 text-[10px] font-bold uppercase border ${
                  filterMode === f.id
                    ? 'bg-[#1A73E8] text-white border-[#1A73E8]'
                    : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-white text-gray-500 text-[10px] uppercase font-bold border-b border-gray-200">
              <tr>
                <th className="px-3 py-2">Symbol</th>
                <th className="px-3 py-2">Company</th>
                <th className="px-3 py-2">Sector</th>
                <th className="px-3 py-2 text-center">Annual Saved</th>
                <th className="px-3 py-2 text-center">Quarterly Saved</th>
                <th className="px-3 py-2 text-center">TTM Available</th>
                <th className="px-3 py-2 text-center">Units Confirmed</th>
                <th className="px-3 py-2 text-center">Rating Eligible</th>
                <th className="px-3 py-2">Signal</th>
                <th className="px-3 py-2 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="text-xs font-mono divide-y divide-gray-100">
              {coverageRows.slice(0, 200).map((row) => (
                <tr key={row.symbol} className="hover:bg-blue-50/50">
                  <td className="px-3 py-2 font-bold text-[#1A73E8] whitespace-nowrap">
                    {row.symbol}
                    {row.is_sp_sl20 && (
                      <span className="ml-1.5 px-1 py-0.5 text-[9px] bg-blue-100 text-[#1A73E8] border border-blue-200 uppercase">
                        SL20
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-gray-800 max-w-[200px] truncate">{row.name}</td>
                  <td className="px-3 py-2 text-[11px] text-gray-500 max-w-[140px] truncate">
                    {row.sector}
                  </td>
                  <td className="px-3 py-2 text-center font-bold">
                    {row.annual_reports_saved}
                  </td>
                  <td className="px-3 py-2 text-center font-bold">
                    {row.quarterly_reports_saved}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-bold uppercase border ${
                        row.ttm_available
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-gray-100 text-gray-500 border-gray-200'
                      }`}
                    >
                      {row.ttm_available ? 'Yes' : 'No'}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-center">
                    {row.units_confirmed_count > 0 ? (
                      <span className="text-emerald-700 font-bold">
                        {row.units_confirmed_count}
                      </span>
                    ) : (
                      <span className="text-gray-400">0</span>
                    )}
                    {row.needs_review_count > 0 && (
                      <span className="ml-1 text-[9px] text-red-600">
                        ({row.needs_review_count} rev)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-bold uppercase border ${
                        row.rating_eligible
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {row.rating_eligible ? 'Eligible' : 'No'}
                    </span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {row.rating_eligible ? (
                      <span className="font-bold text-gray-800">{row.rating}</span>
                    ) : row.technical_only ? (
                      <span className="text-[10px] text-slate-600">
                        Tech: {row.momentum_label || 'Neutral'}
                      </span>
                    ) : (
                      <span className="text-[10px] text-gray-400">Insufficient data</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      onClick={() => onOpenExplorer(row.symbol)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-gray-300 bg-white text-gray-700 hover:bg-blue-50 hover:text-[#1A73E8]"
                    >
                      Reports <ExternalLink size={10} />
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && coverageRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-gray-400 text-[11px] uppercase">
                    No matching companies in coverage table
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
