import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Plus, Trash2 } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { HoldingItem, PortfolioAlert, WatchlistItem } from '../types.js';
import { ratingBadgeClass } from './DisclaimerBanner.js';

interface PortfolioPageProps {
  onSelectSymbol: (symbol: string) => void;
}

const COLORS = ['#1A73E8', '#1E8E3E', '#F9AB00', '#D93025', '#8B5CF6', '#06B6D4'];

export default function PortfolioPage({ onSelectSymbol }: PortfolioPageProps) {
  const [holdings, setHoldings] = useState<HoldingItem[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [alerts, setAlerts] = useState<PortfolioAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [symbol, setSymbol] = useState('');
  const [quantity, setQuantity] = useState('');
  const [buyPrice, setBuyPrice] = useState('');
  const [buyDate, setBuyDate] = useState(new Date().toISOString().slice(0, 10));
  const [watchSymbol, setWatchSymbol] = useState('');

  const loadPortfolio = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/portfolio');
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to load portfolio');
      setHoldings(data.holdings || []);
      setWatchlist(data.watchlist || []);
      setAlerts(data.alerts || []);
    } catch (err: any) {
      setError(err.message || 'Failed to load portfolio');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPortfolio();
  }, []);

  const handleAddHolding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/portfolio/holdings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          quantity: Number(quantity),
          buy_price: Number(buyPrice),
          buy_date: buyDate,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to add holding');
      setSymbol('');
      setQuantity('');
      setBuyPrice('');
      await loadPortfolio();
    } catch (err: any) {
      setError(err.message || 'Failed to add holding');
    }
  };

  const handleDeleteHolding = async (id: string) => {
    await fetch(`/api/portfolio/holdings/${id}`, { method: 'DELETE' });
    await loadPortfolio();
  };

  const handleAckAlert = async (holdingId: string) => {
    await fetch(`/api/portfolio/holdings/${holdingId}/ack`, { method: 'POST' });
    await loadPortfolio();
  };

  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!watchSymbol.trim()) return;
    await fetch('/api/portfolio/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: watchSymbol }),
    });
    setWatchSymbol('');
    await loadPortfolio();
  };

  const handleDeleteWatchlist = async (sym: string) => {
    await fetch(`/api/portfolio/watchlist/${encodeURIComponent(sym)}`, { method: 'DELETE' });
    await loadPortfolio();
  };

  const totalCost = holdings.reduce((acc, h) => acc + h.cost_basis, 0);
  const totalValue = holdings.reduce((acc, h) => acc + h.market_value, 0);
  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

  const sectorMap = new Map<string, number>();
  for (const h of holdings) {
    sectorMap.set(h.sector, (sectorMap.get(h.sector) || 0) + h.market_value);
  }
  const allocationData = Array.from(sectorMap.entries()).map(([name, value]) => ({
    name,
    value: Number(value.toFixed(2)),
  }));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold tracking-tight text-gray-800 uppercase">
          Portfolio & Watchlist
        </h2>
        <p className="text-[11px] text-gray-500 font-mono uppercase">
          Track positions, P&L, sector allocation, and model rating changes
        </p>
      </div>

      {alerts.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 p-3 space-y-2">
          <div className="text-xs font-bold uppercase text-amber-900 flex items-center gap-2">
            <AlertTriangle size={14} className="text-amber-600" />
            Rating Change Alerts
          </div>
          {alerts.map((a) => (
            <div
              key={a.holding_id}
              className="flex items-center justify-between text-xs font-mono bg-white border border-amber-200 px-3 py-1.5"
            >
              <span>
                <strong>{a.symbol}</strong> changed from <strong>{a.previous_rating}</strong> to{' '}
                <strong>{a.current_rating}</strong>
              </span>
              <button
                onClick={() => handleAckAlert(a.holding_id)}
                className="flex items-center gap-1 text-[10px] font-bold uppercase bg-amber-100 text-amber-900 px-2 py-0.5 border border-amber-300 hover:bg-amber-200"
              >
                <Check size={12} /> Acknowledge
              </button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 p-3 text-xs font-mono text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-gray-200 p-4 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-gray-400">Market Value</div>
          <div className="text-2xl font-mono font-bold mt-1">
            Rs. {totalValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white border border-gray-200 p-4 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-gray-400">Cost Basis</div>
          <div className="text-2xl font-mono font-bold mt-1">
            Rs. {totalCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white border border-gray-200 p-4 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-gray-400">Unrealized P&L</div>
          <div
            className={`text-2xl font-mono font-bold mt-1 ${
              totalPnl >= 0 ? 'text-green-600' : 'text-red-600'
            }`}
          >
            {totalPnl >= 0 ? '+' : ''}
            Rs. {totalPnl.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white border border-gray-200 p-4 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-gray-400">Return %</div>
          <div
            className={`text-2xl font-mono font-bold mt-1 ${
              totalPnlPct >= 0 ? 'text-green-600' : 'text-red-600'
            }`}
          >
            {totalPnlPct >= 0 ? '+' : ''}
            {totalPnlPct.toFixed(2)}%
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-gray-200 shadow-sm flex flex-col">
          <div className="p-3 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
            <h3 className="text-xs font-bold uppercase text-gray-700">Holdings</h3>
          </div>

          <form
            onSubmit={handleAddHolding}
            className="p-3 border-b border-gray-100 grid grid-cols-2 md:grid-cols-5 gap-2 items-end"
          >
            <div>
              <label className="block text-[9px] font-bold uppercase text-gray-400 mb-1">
                Symbol
              </label>
              <input
                type="text"
                required
                placeholder="JKH.N0000"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                className="w-full border border-gray-300 rounded px-2 py-1 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[9px] font-bold uppercase text-gray-400 mb-1">Qty</label>
              <input
                type="number"
                required
                step="any"
                placeholder="100"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full border border-gray-300 rounded px-2 py-1 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[9px] font-bold uppercase text-gray-400 mb-1">
                Buy Price
              </label>
              <input
                type="number"
                required
                step="any"
                placeholder="185.00"
                value={buyPrice}
                onChange={(e) => setBuyPrice(e.target.value)}
                className="w-full border border-gray-300 rounded px-2 py-1 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[9px] font-bold uppercase text-gray-400 mb-1">
                Buy Date
              </label>
              <input
                type="date"
                required
                value={buyDate}
                onChange={(e) => setBuyDate(e.target.value)}
                className="w-full border border-gray-300 rounded px-2 py-1 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="bg-[#1A73E8] text-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider rounded hover:bg-blue-700 flex items-center justify-center gap-1"
            >
              <Plus size={12} /> Add
            </button>
          </form>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left">
              <thead className="bg-gray-50 text-gray-500 text-[10px] uppercase font-bold border-b border-gray-200">
                <tr>
                  <th className="px-3 py-2">Symbol</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Buy</th>
                  <th className="px-3 py-2 text-right">Current</th>
                  <th className="px-3 py-2 text-right">P&L</th>
                  <th className="px-3 py-2 text-center">Rating</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="text-xs font-mono divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400">
                      LOADING...
                    </td>
                  </tr>
                ) : holdings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400">
                      No holdings added yet.
                    </td>
                  </tr>
                ) : (
                  holdings.map((h) => (
                    <tr key={h.id} className="hover:bg-blue-50">
                      <td
                        className="px-3 py-2 font-bold text-[#1A73E8] cursor-pointer"
                        onClick={() => onSelectSymbol(h.symbol)}
                      >
                        {h.symbol}
                      </td>
                      <td className="px-3 py-2 text-right">{h.quantity}</td>
                      <td className="px-3 py-2 text-right">{h.buy_price.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right">{h.current_price.toFixed(2)}</td>
                      <td
                        className={`px-3 py-2 text-right font-bold ${
                          h.pnl >= 0 ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {h.pnl >= 0 ? '+' : ''}
                        {h.pnl.toFixed(0)} ({h.pnl_pct.toFixed(1)}%)
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 text-[9px] font-bold uppercase border ${ratingBadgeClass(
                            h.current_rating
                          )}`}
                        >
                          {h.current_rating}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          onClick={() => handleDeleteHolding(h.id)}
                          className="text-gray-400 hover:text-red-600 p-1"
                          title="Delete holding"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-gray-200 shadow-sm flex flex-col">
          <div className="p-3 border-b border-gray-200 bg-gray-50">
            <h3 className="text-xs font-bold uppercase text-gray-700">Sector Allocation</h3>
          </div>
          <div className="flex-1 min-h-[240px] p-2">
            {allocationData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={allocationData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={75}
                    paddingAngle={2}
                    dataKey="value"
                  >
                    {allocationData.map((entry, index) => (
                      <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: '0',
                      border: '1px solid #d1d5db',
                      fontSize: '11px',
                      fontFamily: 'monospace',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-gray-400">
                Add holdings to see allocation
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 shadow-sm">
        <div className="p-3 border-b border-gray-200 bg-gray-50 flex flex-wrap justify-between items-center gap-2">
          <h3 className="text-xs font-bold uppercase text-gray-700">Watchlist</h3>
          <form onSubmit={handleAddWatchlist} className="flex gap-2">
            <input
              type="text"
              placeholder="Add symbol..."
              value={watchSymbol}
              onChange={(e) => setWatchSymbol(e.target.value)}
              className="border border-gray-300 rounded px-2 py-1 text-xs font-mono"
            />
            <button
              type="submit"
              className="bg-gray-800 text-white px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded hover:bg-black"
            >
              Watch
            </button>
          </form>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-gray-50 text-gray-500 text-[10px] uppercase font-bold border-b border-gray-200">
              <tr>
                <th className="px-3 py-2">Symbol</th>
                <th className="px-3 py-2">Sector</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Score</th>
                <th className="px-3 py-2 text-center">Rating</th>
                <th className="px-3 py-2 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="text-xs font-mono divide-y divide-gray-100">
              {watchlist.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-gray-400">
                    Watchlist is empty.
                  </td>
                </tr>
              ) : (
                watchlist.map((w) => (
                  <tr key={w.symbol} className="hover:bg-blue-50">
                    <td
                      className="px-3 py-2 font-bold text-[#1A73E8] cursor-pointer"
                      onClick={() => onSelectSymbol(w.symbol)}
                    >
                      {w.symbol}
                    </td>
                    <td className="px-3 py-2 text-[10px] uppercase text-gray-500">{w.sector}</td>
                    <td className="px-3 py-2 text-right">
                      {w.current_price !== null ? w.current_price.toFixed(2) : '-'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {w.composite !== null ? w.composite.toFixed(1) : '-'}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 text-[9px] font-bold uppercase border ${ratingBadgeClass(
                          w.current_rating
                        )}`}
                      >
                        {w.current_rating}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() => handleDeleteWatchlist(w.symbol)}
                        className="text-gray-400 hover:text-red-600 p-1"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
