import { AlertTriangle } from 'lucide-react';

export function ratingBadgeClass(rating: string): string {
  switch (rating) {
    case 'Strong Buy':
      return 'bg-emerald-600 text-white border-emerald-700';
    case 'Buy':
      return 'bg-green-100 text-green-800 border-green-300';
    case 'Hold':
      return 'bg-amber-100 text-amber-800 border-amber-300';
    case 'Sell':
      return 'bg-orange-100 text-orange-800 border-orange-300';
    case 'Strong Sell':
      return 'bg-red-600 text-white border-red-700';
    default:
      return 'bg-gray-100 text-gray-600 border-gray-300';
  }
}

export default function DisclaimerBanner() {
  return (
    <div className="bg-amber-50 border border-amber-200 px-3 py-2 text-[10px] font-mono text-amber-900 flex items-start gap-2">
      <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
      <span>
        EDUCATIONAL RESEARCH ONLY: This rule-based quantitative output is for personal use and is
        not licensed investment advice. Market data is delayed and sourced from unofficial endpoints;
        always verify figures against official CSE announcements and company filings.
      </span>
    </div>
  );
}
