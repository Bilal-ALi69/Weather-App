/**
 * The shapes the UI consumes. Single source of truth — the frontend imports
 * these via the `@weather/types` path alias rather than redeclaring them.
 *
 * Rule for every field here: if Open-Meteo can omit it, its type is `| null`.
 * There is no code path in this layer that turns a missing value into a number.
 */

import type { FieldGap } from './result';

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

// ── Multi-source selection ──────────────────────────────────────────────────

/**
 * Why a source is or isn't the one being shown.
 *
 * `rejected-outlier` and `unavailable` sources stay in the payload rather than
 * being filtered out. A source that was consulted and discarded is information
 * the interface is entitled to show.
 */
export type SourceStatus = 'selected' | 'candidate' | 'rejected-outlier' | 'unavailable';

/**
 * One forecast model's bid to be the source for this location.
 *
 * Note which fields are measured and which are constants. `gridLatitude`,
 * `gridLongitude` and `temperatureC` came from an API response. `gridDistanceKm`
 * and `score` are computed from those. `nativeResolutionKm` is a documented
 * provider constant and must never be rendered as a reading.
 */
export interface SourceCandidate {
  id: string;
  label: string;
  provider: string;
  /** Latitude of the grid cell this model answered from. From the response. */
  gridLatitude: number | null;
  /** Longitude of the grid cell this model answered from. From the response. */
  gridLongitude: number | null;
  /** Great-circle km from the requested point to that cell. Computed. */
  gridDistanceKm: number | null;
  /** Documented native grid spacing. A CONSTANT, not a measurement. */
  nativeResolutionKm: number;
  /** Grid distance plus half the cell width. Computed. */
  effectiveRadiusKm: number | null;
  /** Fields this source did not supply, from the normalizer. */
  gaps: FieldGap[];
  /** The reading used for the consensus check. From the response. */
  temperatureC: number | null;
  /** Lower is better. Null when the source never answered. */
  score: number | null;
  status: SourceStatus;
  /** Why it lost, in one human sentence. Null when it won. */
  note: string | null;
}

/** Spread across the sources that survived the consensus check. */
export interface SourceAgreement {
  field: 'temperatureC';
  sourceCount: number;
  medianC: number;
  minC: number;
  maxC: number;
  spreadC: number;
  /** The rejection threshold actually used, so the decision is auditable. */
  thresholdC: number;
}

/** Where the label shown to the user came from. Never a claim beyond the evidence. */
export type PlaceSource = 'user-named' | 'geocoded' | 'timezone' | 'coordinates';

export interface ResolvedPlace {
  label: string;
  source: PlaceSource;
  latitude: number;
  longitude: number;
}

export interface SourceSelection {
  requested: { latitude: number; longitude: number };
  place: ResolvedPlace;
  /** The winner. Its forecast is the one being returned. */
  selected: SourceCandidate;
  /** Every model consulted, best first, including the ones that lost. */
  candidates: SourceCandidate[];
  /** Null when too few sources answered for a consensus to mean anything. */
  agreement: SourceAgreement | null;
}

/**
 * A forecast, plus the full account of how its source was chosen.
 *
 * `forecast` is the winning model's output verbatim. Nothing is blended across
 * sources: a mean temperature would be a number no API ever returned, which the
 * project's data rule forbids. The consensus maths decides which source to
 * trust; it never becomes a displayed value.
 */
export interface RankedForecast {
  forecast: Forecast;
  sources: SourceSelection;
}
