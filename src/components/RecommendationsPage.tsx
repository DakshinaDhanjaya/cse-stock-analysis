import { useEffect, useState } from 'react';
import { Download, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import type { ScreenerRow } from '../types.js';
import DisclaimerBanner, { ratingBadgeClass } from './DisclaimerBanner.js';

interface RecommendationsPageProps {
  onSelectSymbol: (symbol: string) => void;
}

export default function RecommendationsPage({ onSelectSymbol }: RecommendationsPageProps) {
  const [items, setItems] = useState<ScreenerRow[]>([]);
  const [sectors, setSectors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [rating, setRating] = useState('ALL');
  const [sector, setSector] = useState('ALL');
  const [minScore, setMinScore] = useState('');
  const [hideIlliquid, setHideIlliquid] = useState(false);
  const [hideLowConfidence, setHideLowConfidence] = useState(false);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('composite');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const fetchScreener = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (rating !== 'ALL') params.set('rating', rating);
      if (sector !== 'ALL') params.set('sector', sector);
      if (minScore.trim() !== '') params.set('minScore', minScore.trim());
      if (hideIlliquid) params.set('hideIlliquid', 'true');
      if (hideLowConfidence) params.set('hideLowConfidence', 'true');
      if (search.trim()) params.set('search', search.trim());
      params.set('sortBy', sortBy);
      params.set('sortDir', sortDir);

      const res = await fetch(`/api/screener?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to load screener');
      setItems(Array.isArray(data.items) ? data.items : []);
      setSectors(Array.isArray(data.sectors) ? data.sectors : []);
    } catch (err: any) {
      setError(err.message || 'Failed to load recommendations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchScreener();
  }, [rating, sector, minScore, hideIlliquid, hideLowConfidence, sortBy, sortDir]);

  const handleSyncAndRecompute = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch('/api/screener/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Sync failed');
      await fetchScreener();
    } catch (err: any) {
      setError(err.message || 'Failed to sync universe');
    } finally {
      setSyncing(false);
    }
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const exportCsv = () => {
    const headers = [
      'Symbol',
      'Name',
      'Sector',
      'Price',
      'Rating',
      'RatingEligible',
      'TechnicalOnly',
      'MomentumLabel',
      'IneligibilityReason',
      'Confidence',
      'Composite',
      'LiquidityPenalty',
      'Valuation',
      'Quality',
      'Growth',
      'Momentum',
      'Liquidity',
      'P/E',
      'P/B',
      'DividendYieldPct',
      'Illiquid',
    ];
    const rows = items.map((r) => [
      r.symbol,
      `"${(r.name || '').replace(/"/g, '""')}"`,
      `"${(r.sector || '').replace(/"/g, '""')}"`,
      r.price ?? '',
      r.rating,
      r.rating_eligible ? 'Yes' : 'No',
      r.technical_only ? 'Yes' : 'No',
      r.momentum_label ?? '',
      `"${(r.ineligibility_reason || '').replace(/"/g, '""')}"`,
      r.confidence,
      r.composite ?? '',
      r.liquidity_penalty ?? 0,
      r.pillars?.valuation?.score ?? '',
      r.pillars?.quality?.score ?? '',
      r.pillars?.growth?.score ?? '',
      r.pillars?.momentum?.score ?? '',
      r.pillars?.liquidity?.score ?? '',
      r.pe ?? '',
      r.pb ?? '',
      r.dividend_yield ?? '',
      r.illiquid ? 'Yes' : 'No',
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cse-recommendations-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const momentumBadgeClass = (label: string | null) => {
    if (label === 'Positive') return 'bg-green-50 text-green-700 border-green-200';
    if (label === 'Negative') return 'bg-red-50 text-red-700 border-red-200';
    return 'bg-gray-100 text-gray-700 border-gray-300';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-end gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-gray-800 uppercase">
            Recommendations Screener
          </h2>
          <p className="text-[11px] text-gray-500 font-mono uppercase">
            4-pillar BUY / HOLD / SELL model (Val, Qual, Grw, Mom) minus Liquidity penalty (0-15 pts) + fundamental eligibility gate
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={exportCsv}
            disabled={items.length === 0}
            className="flex items-center gap-1.5 bg-white border border-gray-300 px-3 py-1.5 text-[10px] rounded font-bold uppercase tracking-wider text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <Download size={12} />
            Export CSV
          </button>
          <button
            onClick={handleSyncAndRecompute}
            disabled={syncing}
            className="flex items-center gap-1.5 bg-[#1A73E8] text-white px-3 py-1.5 text-[10px] rounded font-bold uppercase tracking-wider hover:bg-blue-700 disabled:opacity-50"
          >
            <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
            {syncing ? 'Syncing Prices...' : 'Sync Prices & Recompute'}
          </button>
        </div>
      </div>

      <DisclaimerBanner />

      <div className="bg-white border border-gray-200 shadow-sm p-3 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
        <div className="md:col-span-2">
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">Search</label>
          <div className="flex items-center border border-gray-300 rounded px-2 py-1.5 bg-white">
            <Search size={14} className="text-gray-400 mr-2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') fetchScreener();
              }}
              placeholder="Symbol, name, sector..."
              className="w-full text-xs font-mono outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">Rating</label>
          <select
            value={rating}
            onChange={(e) => setRating(e.target.value)}
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
          >
            <option value="ALL">All Ratings</option>
            <option value="Strong Buy">Strong Buy</option>
            <option value="Buy">Buy</option>
            <option value="Hold">Hold</option>
            <option value="Sell">Sell</option>
            <option value="Strong Sell">Strong Sell</option>
            <option value="Technical only">Technical only (No Rating)</option>
            <option value="Insufficient data">Insufficient data</option>
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">Sector</label>
          <select
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
          >
            <option value="ALL">All Sectors</option>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
            Min Score
          </label>
          <input
            type="number"
            min={0}
            max={100}
            value={minScore}
            onChange={(e) => setMinScore(e.target.value)}
            placeholder="0"
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
          />
        </div>

        <div className="flex flex-col gap-1 text-[10px] font-bold uppercase text-gray-600">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={hideIlliquid}
              onChange={(e) => setHideIlliquid(e.target.checked)}
            />
            Hide Illiquid
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={hideLowConfidence}
              onChange={(e) => setHideLowConfidence(e.target.checked)}
            />
            Hide Low Confidence
          </label>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 p-3 text-xs font-mono text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-gray-50 text-gray-500 text-[10px] uppercase font-bold border-b border-gray-200">
            <tr>
              <th className="px-3 py-2 cursor-pointer" onClick={() => toggleSort('symbol')}>
                Symbol
              </th>
              <th className="px-3 py-2 cursor-pointer" onClick={() => toggleSort('sector')}>
                Sector
              </th>
              <th className="px-3 py-2 text-right cursor-pointer" onClick={() => toggleSort('price')}>
                Price
              </th>
              <th className="px-3 py-2 text-center">Rating</th>
              <th className="px-3 py-2 text-center">Technical</th>
              <th
                className="px-3 py-2 text-right cursor-pointer"
                onClick={() => toggleSort('composite')}
              >
                Score
              </th>
              <th className="px-3 py-2 text-right">Val</th>
              <th className="px-3 py-2 text-right">Qual</th>
              <th className="px-3 py-2 text-right">Grw</th>
              <th className="px-3 py-2 text-right">Mom</th>
              <th className="px-3 py-2 text-right">Liq Pen</th>
              <th className="px-3 py-2 text-right cursor-pointer" onClick={() => toggleSort('pe')}>
                P/E
              </th>
              <th className="px-3 py-2 text-right cursor-pointer" onClick={() => toggleSort('pb')}>
                P/B
              </th>
              <th
                className="px-3 py-2 text-right cursor-pointer"
                onClick={() => toggleSort('dividend_yield')}
              >
                Div %
              </th>
              <th className="px-3 py-2 text-center">Liquidity</th>
            </tr>
          </thead>
          <tbody className="text-xs font-mono divide-y divide-gray-100">
            {loading ? (
              <tr>
                <td colSpan={15} className="px-4 py-12 text-center text-gray-400">
                  LOADING SCREENER...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={15} className="px-4 py-12 text-center text-gray-400">
                  No matching companies. Sync Dashboard or ingest financial reports to populate scores.
                </td>
              </tr>
            ) : (
              items.map((r) => (
                <tr
                  key={r.symbol}
                  onClick={() => onSelectSymbol(r.symbol)}
                  className="hover:bg-blue-50 cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2">
                    <div className="font-bold text-[#1A73E8]">{r.symbol}</div>
                    <div className="text-[10px] text-gray-400 truncate max-w-[160px]">{r.name}</div>
                  </td>
                  <td className="px-3 py-2 text-[10px] uppercase text-gray-600">{r.sector}</td>
                  <td className="px-3 py-2 text-right">
                    {r.price !== null ? r.price.toFixed(2) : '-'}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase border ${ratingBadgeClass(
                        r.rating
                      )}`}
                    >
                      {r.rating}
                    </span>
                    {!r.rating_eligible && r.ineligibility_reason && (
                      <div className="text-[9px] text-gray-400 mt-0.5 max-w-[140px] truncate mx-auto" title={r.ineligibility_reason}>
                        {r.ineligibility_reason}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {r.technical_only ? (
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="inline-block px-1.5 py-0.5 text-[9px] font-bold uppercase bg-blue-50 text-[#1A73E8] border border-blue-200">
                          Technical only
                        </span>
                        {r.momentum_label && (
                          <span
                            className={`inline-block px-1.5 py-0.5 text-[9px] font-bold uppercase border ${momentumBadgeClass(
                              r.momentum_label
                            )}`}
                          >
                            {r.momentum_label}
                          </span>
                        )}
                      </div>
                    ) : r.momentum_label ? (
                      <span
                        className={`inline-block px-1.5 py-0.5 text-[9px] font-bold uppercase border ${momentumBadgeClass(
                          r.momentum_label
                        )}`}
                      >
                        {r.momentum_label}
                      </span>
                    ) : (
                      <span className="text-[10px] text-gray-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-bold">
                    {r.composite !== null ? r.composite.toFixed(1) : '-'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {r.pillars?.valuation?.score ?? '-'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {r.pillars?.quality?.score ?? '-'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {r.pillars?.growth?.score ?? '-'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {r.pillars?.momentum?.score ?? '-'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {r.liquidity_penalty > 0 ? (
                      <span className="text-amber-700 font-bold">-{r.liquidity_penalty.toFixed(1)}</span>
                    ) : (
                      '0'
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">{r.pe !== null ? `${r.pe}x` : '-'}</td>
                  <td className="px-3 py-2 text-right">{r.pb !== null ? `${r.pb}x` : '-'}</td>
                  <td className="px-3 py-2 text-right">
                    {r.dividend_yield !== null ? `${r.dividend_yield}%` : '-'}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {r.illiquid ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-bold uppercase bg-red-50 text-red-700 border border-red-200">
                        <ShieldAlert size={10} /> Illiquid
                      </span>
                    ) : (
                      <span className="text-[10px] text-gray-400">OK</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
