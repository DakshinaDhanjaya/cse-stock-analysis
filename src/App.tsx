import { useState } from 'react';
import {
  Activity,
  Award,
  BookOpen,
  Briefcase,
  Building2,
  Database,
  LayoutDashboard,
} from 'lucide-react';
import BacktestPage from './components/BacktestPage.js';
import CompanyExplorer from './components/CompanyExplorer.js';
import Dashboard from './components/Dashboard.js';
import DataCoveragePage from './components/DataCoveragePage.js';
import MethodologyPage from './components/MethodologyPage.js';
import PortfolioPage from './components/PortfolioPage.js';
import RecommendationsPage from './components/RecommendationsPage.js';
import { cn } from './lib/utils.js';

type NavTab =
  | 'dashboard'
  | 'explorer'
  | 'recommendations'
  | 'coverage'
  | 'portfolio'
  | 'backtest'
  | 'methodology';

type ExplorerTab = 'overview' | 'signal' | 'financials' | 'ingest' | 'valuation';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [explorerTarget, setExplorerTarget] = useState<{
    symbol?: string;
    tab?: ExplorerTab;
  }>({});

  const openExplorer = (symbol?: string, tab: ExplorerTab = 'overview') => {
    setExplorerTarget({ symbol, tab });
    setActiveTab('explorer');
  };

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'explorer', label: 'Explorer', icon: Building2 },
    { id: 'recommendations', label: 'Recommendations', icon: Award },
    { id: 'coverage', label: 'Data Coverage', icon: Database },
    { id: 'portfolio', label: 'Portfolio', icon: Briefcase },
    { id: 'backtest', label: 'Backtest', icon: Activity },
    { id: 'methodology', label: 'Methodology', icon: BookOpen },
  ];

  return (
    <div className="min-h-screen bg-[#F1F3F4] text-[#202124] font-sans flex flex-col">
      <nav className="min-h-12 bg-[#1A73E8] text-white flex flex-wrap items-center px-4 py-1.5 justify-between gap-2 shrink-0 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="bg-[#E8F0FE]/20 p-1.5 rounded text-white hidden sm:block">
            <LayoutDashboard size={18} />
          </div>
          <h1 className="text-sm font-bold tracking-tight uppercase">CSE Analyst</h1>
        </div>
        <div className="flex flex-wrap gap-1 text-[11px] font-bold uppercase tracking-wider">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={cn(
                  'flex items-center gap-1.5 px-2.5 py-1.5 rounded transition-colors',
                  activeTab === item.id
                    ? 'bg-white text-[#1A73E8] shadow-sm'
                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                )}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 space-y-6">
        {activeTab === 'dashboard' && (
          <Dashboard onExplore={(sym) => openExplorer(sym, 'overview')} />
        )}
        {activeTab === 'explorer' && (
          <CompanyExplorer
            initialSymbol={explorerTarget.symbol}
            initialTab={explorerTarget.tab}
            onOpenMethodology={() => setActiveTab('methodology')}
          />
        )}
        {activeTab === 'recommendations' && (
          <RecommendationsPage onSelectSymbol={(sym) => openExplorer(sym, 'signal')} />
        )}
        {activeTab === 'coverage' && (
          <DataCoveragePage onOpenExplorer={(sym) => openExplorer(sym, 'financials')} />
        )}
        {activeTab === 'portfolio' && (
          <PortfolioPage onSelectSymbol={(sym) => openExplorer(sym, 'signal')} />
        )}
        {activeTab === 'backtest' && <BacktestPage />}
        {activeTab === 'methodology' && <MethodologyPage />}
      </main>

      <footer className="bg-white border-t border-gray-200 px-4 py-2.5 flex flex-col md:flex-row items-center justify-between gap-2 text-[10px] text-gray-500 mt-auto shrink-0">
        <span className="font-mono uppercase font-bold text-gray-600">
          CSE Analyst • Local SQLite Edition
        </span>
        <span className="text-center md:text-right">
          Rule-based educational research tool for personal use only, not licensed investment advice. Data is delayed and from unofficial sources; verify with official CSE and company filings.
        </span>
      </footer>
    </div>
  );
}
