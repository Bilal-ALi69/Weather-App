import { describe, expect, it } from 'vitest';
import {
  PRECIP_CEILING_MMH,
  WIND_CEILING_KMH,
  clamp01,
  isDayAt,
  motionInputs,
  windVector,
} from '../src/normalize/derive';

describe('windVector', () => {
  it('points where the wind travels to, not where it comes from', () => {
    // From the north => travels south => down the screen (y positive).
    expect(windVector(10, 0)?.unit).toEqual({ x: 0, y: 1 });
    // From the west => travels east => right (x positive).
    expect(windVector(10, 270)?.unit).toEqual({ x: 1, y: 0 });
    // From the south => travels north => up (y negative).
    expect(windVector(10, 180)?.unit).toEqual({ x: 0, y: -1 });
  });

  it('produces a unit vector', () => {
    for (const degrees of [0, 37, 90, 208, 300]) {
      const v = windVector(12, degrees);
      expect(v).not.toBeNull();
      const { x, y } = v!.unit;
      expect(Math.hypot(x, y)).toBeCloseTo(1, 5);
    }
  });

  it('preserves the reported speed and direction unchanged', () => {
    expect(windVector(8.1, 208)).toMatchObject({ speedKmh: 8.1, fromDegrees: 208 });
  });

  it('is null when either half is missing, rather than assuming the other', () => {
    expect(windVector(null, 180)).toBeNull();
    expect(windVector(10, null)).toBeNull();
    expect(windVector(undefined, undefined)).toBeNull();
  });
});

describe('motionInputs', () => {
  it('normalizes against the documented ceilings', () => {
    expect(motionInputs(WIND_CEILING_KMH / 2, PRECIP_CEILING_MMH / 4)).toEqual({
      windIntensity: 0.5,
      precipIntensity: 0.25,
    });
  });

  it('clamps above the ceiling instead of exceeding 1', () => {
    const m = motionInputs(WIND_CEILING_KMH * 3, PRECIP_CEILING_MMH * 10);
    expect(m).toEqual({ windIntensity: 1, precipIntensity: 1 });
  });

  it('returns null for missing readings rather than 0', () => {
    expect(motionInputs(null, null)).toEqual({ windIntensity: null, precipIntensity: null });
    expect(motionInputs(0, 0)).toEqual({ windIntensity: 0, precipIntensity: 0 });
  });
});

describe('clamp01', () => {
  it('bounds to 0..1', () => {
    expect(clamp01(-5)).toBe(0);
    expect(clamp01(0.3)).toBe(0.3);
    expect(clamp01(9)).toBe(1);
  });
});

describe('isDayAt', () => {
  const sunrise = '2026-09-16T06:22';
  const sunset = '2026-09-16T18:31';

  it('is day between sunrise and sunset', () => {
    expect(isDayAt('2026-09-16T12:00', sunrise, sunset)).toBe(true);
    expect(isDayAt('2026-09-16T06:22', sunrise, sunset)).toBe(true);
  });

  it('is night outside them', () => {
    expect(isDayAt('2026-09-16T05:00', sunrise, sunset)).toBe(false);
    expect(isDayAt('2026-09-16T18:31', sunrise, sunset)).toBe(false);
    expect(isDayAt('2026-09-16T23:00', sunrise, sunset)).toBe(false);
  });

  it('is null when the day has no sun times, rather than guessing', () => {
    expect(isDayAt('2026-09-16T12:00', null, sunset)).toBeNull();
    expect(isDayAt('2026-09-16T12:00', sunrise, null)).toBeNull();
  });
});
