/**
 * Choosing which forecast model to believe.
 *
 * Pure: no network, no clock, no I/O. Every decision this module makes is a
 * function of values that came back in an API response, which is what lets the
 * whole selector be tested offline against fixtures.
 *
 * This is deliberately arithmetic rather than a language model. The inputs are
 * a distance, a documented constant and a median; an LLM would be slower,
 * non-reproducible, and would put hallucination risk directly in the path of a
 * displayed number — which the project's data rule forbids outright.
 */
import type { FieldGap } from '../types/result';
import type { SourceAgreement, SourceCandidate } from '../types/domain';

/**
 * Field paths without which a weather screen is not worth drawing.
 *
 * A source missing one of these is `unavailable`, not merely penalised. There
 * is no sensible interface built on a forecast with no temperature.
 */
export const CRITICAL_PATHS: readonly string[] = [
  'current.temperatureC',
  'hourly.temperatureC',
];

/**
 * How many field paths the normalizer tracks, used to turn a gap count into a
 * fraction. Counted from the paths `normalizeForecast` can record.
 */
export const TRACKED_FIELD_COUNT = 22;

/**
 * How hard incompleteness is punished, as a multiple of effective radius.
 *
 * At 1.0, a source missing a tenth of the tracked fields is scored as if it
 * were a tenth further away.
 *
 * An earlier design added a flat penalty in kilometres per missing field. That
 * was wrong and is worth recording: a fixed +10 km makes one missing field
 * dominate at close range and vanish at long range, which is backwards. It also
 * produced a demonstrably bad pick at London, where AROME answers from 0.35 km
 * on a 1.5 km grid — four times tighter around the user than the alternative —
 * and lost over one missing field out of twenty-two.
 */
export const GAP_WEIGHT = 1.0;

/** Never reject on a spread tighter than this, however tight the cluster. */
export const OUTLIER_FLOOR_C = 2.5;

/** Multiples of median absolute deviation beyond which a reading is an outlier. */
export const OUTLIER_MAD_K = 3.0;

/** Below this many answering sources, consensus is not a meaningful idea. */
export const MIN_CONSENSUS_SOURCES = 3;

export function median(values: number[]): number {
  if (values.length === 0) throw new Error('median of empty list');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/**
 * Median absolute deviation.
 *
 * Used instead of standard deviation because the thing being detected is a
 * single wild reading, and a wild reading inflates a standard deviation enough
 * to hide itself. MAD does not move.
 */
export function medianAbsoluteDeviation(values: number[]): number {
  const m = median(values);
  return median(values.map((v) => Math.abs(v - m)));
}

export function hasCriticalGap(gaps: FieldGap[]): boolean {
  return gaps.some((g) => CRITICAL_PATHS.includes(g.path));
}

/** Grid distance plus half the cell width. See `scoreOf` for why. */
export function effectiveRadiusKm(gridDistanceKm: number, nativeResolutionKm: number): number {
  return gridDistanceKm + nativeResolutionKm / 2;
}

/**
 * Lower is better.
 *
 * Half the cell width is added because proximity to a cell *centre* overstates
 * how local a coarse model is: a 25 km cell centred 1 km away still describes
 * 25 km of averaged terrain. The gap term is proportional so that completeness
 * can never beat a materially better spatial match.
 */
export function scoreOf(
  gridDistanceKm: number,
  nativeResolutionKm: number,
  gapCount: number,
): number {
  const radius = effectiveRadiusKm(gridDistanceKm, nativeResolutionKm);
  const gapFraction = Math.min(1, gapCount / TRACKED_FIELD_COUNT);
  return radius * (1 + gapFraction * GAP_WEIGHT);
}

/**
 * The consensus check.
 *
 * Returns the agreement summary and the ids to reject. Threshold adapts to the
 * spread actually present: a fixed degree threshold would encode a climate
 * assumption, since 3 °C of disagreement is enormous on a stable tropical night
 * and unremarkable during a frontal passage.
 */
export function assessAgreement(
  readings: { id: string; temperatureC: number }[],
): { agreement: SourceAgreement | null; rejectedIds: Set<string> } {
  if (readings.length < MIN_CONSENSUS_SOURCES) {
    return { agreement: null, rejectedIds: new Set() };
  }

  const temps = readings.map((r) => r.temperatureC);
  const m = median(temps);
  const thresholdC = Math.max(OUTLIER_FLOOR_C, OUTLIER_MAD_K * medianAbsoluteDeviation(temps));

  const rejectedIds = new Set(
    readings.filter((r) => Math.abs(r.temperatureC - m) > thresholdC).map((r) => r.id),
  );

  // If everything disagrees with everything, there is no cluster to be an
  // outlier from. Reject nothing and report the spread instead — a real reading
  // with a stated caveat beats refusing to show a number.
  if (rejectedIds.size >= readings.length - 1) rejectedIds.clear();

  const kept = readings.filter((r) => !rejectedIds.has(r.id)).map((r) => r.temperatureC);

  return {
    agreement: {
      field: 'temperatureC',
      sourceCount: kept.length,
      medianC: round1(m),
      minC: round1(Math.min(...kept)),
      maxC: round1(Math.max(...kept)),
      spreadC: round1(Math.max(...kept) - Math.min(...kept)),
      thresholdC: round1(thresholdC),
    },
    rejectedIds,
  };
}

/**
 * Rank candidates and mark exactly one `selected`.
 *
 * Input candidates carry their measured geometry and gaps; this assigns status,
 * score, notes and order. Sources that never answered, that lack a critical
 * field, or that failed the consensus check are ordered after the live ones but
 * are never dropped.
 */
export function rankCandidates(candidates: SourceCandidate[]): SourceCandidate[] {
  const readings = candidates
    .filter((c) => c.status !== 'unavailable' && c.temperatureC !== null && !hasCriticalGap(c.gaps))
    .map((c) => ({ id: c.id, temperatureC: c.temperatureC as number }));

  const { rejectedIds } = assessAgreement(readings);

  const scored = candidates.map((c): SourceCandidate => {
    if (c.status === 'unavailable' || c.gridDistanceKm === null) {
      return { ...c, score: null, status: 'unavailable' };
    }
    if (hasCriticalGap(c.gaps)) {
      return {
        ...c,
        score: null,
        status: 'unavailable',
        note: 'no temperature in this source’s response',
      };
    }
    const score = scoreOf(c.gridDistanceKm, c.nativeResolutionKm, c.gaps.length);
    if (rejectedIds.has(c.id)) {
      return { ...c, score, status: 'rejected-outlier' };
    }
    return { ...c, score, status: 'candidate' };
  });

  const order = (c: SourceCandidate): number =>
    c.status === 'unavailable' ? 2 : c.status === 'rejected-outlier' ? 1 : 0;

  scored.sort((a, b) => {
    const byStatus = order(a) - order(b);
    if (byStatus !== 0) return byStatus;
    return (a.score ?? Infinity) - (b.score ?? Infinity);
  });

  const winner = scored.find((c) => c.status === 'candidate');
  if (winner) winner.status = 'selected';

  return scored;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
