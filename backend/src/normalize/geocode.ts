import type { Place } from '../types/domain';
import type { Result } from '../types/result';
import { err, ok } from '../types/result';
import type { RawGeocodingResponse, RawGeocodingResult } from '../openmeteo/raw.types';

/**
 * Open-Meteo omits `results` entirely when nothing matches — it does not send an
 * empty array — so "no match" is a distinct, typed outcome rather than a
 * zero-length success the UI would have to special-case.
 */
export function normalizePlaces(raw: RawGeocodingResponse, query: string): Result<Place[]> {
  if (!raw.results || raw.results.length === 0) {
    return err({ kind: 'location-not-found', query });
  }
  return ok(raw.results.map(toPlace));
}

function toPlace(r: RawGeocodingResult): Place {
  return {
    id: r.id,
    name: r.name,
    latitude: r.latitude,
    longitude: r.longitude,
    timezone: r.timezone,
    country: r.country ?? null,
    countryCode: r.country_code ?? null,
    admin1: r.admin1 ?? null,
    population: r.population ?? null,
  };
}
