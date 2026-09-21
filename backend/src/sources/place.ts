/**
 * Naming a location without claiming more than the evidence supports.
 *
 * Open-Meteo has no reverse-geocoding endpoint, and a third-party one was
 * declined: it would add a non-Open-Meteo dependency and send the user's
 * position to a service that has no other part in this app.
 *
 * Showing raw coordinates is still a failure — a location the user cannot
 * recognise is not "their location" in any useful sense — so the label degrades
 * through tiers, and always says which tier it came from. The interface can
 * then phrase it honestly instead of guessing.
 *
 * The `timezone` tier is the interesting one: it is free, it comes from the
 * forecast response, and it is emphatically NOT a city. Someone in Hyderabad
 * also gets `Asia/Karachi`. Presenting that as their city would be a fabricated
 * claim about where they are, which is why `source` travels with the label.
 */
import type { PlaceSource, ResolvedPlace } from '../types/domain';
import type { Coordinates } from '../openmeteo/endpoints';

/**
 * The IANA zone itself, kept whole: `Asia/Karachi`, `Europe/Berlin`.
 *
 * Deliberately NOT the tail. Reducing `Europe/Berlin` to `Berlin` produces
 * something that reads as a city, and it is the wrong city for a user in
 * Munich — precisely the false claim about where somebody is that this tier
 * exists to avoid. The full zone is unmistakably a timezone.
 *
 * Zones that name no place at all return null and fall through to coordinates.
 */
export function labelFromTimezone(timezone: string | null | undefined): string | null {
  if (!timezone) return null;
  const zone = timezone.trim();
  if (zone === '') return null;

  // `Etc/GMT+9`, `GMT`, `UTC`, `GMT+9` are offsets, not places.
  if (/^(Etc\/)?(GMT|UTC)([+-]\d{1,2})?$/i.test(zone)) return null;

  return zone.replace(/_/g, ' ');
}

export function formatCoordinates({ latitude, longitude }: Coordinates): string {
  return `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;
}

/**
 * Resolve the best label available, best tier first.
 *
 * `userNamed` and `geocoded` come from the caller because only the caller knows
 * whether the user typed a name or picked a search result.
 */
export function resolvePlace(
  coords: Coordinates,
  options: { userNamed?: string | null; geocoded?: string | null; timezone?: string | null } = {},
): ResolvedPlace {
  const tiers: { source: PlaceSource; label: string | null }[] = [
    { source: 'user-named', label: options.userNamed?.trim() || null },
    { source: 'geocoded', label: options.geocoded?.trim() || null },
    { source: 'timezone', label: labelFromTimezone(options.timezone) },
    { source: 'coordinates', label: formatCoordinates(coords) },
  ];

  const chosen = tiers.find((t) => t.label !== null)!;
  return {
    label: chosen.label!,
    source: chosen.source,
    latitude: coords.latitude,
    longitude: coords.longitude,
  };
}
