/**
 * `GET /api/forecast/best?lat=&lon=[&name=]`
 *
 * A sibling of `createCachedResource` rather than an option on it. That factory
 * is single-URL by design — validate, one fetch, one normalize — and the
 * multi-source flow is a genuinely different shape. A flag on the factory would
 * have made both harder to read.
 */
import type { Request, Response } from 'express';
import { TtlCache, coordKey } from '../cache/ttlCache';
import { selectBestForecast } from '../sources/select';
import type { RankedForecast } from '../types/domain';
import type { FieldGap } from '../types/result';
import { parseCoordinates } from './params';
import { sendError, sendSuccess } from './respond';

/** Matches the single-source forecast TTL; the weather is no fresher. */
export const BEST_FORECAST_TTL_MS = 10 * 60 * 1000;

interface CachedPayload {
  data: RankedForecast;
  gaps: FieldGap[];
}

const cache = new TtlCache<CachedPayload>(BEST_FORECAST_TTL_MS);

export const bestForecastCache = cache;

export async function bestForecastHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as Record<string, unknown>;
  const coords = parseCoordinates(query);
  if (!coords.ok) {
    sendError(res, coords.error);
    return;
  }

  // The label the user gave this place, if any. It never affects which source
  // wins, so it stays out of the cache key.
  const userNamed = typeof query['name'] === 'string' ? query['name'] : null;

  const key = coordKey('forecast-best', coords.value.latitude, coords.value.longitude);

  const cached = cache.get(key);
  if (cached) {
    sendSuccess(
      res,
      withPlaceName(cached.data, userNamed),
      cached.gaps,
      { hit: true, maxAgeSeconds: cache.ttlSecondsFor(key) },
    );
    return;
  }

  const selected = await selectBestForecast(coords.value, { userNamed });
  if (!selected.ok) {
    sendError(res, selected.error);
    return;
  }

  cache.set(key, { data: selected.value, gaps: selected.gaps });
  sendSuccess(res, selected.value, selected.gaps, {
    hit: false,
    maxAgeSeconds: Math.round(BEST_FORECAST_TTL_MS / 1000),
  });
}

/**
 * Re-apply the caller's own name to a cached payload.
 *
 * Two people at the same coordinates may call the place different things, and
 * neither should be served the other's label out of the cache.
 */
function withPlaceName(data: RankedForecast, userNamed: string | null): RankedForecast {
  if (!userNamed?.trim()) return data;
  return {
    ...data,
    sources: {
      ...data.sources,
      place: { ...data.sources.place, label: userNamed.trim(), source: 'user-named' },
    },
  };
}
