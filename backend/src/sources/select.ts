/**
 * Orchestration: geometry, then weather, then a decision.
 *
 * The whole flow in one place, so the cost of a request is readable:
 *
 *   warm  -> 2 upstream requests  (multi-model series + the winner's `current`)
 *   cold  -> 2, plus one small probe per model never seen at this location
 *
 * Everything decided here is decided by `score.ts`, which is pure. This module
 * only does I/O and assembly.
 */
import {
  currentConditionsUrl,
  multiModelForecastUrl,
  type Coordinates,
} from '../openmeteo/endpoints';
import { fetchOpenMeteo } from '../openmeteo/fetch';
import type { RawForecastResponse } from '../openmeteo/raw.types';
import { normalizeForecast } from '../normalize/forecast';
import type { Forecast, RankedForecast, SourceCandidate } from '../types/domain';
import type { FieldGap, Result } from '../types/result';
import { err, ok } from '../types/result';
import { modelById } from './catalog';
import { geometryFor, type SourceGeometry } from './geometry';
import { resolvePlace } from './place';
import { assessAgreement, rankCandidates } from './score';
import { splitMultiModel, withCurrent } from './split';

/**
 * How many models go into the multi-model request.
 *
 * Every extra model widens a single request rather than adding one, so this is
 * bounded by payload size and by how many sources are worth showing, not by the
 * burst limit. Six is the point past which the additions are all coarse global
 * models that cannot win.
 */
export const MAX_MODELS_PER_REQUEST = 6;

/**
 * The wall-clock hour at the location, as Open-Meteo writes its series times.
 *
 * With `timezone=auto` the hourly `time` values are LOCAL and carry no offset
 * suffix, so they cannot be compared against a UTC instant. Doing that compared
 * the sources at the wrong hour — at Karachi it read the afternoon peak while
 * reporting the evening value, a discrepancy of several degrees between the
 * temperature shown and the source credited for it.
 */
export function localHourKey(now: Date, utcOffsetSeconds: number): string {
  return new Date(now.getTime() + utcOffsetSeconds * 1000).toISOString().slice(0, 13);
}

/**
 * The reading the sources are compared on.
 *
 * Returns null rather than substituting a nearby hour: this value is shown
 * beside each source in the ranking, so a silent fallback would be a number
 * attributed to an hour it did not describe.
 */
function temperatureAtCurrentHour(
  series: { time: string; temperatureC: number | null }[],
  hourKey: string,
): number | null {
  return series.find((p) => p.time.slice(0, 13) === hourKey)?.temperatureC ?? null;
}

function unavailableCandidate(geometry: SourceGeometry): SourceCandidate | null {
  const model = modelById(geometry.modelId);
  if (!model) return null;
  return {
    id: model.id,
    label: model.label,
    provider: model.provider,
    gridLatitude: geometry.gridLatitude,
    gridLongitude: geometry.gridLongitude,
    gridDistanceKm: geometry.gridDistanceKm,
    nativeResolutionKm: model.nativeResolutionKm,
    effectiveRadiusKm: null,
    gaps: [],
    temperatureC: null,
    score: null,
    status: 'unavailable',
    note: geometry.note,
  };
}

export interface SelectOptions {
  userNamed?: string | null;
  geocoded?: string | null;
  forecastDays?: number;
  /** Injectable so tests are not at the mercy of the wall clock. */
  now?: () => Date;
}

/**
 * Fetch from every viable model and return the best one's forecast.
 *
 * The returned `forecast` is the winner's, verbatim. Nothing is averaged across
 * sources — a blended reading would be a number no API ever returned.
 */
