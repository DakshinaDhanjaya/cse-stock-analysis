import React, { useEffect, useState } from 'react';
import { CheckCircle, RefreshCw, Save } from 'lucide-react';
import type { AppSettings, CalibrationRecord, Rating } from '../types.js';
import DisclaimerBanner from './DisclaimerBanner.js';

interface RecomputeProgress {
  running: boolean;
  processed: number;
  total: number;
  failed: number;
  updated_at: string | null;
}

export default function MethodologyPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [calibration, setCalibration] = useState<CalibrationRecord | null>(null);
  const [needsUnitCount, setNeedsUnitCount] = useState<number>(0);
  const [recomputeProgress, setRecomputeProgress] = useState<RecomputeProgress | null>(null);
  const [recomputingAll, setRecomputingAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMeta = async () => {
    try {
      const res = await fetch('/api/signals/debug');
      if (!res.ok) return;
      const d = await res.json();
      setCalibration({
        active_basis: d.active_basis,
        cutoffs: d.cutoffs,
        distribution: d.distribution,
        computed_at: d.computed_at ?? null,
      });
      setNeedsUnitCount(d.needs_unit_confirmation_count ?? 0);
      if (d.recompute_status) setRecomputeProgress(d.recompute_status);
    } catch {
      return;
    }
  };

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d) => setSettings(d))
      .catch((e) => setError(e.message));
    loadMeta();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to save settings');
      setSettings(data);
      setSavedMsg('Settings saved and all company scores recomputed.');
      await loadMeta();
    } catch (err: any) {
      setError(err.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleRecomputeAll = async () => {
    setRecomputingAll(true);
    setError(null);
    setSavedMsg(null);
    const poll = setInterval(async () => {
      try {
        const res = await fetch('/api/screener/recompute-status');
        if (res.ok) {
          setRecomputeProgress(await res.json());
        }
      } catch {
        return;
      }
    }, 600);

    try {
      const res = await fetch('/api/screener/recompute-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to recompute universe');
      if (data.status) setRecomputeProgress(data.status);
      setSavedMsg(`Recomputed ${data.count} companies (${data.failed} errors).`);
      await loadMeta();
    } catch (err: any) {
      setError(err.message || 'Failed to recompute');
    } finally {
      clearInterval(poll);
      setRecomputingAll(false);
    }
  };

  const ratingOrder: Rating[] = [
    'Strong Buy',
    'Buy',
    'Hold',
    'Sell',
    'Strong Sell',
    'Insufficient data',
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-gray-800 uppercase">
            Methodology &amp; Model Settings
          </h2>
          <p className="text-[11px] text-gray-500 font-mono uppercase">
            Transparent pillar formulas, coverage shrinkage, hybrid calibration, and editable parameters
          </p>
        </div>
        <div className="flex items-center gap-3">
          {needsUnitCount > 0 && (
            <span className="px-2.5 py-1 bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-mono font-bold uppercase">
              {needsUnitCount} Reports Need Unit Confirmation
            </span>
          )}
          <button
            type="button"
            onClick={handleRecomputeAll}
            disabled={recomputingAll}
            className="flex items-center gap-1.5 bg-gray-800 text-white px-3 py-2 text-[11px] font-bold uppercase tracking-wider rounded hover:bg-gray-900 disabled:opacity-50"
          >
            <RefreshCw size={12} className={recomputingAll ? 'animate-spin' : ''} />
            {recomputingAll
              ? `Recomputing ${recomputeProgress?.processed ?? 0}/${recomputeProgress?.total ?? '...'}`
              : 'Recompute All'}
          </button>
        </div>
      </div>

      <DisclaimerBanner />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white border border-gray-200 shadow-sm p-4 space-y-3 text-xs">
            <h3 className="text-xs font-bold uppercase text-gray-700 border-b border-gray-200 pb-2">
              Pillar Roles, Liquidity Risk Modifier &amp; Rating Eligibility
            </h3>
            <div className="space-y-2 font-mono text-[11px] text-gray-700">
              <div>
                <strong>1. Valuation [Fundamental] (Default Weight 30):</strong> P/E &amp; P/B vs sector median (or
                market median when sector N &lt; 5, or fixed bands), P/E vs own history, Graham
                Number margin of safety, earnings yield spread vs 364-day T-bill, dividend yield.
              </div>
              <div>
                <strong>2. Quality [Fundamental] (Default Weight 30):</strong> ROE, net margin, CFO accrual quality,
                Debt/Equity, interest coverage, consecutive annual Piotroski F-Score (&gt;=6
                criteria), and non-manufacturer Altman Z&apos;&apos;. Financial sectors use ROA,
                Equity/Assets, and Cost-to-Income.
              </div>
              <div>
                <strong>3. Growth [Fundamental] (Default Weight 15):</strong> Consecutive annual Revenue &amp; EPS YoY
                growth, 3-year CAGR, and quarterly YoY profit trend.
              </div>
              <div>
                <strong>4. Momentum &amp; Technical [Market] (Default Weight 15):</strong> Price vs SMA50 &amp;
                SMA200, RSI(14), MACD histogram, 52W range, 20D/60D volume trend, 60D relative
                strength vs ASPI.
              </div>
              <div>
                <strong>5. Liquidity &amp; Risk [Risk Modifier Only]:</strong> 90D average daily turnover,
                active session %, annualized volatility, and 1Y max drawdown. Never adds positive
                score; weak liquidity applies a penalty of up to 15 points and illiquid stocks cap
                at Buy.
              </div>
              <div>
                <strong>Rating Eligibility Gate:</strong> Issuing Strong Buy / Buy / Hold / Sell / Strong Sell requires at least one of Valuation or Quality non-null AND at least 2 scored composite pillars. Technical-only stocks show no rating with a separate Momentum label (Positive / Neutral / Negative) and are excluded from percentile calibration.
              </div>
              <div>
                <strong>Anchor &amp; Shrinkage Gate:</strong> Each pillar requires a minimum metric
                count (editable, default 2) AND a core anchor metric. Low-coverage pillars shrink
                toward neutral 50 via coverageWeight = min(1, coverage / fullCoverageThreshold).
              </div>
            </div>
          </div>

          <div className="bg-white border border-gray-200 shadow-sm p-4 space-y-3 text-xs">
            <h3 className="text-xs font-bold uppercase text-gray-700 border-b border-gray-200 pb-2">
              Hybrid Rating Calibration &amp; Hard Overrides
            </h3>
            {calibration && (
              <div className="bg-gray-50 border border-gray-200 p-3 font-mono text-[11px] space-y-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    ACTIVE BASIS:{' '}
                    <strong className="uppercase text-[#1A73E8]">{calibration.active_basis}</strong>
                  </span>
                  <span>
                    CUTOFFS: Strong Buy &gt;= {calibration.cutoffs.strong_buy} | Buy &gt;={' '}
                    {calibration.cutoffs.buy} | Hold &gt;= {calibration.cutoffs.hold} | Sell &gt;={' '}
                    {calibration.cutoffs.sell}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1 border-t border-gray-200">
                  {ratingOrder.map((r) => (
                    <div key={r} className="bg-white border border-gray-200 p-1.5 text-center">
                      <div className="text-[9px] text-gray-400 uppercase">{r}</div>
                      <div className="font-bold text-gray-800">
                        {calibration.distribution?.[r] ?? 0}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-2 font-mono text-[11px] text-gray-700">
              <div>
                <strong>Calibration Rule:</strong> Fixed bands (75/60/40/25) are used by default. If
                any single rating holds &gt;60% of rated stocks or Buy+Sell holds &lt;10%, calibration
                switches to percentile cutoffs (&gt;90th / 70-90 / 30-70 / 10-30 / &lt;10th) with
                absolute guardrails (Strong Buy &gt;=60, Buy &gt;=50, Strong Sell &lt;=45, Sell &lt;=55).
              </div>
              <div>
                <strong>Hard Overrides (Applied Last):</strong> Negative equity, Altman Z&apos;&apos;
                &lt; 1.1, Piotroski &lt;= 2, or going-concern/audit flag caps at Hold. Illiquid
                stocks cap at Buy.
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white border border-gray-200 shadow-sm">
          <div className="p-3 border-b border-gray-200 bg-gray-50">
            <h3 className="text-xs font-bold uppercase text-gray-700">Editable Parameters</h3>
          </div>
          {settings ? (
            <form onSubmit={handleSave} className="p-4 space-y-3 text-xs font-mono">
              <div>
                <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                  364-Day T-Bill Risk-Free Rate (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={Number((settings.risk_free_rate * 100).toFixed(2))}
                  onChange={(e) =>
                    setSettings({ ...settings, risk_free_rate: Number(e.target.value) / 100 })
                  }
                  className="w-full border border-gray-300 rounded px-2 py-1.5"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                  Market Risk Premium (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={Number((settings.market_risk_premium * 100).toFixed(2))}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      market_risk_premium: Number(e.target.value) / 100,
                    })
                  }
                  className="w-full border border-gray-300 rounded px-2 py-1.5"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                  Default Tx Cost (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={Number((settings.transaction_cost_pct * 100).toFixed(2))}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      transaction_cost_pct: Number(e.target.value) / 100,
                    })
                  }
                  className="w-full border border-gray-300 rounded px-2 py-1.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-gray-100">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                    Min Pillar Metrics
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={settings.min_pillar_metrics ?? 2}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        min_pillar_metrics: Math.max(1, Math.min(5, Number(e.target.value) || 2)),
                      })
                    }
                    className="w-full border border-gray-300 rounded px-2 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                    Full Coverage (%)
                  </label>
                  <input
                    type="number"
                    min={20}
                    max={100}
                    step={5}
                    value={Math.round((settings.shrinkage_full_coverage ?? 0.8) * 100)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        shrinkage_full_coverage: Number(e.target.value) / 100,
                      })
                    }
                    className="w-full border border-gray-300 rounded px-2 py-1.5"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-gray-100">
                <div className="text-[10px] font-bold uppercase text-gray-500 mb-2">
                  Composite Pillar Weights (Liquidity is Penalty-Only)
                </div>
                {(['valuation', 'quality', 'growth', 'momentum'] as const).map(
                  (key) => (
                    <div key={key} className="flex justify-between items-center mb-1.5">
                      <span className="uppercase text-[11px]">{key}</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={settings.pillar_weights[key]}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            pillar_weights: {
                              ...settings.pillar_weights,
                              [key]: Number(e.target.value),
                              liquidity: 0,
                            },
                          })
                        }
                        className="w-20 text-right border border-gray-300 rounded px-2 py-1"
                      />
                    </div>
                  )
                )}
              </div>

              {error && <div className="text-red-600 text-[11px]">{error}</div>}
              {savedMsg && (
                <div className="text-green-700 bg-green-50 border border-green-200 p-2 text-[11px] flex items-center gap-1.5">
                  <CheckCircle size={12} /> {savedMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full bg-[#1A73E8] text-white py-2 text-[11px] font-bold uppercase tracking-wider rounded hover:bg-blue-700 flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Save size={12} />
                {saving ? 'Saving & Recomputing...' : 'Save & Recompute All'}
              </button>
            </form>
          ) : (
            <div className="p-4 text-xs font-mono text-gray-400">Loading settings...</div>
          )}
        </div>
      </div>
    </div>
  );
}
