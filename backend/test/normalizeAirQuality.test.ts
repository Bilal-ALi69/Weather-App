import { describe, expect, it } from 'vitest';
import type { RawAirQualityResponse, RawGeocodingResponse } from '../src/openmeteo/raw.types';
import { normalizeAirQuality } from '../src/normalize/airQuality';
import { normalizePlaces } from '../src/normalize/geocode';
import { fixture, mutate } from './fixtures';

const raw = fixture<RawAirQualityResponse>('air-quality-karachi');

describe('normalizeAirQuality', () => {
  it('normalizes current readings with no gaps on a complete response', () => {
    const result = normalizeAirQuality(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.gaps).toEqual([]);
    expect(result.value.current.pm2_5).toBe(raw.current!.pm2_5);
    expect(result.value.current.usAqi).toBe(raw.current!.us_aqi);
    expect(result.value.hourly).toHaveLength(raw.hourly!.time.length);
  });

  it('returns null with a recorded gap for a missing pollutant', () => {
    const result = normalizeAirQuality(
      mutate(raw, (d) => {
        delete d.current!.ozone;
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.current.ozone).toBeNull();
    expect(result.gaps).toContainEqual({
      path: 'airQuality.current.ozone',
      reason: 'absent-from-response',
    });
  });

  it('fails when there is no current block', () => {
    const result = normalizeAirQuality(
      mutate(raw, (d) => {
        delete d.current;
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('invalid-response');
  });
});

describe('normalizePlaces', () => {
  it('maps geocoding results to places', () => {
    const result = normalizePlaces(fixture<RawGeocodingResponse>('geocode-lahore'), 'Lahore');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value[0]).toMatchObject({ name: 'Lahore', country: 'Pakistan' });
    expect(result.value[0]!.latitude).toBeCloseTo(31.55, 1);
  });

  it('treats a response with no `results` key as location-not-found', () => {
    // Open-Meteo omits the key entirely rather than sending an empty array.
    const result = normalizePlaces(
      fixture<RawGeocodingResponse>('geocode-nomatch'),
      'zzzzqqqnotacity',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual({ kind: 'location-not-found', query: 'zzzzqqqnotacity' });
    }
  });

  it('nulls optional geocoding fields instead of leaving them undefined', () => {
    const sparse: RawGeocodingResponse = {
      generationtime_ms: 0.1,
      results: [
        { id: 1, name: 'Nowhere', latitude: 0, longitude: 0, timezone: 'UTC' },
      ],
    };
    const result = normalizePlaces(sparse, 'Nowhere');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value[0]).toMatchObject({
      country: null,
      countryCode: null,
      admin1: null,
      population: null,
    });
  });
});