export async function selectBestForecast(
  coords: Coordinates,
  options: SelectOptions = {},
): Promise<Result<RankedForecast>> {
  const now = options.now ?? (() => new Date());

  const { geometry } = await geometryFor(coords);

  const live = geometry
    .filter((g) => g.gridDistanceKm !== null)
    .sort((a, b) => a.gridDistanceKm! - b.gridDistanceKm!)
    .slice(0, MAX_MODELS_PER_REQUEST);

  const dead = geometry.filter((g) => !live.includes(g));

  if (live.length === 0) {
    return err({
      kind: 'upstream',
      status: 503,
      reason: 'no forecast model answered for this location',
    });
  }

  const modelIds = live.map((g) => g.modelId);
  const raw = await fetchOpenMeteo<RawForecastResponse>(
    multiModelForecastUrl(coords, modelIds, options.forecastDays ?? 7),
  );
  if (!raw.ok) return err(raw.error);

  const perModel = splitMultiModel(raw.value, modelIds);
  const nowIso = now().toISOString();

  const normalized = new Map<string, { forecast: Forecast; gaps: FieldGap[] }>();
  const candidates: SourceCandidate[] = [];

  for (const geo of live) {
    const model = modelById(geo.modelId)!;
    const slice = perModel.get(geo.modelId);

    if (!slice) {
      candidates.push({ ...unavailableCandidate(geo)!, note: 'no series returned for this model' });
      continue;
    }

    // `normalizeForecast` requires a `current` block; the multi-model response
    // has none by design, so a placeholder is supplied here and replaced with
    // the winner's real `current` after the decision is made.
    const result = normalizeForecast({ ...slice, current: { time: nowIso, interval: 0 } });
    if (!result.ok) {
      candidates.push({ ...unavailableCandidate(geo)!, note: 'response could not be normalized' });
      continue;
    }

    normalized.set(geo.modelId, { forecast: result.value, gaps: result.gaps });

    // Gaps for `current` are an artefact of that placeholder, not of the model.
    const gaps = result.gaps.filter((g) => !g.path.startsWith('current.'));

    candidates.push({
      id: model.id,
      label: model.label,
      provider: model.provider,
      gridLatitude: geo.gridLatitude,
      gridLongitude: geo.gridLongitude,
      gridDistanceKm: geo.gridDistanceKm,
      nativeResolutionKm: model.nativeResolutionKm,
      effectiveRadiusKm: geo.gridDistanceKm! + model.nativeResolutionKm / 2,
      gaps,
      temperatureC: temperatureAtCurrentHour(
        result.value.hourly,
        localHourKey(now(), result.value.location.utcOffsetSeconds),
      ),
      score: null,
      status: 'candidate',
      note: null,
    });
  }

  for (const geo of dead) {
    const c = unavailableCandidate(geo);
    if (!c) continue;
    // A model can be absent for two quite different reasons, and conflating
    // them would misreport the system's own behaviour: it either failed, or it
    // was simply further away than the models that filled the request.
    candidates.push(
      geo.gridDistanceKm === null
        ? c
        : { ...c, note: `not consulted — beyond the nearest ${MAX_MODELS_PER_REQUEST}` },
    );
  }

  const ranked = rankCandidates(candidates);
  const winner = ranked.find((c) => c.status === 'selected');

  if (!winner) {
    return err({
      kind: 'upstream',
      status: 503,
      reason: 'every forecast model for this location was unusable',
    });
  }

  const winnerNormalized = normalized.get(winner.id)!;
  let forecast = winnerNormalized.forecast;
  let gaps = winnerNormalized.gaps;

  // Second and final upstream request: real current conditions, pinned to the
  // winner, because a multi-model request cannot return `current` per model.
  const currentRaw = await fetchOpenMeteo<RawForecastResponse>(
    currentConditionsUrl(coords, winner.id),
  );
  if (currentRaw.ok && currentRaw.value.current) {
    const merged = normalizeForecast(withCurrent(perModel.get(winner.id)!, currentRaw.value));
    if (merged.ok) {
      forecast = merged.value;
      gaps = merged.gaps;
    }
  } else {
    // Rather than show a placeholder as if it were a reading, the current block
    // is recorded as missing. The UI says "we don't have this".
    gaps = [...gaps.filter((g) => !g.path.startsWith('current.')), {
      path: 'current',
      reason: 'absent-from-response',
    }];
  }

  const { agreement } = summarize(ranked);

  return ok(
    {
      forecast,
      sources: {
        requested: { latitude: coords.latitude, longitude: coords.longitude },
        place: resolvePlace(coords, {
          userNamed: options.userNamed ?? null,
          geocoded: options.geocoded ?? null,
          timezone: forecast.location.timezone,
        }),
        selected: winner,
        candidates: ranked,
        agreement,
      },
    },
    gaps,
  );
}

/**
 * The agreement summary for the payload.
 *
 * Derived from the ranked list rather than threaded through the ranking, so it
 * always describes the sources that actually survived rejection.
 */
function summarize(ranked: SourceCandidate[]) {
  const readings = ranked
    .filter((c) => c.status === 'selected' || c.status === 'candidate')
    .filter((c) => c.temperatureC !== null)
    .map((c) => ({ id: c.id, temperatureC: c.temperatureC as number }));

  return assessAgreement(readings);
}
