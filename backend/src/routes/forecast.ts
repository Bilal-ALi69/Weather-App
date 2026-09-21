import { airQualityUrl, forecastUrl } from '../openmeteo/endpoints';
import type { RawAirQualityResponse, RawForecastResponse } from '../openmeteo/raw.types';
import { normalizeAirQuality } from '../normalize/airQuality';
import { normalizeForecast } from '../normalize/forecast';
import type { AirQuality, Forecast } from '../types/domain';
import { createCachedResource } from './cachedResource';

export const FORECAST_TTL_MS = 10 * 60 * 1000;
export const AIR_QUALITY_TTL_MS = 30 * 60 * 1000;

export const forecastResource = createCachedResource<RawForecastResponse, Forecast>({
  name: 'forecast',
  ttlMs: FORECAST_TTL_MS,
  url: (coords) => forecastUrl(coords),
  normalize: normalizeForecast,
});

export const airQualityResource = createCachedResource<RawAirQualityResponse, AirQuality>({
  name: 'air-quality',
  ttlMs: AIR_QUALITY_TTL_MS,
  url: (coords) => airQualityUrl(coords),
  normalize: normalizeAirQuality,
});
