import { describe, expect, it } from 'vitest';
import { haversineKm } from '../src/sources/distance';
import { candidatesFor, CATALOG, modelById } from '../src/sources/catalog';
import {
  assessAgreement,
  hasCriticalGap,
  median,
  medianAbsoluteDeviation,
  rankCandidates,
  scoreOf,
} from '../src/sources/score';
import { splitMultiModel, withCurrent } from '../src/sources/split';
import { labelFromTimezone, resolvePlace } from '../src/sources/place';
import { localHourKey } from '../src/sources/select';
import type { SourceCandidate } from '../src/types/domain';
import type { RawForecastResponse } from '../src/openmeteo/raw.types';

// A candidate with sensible defaults, so each test states only what it is about.
function candidate(over: Partial<SourceCandidate> & { id: string }): SourceCandidate {
  return {
    label: over.id,
    provider: 'test',
    gridLatitude: 0,
    gridLongitude: 0,
    gridDistanceKm: 1,
    nativeResolutionKm: 10,
    effectiveRadiusKm: null,
    gaps: [],
    temperatureC: 20,
    score: null,
    status: 'candidate',
    note: null,
    ...over,
  };
}

describe('haversineKm', () => {
  it('is zero for the same point', () => {
    expect(haversineKm({ latitude: 24.86, longitude: 67.0 }, { latitude: 24.86, longitude: 67.0 }))
      .toBe(0);
  });

  it('matches a known distance (Karachi to Lahore is ~1020 km)', () => {
    const d = haversineKm(
      { latitude: 24.8607, longitude: 67.0011 },
      { latitude: 31.5204, longitude: 74.3587 },
    );
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(1040);
  });

  it('measures one degree of latitude as ~111 km anywhere', () => {
    const atEquator = haversineKm({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
    const atPole = haversineKm({ latitude: 80, longitude: 0 }, { latitude: 81, longitude: 0 });
    expect(atEquator).toBeCloseTo(111.2, 0);
    expect(atPole).toBeCloseTo(111.2, 0);
  });

  it('handles the antimeridian without going the long way round', () => {
    const d = haversineKm({ latitude: 0, longitude: 179.9 }, { latitude: 0, longitude: -179.9 });
    expect(d).toBeLessThan(25);
  });
});

describe('catalog', () => {
  it('has unique ids', () => {
    expect(new Set(CATALOG.map((m) => m.id)).size).toBe(CATALOG.length);
  });

  it('offers global models everywhere, including the open ocean', () => {
    const middleOfThePacific = candidatesFor(-30, -140);
    expect(middleOfThePacific.length).toBeGreaterThan(0);
    expect(middleOfThePacific.every((m) => m.region === null)).toBe(true);
  });

  it('offers regional models only inside their domain', () => {
    expect(candidatesFor(48.1351, 11.582).map((m) => m.id)).toContain('icon_d2');
    expect(candidatesFor(24.8607, 67.0011).map((m) => m.id)).not.toContain('icon_d2');
    expect(candidatesFor(39.7392, -104.9903).map((m) => m.id)).toContain('gfs_hrrr');
    expect(candidatesFor(48.1351, 11.582).map((m) => m.id)).not.toContain('gfs_hrrr');
  });

  it('orders finest grid first, so probes are spent on the best models', () => {
    const res = candidatesFor(48.1351, 11.582).map((m) => m.nativeResolutionKm);
    expect(res).toEqual([...res].sort((a, b) => a - b));
  });

  it('excludes the _seamless variants, whose resolution varies by region', () => {
    expect(CATALOG.some((m) => m.id.includes('seamless'))).toBe(false);
  });
});

describe('scoreOf', () => {
  it('prefers the nearer of two equal-resolution models', () => {
    expect(scoreOf(1, 10, 0)).toBeLessThan(scoreOf(5, 10, 0));
  });

  it('prefers the finer of two equidistant models', () => {
    expect(scoreOf(2, 2, 0)).toBeLessThan(scoreOf(2, 25, 0));
  });

  it('counts half the cell width, so a coarse model near the centre is not flattered', () => {
    // A 25km model 1km away describes 25km of averaged terrain; a 2km model
    // 5km away describes the right kind of place, just slightly the wrong one.
    expect(scoreOf(5, 2, 0)).toBeLessThan(scoreOf(1, 25, 0));
  });

  it('penalises gaps in proportion, not absolutely', () => {
    const near = scoreOf(1, 2, 1);
    const far = scoreOf(20, 2, 1);
    // The same single gap must cost proportionally the same, not a flat amount.
    expect(near / scoreOf(1, 2, 0)).toBeCloseTo(far / scoreOf(20, 2, 0), 6);
  });

  it('does not let one missing field beat a four-times better spatial match', () => {
    // The London case that killed the original flat-kilometre penalty:
    // AROME at 0.35km/1.5km grid with one gap, vs ICON-EU at 0.82km/7km clean.
    const arome = scoreOf(0.35, 1.5, 1);
    const iconEu = scoreOf(0.82, 7.0, 0);
    expect(arome).toBeLessThan(iconEu);
  });
});

describe('assessAgreement', () => {
  it('declines to judge fewer than three sources', () => {
    const { agreement, rejectedIds } = assessAgreement([
      { id: 'a', temperatureC: 10 },
      { id: 'b', temperatureC: 30 },
    ]);
    expect(agreement).toBeNull();
    expect(rejectedIds.size).toBe(0);
  });

  it('rejects the Denver outlier observed live (8.6 against a 12.5 median)', () => {
    const { agreement, rejectedIds } = assessAgreement([
      { id: 'gfs_hrrr', temperatureC: 12.2 },
      { id: 'icon_global', temperatureC: 12.4 },
      { id: 'ecmwf_ifs025', temperatureC: 12.6 },
      { id: 'jma_gsm', temperatureC: 13.5 },
      { id: 'gfs_global', temperatureC: 13.6 },
      { id: 'gem_global', temperatureC: 8.6 },
    ]);
    expect([...rejectedIds]).toEqual(['gem_global']);
    expect(agreement!.sourceCount).toBe(5);
  });

  it('keeps the London near-miss that a fixed 3C threshold would have coin-tossed', () => {
    const { rejectedIds } = assessAgreement([
      { id: 'arome', temperatureC: 22.0 },
      { id: 'icon_eu', temperatureC: 21.7 },
      { id: 'gfs_global', temperatureC: 21.5 },
      { id: 'gem_global', temperatureC: 21.3 },
      { id: 'icon_global', temperatureC: 21.1 },
      { id: 'arpege', temperatureC: 19.6 },
    ]);
    expect(rejectedIds.size).toBe(0);
  });

  it('never rejects inside the floor, however tight the cluster', () => {
    // MAD here is 0.1, so 3*MAD would reject at 0.3C without the floor.
    const { rejectedIds } = assessAgreement([
      { id: 'a', temperatureC: 20.0 },
      { id: 'b', temperatureC: 20.1 },
      { id: 'c', temperatureC: 20.2 },
      { id: 'd', temperatureC: 21.5 },
    ]);
    expect(rejectedIds.size).toBe(0);
  });

  it('rejects nothing when there is no cluster to be an outlier from', () => {
    const { agreement, rejectedIds } = assessAgreement([
      { id: 'a', temperatureC: 0 },
      { id: 'b', temperatureC: 12 },
      { id: 'c', temperatureC: 25 },
    ]);
    expect(rejectedIds.size).toBe(0);
    expect(agreement!.spreadC).toBe(25);
  });
});

describe('median and MAD', () => {
  it('averages the middle pair for an even count', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('does not let a wild value hide itself, the way a standard deviation would', () => {
    expect(medianAbsoluteDeviation([20, 20.1, 20.2, 90])).toBeLessThan(1);
  });
});

describe('rankCandidates', () => {
  it('marks exactly one source selected', () => {
    const ranked = rankCandidates([
      candidate({ id: 'far', gridDistanceKm: 30 }),
      candidate({ id: 'near', gridDistanceKm: 1 }),
      candidate({ id: 'mid', gridDistanceKm: 10 }),
    ]);
    expect(ranked.filter((c) => c.status === 'selected')).toHaveLength(1);
    expect(ranked[0]!.id).toBe('near');
  });

  it('treats a source with no temperature as unavailable, not merely penalised', () => {
    const ranked = rankCandidates([
      candidate({
        id: 'no-temp',
        gridDistanceKm: 0.1,
        gaps: [{ path: 'hourly.temperatureC', reason: 'absent-from-response' }],
      }),
      candidate({ id: 'complete', gridDistanceKm: 20 }),
    ]);
    expect(ranked.find((c) => c.id === 'no-temp')!.status).toBe('unavailable');
    expect(ranked.find((c) => c.status === 'selected')!.id).toBe('complete');
  });

  it('keeps rejected and unavailable sources in the payload rather than dropping them', () => {
    const ranked = rankCandidates([
      candidate({ id: 'a', temperatureC: 20 }),
      candidate({ id: 'b', temperatureC: 20.1 }),
      candidate({ id: 'c', temperatureC: 20.2 }),
      candidate({ id: 'wild', temperatureC: 45 }),
      candidate({ id: 'dead', status: 'unavailable', gridDistanceKm: null, temperatureC: null }),
    ]);
    expect(ranked).toHaveLength(5);
    expect(ranked.find((c) => c.id === 'wild')!.status).toBe('rejected-outlier');
    expect(ranked.find((c) => c.id === 'dead')!.status).toBe('unavailable');
  });

  it('orders live sources before rejected ones before unavailable ones', () => {
    const ranked = rankCandidates([
      candidate({ id: 'dead', status: 'unavailable', gridDistanceKm: null, temperatureC: null }),
      candidate({ id: 'wild', temperatureC: 45, gridDistanceKm: 0.1 }),
      candidate({ id: 'a', temperatureC: 20 }),
      candidate({ id: 'b', temperatureC: 20.1 }),
      candidate({ id: 'c', temperatureC: 20.2 }),
    ]);
    expect(ranked.map((c) => c.status)).toEqual([
      'selected', 'candidate', 'candidate', 'rejected-outlier', 'unavailable',
    ]);
  });

  it('never selects an outlier even when it is by far the closest', () => {
    const ranked = rankCandidates([
      candidate({ id: 'wild', temperatureC: 45, gridDistanceKm: 0.01, nativeResolutionKm: 1 }),
      candidate({ id: 'a', temperatureC: 20, gridDistanceKm: 20 }),
      candidate({ id: 'b', temperatureC: 20.1, gridDistanceKm: 21 }),
      candidate({ id: 'c', temperatureC: 20.2, gridDistanceKm: 22 }),
    ]);
    expect(ranked.find((c) => c.status === 'selected')!.id).toBe('a');
  });
});

describe('hasCriticalGap', () => {
  it('treats a missing temperature as critical and a missing pressure as not', () => {
    expect(hasCriticalGap([{ path: 'hourly.temperatureC', reason: 'absent-from-response' }])).toBe(true);
    expect(hasCriticalGap([{ path: 'hourly.pressureHpa', reason: 'absent-from-response' }])).toBe(false);
  });
});

describe('splitMultiModel', () => {
  const raw = {
    latitude: 48.14, longitude: 11.58, timezone: 'Europe/Berlin',
    timezone_abbreviation: 'CEST', utc_offset_seconds: 7200, elevation: 520,
    generationtime_ms: 0.1,
    hourly: {
      time: ['2026-09-21T00:00', '2026-09-21T01:00'],
      temperature_2m_icon_d2: [16.1, 15.8],
      temperature_2m_gfs_global: [16.0, 15.5],
      precipitation_probability_icon_d2: [10, 12],
    },
    daily: {
      time: ['2026-09-21'],
      weather_code_icon_d2: [3],
      weather_code_gfs_global: [2],
    },
  } as unknown as RawForecastResponse;

  it('strips the suffix and returns a shape the normalizer already accepts', () => {
    const split = splitMultiModel(raw, ['icon_d2', 'gfs_global']);
    expect(split.get('icon_d2')!.hourly!.temperature_2m).toEqual([16.1, 15.8]);
    expect(split.get('gfs_global')!.hourly!.temperature_2m).toEqual([16.0, 15.5]);
    expect(split.get('icon_d2')!.daily!.weather_code).toEqual([3]);
  });

  it('does not leak one model series into another', () => {
    const split = splitMultiModel(raw, ['icon_d2', 'gfs_global']);
    // gfs_global has no precipitation_probability in this response; it must not
    // inherit icon_d2's.
    expect(split.get('gfs_global')!.hourly!.precipitation_probability).toBeUndefined();
  });

  it('does not confuse models whose ids share a prefix', () => {
    const overlapping = {
      ...raw,
      hourly: {
        time: ['2026-09-21T00:00'],
        temperature_2m_gfs_global: [16.0],
        temperature_2m_gfs_hrrr: [15.0],
      },
    } as unknown as RawForecastResponse;
    const split = splitMultiModel(overlapping, ['gfs_global', 'gfs_hrrr']);
    expect(split.get('gfs_global')!.hourly!.temperature_2m).toEqual([16.0]);
    expect(split.get('gfs_hrrr')!.hourly!.temperature_2m).toEqual([15.0]);
  });

  it('omits a model the response carries nothing for', () => {
    expect(splitMultiModel(raw, ['icon_d2', 'ukmo_ukv']).has('ukmo_ukv')).toBe(false);
  });

  it('never carries `current` through, since it belongs to one unnamed model', () => {
    const withCurrentBlock = { ...raw, current: { time: 'x', interval: 900, temperature_2m: 99 } } as RawForecastResponse;
    const split = splitMultiModel(withCurrentBlock, ['icon_d2']);
    expect(split.get('icon_d2')!.current).toBeUndefined();
  });
});

describe('withCurrent', () => {
  it('takes geometry from the pinned request, since that is the model being shown', () => {
    const base = { latitude: 1, longitude: 2, elevation: 10 } as unknown as RawForecastResponse;
    const pinned = {
      latitude: 3, longitude: 4, elevation: 20,
      current: { time: 't', interval: 900, temperature_2m: 17 },
    } as unknown as RawForecastResponse;
    const merged = withCurrent(base, pinned);
    expect(merged.latitude).toBe(3);
    expect(merged.elevation).toBe(20);
    expect(merged.current!.temperature_2m).toBe(17);
  });
});

describe('resolvePlace', () => {
  const coords = { latitude: 24.8607, longitude: 67.0011 };

  it('prefers what the user called it', () => {
    const p = resolvePlace(coords, { userNamed: 'Home', geocoded: 'Karachi', timezone: 'Asia/Karachi' });
    expect(p).toMatchObject({ label: 'Home', source: 'user-named' });
  });

  it('falls back through geocoded, then timezone, then coordinates', () => {
    expect(resolvePlace(coords, { geocoded: 'Karachi', timezone: 'Asia/Karachi' }))
      .toMatchObject({ label: 'Karachi', source: 'geocoded' });
    expect(resolvePlace(coords, { timezone: 'Asia/Karachi' }))
      .toMatchObject({ label: 'Asia/Karachi', source: 'timezone' });
    expect(resolvePlace(coords, {}))
      .toMatchObject({ label: '24.861, 67.001', source: 'coordinates' });
  });

  it('always reports which tier the label came from, so nothing overclaims', () => {
    expect(resolvePlace(coords, { timezone: 'Asia/Karachi' }).source).toBe('timezone');
  });

  it('keeps the zone whole, so it cannot be read as the wrong city', () => {
    // A user in Munich is in Europe/Berlin. Reducing that to "Berlin" would
    // state, in the interface, that they are somewhere they are not.
    expect(labelFromTimezone('Europe/Berlin')).toBe('Europe/Berlin');
  });

  it('treats offset-only zones as naming no place', () => {
    for (const zone of ['GMT', 'UTC', 'GMT+9', 'Etc/GMT+9', 'Etc/UTC']) {
      expect(labelFromTimezone(zone)).toBeNull();
    }
    expect(resolvePlace(coords, { timezone: 'Etc/GMT+9' }).source).toBe('coordinates');
  });

  it('un-underscores multiword zones', () => {
    expect(labelFromTimezone('America/New_York')).toBe('America/New York');
  });
});

describe('modelById', () => {
  it('finds a known model and returns undefined for an unknown one', () => {
    expect(modelById('icon_d2')!.label).toBe('ICON-D2');
    expect(modelById('not_a_model')).toBeUndefined();
  });
});

describe('localHourKey', () => {
  const noon = new Date('2026-09-21T12:00:00Z');

  it('shifts a UTC instant into the location\'s wall clock', () => {
    // Open-Meteo writes series times in local time with no offset suffix, so a
    // UTC key would match the wrong hour. Karachi is UTC+5.
    expect(localHourKey(noon, 5 * 3600)).toBe('2026-09-21T17');
  });

  it('handles negative offsets and rolls the date back', () => {
    // Denver is UTC-6; noon UTC is 06:00 the same day.
    expect(localHourKey(noon, -6 * 3600)).toBe('2026-09-21T06');
    expect(localHourKey(new Date('2026-09-21T02:00:00Z'), -6 * 3600)).toBe('2026-09-20T20');
  });

  it('handles a half-hour offset', () => {
    // Kolkata is UTC+5:30.
    expect(localHourKey(noon, 5.5 * 3600)).toBe('2026-09-21T17');
  });

  it('is identity at UTC', () => {
    expect(localHourKey(noon, 0)).toBe('2026-09-21T12');
  });
});
