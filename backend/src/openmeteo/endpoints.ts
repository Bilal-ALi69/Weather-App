/**
 * Open-Meteo request construction. One place that knows what we ask for, so the
 * raw types and the normalizers can be checked against a single list.
 */

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const AIR_QUALITY_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

export const FORECAST_CURRENT_FIELDS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'precipitation',
  'weather_code',
  'surface_pressure',
  'wind_speed_10m',
  'wind_direction_10m',
  'is_day',
] as const;

export const FORECAST_HOURLY_FIELDS = [
  'temperature_2m',
  'apparent_temperature',
  'precipitation_probability',
  'precipitation',
  'relative_humidity_2m',
  'surface_pressure',
  'weather_code',
  'wind_speed_10m',
  'wind_direction_10m',
] as const;

export const FORECAST_DAILY_FIELDS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'sunrise',
  'sunset',
  'precipitation_probability_max',
  'wind_speed_10m_max',
] as const;

export const AIR_QUALITY_FIELDS = [
  'pm2_5',
  'pm10',
  'european_aqi',
  'us_aqi',
  'ozone',
  'nitrogen_dioxide',
] as const;

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export function forecastUrl({ latitude, longitude }: Coordinates, forecastDays = 7): string {
  const url = new URL(FORECAST_URL);
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('current', FORECAST_CURRENT_FIELDS.join(','));
  url.searchParams.set('hourly', FORECAST_HOURLY_FIELDS.join(','));
  url.searchParams.set('daily', FORECAST_DAILY_FIELDS.join(','));
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', String(forecastDays));
  return url.toString();
}

export function airQualityUrl({ latitude, longitude }: Coordinates, forecastDays = 3): string {
  const url = new URL(AIR_QUALITY_URL);
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('current', AIR_QUALITY_FIELDS.join(','));
  url.searchParams.set('hourly', AIR_QUALITY_FIELDS.join(','));
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', String(forecastDays));
  return url.toString();
}

export function geocodeUrl(query: string, count = 5): string {
  const url = new URL(GEOCODING_URL);
  url.searchParams.set('name', query);
  url.searchParams.set('count', String(count));
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');
  return url.toString();
}

/**
 * Open-Meteo has no reverse-geocoding endpoint — passing latitude/longitude to
 * the geocoding search returns `"No value found (expected type 'String') at
 * path 'name'"`. Deliberately not implemented rather than faked from a bundled
 * city list; see the note in README when a "use my location" button needs it.
 */
