import React, { useState } from 'react';
import { AlertCircle, Play } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BacktestResult } from '../types.js';

export default function BacktestPage() {
  const [symbol, setSymbol] = useState('JKH.N0000');
  const [strategy, setStrategy] = useState<'sma_crossover' | 'rsi' | 'macd' | 'momentum_threshold'>(
    'sma_crossover'
  );
  const [shortWindow, setShortWindow] = useState(20);
  const [longWindow, setLongWindow] = useState(50);
  const [rsiLow, setRsiLow] = useState(35);
  const [rsiHigh, setRsiHigh] = useState(70);
  const [momentumThreshold, setMomentumThreshold] = useState(60);
  const [txCostPct, setTxCostPct] = useState(1.12);

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runBacktest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          strategy,
          short_window: shortWindow,
          long_window: longWindow,
          rsi_low: rsiLow,
          rsi_high: rsiHigh,
          momentum_threshold: momentumThreshold,
          transaction_cost_pct: txCostPct / 100,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Backtest failed');
      setResult(data);
    } catch (err: any) {
      setError(err.message || 'Failed to run backtest');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold tracking-tight text-gray-800 uppercase">
          Technical Momentum Backtester
        </h2>
        <p className="text-[11px] text-gray-500 font-mono uppercase">
          Zero look-ahead simulation on stored daily OHLCV prices with transaction costs
        </p>
      </div>

      <div className="bg-blue-50 border border-blue-200 px-3 py-2 text-[11px] font-mono text-blue-900 flex items-center gap-2">
        <AlertCircle size={14} className="text-[#1A73E8] shrink-0" />
        <span>
          Scope Note: Only technical/momentum rules (SMA crossover, RSI, MACD, momentum threshold)
          are backtested. Historical fundamentals are excluded because point-in-time filing dates
          are unavailable.
        </span>
      </div>

      <form
        onSubmit={runBacktest}
        className="bg-white border border-gray-200 shadow-sm p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">Symbol</label>
          <input
            type="text"
            required
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
            Strategy
          </label>
          <select
            value={strategy}
            onChange={(e) => setStrategy(e.target.value as any)}
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
          >
            <option value="sma_crossover">SMA Crossover</option>
            <option value="rsi">RSI Band</option>
            <option value="macd">MACD Histogram</option>
            <option value="momentum_threshold">Momentum Threshold</option>
          </select>
        </div>

        {strategy === 'sma_crossover' && (
          <>
            <div>
              <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                Short SMA
              </label>
              <input
                type="number"
                value={shortWindow}
                onChange={(e) => setShortWindow(Number(e.target.value))}
                className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                Long SMA
              </label>
              <input
                type="number"
                value={longWindow}
                onChange={(e) => setLongWindow(Number(e.target.value))}
                className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
              />
            </div>
          </>
        )}

        {strategy === 'rsi' && (
          <>
            <div>
              <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                RSI Entry Min
              </label>
              <input
                type="number"
                value={rsiLow}
                onChange={(e) => setRsiLow(Number(e.target.value))}
                className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                RSI Exit Max
              </label>
              <input
                type="number"
                value={rsiHigh}
                onChange={(e) => setRsiHigh(Number(e.target.value))}
                className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
              />
            </div>
          </>
        )}

        {strategy === 'momentum_threshold' && (
          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
              Score Threshold
            </label>
            <input
              type="number"
              value={momentumThreshold}
              onChange={(e) => setMomentumThreshold(Number(e.target.value))}
              className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
            />
          </div>
        )}

        <div>
          <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
            Tx Cost (%)
          </label>
          <input
            type="number"
            step="0.01"
            value={txCostPct}
            onChange={(e) => setTxCostPct(Number(e.target.value))}
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-mono"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="bg-[#1A73E8] text-white px-4 py-2 text-[11px] font-bold uppercase tracking-wider rounded hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-1.5"
        >
          <Play size={12} />
          {loading ? 'Running...' : 'Run Backtest'}
        </button>
      </form>

      {error && (
        <div className="bg-red-50 border border-red-200 p-3 text-xs font-mono text-red-700">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
            <MetricBox label="Total Return" value={`${result.total_return}%`} highlight={result.total_return >= 0} />
            <MetricBox label="CAGR" value={`${result.cagr}%`} highlight={result.cagr >= 0} />
            <MetricBox label="Max Drawdown" value={`-${result.max_drawdown}%`} />
            <MetricBox label="Sharpe" value={`${result.sharpe}`} />
            <MetricBox label="Win Rate" value={`${result.win_rate}%`} />
            <MetricBox label="Trades" value={`${result.num_trades}`} />
            <MetricBox label="Buy & Hold" value={`${result.buy_hold_return}%`} />
            <MetricBox
              label="ASPI Return"
              value={result.aspi_return !== null ? `${result.aspi_return}%` : 'N/A'}
            />
          </div>

          <div className="bg-white border border-gray-200 shadow-sm">
            <div className="p-3 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
              <h3 className="text-xs font-bold uppercase text-gray-700">
                Equity Curve ({result.start_date} to {result.end_date})
              </h3>
            </div>
            <div className="h-[340px] p-4">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={result.equity_curve}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: '#6b7280', fontFamily: 'monospace' }}
                    minTickGap={30}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 10, fill: '#6b7280', fontFamily: 'monospace' }}
                    width={60}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '0',
                      border: '1px solid #d1d5db',
                      fontSize: '11px',
                      fontFamily: 'monospace',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', fontFamily: 'monospace' }} />
                  <Line
                    type="monotone"
                    dataKey="strategy_equity"
                    name="Strategy"
                    stroke="#1A73E8"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="buy_hold_equity"
                    name="Buy & Hold"
                    stroke="#1E8E3E"
                    strokeWidth={1.5}
                    dot={false}
                  />
                  {result.aspi_return !== null && (
                    <Line
                      type="monotone"
                      dataKey="aspi_equity"
                      name="ASPI Benchmark"
                      stroke="#9CA3AF"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MetricBox({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="bg-white border border-gray-200 p-3 shadow-sm">
      <div className="text-[9px] font-bold uppercase text-gray-400">{label}</div>
      <div
        className={`text-lg font-mono font-bold mt-1 ${
          highlight === true ? 'text-green-600' : highlight === false ? 'text-red-600' : 'text-gray-800'
        }`}
      >
        {value}
      </div>
    </div>
  );
}
