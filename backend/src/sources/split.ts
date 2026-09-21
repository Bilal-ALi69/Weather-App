/**
 * Splitting a multi-model Open-Meteo response into per-model responses.
 *
 * Asking for several models in one request is what keeps this feature within
 * Open-Meteo's burst limit, but it changes the response shape: every series key
 * gains a model suffix.
 *
 *     hourly: { time, temperature_2m_icon_d2, temperature_2m_ecmwf_ifs025, ... }
 *     daily:  { time, weather_code_icon_d2,   weather_code_ecmwf_ifs025,   ... }
 *
 * This module converts one such response back into N objects each shaped
 * exactly like an ordinary single-model response, so `normalizeForecast` can
 * consume them unchanged.
 *
 * Two things the API does that this has to handle:
 *
 * 1. `current` does NOT support multiple models. It returns one unsuffixed
 *    block, from the first model requested, with nothing indicating which. It
 *    is therefore dropped here and fetched separately, pinned to the winner.
 *    Carrying it through would attribute one model's reading to all of them.
 *
 * 2. The top-level `latitude`/`longitude`/`elevation` likewise describe only the
 *    first model's grid cell. Per-model geometry comes from `geometry.ts`.
 */
import type { RawForecastResponse } from '../openmeteo/raw.types';

type SeriesBlock = Record<string, unknown> & { time: string[] };

/**
 * Strip `_<modelId>` from the keys belonging to one model, dropping the rest.
 *
 * Suffix matching is exact and anchored at the end, because model ids overlap
 * as substrings — `gfs_global` and `gfs_hrrr` share a prefix, and a naive
 * `includes` would cross-contaminate two models' series.
 */
function seriesForModel(block: SeriesBlock | undefined, modelId: string): SeriesBlock | undefined {
  if (!block) return undefined;

  const suffix = `_${modelId}`;
  const out: Record<string, unknown> = { time: block.time };
  let matched = 0;

  for (const [key, value] of Object.entries(block)) {
    if (key === 'time') continue;
    if (!key.endsWith(suffix)) continue;
    out[key.slice(0, -suffix.length)] = value;
    matched += 1;
  }

  // No keys for this model at all means it contributed nothing to the response.
  // Returning an empty block would look like "present but all null", which is a
  // different and much less honest claim than "absent".
  return matched === 0 ? undefined : (out as SeriesBlock);
}

/**
 * Units come back unsuffixed and shared across models, because a unit is a
 * property of the field rather than of the model that produced it.
 */
export function splitMultiModel(
  raw: RawForecastResponse,
  modelIds: readonly string[],
): Map<string, RawForecastResponse> {
  const out = new Map<string, RawForecastResponse>();

  for (const id of modelIds) {
    const hourly = seriesForModel(raw.hourly as SeriesBlock | undefined, id);
    const daily = seriesForModel(raw.daily as SeriesBlock | undefined, id);

    // A model with neither series is one the API declined to answer for.
    if (!hourly && !daily) continue;

    out.set(id, {
      latitude: raw.latitude,
      longitude: raw.longitude,
      timezone: raw.timezone,
      timezone_abbreviation: raw.timezone_abbreviation,
      utc_offset_seconds: raw.utc_offset_seconds,
      ...(raw.elevation !== undefined ? { elevation: raw.elevation } : {}),
      generationtime_ms: raw.generationtime_ms,
      ...(raw.hourly_units ? { hourly_units: raw.hourly_units } : {}),
      ...(raw.daily_units ? { daily_units: raw.daily_units } : {}),
      hourly: hourly as RawForecastResponse['hourly'],
      daily: daily as RawForecastResponse['daily'],
    });
  }

  return out;
}

/**
 * Graft a separately-fetched `current` block onto the winner's response.
 *
 * Kept explicit rather than folded into the split, so that a response carrying
 * `current` is always one that was fetched pinned to a single model.
 */
export function withCurrent(
  base: RawForecastResponse,
  currentSource: RawForecastResponse,
): RawForecastResponse {
  return {
    ...base,
    latitude: currentSource.latitude,
    longitude: currentSource.longitude,
    ...(currentSource.elevation !== undefined ? { elevation: currentSource.elevation } : {}),
    ...(currentSource.current_units ? { current_units: currentSource.current_units } : {}),
    current: currentSource.current,
  };
}
