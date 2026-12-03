import type { CalibrationBasis, CalibrationRecord, Rating, ScoreRecord } from '../types.js';

export const FIXED_RATING_CUTOFFS = {
  strong_buy: 75,
  buy: 60,
  hold: 40,
  sell: 25,
};

const RATING_ORDER: Rating[] = ['Strong Sell', 'Sell', 'Hold', 'Buy', 'Strong Buy'];

export function scoreToFixedRating(score: number): Rating {
  if (score >= FIXED_RATING_CUTOFFS.strong_buy) return 'Strong Buy';
  if (score >= FIXED_RATING_CUTOFFS.buy) return 'Buy';
  if (score >= FIXED_RATING_CUTOFFS.hold) return 'Hold';
  if (score >= FIXED_RATING_CUTOFFS.sell) return 'Sell';
  return 'Strong Sell';
}

export function capRatingAt(rating: Rating, maxRating: Rating): Rating {
  const rIdx = RATING_ORDER.indexOf(rating);
  const mIdx = RATING_ORDER.indexOf(maxRating);
  if (rIdx === -1 || mIdx === -1) return rating;
  return rIdx > mIdx ? maxRating : rating;
}

export function percentileValue(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

export function emptyDistribution(): Record<Rating, number> {
  return {
    'Strong Buy': 0,
    Buy: 0,
    Hold: 0,
    Sell: 0,
    'Strong Sell': 0,
    'Insufficient data': 0,
  };
}

export function applyOverridesToRating(
  preOverrideRating: Rating,
  flags: string[]
): { rating: Rating; overrides: string[] } {
  if (preOverrideRating === 'Insufficient data') {
    return { rating: 'Insufficient data', overrides: [] };
  }

  let rating: Rating = preOverrideRating;
  const overrides: string[] = [];

  const holdReasons: string[] = [];
  if (flags.includes('Negative Equity')) holdReasons.push('Negative shareholders equity');
  if (flags.includes('Altman Distress Zone')) holdReasons.push("Altman Z'' in distress zone (< 1.1)");
  if (flags.includes('Weak Piotroski Score')) holdReasons.push('Weak Piotroski F-Score (<= 2/9)');
  if (flags.includes('Going Concern / Audit Flag')) holdReasons.push('Going concern / audit flag');

  if (holdReasons.length > 0) {
    const before = rating;
    rating = capRatingAt(rating, 'Hold');
    if (rating !== before) {
      overrides.push(`Rating capped because ${holdReasons.join('; ')} (${before} -> ${rating})`);
    } else {
      overrides.push(`Hold cap active because ${holdReasons.join('; ')}`);
    }
  }

  if (flags.includes('Illiquid')) {
    const before = rating;
    rating = capRatingAt(rating, 'Buy');
    if (rating !== before) {
      overrides.push(`Rating capped because stock is Illiquid (${before} -> ${rating})`);
    } else {
      overrides.push('Illiquid cap active (max rating Buy)');
    }
  }

  return { rating, overrides };
}

function applyPercentileGuardrails(rawRating: Rating, composite: number): Rating {
  let rating = rawRating;
  if (rating === 'Strong Buy' && composite < 60) {
    rating = 'Buy';
  }
  if (rating === 'Buy' && composite < 50) {
    rating = 'Hold';
  }
  if (rating === 'Strong Sell' && composite > 45) {
    rating = 'Sell';
  }
  if (rating === 'Sell' && composite > 55) {
    rating = 'Hold';
  }
  return rating;
}

export function isScoreRatingEligible(s: ScoreRecord): boolean {
  if (s.composite === null || !Number.isFinite(s.composite)) return false;
  if (s.rating === 'Insufficient data') return false;
  if (s.drivers?.rating_eligible === false) return false;
  return true;
}

export function calibrateUniverseRatings(
  scores: ScoreRecord[],
  nowIso?: string
): { scores: ScoreRecord[]; calibration: CalibrationRecord } {
  const computedAt = nowIso ?? new Date().toISOString();
  const rated = scores.filter(isScoreRatingEligible);

  const fixedDist = emptyDistribution();
  for (const s of rated) {
    const r = scoreToFixedRating(s.composite!);
    fixedDist[r] += 1;
  }

  const ratedCount = rated.length;
  let usePercentile = false;
  if (ratedCount >= 5) {
    const maxShare = Math.max(
      fixedDist['Strong Buy'],
      fixedDist['Buy'],
      fixedDist['Hold'],
      fixedDist['Sell'],
      fixedDist['Strong Sell']
    ) / ratedCount;
    const buySellShare = (fixedDist['Buy'] + fixedDist['Sell']) / ratedCount;
    if (maxShare > 0.6 || buySellShare < 0.1) {
      usePercentile = true;
    }
  }

  const basis: CalibrationBasis = usePercentile ? 'percentile' : 'fixed';
  const sortedComposites = rated.map((s) => s.composite!).sort((a, b) => a - b);

  const cutoffs = usePercentile
    ? {
        strong_buy: Number(percentileValue(sortedComposites, 0.9).toFixed(2)),
        buy: Number(percentileValue(sortedComposites, 0.7).toFixed(2)),
        hold: Number(percentileValue(sortedComposites, 0.3).toFixed(2)),
        sell: Number(percentileValue(sortedComposites, 0.1).toFixed(2)),
      }
    : { ...FIXED_RATING_CUTOFFS };

  const finalDistribution = emptyDistribution();
  const updatedScores: ScoreRecord[] = scores.map((s) => {
    if (!isScoreRatingEligible(s) || s.composite === null) {
      finalDistribution['Insufficient data'] += 1;
      return {
        ...s,
        composite: null,
        rating: 'Insufficient data',
        drivers: {
          ...s.drivers,
          rating_eligible: false,
          calibration_basis: basis,
          pre_override_rating: 'Insufficient data',
        },
      };
    }

    const comp = s.composite;
    let calibratedRating: Rating;
    if (!usePercentile) {
      calibratedRating = scoreToFixedRating(comp);
    } else {
      let pctRating: Rating;
      if (comp > cutoffs.strong_buy) pctRating = 'Strong Buy';
      else if (comp >= cutoffs.buy) pctRating = 'Buy';
      else if (comp >= cutoffs.hold) pctRating = 'Hold';
      else if (comp >= cutoffs.sell) pctRating = 'Sell';
      else pctRating = 'Strong Sell';

      calibratedRating = applyPercentileGuardrails(pctRating, comp);
    }

    const { rating: finalRating, overrides } = applyOverridesToRating(calibratedRating, s.flags);
    finalDistribution[finalRating] += 1;

    return {
      ...s,
      rating: finalRating,
      drivers: {
        ...s.drivers,
        overrides,
        calibration_basis: basis,
        pre_override_rating: calibratedRating,
      },
    };
  });

  return {
    scores: updatedScores,
    calibration: {
      active_basis: basis,
      cutoffs,
      distribution: finalDistribution,
      computed_at: computedAt,
    },
  };
}
