import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import type {
  AnnouncementItem,
  CalibrationRecord,
  PillarScore,
  ScoreExplanation,
  ScoreRecord,
} from '../types.js';
import DisclaimerBanner, { ratingBadgeClass } from './DisclaimerBanner.js';

interface SignalViewProps {
  symbol: string;
  onOpenMethodology: () => void;
}

export default function SignalView({ symbol, onOpenMethodology }: SignalViewProps) {
  const [score, setScore] = useState<ScoreRecord | null>(null);
  const [calibration, setCalibration] = useState<CalibrationRecord | null>(null);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [explanation, setExplanation] = useState<ScoreExplanation | null>(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [explaining, setExplaining] = useState(false);
  const [recomputing, setRecomputing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSignal = async () => {
    setLoading(true);
    setError(null);
    setExplanation(null);
    try {
      const res = await fetch(`/api/signals/${encodeURIComponent(symbol)}`);
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Failed to load signal (${res.status})`);
      }
      setScore(data.score ?? null);
      setCalibration(data.calibration ?? null);
      setAnnouncements(Array.isArray(data.announcements) ? data.announcements : []);
      setStale(Boolean(data.stale));
    } catch (err: any) {
      setError(err.message || 'Failed to load signal');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSignal();
  }, [symbol]);

  const handleRecompute = async () => {
    setRecomputing(true);
    setError(null);
    try {
      const res = await fetch(`/api/signals/${encodeURIComponent(symbol)}/recompute`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to recompute signal');
      }
      setScore(data.score);
      setExplanation(null);
    } catch (err: any) {
      setError(err.message || 'Failed to recompute');
    } finally {
      setRecomputing(false);
    }
  };

  const handleExplain = async () => {
    setExplaining(true);
    setError(null);
    try {
      const res = await fetch(`/api/signals/${encodeURIComponent(symbol)}/explain`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to generate explanation');
      }
      setExplanation(data.explanation);
    } catch (err: any) {
      setError(err.message || 'Failed to explain signal');
    } finally {
      setExplaining(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-gray-200 p-12 text-center font-mono text-xs text-gray-500">
        <Loader2 className="animate-spin mx-auto mb-2 text-[#1A73E8]" size={24} />
        COMPUTING QUANTITATIVE SIGNAL...
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 p-4 font-mono text-xs text-red-700 flex items-center gap-3">
        <AlertCircle size={16} className="shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (!score) {
    return (
      <div className="bg-white border border-gray-200 p-8 text-center font-mono text-xs text-gray-500">
        No quantitative score available yet.
      </div>
    );
  }

  const pillarList = Object.values(score.pillars) as PillarScore[];
  const radarData = pillarList.map((p) => ({
    pillar: p.label,
    score: p.score ?? 0,
    fullMark: 100,
  }));

  const compositePct = score.composite ?? 0;
  const completeness = score.drivers.completeness;
  const basisLabel = score.drivers.calibration_basis ?? calibration?.active_basis ?? 'fixed';
  const benchmarkBasis = score.drivers.benchmark_basis ?? 'absolute';
  const cutoffs = calibration?.cutoffs ?? { strong_buy: 75, buy: 60, hold: 40, sell: 25 };

  return (
    <div className="space-y-4">
      <DisclaimerBanner />

      {stale && (
        <div className="bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-mono text-amber-800 flex items-center gap-2">
          <AlertCircle size={14} />
          <span>Data may be stale — showing last stored SQLite price and filing records.</span>
        </div>
      )}

      {score.rating === 'Insufficient data' && (
        <div className="bg-gray-50 border border-gray-300 px-4 py-3 text-[11px] font-mono text-gray-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertCircle size={14} className="shrink-0 mt-0.5 text-gray-500" />
            <span>
              <strong>{score.drivers.technical_only ? 'Technical only (No BUY/HOLD/SELL rating):' : 'Insufficient data:'}</strong>{' '}
              {score.drivers.ineligibility_reason ||
                'At least one fundamental pillar (Valuation or Quality) AND at least 2 scored pillars are required.'}
            </span>
          </div>
          {score.drivers.technical_only && score.drivers.momentum_label && (
            <span className="px-2 py-0.5 text-[10px] font-bold uppercase bg-blue-50 text-[#1A73E8] border border-blue-200">
              Momentum: {score.drivers.momentum_label}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-gray-200 shadow-sm p-5 flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <div>
              <div className="text-[10px] font-bold uppercase text-gray-400">Model Rating</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-block px-3 py-1.5 text-sm font-bold uppercase tracking-wider border ${ratingBadgeClass(
                    score.rating
                  )}`}
                >
                  {score.rating}
                </span>
                {score.drivers.technical_only && (
                  <span className="px-2 py-1 text-[10px] font-bold uppercase bg-blue-50 text-[#1A73E8] border border-blue-200">
                    Technical only • {score.drivers.momentum_label ?? 'Neutral'}
                  </span>
                )}
              </div>
              {score.drivers.pre_override_rating &&
                score.drivers.pre_override_rating !== score.rating && (
                  <div className="mt-1.5 text-[10px] font-mono text-red-700 font-bold">
                    Pre-override: {score.drivers.pre_override_rating}
                  </div>
                )}
            </div>
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase text-gray-400">Confidence</div>
              <span
                className={`inline-block mt-1 px-2 py-0.5 text-[10px] font-bold uppercase border ${
                  score.confidence === 'High'
                    ? 'bg-green-50 text-green-700 border-green-200'
                    : score.confidence === 'Medium'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-gray-100 text-gray-600 border-gray-300'
                }`}
              >
                {score.confidence}
              </span>
              {completeness && (
                <div className="mt-1.5 text-[10px] font-mono text-gray-500">
                  {completeness.non_null_pillars} of {completeness.total_pillars} pillars,{' '}
                  {completeness.usable_metrics} of {completeness.total_metrics} metrics
                </div>
              )}
            </div>
          </div>

          <div className="my-5">
            <div className="flex justify-between items-end mb-1">
              <span className="text-[10px] font-bold uppercase text-gray-400">Composite Score</span>
              <span className="text-3xl font-mono font-bold text-[#202124]">
                {score.composite !== null ? score.composite.toFixed(1) : 'N/A'}
                <span className="text-xs text-gray-400 font-normal"> / 100</span>
              </span>
            </div>
            <div className="h-3 w-full bg-gray-100 border border-gray-200 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  compositePct >= cutoffs.strong_buy
                    ? 'bg-emerald-600'
                    : compositePct >= cutoffs.buy
                      ? 'bg-green-500'
                      : compositePct >= cutoffs.hold
                        ? 'bg-amber-500'
                        : 'bg-red-500'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, compositePct))}%` }}
              />
            </div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400 mt-1">
              <span>&lt;{cutoffs.sell} S.SELL</span>
              <span>{cutoffs.hold} HOLD</span>
              <span>{cutoffs.buy} BUY</span>
              <span>{cutoffs.strong_buy}+ S.BUY</span>
            </div>
          </div>

          <div className="border-t border-gray-100 pt-3 space-y-1 text-[10px] font-mono text-gray-500">
            <div className="flex justify-between">
              <span>LIQUIDITY PENALTY:</span>
              <span className={`font-bold uppercase ${(score.drivers.liquidity_penalty ?? 0) > 0 ? 'text-amber-700' : 'text-gray-700'}`}>
                {(score.drivers.liquidity_penalty ?? 0) > 0
                  ? `-${score.drivers.liquidity_penalty?.toFixed(1)} pts`
                  : '0 pts'}
              </span>
            </div>
            <div className="flex justify-between">
              <span>CALIBRATION:</span>
              <span className="font-bold text-gray-700 uppercase">
                {basisLabel} ({cutoffs.sell}/{cutoffs.hold}/{cutoffs.buy}/{cutoffs.strong_buy})
              </span>
            </div>
            <div className="flex justify-between">
              <span>BENCHMARK BASIS:</span>
              <span className="font-bold text-gray-700 uppercase">
                {benchmarkBasis === 'sector'
                  ? 'Sector Median'
                  : benchmarkBasis === 'market'
                    ? 'Market Median'
                    : 'Absolute Bands'}
              </span>
            </div>
            <div className="flex justify-between">
              <span>DATA AS OF:</span>
              <span className="font-bold text-gray-700">{score.drivers.data_as_of || 'N/A'}</span>
            </div>
            <div className="flex justify-between">
              <span>REPORT USED:</span>
              <span className="font-bold text-gray-700">{score.report_period_used || 'None'}</span>
            </div>
            <div className="flex justify-between">
              <span>COMPUTED:</span>
              <span>{new Date(score.computed_at).toLocaleString()}</span>
            </div>
          </div>

          <div className="flex gap-2 mt-4">
            <button
              onClick={handleRecompute}
              disabled={recomputing}
              className="flex-1 flex items-center justify-center gap-1.5 bg-white border border-gray-300 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-700 hover:bg-gray-50"
            >
              <RefreshCw size={12} className={recomputing ? 'animate-spin' : ''} />
              Recompute
            </button>
            <button
              onClick={onOpenMethodology}
              className="flex items-center justify-center gap-1.5 bg-[#E8F0FE] text-[#1A73E8] border border-blue-200 px-3 py-2 text-[10px] font-bold uppercase tracking-wider hover:bg-blue-100"
            >
              <BookOpen size={12} />
              Methodology
            </button>
          </div>
        </div>

        <div className="bg-white border border-gray-200 shadow-sm flex flex-col">
          <div className="p-3 border-b border-gray-200 bg-gray-50">
            <h3 className="text-xs font-bold text-gray-700 uppercase">5-Pillar Radar</h3>
          </div>
          <div className="flex-1 min-h-[260px] p-2">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke="#e5e7eb" />
                <PolarAngleAxis
                  dataKey="pillar"
                  tick={{ fontSize: 10, fill: '#4b5563', fontFamily: 'monospace' }}
                />
                <PolarRadiusAxis
                  angle={30}
                  domain={[0, 100]}
                  tick={{ fontSize: 9, fill: '#9ca3af' }}
                />
                <Radar
                  name={score.symbol}
                  dataKey="score"
                  stroke="#1A73E8"
                  fill="#1A73E8"
                  fillOpacity={0.25}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '0',
                    border: '1px solid #d1d5db',
                    fontSize: '11px',
                    fontFamily: 'monospace',
                  }}
                />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-gray-200 shadow-sm flex flex-col">
          <div className="p-3 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
            <h3 className="text-xs font-bold text-gray-700 uppercase">Pillar Breakdown</h3>
            <span className="text-[10px] font-mono text-gray-400">Coverage &amp; Eff. Weight</span>
          </div>
          <div className="p-4 space-y-3 flex-1">
            {pillarList.map((p) => {
              const usable = p.usable_count ?? 0;
              const total = p.total_count ?? 0;
              const cov = p.coverage ?? 0;
              const isLowCoverage = p.score !== null && cov < 0.5;
              const isRiskModifier = p.key === 'liquidity' || p.role === 'risk_modifier';
              return (
                <div key={p.key} className="space-y-1">
                  <div className="flex justify-between items-center text-[11px] font-mono gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-gray-700 uppercase">{p.label}</span>
                      {total > 0 && (
                        <span className="text-[9px] text-gray-400">
                          ({usable} of {total} metrics)
                        </span>
                      )}
                      {isRiskModifier && (
                        <span className="text-[9px] uppercase px-1 bg-slate-100 text-slate-600 border border-slate-200">
                          Risk Modifier
                        </span>
                      )}
                      {isLowCoverage && (
                        <span className="text-[9px] font-bold uppercase px-1 bg-amber-50 text-amber-800 border border-amber-300">
                          Low coverage
                        </span>
                      )}
                      {p.score === null && total > 0 && (
                        <span className="text-[9px] uppercase px-1 bg-gray-100 text-gray-500 border border-gray-200">
                          {p.anchor_present === false ? 'Anchor Missing' : 'Skipped'}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0">
                      <strong className="text-[#1A73E8]">
                        {p.score !== null ? p.score.toFixed(1) : 'N/A'}
                      </strong>{' '}
                      <span className="text-gray-400">
                        {isRiskModifier
                          ? `(-${(score.drivers.liquidity_penalty ?? 0).toFixed(1)} pt)`
                          : `(${p.effective_weight}%)`}
                      </span>
                    </span>
                  </div>
                  <div className="h-2 bg-gray-100 border border-gray-200 overflow-hidden">
                    <div
                      className={`h-full ${isRiskModifier ? 'bg-slate-500' : isLowCoverage ? 'bg-amber-500' : 'bg-[#1A73E8]'}`}
                      style={{ width: `${p.score ?? 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {(score.flags.length > 0 || score.drivers.overrides.length > 0) && (
        <div className="bg-white border border-gray-200 shadow-sm p-4">
          <h3 className="text-xs font-bold text-gray-700 uppercase mb-2 flex items-center gap-2">
            <ShieldAlert size={14} className="text-amber-600" />
            Event Flags, Data Quality &amp; Rating Overrides
          </h3>
          <div className="flex flex-wrap gap-2">
            {score.flags.map((f) => (
              <span
                key={f}
                className={`px-2 py-1 text-[10px] font-bold uppercase border ${
                  f.includes('Illiquid') ||
                  f.includes('Distress') ||
                  f.includes('Negative') ||
                  f.includes('Going Concern') ||
                  f.includes('Profit Warning') ||
                  f.includes('Unconfirmed') ||
                  f.includes('Stale')
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}
              >
                {f}
              </span>
            ))}
          </div>
          {score.drivers.overrides.length > 0 && (
            <ul className="mt-2 space-y-1 text-[11px] font-mono text-red-700">
              {score.drivers.overrides.map((o, i) => (
                <li key={i}>• {o}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-gray-200 shadow-sm">
          <div className="p-3 border-b border-gray-200 bg-gray-50 flex items-center gap-2">
            <ArrowUpRight size={14} className="text-green-600" />
            <h3 className="text-xs font-bold text-gray-700 uppercase">Top Positive Drivers</h3>
          </div>
          <div className="p-4 space-y-2">
            {score.drivers.positive.length > 0 ? (
              score.drivers.positive.map((d, i) => (
                <div key={i} className="border-b border-gray-100 pb-2 last:border-0">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="font-bold text-gray-800">{d.label}</span>
                    <span className="text-green-600 font-bold">+{d.impact.toFixed(1)}</span>
                  </div>
                  <p className="text-[11px] text-gray-500 font-mono mt-0.5">{d.detail}</p>
                </div>
              ))
            ) : (
              <p className="text-[11px] text-gray-400 font-mono">No strong positive drivers identified.</p>
            )}
          </div>
        </div>

        <div className="bg-white border border-gray-200 shadow-sm">
          <div className="p-3 border-b border-gray-200 bg-gray-50 flex items-center gap-2">
            <ArrowDownRight size={14} className="text-red-600" />
            <h3 className="text-xs font-bold text-gray-700 uppercase">Top Negative Drivers</h3>
          </div>
          <div className="p-4 space-y-2">
            {score.drivers.negative.length > 0 ? (
              score.drivers.negative.map((d, i) => (
                <div key={i} className="border-b border-gray-100 pb-2 last:border-0">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="font-bold text-gray-800">{d.label}</span>
                    <span className="text-red-600 font-bold">{d.impact.toFixed(1)}</span>
                  </div>
                  <p className="text-[11px] text-gray-500 font-mono mt-0.5">{d.detail}</p>
                </div>
              ))
            ) : (
              <p className="text-[11px] text-gray-400 font-mono">No major negative drivers identified.</p>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 shadow-sm">
        <div className="p-3 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
          <h3 className="text-xs font-bold text-gray-700 uppercase flex items-center gap-2">
            <Sparkles size={14} className="text-[#1A73E8]" />
            AI Plain-Language Summary (Read-Only Narrative)
          </h3>
          <button
            onClick={handleExplain}
            disabled={explaining}
            className="bg-[#1A73E8] text-white px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {explaining ? 'Generating...' : explanation ? 'Refresh Summary' : 'Explain Computed Signal'}
          </button>
        </div>
        <div className="p-4">
          {explanation ? (
            <div className="space-y-3 text-xs">
              <p className="text-gray-800 leading-relaxed font-medium">{explanation.summary}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-gray-100">
                <div>
                  <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-1">Pillar Notes</h4>
                  <ul className="space-y-1 text-[11px] text-gray-600 font-mono">
                    {explanation.pillar_notes.map((n, i) => (
                      <li key={i}>• {n}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-1">Key Risks</h4>
                  <ul className="space-y-1 text-[11px] text-red-700 font-mono">
                    {explanation.risks.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-[11px] font-mono text-gray-400">
              Click &quot;Explain Computed Signal&quot; to summarize the deterministic scores above without altering any number or rating.
            </p>
          )}
        </div>
      </div>

      {announcements.length > 0 && (
        <div className="bg-white border border-gray-200 shadow-sm">
          <div className="p-3 border-b border-gray-200 bg-gray-50">
            <h3 className="text-xs font-bold text-gray-700 uppercase">Classified Announcements</h3>
          </div>
          <div className="divide-y divide-gray-100 max-h-[240px] overflow-auto">
            {announcements.map((a) => (
              <div key={a.id} className="px-4 py-2 flex justify-between items-center gap-4 text-xs">
                <div>
                  <p className="font-medium text-gray-800">{a.title}</p>
                  <p className="text-[10px] font-mono text-gray-400">{a.published_at}</p>
                </div>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold uppercase bg-gray-100 border border-gray-200 text-gray-700 shrink-0">
                  {a.category}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
