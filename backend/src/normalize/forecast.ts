import type {
  CurrentConditions,
  DailyPoint,
  Forecast,
  ForecastUnits,
  HourlyPoint,
  LocationMeta,
} from '../types/domain';
import type { Result } from '../types/result';
import { err, ok } from '../types/result';
import type { RawForecastResponse } from '../openmeteo/raw.types';
import { isDayAt, motionInputs, windVector } from './derive';
import { GapCollector } from './gaps';

/** Sunrise/sunset per calendar date, used to derive day/night for each hour. */
type SunTimes = Map<string, { sunrise: string | null; sunset: string | null }>;

export function normalizeForecast(raw: RawForecastResponse): Result<Forecast> {
  if (!raw.current) {
    return err({ kind: 'invalid-response', detail: 'forecast response has no `current` block' });
  }
  if (!raw.hourly?.time) {
    return err({ kind: 'invalid-response', detail: 'forecast response has no `hourly.time`' });
  }

  const gaps = new GapCollector();

  const location: LocationMeta = {
    latitude: raw.latitude,
    longitude: raw.longitude,
    timezone: raw.timezone,
    utcOffsetSeconds: raw.utc_offset_seconds,
    elevationM: raw.elevation ?? null,
  };

  const daily = normalizeDaily(raw, gaps);
  const sun = sunTimesByDate(daily);

  return ok(
    {
      location,
      current: normalizeCurrent(raw, gaps),
      hourly: normalizeHourly(raw, sun, gaps),
      daily,
      units: normalizeUnits(raw),
    },
    gaps.list(),
  );
}

function normalizeCurrent(raw: RawForecastResponse, gaps: GapCollector): CurrentConditions {
  const c = raw.current!;
  const windSpeed = gaps.pick('current.windSpeedKmh', c.wind_speed_10m);
  const windDirection = gaps.pick('current.windDirection', c.wind_direction_10m);
  const precipitation = gaps.pick('current.precipitationMm', c.precipitation);
  const isDayRaw = gaps.pick('current.isDay', c.is_day);

  return {
    time: c.time,
    temperatureC: gaps.pick('current.temperatureC', c.temperature_2m),
    apparentTemperatureC: gaps.pick('current.apparentTemperatureC', c.apparent_temperature),
    humidityPct: gaps.pick('current.humidityPct', c.relative_humidity_2m),
    pressureHpa: gaps.pick('current.pressureHpa', c.surface_pressure),
    precipitationMm: precipitation,
    weatherCode: gaps.pick('current.weatherCode', c.weather_code),
    wind: windVector(windSpeed, windDirection),
    isDay: isDayRaw === null ? null : isDayRaw === 1,
    motion: motionInputs(windSpeed, precipitation),
  };
}

function normalizeHourly(
  raw: RawForecastResponse,
  sun: SunTimes,
  gaps: GapCollector,
): HourlyPoint[] {
  const h = raw.hourly!;
  const temperature = gaps.series('hourly.temperatureC', h.temperature_2m);
  const apparent = gaps.series('hourly.apparentTemperatureC', h.apparent_temperature);
  const precipProb = gaps.series('hourly.precipitationProbabilityPct', h.precipitation_probability);
  const precip = gaps.series('hourly.precipitationMm', h.precipitation);
  const humidity = gaps.series('hourly.humidityPct', h.relative_humidity_2m);
  const pressure = gaps.series('hourly.pressureHpa', h.surface_pressure);
  const weatherCode = gaps.series('hourly.weatherCode', h.weather_code);
  const windSpeed = gaps.series('hourly.windSpeedKmh', h.wind_speed_10m);
  const windDirection = gaps.series('hourly.windDirection', h.wind_direction_10m);

  return h.time.map((time, i) => {
    const speed = at(windSpeed, i);
    const precipitationMm = at(precip, i);
    const day = sun.get(time.slice(0, 10));

    return {
      time,
      temperatureC: at(temperature, i),
      apparentTemperatureC: at(apparent, i),
      precipitationProbabilityPct: at(precipProb, i),
      precipitationMm,
      humidityPct: at(humidity, i),
      pressureHpa: at(pressure, i),
      weatherCode: at(weatherCode, i),
      wind: windVector(speed, at(windDirection, i)),
      isDay: isDayAt(time, day?.sunrise, day?.sunset),
      motion: motionInputs(speed, precipitationMm),
    };
  });
}

function normalizeDaily(raw: RawForecastResponse, gaps: GapCollector): DailyPoint[] {
  const d = raw.daily;
  if (!d?.time) {
    gaps.record('daily', 'absent-from-response');
    return [];
  }

  const weatherCode = gaps.series('daily.weatherCode', d.weather_code);
  const max = gaps.series('daily.temperatureMaxC', d.temperature_2m_max);
  const min = gaps.series('daily.temperatureMinC', d.temperature_2m_min);
  const sunrise = gaps.series('daily.sunrise', d.sunrise);
  const sunset = gaps.series('daily.sunset', d.sunset);
  const precipProbMax = gaps.series(
    'daily.precipitationProbabilityMaxPct',
    d.precipitation_probability_max,
  );
  const windMax = gaps.series('daily.windSpeedMaxKmh', d.wind_speed_10m_max);

  return d.time.map((date, i) => ({
    date,
    weatherCode: at(weatherCode, i),
    temperatureMaxC: at(max, i),
    temperatureMinC: at(min, i),
    sunrise: at(sunrise, i),
    sunset: at(sunset, i),
    precipitationProbabilityMaxPct: at(precipProbMax, i),
    windSpeedMaxKmh: at(windMax, i),
  }));
}

function normalizeUnits(raw: RawForecastResponse): ForecastUnits {
  const unit = (key: string): string | null =>
    raw.current_units?.[key] ?? raw.hourly_units?.[key] ?? null;

  return {
    temperature: unit('temperature_2m'),
    apparentTemperature: unit('apparent_temperature'),
    windSpeed: unit('wind_speed_10m'),
    pressure: unit('surface_pressure'),
    precipitation: unit('precipitation'),
    humidity: unit('relative_humidity_2m'),
  };
}

function sunTimesByDate(daily: DailyPoint[]): SunTimes {
  return new Map(daily.map((d) => [d.date, { sunrise: d.sunrise, sunset: d.sunset }]));
}

/** Index into an optional series. Out of range or absent series both read as null. */
function at<T>(series: (T | null)[] | undefined, index: number): T | null {
  return series?.[index] ?? null;
}
