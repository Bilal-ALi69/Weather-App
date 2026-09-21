import type { AirQuality, AirQualityReading, LocationMeta } from '../types/domain';
import type { Result } from '../types/result';
import { err, ok } from '../types/result';
import type { RawAirQualityResponse } from '../openmeteo/raw.types';
import { GapCollector } from './gaps';

export function normalizeAirQuality(raw: RawAirQualityResponse): Result<AirQuality> {
  if (!raw.current) {
    return err({
      kind: 'invalid-response',
      detail: 'air-quality response has no `current` block',
    });
  }

  const gaps = new GapCollector();
  const c = raw.current;

  const location: LocationMeta = {
    latitude: raw.latitude,
    longitude: raw.longitude,
    timezone: raw.timezone,
    utcOffsetSeconds: raw.utc_offset_seconds,
    elevationM: raw.elevation ?? null,
  };

  const current: AirQualityReading = {
    time: c.time,
    pm2_5: gaps.pick('airQuality.current.pm2_5', c.pm2_5),
    pm10: gaps.pick('airQuality.current.pm10', c.pm10),
    europeanAqi: gaps.pick('airQuality.current.europeanAqi', c.european_aqi),
    usAqi: gaps.pick('airQuality.current.usAqi', c.us_aqi),
    ozone: gaps.pick('airQuality.current.ozone', c.ozone),
    nitrogenDioxide: gaps.pick('airQuality.current.nitrogenDioxide', c.nitrogen_dioxide),
  };

  return ok({ location, current, hourly: normalizeHourly(raw, gaps) }, gaps.list());
}

function normalizeHourly(raw: RawAirQualityResponse, gaps: GapCollector): AirQualityReading[] {
  const h = raw.hourly;
  if (!h?.time) {
    gaps.record('airQuality.hourly', 'absent-from-response');
    return [];
  }

  const pm2_5 = gaps.series('airQuality.hourly.pm2_5', h.pm2_5);
  const pm10 = gaps.series('airQuality.hourly.pm10', h.pm10);
  const europeanAqi = gaps.series('airQuality.hourly.europeanAqi', h.european_aqi);
  const usAqi = gaps.series('airQuality.hourly.usAqi', h.us_aqi);
  const ozone = gaps.series('airQuality.hourly.ozone', h.ozone);
  const nitrogenDioxide = gaps.series('airQuality.hourly.nitrogenDioxide', h.nitrogen_dioxide);

  return h.time.map((time, i) => ({
    time,
    pm2_5: at(pm2_5, i),
    pm10: at(pm10, i),
    europeanAqi: at(europeanAqi, i),
    usAqi: at(usAqi, i),
    ozone: at(ozone, i),
    nitrogenDioxide: at(nitrogenDioxide, i),
  }));
}

function at<T>(series: (T | null)[] | undefined, index: number): T | null {
  return series?.[index] ?? null;
}
