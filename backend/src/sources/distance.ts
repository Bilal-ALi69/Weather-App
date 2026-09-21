/**
 * Great-circle distance.
 *
 * This is the one measured input the source selector is built on: how far the
 * grid cell a model actually answered from is from the point the user asked
 * about. Open-Meteo echoes that cell's coordinates back in every response, so
 * nothing here is estimated.
 */

/** Mean Earth radius (IUGG). */
const EARTH_RADIUS_KM = 6371.0088;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Haversine distance in kilometres.
 *
 * Haversine rather than a planar approximation because the catalog includes
 * models whose grids are coarse enough (55 km for JMA GSM) that flat-earth
 * error would be a visible fraction of the value being compared.
 */
export function haversineKm(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const phi1 = toRadians(from.latitude);
  const phi2 = toRadians(to.latitude);
  const deltaPhi = phi2 - phi1;
  const deltaLambda = toRadians(to.longitude - from.longitude);

  const a =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}
