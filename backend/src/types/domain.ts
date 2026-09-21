/**
 * The shapes the UI consumes. Single source of truth — the frontend imports
 * these via the `@weather/types` path alias rather than redeclaring them.
 *
 * Rule for every field here: if Open-Meteo can omit it, its type is `| null`.
 * There is no code path in this layer that turns a missing value into a number.
 */

/**
 * Wind, ready for both display and motion.
 *
 * Open-Meteo reports the direction wind blows *from* (meteorological
 * convention). `unit` is the opposite — where it travels *to* — in screen
 * coordinates (x right, y down), so a component can drift an element without
 * redoing the trigonometry or the sign flip.
 */
export interface WindVector {
  speedKmh: number;
  fromDegrees: number;
  unit: { x: number; y: number };
}

/**
 * Derived 0-1 scalars for the motion layer.
 *
 * These are transforms of real readings, not readings themselves. They drive
 * animation only and must never be rendered as numbers — showing "0.62" as if
 * it were measured would break the project's data rule.
 */
export interface MotionInputs {
  /** Wind speed over WIND_CEILING_KMH, clamped to 0-1. */
  windIntensity: number | null;
  /** Precipitation rate over PRECIP_CEILING_MMH, clamped to 0-1. */
  precipIntensity: number | null;
}

export interface CurrentConditions {
  /** ISO local time at the location. */
  time: string;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  humidityPct: number | null;
  pressureHpa: number | null;
  precipitationMm: number | null;
  /** WMO weather interpretation code. */
  weatherCode: number | null;
  wind: WindVector | null;
  isDay: boolean | null;
  motion: MotionInputs;
}

export interface HourlyPoint {
  time: string;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  precipitationProbabilityPct: number | null;
  precipitationMm: number | null;
  humidityPct: number | null;
  pressureHpa: number | null;
  weatherCode: number | null;
  wind: WindVector | null;
  /** Derived from that day's sunrise/sunset. Null when daily data is absent. */
  isDay: boolean | null;
  motion: MotionInputs;
}

export interface DailyPoint {
  /** YYYY-MM-DD in the location's own timezone. */
  date: string;
  weatherCode: number | null;
  temperatureMaxC: number | null;
  temperatureMinC: number | null;
  sunrise: string | null;
  sunset: string | null;
  precipitationProbabilityMaxPct: number | null;
  windSpeedMaxKmh: number | null;
}

/** Units as the API reported them, so the UI never hardcodes "°C". */
export interface ForecastUnits {
  temperature: string | null;
  apparentTemperature: string | null;
  windSpeed: string | null;
  pressure: string | null;
  precipitation: string | null;
  humidity: string | null;
}

export interface LocationMeta {
  latitude: number;
  longitude: number;
  timezone: string;
  utcOffsetSeconds: number;
  elevationM: number | null;
}

export interface Forecast {
  location: LocationMeta;
  current: CurrentConditions;
  hourly: HourlyPoint[];
  daily: DailyPoint[];
  units: ForecastUnits;
}

export interface AirQualityReading {
  time: string;
  pm2_5: number | null;
  pm10: number | null;
  europeanAqi: number | null;
  usAqi: number | null;
  ozone: number | null;
  nitrogenDioxide: number | null;
}

export interface AirQuality {
  location: LocationMeta;
  current: AirQualityReading;
  hourly: AirQualityReading[];
}

/** A geocoding search result. */
export interface Place {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  country: string | null;
  countryCode: string | null;
  admin1: string | null;
  population: number | null;
}
