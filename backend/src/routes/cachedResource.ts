import type { Request, Response } from 'express';
import { TtlCache, coordKey } from '../cache/ttlCache';
import type { Coordinates } from '../openmeteo/endpoints';
import { fetchOpenMeteo } from '../openmeteo/fetch';
import type { FieldGap, Result } from '../types/result';
import { parseCoordinates } from './params';
import { sendError, sendSuccess } from './respond';

interface CachedPayload<T> {
  data: T;
  gaps: FieldGap[];
}

interface ResourceSpec<TRaw, TOut> {
  /** Cache key namespace, also the log label. */
  name: string;
  ttlMs: number;
  url: (coords: Coordinates) => string;
  normalize: (raw: TRaw) => Result<TOut>;
}

/**
 * Builds a coordinate-keyed route: validate -> cache lookup -> fetch -> normalize.
 *
 * Only normalized payloads are cached, never raw responses — a cache hit and a
 * cache miss therefore produce byte-identical bodies, which is what makes the
 * X-Cache header trustworthy as a verification signal.
 */
export function createCachedResource<TRaw, TOut>(spec: ResourceSpec<TRaw, TOut>) {
  const cache = new TtlCache<CachedPayload<TOut>>(spec.ttlMs);

  return {
    cache,
    handler: async (req: Request, res: Response): Promise<void> => {
      const coords = parseCoordinates(req.query as Record<string, unknown>);
      if (!coords.ok) {
        sendError(res, coords.error);
        return;
      }

      const key = coordKey(spec.name, coords.value.latitude, coords.value.longitude);

      const cached = cache.get(key);
      if (cached) {
        sendSuccess(res, cached.data, cached.gaps, {
          hit: true,
          maxAgeSeconds: cache.ttlSecondsFor(key),
        });
        return;
      }

      const raw = await fetchOpenMeteo<TRaw>(spec.url(coords.value));
      if (!raw.ok) {
        sendError(res, raw.error);
        return;
      }

      const normalized = spec.normalize(raw.value);
      if (!normalized.ok) {
        sendError(res, normalized.error);
        return;
      }

      cache.set(key, { data: normalized.value, gaps: normalized.gaps });
      sendSuccess(res, normalized.value, normalized.gaps, {
        hit: false,
        maxAgeSeconds: Math.round(spec.ttlMs / 1000),
      });
    },
  };
}
