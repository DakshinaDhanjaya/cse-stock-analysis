import { useEffect, useState } from 'react';
import { Search, Activity, AlertCircle, CheckCircle, X } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip as RechartsTooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import ReportExtractor from './ReportExtractor.js';
import SignalView from './SignalView.js';
import { Company, FinancialData, UnitMultiplier, UnitsSource } from '../types.js';

type ExplorerTab = 'overview' | 'signal' | 'financials' | 'ingest' | 'valuation';

function unitBadge(source?: UnitsSource, needsConfirm?: boolean, mult?: number) {
  const multLabel = mult === 1000000 ? 'Rs. Mn' : mult === 1000 ? "Rs. '000" : 'Rs.';
  if (needsConfirm || source === 'legacy_unverified') {
    return {
      text: `Unconfirmed (${multLabel})`,
      cls: 'bg-amber-50 text-amber-800 border-amber-300',
    };
  }
  if (source === 'auto') {
    return {
      text: `Auto-detected (${multLabel})`,
      cls: 'bg-blue-50 text-blue-700 border-blue-200',
    };
  }
  if (source === 'extracted') {
    return {
      text: `Extracted (${multLabel})`,
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  return {
    text: `Manual (${multLabel})`,
    cls: 'bg-gray-100 text-gray-700 border-gray-300',
  };
}

interface CompanyExplorerProps {
  initialSymbol?: string | null;
  initialTab?: ExplorerTab;
  onOpenMethodology?: () => void;
}

export default function CompanyExplorer({
  initialSymbol,
  initialTab = 'overview',
  onOpenMethodology,
}: CompanyExplorerProps) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [search, setSearch] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const [companyInfo, setCompanyInfo] = useState<any>(null);
  const [chartData, setChartData] = useState<any>(null);
  const [announcements, setAnnouncements] = useState<any>(null);

  const [historicalData, setHistoricalData] = useState<FinancialData[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedReport, setSelectedReport] = useState<FinancialData | null>(null);
  const [confirmMultiplier, setConfirmMultiplier] = useState<UnitMultiplier>(1000);
  const [confirmingUnits, setConfirmingUnits] = useState(false);
  const [onlyNeedsUnitConfirm, setOnlyNeedsUnitConfirm] = useState(false);
  const [activeTab, setActiveTab] = useState<ExplorerTab>(initialTab);

  useEffect(() => {
    fetch('/api/companies')
      .then(async (r) => {
        const text = await r.text();
        let data: any;
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error('Server returned an invalid response (not JSON)');
        }
        if (r.ok && Array.isArray(data)) {
          setCompanies(data);
        } else if (data.error) {
          setError('Database Error: ' + data.error);
        }
      })
      .catch((err) => console.error(err));
  }, []);

  const fetchFinancials = async (symbol: string) => {
    try {
      const res = await fetch(`/api/financials/${encodeURIComponent(symbol)}`);
      const text = await res.text();
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error('Invalid response format');
      }

      if (data.error) {
        setHistoricalData([]);
      } else {
        setHistoricalData(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error(err);
      setHistoricalData([]);
    }
  };

  const selectCompany = async (symbol: string, targetTab: ExplorerTab = 'overview') => {
    if (!symbol.trim()) return;
    const cleanSymbol = symbol.trim().toUpperCase();
    setSelectedSymbol(cleanSymbol);
    setSearch(cleanSymbol);
    setLoading(true);
    setError(null);
    setActiveTab(targetTab);

    try {
      const [infoRes, chartRes, annRes] = await Promise.all([
        fetch('/api/proxy/companyInfoSummery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: cleanSymbol }),
        }).then(async (r) => {
          const text = await r.text();
          try {
            const data = JSON.parse(text);
            if (data.error) throw new Error(data.error + ' - ' + (data.details || ''));
            return data;
          } catch (e: any) {
            throw new Error(
              !text.startsWith('<')
                ? e.message
                : 'Service Unavailable (502). The server is restarting, please try again.'
            );
          }
        }),
        fetch('/api/proxy/companyChartDataByStock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: cleanSymbol }),
        }).then(async (r) => {
          const text = await r.text();
          try {
            const data = JSON.parse(text);
            if (data.error) throw new Error(data.error + ' - ' + (data.details || ''));
            return data;
          } catch {
            return [];
          }
        }),
        fetch('/api/proxy/getFinancialAnnouncement', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: cleanSymbol }),
        }).then(async (r) => {
          const text = await r.text();
          try {
            const data = JSON.parse(text);
            if (data.error) throw new Error(data.error + ' - ' + (data.details || ''));
            return data;
          } catch {
            return [];
          }
        }),
      ]);
      setCompanyInfo(infoRes);
      setChartData(chartRes);
      setAnnouncements(annRes);
      await fetchFinancials(cleanSymbol);
    } catch (err: any) {
      setError(err.message || 'Failed to fetch company data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialSymbol) {
      selectCompany(initialSymbol, initialTab);
    }
  }, [initialSymbol, initialTab]);

  const filtered =
    search.length > 1
      ? companies
          .filter(
            (c) =>
              c.symbol.toLowerCase().includes(search.toLowerCase()) ||
              c.name.toLowerCase().includes(search.toLowerCase())
          )
          .slice(0, 5)
      : [];

  const parsedChartData = (() => {
    if (Array.isArray(chartData?.priceList)) {
      return chartData.priceList.map((p: any) => ({
        time: new Date(p[0]).toLocaleDateString(),
        price: p[1],
      }));
    }
    if (Array.isArray(chartData?.chartData)) {
      return chartData.chartData.map((p: any) => ({
        time: p.d || (p.t ? new Date(p.t).toLocaleDateString() : ''),
        price: Number(p.p ?? p.y ?? 0),
      }));
    }
    if (Array.isArray(chartData)) {
      return chartData.map((p: any) => ({
        time: p.d || (p.t ? new Date(p.t).toLocaleDateString() : ''),
        price: Number(p.p ?? p.y ?? 0),
      }));
    }
    return [];
  })();

  const symbolInfo = companyInfo?.reqSymbolInfo || companyInfo || {};
  const currentPrice = Number(symbolInfo.closingPrice ?? symbolInfo.lastTradedPrice ?? 0) || undefined;
  const isStale = Boolean(companyInfo?.stale || chartData?.stale || announcements?.stale);

  const handleVerifyReport = async (report: FinancialData) => {
    try {
      const res = await fetch('/api/financials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...report, needs_review: false, _verify_only: true }),
      });
      const resData = await res.json();
      if (resData.error) throw new Error(resData.error);
      setSelectedReport(resData.data ?? { ...report, needs_review: false });
      if (selectedSymbol) await fetchFinancials(selectedSymbol);
    } catch (err: any) {
      setError(err.message || 'Failed to update report verification');
    }
  };

  const handleConfirmUnits = async (report: FinancialData) => {
    if (!report._id) return;
    setConfirmingUnits(true);
    try {
      const res = await fetch(`/api/financials/${encodeURIComponent(report._id)}/confirm-units`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ units_multiplier: confirmMultiplier }),
      });
      const resData = await res.json();
      if (!res.ok || resData.error) throw new Error(resData.error || 'Failed to confirm units');
      if (resData.data) setSelectedReport(resData.data);
      if (selectedSymbol) await fetchFinancials(selectedSymbol);
    } catch (err: any) {
      setError(err.message || 'Failed to confirm units');
    } finally {
      setConfirmingUnits(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="relative z-20">
        <div className="flex items-center bg-white border border-gray-300 rounded shadow-sm focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 p-2 transition-shadow">
          <Search size={16} className="text-gray-400 mr-2" />
          <input
            type="text"
            placeholder="Search company symbol... (e.g. COMB.N0000, HAYL.N0000)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') selectCompany(search);
            }}
            className="flex-1 bg-transparent border-none outline-none text-sm font-mono text-gray-800 placeholder-gray-400"
          />
        </div>
        {filtered.length > 0 && search !== selectedSymbol && (
          <div className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 shadow-md rounded overflow-hidden divide-y divide-gray-100">
            {filtered.map((c) => (
              <button
                key={c.symbol}
                onClick={() => selectCompany(c.symbol)}
                className="w-full text-left px-3 py-2 hover:bg-blue-50 transition-colors flex justify-between items-center"
              >
                <div>
                  <span className="font-bold font-mono text-[#1A73E8]">{c.symbol}</span>
                  <span className="text-gray-500 ml-2 text-[11px] uppercase truncate">{c.name}</span>
                </div>
                <span className="text-[10px] text-gray-400 font-bold uppercase">{c.sector}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!selectedSymbol && (
        <div className="text-center py-20 text-gray-400 border border-dashed border-gray-300 bg-white shadow-sm flex flex-col items-center justify-center font-mono text-[11px] uppercase">
          <Activity size={24} className="mb-2 opacity-50" />
          <p className="font-bold">Awaiting Symbol Selection</p>
        </div>
      )}

      {loading && (
        <div className="text-center py-20 text-gray-500 font-mono text-[11px] uppercase">
          <Activity className="animate-spin mx-auto mb-2 text-[#1A73E8]" size={24} />
          <p>Compiling Dataset...</p>
        </div>
      )}

      {error && (
        <div className="bg-red-50 text-red-700 p-3 shadow-sm border border-red-200 flex items-center gap-3 font-mono text-[11px]">
          <AlertCircle size={16} className="shrink-0 text-red-600" />
          <p className="font-bold">{error}</p>
        </div>
      )}

      {selectedSymbol && !loading && !error && companyInfo && (
        <div className="flex flex-col gap-4">
          {isStale && (
            <div className="bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-mono text-amber-800 flex items-center gap-2">
              <AlertCircle size={14} />
              <span>Data may be stale — CSE live feed unavailable, showing stored records.</span>
            </div>
          )}

          <div className="flex items-end justify-between bg-white border border-gray-200 p-4 shadow-sm">
            <div>
              <div className="text-[11px] text-gray-500 font-bold uppercase mb-1">Active Symbol</div>
              <h2 className="text-2xl font-bold tracking-tighter text-[#202124]">{selectedSymbol}</h2>
              <div className="text-xs text-gray-400 mt-1 uppercase leading-tight">
                {symbolInfo.name || selectedSymbol} <br />{' '}
                <span className="font-bold">{symbolInfo.sectorName || symbolInfo.sector || 'Stock'}</span>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-gray-500 font-bold uppercase mb-1">Last Traded</div>
              <p className="text-2xl font-bold font-mono text-blue-600 italic">
                Rs. {currentPrice !== undefined ? currentPrice.toFixed(2) : 'N/A'}
              </p>
              {symbolInfo.percentageChange !== undefined && (
                <p
                  className={`text-xs font-mono font-bold ${
                    symbolInfo.percentageChange >= 0 ? 'text-green-600' : 'text-red-600'
                  }`}
                >
                  {symbolInfo.percentageChange >= 0 ? '+' : ''}
                  {symbolInfo.percentageChange}%
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap border-b border-gray-200 bg-white border shadow-sm p-1 gap-1">
            {(['overview', 'signal', 'financials', 'ingest', 'valuation'] as ExplorerTab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider rounded transition-colors ${
                  activeTab === tab
                    ? 'bg-[#E8F0FE] text-[#1A73E8]'
                    : 'text-gray-500 hover:bg-gray-100'
                }`}
              >
                {tab === 'ingest' ? '+ Add Report' : tab}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4">
            {activeTab === 'overview' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="col-span-1 lg:col-span-2 bg-white border border-gray-200 shadow-sm flex flex-col">
                  <div className="p-3 border-b border-gray-200 bg-gray-50 items-center">
                    <h2 className="text-xs font-bold text-gray-700 uppercase">Historical Price Analysis</h2>
                  </div>
                  <div className="h-[250px] w-full p-4">
                    {parsedChartData.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={parsedChartData}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                          <XAxis
                            dataKey="time"
                            tick={{ fontSize: 10, fill: '#6b7280', fontFamily: 'monospace' }}
                            tickMargin={10}
                            minTickGap={30}
                          />
                          <YAxis
                            domain={['auto', 'auto']}
                            tick={{ fontSize: 10, fill: '#6b7280', fontFamily: 'monospace' }}
                            width={40}
                          />
                          <RechartsTooltip
                            contentStyle={{
                              borderRadius: '0',
                              border: '1px solid #d1d5db',
                              fontSize: '11px',
                              fontFamily: 'monospace',
                            }}
                          />
                          <Line type="monotone" dataKey="price" stroke="#1A73E8" strokeWidth={2} dot={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-gray-300 text-[11px] uppercase font-bold italic">
                        No chart data
                      </div>
                    )}
                  </div>
                </div>
                <div className="col-span-1 bg-white border border-gray-200 shadow-sm flex flex-col">
                  <div className="p-3 border-b border-gray-200 bg-gray-50">
                    <h2 className="text-xs font-bold text-gray-700 uppercase">Recent Filings</h2>
                  </div>
                  <div className="flex-1 overflow-auto p-0">
                    {announcements?.reqFinancialFilings?.length > 0 ? (
                      <ul className="divide-y divide-gray-100">
                        {announcements.reqFinancialFilings.slice(0, 10).map((a: any, i: number) => (
                          <li key={i} className="p-3 hover:bg-gray-50">
                            <p className="text-[11px] font-bold text-gray-800 leading-tight uppercase">
                              {a.heading}
                            </p>
                            <p className="text-[10px] text-gray-400 mt-1 font-mono">{a.broadcastDate}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="p-4 text-center text-[10px] text-gray-400 font-mono uppercase">
                        No filings found
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'signal' && (
              <SignalView
                symbol={selectedSymbol}
                onOpenMethodology={() => onOpenMethodology && onOpenMethodology()}
              />
            )}

            {activeTab === 'ingest' && (
              <ReportExtractor
                symbol={selectedSymbol}
                onSaved={() => {
                  fetchFinancials(selectedSymbol);
                  setActiveTab('financials');
                }}
              />
            )}

            {activeTab === 'financials' && (() => {
              const displayedReports = onlyNeedsUnitConfirm
                ? historicalData.filter((d) => d.needs_unit_confirmation || d.units_source === 'legacy_unverified')
                : historicalData;
              const unconfirmedCount = historicalData.filter(
                (d) => d.needs_unit_confirmation || d.units_source === 'legacy_unverified'
              ).length;
              return (
              <div className="bg-white border border-gray-200 shadow-sm flex flex-col">
                <div className="p-3 border-b border-gray-200 bg-gray-50 flex flex-wrap justify-between items-center gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-bold text-gray-700 uppercase">Historical Financial Records (Stored in Full Rs.)</h2>
                    {unconfirmedCount > 0 && (
                      <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        {unconfirmedCount} UNCONFIRMED
                      </span>
                    )}
                  </div>
                  <label className="flex items-center gap-1.5 text-[10px] font-mono uppercase font-bold text-gray-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyNeedsUnitConfirm}
                      onChange={(e) => setOnlyNeedsUnitConfirm(e.target.checked)}
                    />
                    Needs unit confirmation
                  </label>
                </div>
                <div className="overflow-x-auto">
                  {displayedReports.length > 0 ? (
                    <table className="w-full text-left">
                      <thead className="bg-white text-gray-500 text-[10px] uppercase font-bold sticky top-0 shadow-sm border-b border-gray-200">
                        <tr>
                          <th className="px-4 py-2 border-b border-gray-200">Period</th>
                          <th className="px-4 py-2 border-b border-gray-200">Level</th>
                          <th className="px-4 py-2 border-b border-gray-200">Units</th>
                          <th className="px-4 py-2 border-b border-gray-200 text-right">Revenue (Rs.)</th>
                          <th className="px-4 py-2 border-b border-gray-200 text-right">Net Profit (Rs.)</th>
                          <th className="px-4 py-2 border-b border-gray-200 text-right">Total Equity (Rs.)</th>
                          <th className="px-4 py-2 border-b border-gray-200 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="text-xs font-mono">
                        {displayedReports.map((d) => {
                          const badge = unitBadge(d.units_source, d.needs_unit_confirmation, d.units_multiplier);
                          return (
                            <tr
                              key={d._id}
                              className="hover:bg-blue-50 border-b border-gray-100 last:border-0 transition-colors"
                            >
                              <td className="px-4 py-2 font-bold text-[#1A73E8]">
                                {d.fiscal_year} {d.period_type}
                              </td>
                              <td className="px-4 py-2 uppercase">{d.reporting_level}</td>
                              <td className="px-4 py-2">
                                <span className={`inline-block text-[9px] font-bold uppercase px-1.5 py-0.5 border ${badge.cls}`}>
                                  {badge.text}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-right">{d.total_revenue?.toLocaleString() || '-'}</td>
                              <td className="px-4 py-2 text-right">{d.net_profit?.toLocaleString() || '-'}</td>
                              <td className="px-4 py-2 text-right">{d.total_equity?.toLocaleString() || '-'}</td>
                              <td className="px-4 py-2 text-center">
                                <button
                                  onClick={() => {
                                    setSelectedReport(d);
                                    const m = d.units_multiplier;
                                    setConfirmMultiplier(m === 1000000 ? 1000000 : m === 1000 ? 1000 : 1);
                                  }}
                                  className={`inline-block text-[10px] uppercase font-bold px-2 py-0.5 border cursor-pointer hover:opacity-80 transition-opacity focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                                    d.needs_review || d.needs_unit_confirmation
                                      ? 'text-red-600 bg-red-50 border-red-200'
                                      : 'text-green-600 bg-green-50 border-green-200'
                                  }`}
                                >
                                  {d.needs_unit_confirmation ? 'Confirm Units' : d.needs_review ? 'Review' : 'Valid'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <div className="text-center py-10 text-gray-400 flex flex-col items-center">
                      <p className="text-[11px] font-mono uppercase font-bold">
                        {onlyNeedsUnitConfirm ? 'No Unconfirmed Reports' : 'No Records Found'}
                      </p>
                      {!onlyNeedsUnitConfirm && (
                        <button
                          onClick={() => setActiveTab('ingest')}
                          className="mt-3 bg-white border border-gray-300 shadow-sm px-3 py-1 text-[10px] uppercase font-bold hover:bg-gray-50 text-gray-600 rounded"
                        >
                          Add First Report
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
              );
            })()}

            {activeTab === 'valuation' && (
              <div className="bg-white border border-gray-200 shadow-sm flex flex-col items-center">
                <div className="w-full p-4 border-b border-gray-200 bg-gray-50 items-center justify-between flex">
                  <h2 className="text-xs font-bold text-gray-700 uppercase">Intrinsic Valuation Engine</h2>
                  <div className="px-2 py-0.5 bg-blue-100 text-[#1A73E8] border border-blue-200 text-[10px] font-bold uppercase tracking-widest rounded">
                    BETA v1.0
                  </div>
                </div>

                <div className="p-8 w-full">
                  {historicalData.filter((d) => d.period_type === 'Annual').length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      <div className="space-y-6">
                        <div>
                          <h3 className="text-[11px] font-bold uppercase text-gray-400 mb-2 tracking-wider border-b border-gray-100 pb-1">
                            Price Metrics
                          </h3>
                          <div className="grid grid-cols-2 gap-4">
                            <div>
                              <p className="text-[10px] text-gray-500 font-bold uppercase">Current Price</p>
                              <p className="text-lg font-mono font-bold text-[#202124]">
                                Rs. {currentPrice !== undefined ? currentPrice.toFixed(2) : 'N/A'}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-gray-500 font-bold uppercase">Market Cap</p>
                              <p className="text-lg font-mono font-bold text-[#202124]">
                                Rs.{' '}
                                {symbolInfo.marketCap
                                  ? (symbolInfo.marketCap / 1000000000).toFixed(2) + 'B'
                                  : 'N/A'}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div>
                          <h3 className="text-[11px] font-bold uppercase text-gray-400 mb-2 tracking-wider border-b border-gray-100 pb-1">
                            Derived Fundamentals
                          </h3>
                          <div className="grid grid-cols-2 gap-4">
                            {(() => {
                              const latest = historicalData
                                .filter((d) => d.period_type === 'Annual')
                                .sort((a, b) => b.fiscal_year - a.fiscal_year)[0];
                              const shares =
                                latest.shares_outstanding ||
                                symbolInfo.symbolIndexShareVolume ||
                                symbolInfo.quantity ||
                                1;
                              const eps =
                                latest.eps_basic || (latest.net_profit ? latest.net_profit / shares : 0);
                              const pe = eps > 0 && currentPrice ? currentPrice / eps : 0;

                              const equity = latest.total_equity || 0;
                              const bvps = equity / shares;
                              const pb = bvps > 0 && currentPrice ? currentPrice / bvps : 0;

                              const graham = eps > 0 && bvps > 0 ? Math.sqrt(22.5 * eps * bvps) : 0;

                              return (
                                <>
                                  <div>
                                    <p className="text-[10px] text-gray-500 font-bold uppercase flex items-center gap-1">
                                      Implied P/E{' '}
                                      <span title={'Based on ' + latest.fiscal_year + ' Earnings'} className="text-gray-300">
                                        ⓘ
                                      </span>
                                    </p>
                                    <p className="text-lg font-mono font-bold text-blue-600">
                                      {pe > 0 ? pe.toFixed(2) + 'x' : 'N/A'}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-[10px] text-gray-500 font-bold uppercase flex items-center gap-1">
                                      Implied P/B{' '}
                                      <span title={'Based on ' + latest.fiscal_year + ' Book Value'} className="text-gray-300">
                                        ⓘ
                                      </span>
                                    </p>
                                    <p className="text-lg font-mono font-bold text-blue-600">
                                      {pb > 0 ? pb.toFixed(2) + 'x' : 'N/A'}
                                    </p>
                                  </div>
                                  <div className="col-span-2 pt-2">
                                    <div className="bg-gray-50 border border-gray-200 p-3 rounded flex justify-between items-center">
                                      <div>
                                        <p className="text-[10px] text-gray-500 font-bold uppercase">
                                          Graham Number (Fair Value)
                                        </p>
                                        <p className="text-[9px] text-gray-400 font-mono mt-0.5 max-w-[200px]">
                                          SQRT(22.5 × EPS × BVPS)
                                        </p>
                                      </div>
                                      <p className="text-2xl font-mono font-bold text-[#1E8E3E]">
                                        Rs. {graham > 0 ? graham.toFixed(2) : 'N/A'}
                                      </p>
                                    </div>
                                    {graham > 0 && currentPrice && (
                                      <div className="mt-2 text-right">
                                        <span
                                          className={`text-[10px] font-bold uppercase px-2 py-0.5 border ${
                                            currentPrice < graham
                                              ? 'bg-green-50 text-green-700 border-green-200'
                                              : 'bg-red-50 text-red-700 border-red-200'
                                          }`}
                                        >
                                          {currentPrice < graham
                                            ? (((graham - currentPrice) / currentPrice) * 100).toFixed(1) +
                                              '% UNDERVALUED'
                                            : (((currentPrice - graham) / graham) * 100).toFixed(1) +
                                              '% OVERVALUED'}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      </div>

                      <div className="border border-gray-200 shadow-sm p-4 text-center flex flex-col justify-center items-center h-full bg-[#f8f9fa] relative overflow-hidden">
                        <div className="absolute top-0 w-full h-1 bg-gradient-to-r from-blue-400 to-emerald-400" />
                        <h4 className="font-bold text-gray-800 uppercase tracking-widest text-xs mb-2">
                          Automated Valuation Notice
                        </h4>
                        <p className="text-[11px] text-gray-500 font-mono text-justify mb-4 leading-relaxed">
                          The Intrinsic Valuation Engine uses Graham&apos;s formula and historical filings to quickly assess fair pricing. Use the Signal tab for full 5-pillar scoring.
                        </p>
                        <div className="border border-blue-200 bg-blue-50 text-blue-800 text-[10px] px-3 py-2 uppercase font-bold italic tracking-wider">
                          For Personal Research Only. Not Financial Advice.
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-8">
                      <h3 className="text-xl font-bold italic tracking-tighter mb-4 text-[#202124]">
                        PROJECTION MODULE
                      </h3>
                      <p className="text-[11px] text-gray-500 max-w-sm mx-auto mb-6 uppercase leading-relaxed font-bold">
                        System requires at least 1 annual reporting period for base calculations (Graham, P/E, P/B).
                      </p>
                      <div>
                        <button
                          onClick={() => setActiveTab('ingest')}
                          className="bg-[#1A73E8] text-white px-5 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded shadow-sm hover:bg-blue-700 transition-colors cursor-pointer"
                        >
                          Add Annual Report Data
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedReport && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded shadow-xl w-full max-w-2xl flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center p-4 border-b border-gray-200 bg-gray-50">
              <div>
                <h3 className="font-bold uppercase tracking-wider text-sm text-gray-800">
                  Financial Report Review
                </h3>
                <p className="text-[10px] uppercase font-mono text-[#1A73E8] mt-1 font-bold">
                  {selectedReport.fiscal_year} • {selectedReport.period_type} • {selectedReport.reporting_level}
                </p>
              </div>
              <button
                onClick={() => setSelectedReport(null)}
                className="p-2 hover:bg-gray-200 rounded transition-colors focus:outline-none"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-6 bg-white min-h-[300px] space-y-4">
              {selectedReport.validation_issues && selectedReport.validation_issues.length > 0 && (
                <div className="bg-amber-50 border border-amber-300 p-3 text-[11px] font-mono text-amber-900">
                  <div className="font-bold uppercase mb-1">Scoring Validation Flags</div>
                  <ul className="space-y-0.5">
                    {selectedReport.validation_issues.map((issue, idx) => (
                      <li key={idx}>• {issue}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="border border-gray-200 p-3 bg-gray-50 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <div>
                  <span className="text-[10px] uppercase font-bold text-gray-500 block">Unit Confirmation (Converts to Full Rs.)</span>
                  <span className="text-[11px] text-gray-700">
                    Current Source: <strong>{selectedReport.units_source || 'legacy_unverified'}</strong> (x{(selectedReport.units_multiplier ?? 1).toLocaleString()})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={confirmMultiplier}
                    onChange={(e) => setConfirmMultiplier(Number(e.target.value) as UnitMultiplier)}
                    className="border border-gray-300 rounded px-2 py-1 text-xs bg-white"
                  >
                    <option value={1}>Rs. (x1)</option>
                    <option value={1000}>Rs. &apos;000 (x1,000)</option>
                    <option value={1000000}>Rs. Mn (x1,000,000)</option>
                  </select>
                  <button
                    onClick={() => handleConfirmUnits(selectedReport)}
                    disabled={confirmingUnits}
                    className="px-3 py-1.5 bg-amber-600 text-white text-[10px] font-bold uppercase tracking-wider hover:bg-amber-700 disabled:opacity-50"
                  >
                    {confirmingUnits ? 'Updating...' : 'Confirm Units'}
                  </button>
                </div>
              </div>

              <div className="border border-gray-200 shadow-sm p-5 relative bg-[#f8f9fa]">
                {selectedReport.needs_review ? (
                  <div className="absolute -top-3 left-4 bg-red-100 text-red-800 border border-red-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 shadow-sm">
                    <AlertCircle size={10} /> Needs Validation
                  </div>
                ) : (
                  <div className="absolute -top-3 left-4 bg-green-100 text-green-800 border border-green-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 shadow-sm">
                    <CheckCircle size={10} /> Verified
                  </div>
                )}
                <div className="grid grid-cols-2 gap-y-4 gap-x-8 text-sm mt-3">
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Total Revenue</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.total_revenue?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Net Profit</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.net_profit?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Total Assets</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.total_assets?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Total Liabilities</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs.{' '}
                      {(
                        selectedReport.total_liabilities ??
                        ((selectedReport.total_current_liabilities || 0) +
                          (selectedReport.total_non_current_liabilities || 0) ||
                          undefined)
                      )?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Total Equity</p>
                    <p className="font-mono mt-1 font-bold text-[#1A73E8]">
                      Rs. {selectedReport.total_equity?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Basic EPS</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.eps_basic?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Operating Cash Flow</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.operating_cash_flow?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Cash at End</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.cash_at_end?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">EBIT</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.ebit?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400">Dividends / Share</p>
                    <p className="font-mono mt-1 font-bold text-gray-800">
                      Rs. {selectedReport.dividends_per_share?.toLocaleString() || 'N/A'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-gray-200 bg-gray-50 flex justify-end gap-3">
              {selectedReport.needs_review && (
                <button
                  onClick={() => handleVerifyReport(selectedReport)}
                  className="px-5 py-2 bg-[#1A73E8] text-white text-[11px] font-bold uppercase tracking-wider shadow-sm hover:bg-blue-700 focus:outline-none transition-colors"
                >
                  Mark Verified
                </button>
              )}
              <button
                onClick={() => setSelectedReport(null)}
                className="px-5 py-2 border border-gray-300 text-gray-700 bg-white text-[11px] font-bold uppercase tracking-wider shadow-sm hover:bg-gray-100 focus:outline-none transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
