/**
 * The forecast models the selector may consult.
 *
 * Open-Meteo has no weather stations. It serves gridded numerical weather model
 * output, and each model answers from its own grid. "Which station is nearest"
 * therefore has no direct answer, but "which model's grid cell is closest to,
 * and tightest around, this point" does — and every input to it comes back in
 * an API response.
 *
 * `nativeResolutionKm` is a DOCUMENTED CONSTANT from the provider, not a
 * measurement. It must never be rendered as a reading. It is typed and named
 * separately from everything measured for exactly that reason.
 *
 * The `_seamless` model variants are deliberately excluded. Their effective
 * resolution changes by region — ICON is 2 km over Germany and 11 km globally
 * under one id — which would make `nativeResolutionKm` a lie. Each entry here
 * names one domain with one true grid spacing.
 */

/** Inclusive lat/lon bounds. */
export interface RegionBox {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

export interface SourceModel {
  /** Open-Meteo `models=` identifier. */
  id: string;
  /** Human label for the UI. */
  label: string;
  provider: string;
  /** Documented native grid spacing in km. A constant, NOT a measurement. */
  nativeResolutionKm: number;
  /**
   * Where this model has a domain at all. Used ONLY to avoid spending one of
   * Open-Meteo's few burst request slots on a certain miss — never to pick a
   * winner. Anything that passes still has its coverage confirmed by the API,
   * so a wrong box costs a wasted request, never a wrong answer.
   */
  region: RegionBox | null;
}

/** Regional high-resolution models, tried first because they are tightest. */
const REGIONAL: SourceModel[] = [
  {
    id: 'icon_d2',
    label: 'ICON-D2',
    provider: 'DWD (Germany)',
    nativeResolutionKm: 2.2,
    region: { latMin: 43.18, latMax: 58.08, lonMin: -3.94, lonMax: 20.34 },
  },
  {
    id: 'meteofrance_arome_france_hd',
    label: 'AROME France HD',
    provider: 'Météo-France',
    nativeResolutionKm: 1.5,
    region: { latMin: 37.5, latMax: 55.4, lonMin: -12.0, lonMax: 16.0 },
  },
  {
    id: 'gfs_hrrr',
    label: 'HRRR',
    provider: 'NOAA (United States)',
    nativeResolutionKm: 3.0,
    region: { latMin: 21.1, latMax: 52.6, lonMin: -134.1, lonMax: -60.9 },
  },
  {
    id: 'icon_eu',
    label: 'ICON-EU',
    provider: 'DWD (Germany)',
    nativeResolutionKm: 7.0,
    region: { latMin: 29.5, latMax: 70.5, lonMin: -23.5, lonMax: 45.0 },
  },
  {
    id: 'meteofrance_arpege_europe',
    label: 'ARPEGE Europe',
    provider: 'Météo-France',
    nativeResolutionKm: 11.0,
    region: { latMin: 20.0, latMax: 72.0, lonMin: -32.0, lonMax: 42.0 },
  },
];

/** Global models. Always candidates, so every point on Earth has an answer. */
const GLOBAL: SourceModel[] = [
  {
    id: 'icon_global',
    label: 'ICON Global',
    provider: 'DWD (Germany)',
    nativeResolutionKm: 11.0,
    region: null,
  },
  {
    id: 'gfs_global',
    label: 'GFS Global',
    provider: 'NOAA (United States)',
    nativeResolutionKm: 13.0,
    region: null,
  },
  {
    id: 'gem_global',
    label: 'GEM Global',
    provider: 'CMC (Canada)',
    nativeResolutionKm: 15.0,
    region: null,
  },
  {
    id: 'ecmwf_ifs025',
    label: 'ECMWF IFS',
    provider: 'ECMWF (Europe)',
    nativeResolutionKm: 25.0,
    region: null,
  },
  {
    id: 'jma_gsm',
    label: 'JMA GSM',
    provider: 'JMA (Japan)',
    nativeResolutionKm: 55.0,
    region: null,
  },
];

export const CATALOG: readonly SourceModel[] = [...REGIONAL, ...GLOBAL];

export function modelById(id: string): SourceModel | undefined {
  return CATALOG.find((m) => m.id === id);
}

function withinRegion(region: RegionBox, latitude: number, longitude: number): boolean {
  return (
    latitude >= region.latMin &&
    latitude <= region.latMax &&
    longitude >= region.lonMin &&
    longitude <= region.lonMax
  );
}

/**
 * The models worth asking about this point, finest documented grid first.
 *
 * Ordering matters: Open-Meteo throttles hard past roughly five requests in a
 * burst, so when geometry has to be discovered the tightest models must be
 * probed before the budget runs out.
 */
export function candidatesFor(latitude: number, longitude: number): SourceModel[] {
  return CATALOG.filter(
    (m) => m.region === null || withinRegion(m.region, latitude, longitude),
  ).sort((a, b) => a.nativeResolutionKm - b.nativeResolutionKm);
}
