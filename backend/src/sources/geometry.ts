/**
 * Discovering which grid cell each model answers from.
 *
 * This is the idea the whole design rests on. A model's grid cell for a given
 * coordinate is fixed geometry — it is a property of that model's grid, not of
 * today's weather — so it can be discovered once and cached for a month, while
 * the weather itself is refetched every ten minutes.
 *
 * That split is what takes the steady state down to two upstream requests per
 * location per refresh, from the eleven a naive fan-out would need. Measured,
 * the naive version took 20.7 s and silently lost the best model for the
 * region to throttling.
 */
import { cacheFile, DiskCache } from '../cache/diskCache';
import type { Coordinates } from '../openmeteo/endpoints';
import { geometryProbeUrl } from '../openmeteo/endpoints';
import { fetchOpenMeteo } from '../openmeteo/fetch';
import type { RawForecastResponse } from '../openmeteo/raw.types';
import type { SourceModel } from './catalog';
import { candidatesFor } from './catalog';
import { haversineKm } from './distance';

/** Grid geometry does not change. A month is conservative. */
export const GEOMETRY_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * A model that declined to answer is retried sooner than one that did.
 *
 * "No domain here" is permanent and could be cached for a month, but a timeout
 * is temporary and looks identical from here. An hour is short enough that an
 * outage heals on its own and long enough that a genuinely absent domain is not
 * re-probed on every request.
 */
export const UNAVAILABLE_TTL_MS = 60 * 60 * 1000;

/**
 * Open-Meteo throttles past roughly five requests in a burst, silently and with
 * no rate-limit headers: measured, requests 1-5 returned in 0.5-1.5 s while 6
 * and 7 timed out at 30 s. Three leaves headroom for the weather request that
 * follows.
 */
export const PROBE_CONCURRENCY = 3;

export interface SourceGeometry {
  modelId: string;
  /** Null when the model has no domain at this point, or did not answer. */
  gridLatitude: number | null;
  gridLongitude: number | null;
  gridDistanceKm: number | null;
  /** Why it has no geometry, when it has none. */
  note: string | null;
}

const geometryCache = new DiskCache<SourceGeometry>(
  cacheFile('geometry.json'),
  GEOMETRY_TTL_MS,
);

/** Negative results, held briefly. See `UNAVAILABLE_TTL_MS`. */
const shortLivedCache = new DiskCache<SourceGeometry>(
  cacheFile('geometry-unavailable.json'),
  UNAVAILABLE_TTL_MS,
);

/**
 * Keyed on coordinates rounded to 2dp (~1.1 km).
 *
 * Coarser than a grid cell of the finest model in the catalog (1.5 km), which
 * is the point: two requests from the same street should reuse one probe.
 */
function geometryKey(modelId: string, { latitude, longitude }: Coordinates): string {
  return `${modelId}:${latitude.toFixed(2)}:${longitude.toFixed(2)}`;
}

/** Run tasks with a fixed ceiling on how many are in flight at once. */
async function withConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await task(items[index]!);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function probe(model: SourceModel, coords: Coordinates): Promise<SourceGeometry> {
  const raw = await fetchOpenMeteo<RawForecastResponse>(geometryProbeUrl(coords, model.id));

  if (!raw.ok) {
    // An out-of-domain model answers `{error:true, reason:"No data is available
    // for this location"}`, which `fetchOpenMeteo` has already turned into a
    // typed error. Coverage is therefore discovered, never hardcoded.
    const note =
      raw.error.kind === 'bad-request'
        ? raw.error.detail
        : raw.error.kind === 'timeout'
          ? `no response within ${raw.error.timeoutMs}ms`
          : raw.error.kind;
    return { modelId: model.id, gridLatitude: null, gridLongitude: null, gridDistanceKm: null, note };
  }

  const { latitude, longitude } = raw.value;
  return {
    modelId: model.id,
    gridLatitude: latitude,
    gridLongitude: longitude,
    gridDistanceKm: haversineKm(coords, { latitude, longitude }),
    note: null,
  };
}

/**
 * Geometry for every model worth asking about this point.
 *
 * Cached entries cost nothing. Only the unknown ones are probed, throttled, and
 * written back in a single cache write.
 */
export async function geometryFor(
  coords: Coordinates,
): Promise<{ geometry: SourceGeometry[]; probed: number }> {
  const models = candidatesFor(coords.latitude, coords.longitude);

  const cached: SourceGeometry[] = [];
  const unknown: SourceModel[] = [];

  for (const model of models) {
    const key = geometryKey(model.id, coords);
    // Both caches, or a model that has no domain here gets re-probed on every
    // request and burns the burst budget that the live models need.
    const hit = geometryCache.get(key) ?? shortLivedCache.get(key);
    if (hit) cached.push(hit);
    else unknown.push(model);
  }

  if (unknown.length === 0) return { geometry: cached, probed: 0 };

  const discovered = await withConcurrency(unknown, PROBE_CONCURRENCY, (m) => probe(m, coords));

  // A model that answered gets the long TTL; one that didn't is retried sooner,
  // because a timeout and an absent domain are indistinguishable from here.
  const durable = discovered.filter((g) => g.gridLatitude !== null);
  const transient = discovered.filter((g) => g.gridLatitude === null);

  if (durable.length > 0) {
    geometryCache.setMany(durable.map((g) => [geometryKey(g.modelId, coords), g] as const));
  }
  for (const g of transient) {
    shortLivedCache.set(geometryKey(g.modelId, coords), g);
  }

  return { geometry: [...cached, ...discovered], probed: discovered.length };
}

/** Exposed for tests and the verify script. */
export const caches = { geometry: geometryCache, unavailable: shortLivedCache };
