import type { Request, Response } from 'express';
import { TtlCache } from '../cache/ttlCache';
import { geocodeUrl } from '../openmeteo/endpoints';
import { fetchOpenMeteo } from '../openmeteo/fetch';
import type { RawGeocodingResponse } from '../openmeteo/raw.types';
import { normalizePlaces } from '../normalize/geocode';
import type { Place } from '../types/domain';
import { parseQueryString } from './params';
import { sendError, sendSuccess } from './respond';

/** Place names move slowly; an hour is plenty and keeps typeahead cheap. */
export const GEOCODE_TTL_MS = 60 * 60 * 1000;

const cache = new TtlCache<Place[]>(GEOCODE_TTL_MS);

export async function geocodeHandler(req: Request, res: Response): Promise<void> {
  const query = parseQueryString(req.query as Record<string, unknown>, 'q');
  if (!query.ok) {
    sendError(res, query.error);
    return;
  }

  const key = `geocode:${query.value.toLowerCase()}`;

  const cached = cache.get(key);
  if (cached) {
    sendSuccess(res, cached, [], { hit: true, maxAgeSeconds: cache.ttlSecondsFor(key) });
    return;
  }

  const raw = await fetchOpenMeteo<RawGeocodingResponse>(geocodeUrl(query.value));
  if (!raw.ok) {
    sendError(res, raw.error);
    return;
  }

  const places = normalizePlaces(raw.value, query.value);
  if (!places.ok) {
    // A no-match is not cached: the city the user meant may be added later, and
    // a wrong spelling is not worth an hour of remembering.
    sendError(res, places.error);
    return;
  }

  cache.set(key, places.value);
  sendSuccess(res, places.value, places.gaps, {
    hit: false,
    maxAgeSeconds: Math.round(GEOCODE_TTL_MS / 1000),
  });
}

export const geocodeCache = cache;
