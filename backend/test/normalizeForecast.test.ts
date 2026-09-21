import { describe, expect, it } from 'vitest';
import type { RawForecastResponse } from '../src/openmeteo/raw.types';
import { normalizeForecast } from '../src/normalize/forecast';
import { fixture, mutate } from './fixtures';

const raw = fixture<RawForecastResponse>('forecast-karachi');

/** Narrow a Result to its success case, failing the test if it isn't one. */
function expectOk(result: ReturnType<typeof normalizeForecast>) {
  if (!result.ok) throw new Error(`expected success, got ${result.error.kind}`);
  return result;
}

describe('normalizeForecast, on a complete response', () => {
  const result = expectOk(normalizeForecast(raw));

  it('reports no gaps when every requested field came back', () => {
    expect(result.gaps).toEqual([]);
  });

  it('carries location metadata through', () => {
    expect(result.value.location).toMatchObject({
      timezone: 'Asia/Karachi',
      utcOffsetSeconds: 18000,
    });
    expect(result.value.location.latitude).toBeCloseTo(24.86, 0);
  });

  it('builds one hourly point per timestamp', () => {
    expect(result.value.hourly).toHaveLength(raw.hourly!.time.length);
    expect(result.value.hourly[0]!.time).toBe(raw.hourly!.time[0]);
  });

  it('keeps units as the API reported them', () => {
    expect(result.value.units.temperature).toBe('°C');
    expect(result.value.units.windSpeed).toBe('km/h');
  });

  it('derives day/night per hour from that day’s sunrise and sunset', () => {
    const firstDay = result.value.daily[0]!;
    const { sunrise, sunset } = firstDay;
    expect(sunrise).not.toBeNull();

    const noon = result.value.hourly.find((h) => h.time === `${firstDay.date}T12:00`);
    const preDawn = result.value.hourly.find((h) => h.time === `${firstDay.date}T03:00`);

    expect(noon?.isDay).toBe(true);
    expect(preDawn?.isDay).toBe(false);
    expect(noon!.time > sunrise! && noon!.time < sunset!).toBe(true);
  });

  it('attaches a wind vector and motion scalars to each hour', () => {
    const hour = result.value.hourly[0]!;
    expect(hour.wind).not.toBeNull();
    expect(Math.hypot(hour.wind!.unit.x, hour.wind!.unit.y)).toBeCloseTo(1, 5);
    expect(hour.motion.windIntensity).toBeGreaterThanOrEqual(0);
    expect(hour.motion.windIntensity).toBeLessThanOrEqual(1);
  });
});

describe('normalizeForecast, on incomplete responses', () => {
  it('records a gap and returns null — never 0 — for a missing current field', () => {
    const withoutPressure = mutate(raw, (d) => {
      delete d.current!.surface_pressure;
    });
    const result = expectOk(normalizeForecast(withoutPressure));

    expect(result.value.current.pressureHpa).toBeNull();
    expect(result.gaps).toContainEqual({
      path: 'current.pressureHpa',
      reason: 'absent-from-response',
    });
  });

  it('distinguishes an explicit null from an absent field', () => {
    const nulled = mutate(raw, (d) => {
      d.current!.surface_pressure = null;
    });
    const result = expectOk(normalizeForecast(nulled));

    expect(result.gaps).toContainEqual({
      path: 'current.pressureHpa',
      reason: 'null-in-response',
    });
  });

  it('drops the wind vector rather than inventing the missing half', () => {
    const noDirection = mutate(raw, (d) => {
      delete d.current!.wind_direction_10m;
    });
    const result = expectOk(normalizeForecast(noDirection));

    expect(result.value.current.wind).toBeNull();
    // Speed is still known, so its motion scalar survives.
    expect(result.value.current.motion.windIntensity).not.toBeNull();
  });

  it('preserves a null inside an otherwise-present series', () => {
    const holed = mutate(raw, (d) => {
      d.hourly!.temperature_2m![3] = null;
    });
    const result = expectOk(normalizeForecast(holed));

    expect(result.value.hourly[3]!.temperatureC).toBeNull();
    expect(result.value.hourly[2]!.temperatureC).not.toBeNull();
  });

  it('records one gap for a missing series, not one per hour', () => {
    const noHumidity = mutate(raw, (d) => {
      delete d.hourly!.relative_humidity_2m;
    });
    const result = expectOk(normalizeForecast(noHumidity));

    const humidityGaps = result.gaps.filter((g) => g.path === 'hourly.humidityPct');
    expect(humidityGaps).toHaveLength(1);
    expect(result.value.hourly.every((h) => h.humidityPct === null)).toBe(true);
  });

  it('survives a missing daily block, leaving day/night unknown rather than guessed', () => {
    const noDaily = mutate(raw, (d) => {
      delete d.daily;
    });
    const result = expectOk(normalizeForecast(noDaily));

    expect(result.value.daily).toEqual([]);
    expect(result.gaps).toContainEqual({ path: 'daily', reason: 'absent-from-response' });
    expect(result.value.hourly.every((h) => h.isDay === null)).toBe(true);
  });

  it('fails loudly when the response has no current block at all', () => {
    const broken = mutate(raw, (d) => {
      delete d.current;
    });
    const result = normalizeForecast(broken);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('invalid-response');
  });
});
