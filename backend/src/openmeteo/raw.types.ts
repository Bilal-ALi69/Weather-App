/**
 * Raw Open-Meteo response shapes, mirrored exactly as the API sends them.
 *
 * Hourly and daily arrays are `(T | null)[]`: Open-Meteo pads series with null
 * where a value is unavailable, and that null must survive into our domain
 * types rather than being coerced.
 */

export interface RawErrorResponse {
  error: true;
  reason: string;
}

interface RawBase {
  latitude: number;
  longitude: number;
  timezone: string;
  timezone_abbreviation: string;
  utc_offset_seconds: number;
  elevation?: number;
  generationtime_ms: number;
}

export interface RawForecastResponse extends RawBase {
  current_units?: Record<string, string>;
  current?: {
    time: string;
    interval: number;
    temperature_2m?: number | null;
    apparent_temperature?: number | null;
    relative_humidity_2m?: number | null;
    precipitation?: number | null;
    weather_code?: number | null;
    surface_pressure?: number | null;
    wind_speed_10m?: number | null;
    wind_direction_10m?: number | null;
    is_day?: number | null;
  };
  hourly_units?: Record<string, string>;
  hourly?: {
    time: string[];
    temperature_2m?: (number | null)[];
    apparent_temperature?: (number | null)[];
    precipitation_probability?: (number | null)[];
    precipitation?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    surface_pressure?: (number | null)[];
    weather_code?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    wind_direction_10m?: (number | null)[];
  };
  daily_units?: Record<string, string>;
  daily?: {
    time: string[];
    weather_code?: (number | null)[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    sunrise?: (string | null)[];
    sunset?: (string | null)[];
    precipitation_probability_max?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
  };
}

export interface RawAirQualityResponse extends RawBase {
  current_units?: Record<string, string>;
  current?: {
    time: string;
    interval: number;
    pm2_5?: number | null;
    pm10?: number | null;
    european_aqi?: number | null;
    us_aqi?: number | null;
    ozone?: number | null;
    nitrogen_dioxide?: number | null;
  };
  hourly_units?: Record<string, string>;
  hourly?: {
    time: string[];
    pm2_5?: (number | null)[];
    pm10?: (number | null)[];
    european_aqi?: (number | null)[];
    us_aqi?: (number | null)[];
    ozone?: (number | null)[];
    nitrogen_dioxide?: (number | null)[];
  };
}

export interface RawGeocodingResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  elevation?: number;
  feature_code?: string;
  country?: string;
  country_code?: string;
  country_id?: number;
  admin1?: string;
  admin1_id?: number;
  population?: number;
}

export interface RawGeocodingResponse {
  /** Absent entirely when nothing matches — not an empty array. */
  results?: RawGeocodingResult[];
  generationtime_ms: number;
}
