import type { Coordinates } from '../openmeteo/endpoints';
import type { Result } from '../types/result';
import { err, ok } from '../types/result';

function parseNumber(raw: unknown, name: string): Result<number> {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return err({ kind: 'bad-request', detail: `missing required query parameter \`${name}\`` });
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return err({ kind: 'bad-request', detail: `\`${name}\` must be a number, got "${raw}"` });
  }
  return ok(value);
}

export function parseCoordinates(query: Record<string, unknown>): Result<Coordinates> {
  const lat = parseNumber(query['lat'], 'lat');
  if (!lat.ok) return err(lat.error);

  const lon = parseNumber(query['lon'], 'lon');
  if (!lon.ok) return err(lon.error);

  if (lat.value < -90 || lat.value > 90) {
    return err({ kind: 'bad-request', detail: `\`lat\` must be between -90 and 90` });
  }
  if (lon.value < -180 || lon.value > 180) {
    return err({ kind: 'bad-request', detail: `\`lon\` must be between -180 and 180` });
  }

  return ok({ latitude: lat.value, longitude: lon.value });
}

export function parseQueryString(query: Record<string, unknown>, name: string): Result<string> {
  const raw = query[name];
  if (typeof raw !== 'string' || raw.trim() === '') {
    return err({ kind: 'bad-request', detail: `missing required query parameter \`${name}\`` });
  }
  return ok(raw.trim());
}
