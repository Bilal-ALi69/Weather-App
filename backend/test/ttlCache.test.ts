import { describe, expect, it } from 'vitest';
import { TtlCache, coordKey } from '../src/cache/ttlCache';

/** Controllable clock so expiry is tested without real waiting. */
function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('TtlCache', () => {
  it('returns a stored value before expiry', () => {
    const clock = fakeClock();
    const cache = new TtlCache<string>(10_000, clock.now);
    cache.set('k', 'v');

    clock.advance(9_999);
    expect(cache.get('k')).toBe('v');
  });

  it('misses once the ttl has elapsed', () => {
    const clock = fakeClock();
    const cache = new TtlCache<string>(10_000, clock.now);
    cache.set('k', 'v');

    clock.advance(10_000);
    expect(cache.get('k')).toBeUndefined();
  });

  it('evicts the expired entry rather than holding it', () => {
    const clock = fakeClock();
    const cache = new TtlCache<string>(1_000, clock.now);
    cache.set('k', 'v');
    clock.advance(1_001);

    cache.get('k');
    expect(cache.size).toBe(0);
  });

  it('misses for unknown keys', () => {
    expect(new TtlCache<string>(1_000).get('nope')).toBeUndefined();
  });

  it('reports remaining ttl in seconds', () => {
    const clock = fakeClock();
    const cache = new TtlCache<string>(600_000, clock.now);
    cache.set('k', 'v');

    clock.advance(60_000);
    expect(cache.ttlSecondsFor('k')).toBe(540);
    expect(cache.ttlSecondsFor('missing')).toBe(0);
  });
});

describe('coordKey', () => {
  it('collapses coordinates within ~1km to the same key', () => {
    expect(coordKey('forecast', 24.8608, 67.0104)).toBe(coordKey('forecast', 24.8612, 67.0099));
  });

  it('keeps genuinely different locations apart', () => {
    expect(coordKey('forecast', 24.86, 67.01)).not.toBe(coordKey('forecast', 31.55, 74.34));
  });

  it('namespaces by prefix so forecast and air quality never collide', () => {
    expect(coordKey('forecast', 24.86, 67.01)).not.toBe(coordKey('air-quality', 24.86, 67.01));
  });
});
