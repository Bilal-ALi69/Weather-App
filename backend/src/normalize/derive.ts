import type { MotionInputs, WindVector } from '../types/domain';

/**
 * Ceilings for the normalized 0-1 motion scalars.
 *
 * These are presentation constants, not measurements. 60 km/h is roughly the
 * top of everyday wind; 10 mm/h is heavy rain. Values above either ceiling
 * clamp, because motion has to stay legible past the point where the number
 * keeps climbing.
 */
export const WIND_CEILING_KMH = 60;
export const PRECIP_CEILING_MMH = 10;

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Build a wind vector from Open-Meteo's speed + direction pair.
 *
 * `fromDegrees` is meteorological: the direction the wind blows *from*. The
 * unit vector points where it travels *to*, in screen space (x right, y down),
 * so wind from the north yields `{x: 0, y: 1}` — moving down the screen.
 *
 * Returns null if either half is missing; a direction without a speed is not a
 * wind vector, and we do not invent the other half.
 */
export function windVector(
  speedKmh: number | null | undefined,
  fromDegrees: number | null | undefined,
): WindVector | null {
  if (speedKmh == null || fromDegrees == null) return null;

  const towardDegrees = fromDegrees + 180;
  const radians = toRadians(towardDegrees);

  return {
    speedKmh,
    fromDegrees,
    unit: {
      x: roundTo(Math.sin(radians), 6),
      y: roundTo(-Math.cos(radians), 6),
    },
  };
}

/** Derived scalars for the motion layer. Null in, null out — never 0 as a stand-in. */
export function motionInputs(
  windSpeedKmh: number | null | undefined,
  precipitationMm: number | null | undefined,
): MotionInputs {
  return {
    windIntensity:
      windSpeedKmh == null ? null : roundTo(clamp01(windSpeedKmh / WIND_CEILING_KMH), 4),
    precipIntensity:
      precipitationMm == null ? null : roundTo(clamp01(precipitationMm / PRECIP_CEILING_MMH), 4),
  };
}

/**
 * Whether a local timestamp falls between that day's sunrise and sunset.
 *
 * Open-Meteo returns local wall-clock ISO strings (`2026-09-16T12:45`) for the
 * location's own timezone when `timezone=auto`, so these compare correctly as
 * strings — no Date parsing, and no chance of the server's timezone leaking in.
 */
export function isDayAt(
  time: string,
  sunrise: string | null | undefined,
  sunset: string | null | undefined,
): boolean | null {
  if (sunrise == null || sunset == null) return null;
  return time >= sunrise && time < sunset;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  // Collapse -0 to 0: the sign is meaningless here and it surprises consumers.
  return rounded === 0 ? 0 : rounded;
}
