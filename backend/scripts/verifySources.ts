/**
 * Multi-source selection verification, against the live API.
 *
 * Boots the real server, asks for the best forecast at several locations, and
 * prints the full ranking — which models answered, how far their grid cells
 * are, what each reported, and why the loser lost. Then repeats one location to
 * prove the cache by its header rather than by assertion.
 *
 *   npm run verify:sources
 *
 * Separate from `verify` because this one spends Open-Meteo's scarce burst
 * budget and takes noticeably longer on a cold geometry cache.
 */
import type { AddressInfo } from 'node:net';
import { createServer } from '../src/server';
import { CATALOG } from '../src/sources/catalog';
import type { RankedForecast } from '../src/types/domain';
import type { AppError, FieldGap } from '../src/types/result';

type Body<T> =
  | { status: 'success'; data: T; gaps: FieldGap[] }
  | { status: 'error'; error: AppError };

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;

const PLACES: { name: string; latitude: number; longitude: number }[] = [
  { name: 'Karachi', latitude: 24.8607, longitude: 67.0011 },
  { name: 'Munich', latitude: 48.1351, longitude: 11.582 },
  { name: 'Denver', latitude: 39.7392, longitude: -104.9903 },
  { name: 'London', latitude: 51.5072, longitude: -0.1276 },
  { name: 'Middle of the Pacific', latitude: -30, longitude: -140 },
];

function printRanking(ranked: RankedForecast, cache: string): void {
  const { forecast, sources } = ranked;
  const unit = forecast.units.temperature ?? '';

  console.log(
    `  ${bold(sources.place.label)} ${dim(`(${sources.place.source})`)}  ` +
    `${forecast.current.temperatureC ?? '—'}${unit} ` +
    `via ${bold(sources.selected.label)}  ${dim(`X-Cache ${cache}`)}`,
  );

  const pad = (s: string, n: number) => s.padEnd(n);
  const num = (v: number | null, digits = 2, suffix = '') =>
    (v === null ? '—' : v.toFixed(digits) + suffix).padStart(9);

  for (const s of sources.candidates) {
    const marker =
      s.status === 'selected' ? green('●') : s.status === 'rejected-outlier' ? red('✗') : dim('·');
    const line =
      `    ${marker} ${pad(s.label, 22)} ${num(s.gridDistanceKm, 2, 'km')} ` +
      `${pad(`~${s.nativeResolutionKm}km`, 8)} ${num(s.temperatureC, 1, unit)} ` +
      `${num(s.score, 2)}  ${s.gaps.length ? dim(`${s.gaps.length} gaps`) : '       '} ` +
      `${s.note ? dim(s.note) : ''}`;
    console.log(s.status === 'unavailable' ? dim(line) : line);
  }

  const a = sources.agreement;
  console.log(
    a
      ? dim(`    ${a.sourceCount} sources · median ${a.medianC}${unit} · spread ${a.minC}–${a.maxC}${unit} · threshold ±${a.thresholdC}${unit}`)
      : dim('    too few sources for consensus'),
  );
}

async function main(): Promise<number> {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;

  let failures = 0;

  console.log(bold(`\nCatalog: ${CATALOG.length} models\n`));

  for (const place of PLACES) {
    const started = Date.now();
    const res = await fetch(
      `${base}/api/forecast/best?lat=${place.latitude}&lon=${place.longitude}`,
    );
    const body = (await res.json()) as Body<RankedForecast>;
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);

    console.log(bold(`${place.name}`) + dim(`  ${place.latitude}, ${place.longitude}  ${elapsed}s`));

    if (body.status === 'error') {
      console.log(red(`    FAILED: ${body.error.kind}`), body.error);
      failures += 1;
    } else {
      printRanking(body.data, res.headers.get('x-cache') ?? '?');

      // Every displayed figure must trace to a source, so a selected model
      // with no temperature is a hard failure, not a cosmetic one.
      if (body.data.sources.selected.temperatureC === null) {
        console.log(red('    FAILED: selected source has no temperature'));
        failures += 1;
      }
    }
    console.log();
  }

  // Second pass over one location: geometry is cached, so this must be a HIT
  // and must be fast.
  const first = PLACES[0]!;
  const started = Date.now();
  const res = await fetch(`${base}/api/forecast/best?lat=${first.latitude}&lon=${first.longitude}`);
  const cache = res.headers.get('x-cache');
  const elapsed = Date.now() - started;
  console.log(
    cache === 'HIT'
      ? green(`Cache: repeat request for ${first.name} was a HIT in ${elapsed}ms`)
      : red(`Cache: repeat request for ${first.name} was ${cache}, expected HIT`),
  );
  if (cache !== 'HIT') failures += 1;

  // Error paths still behave.
  const bad = await fetch(`${base}/api/forecast/best?lat=999&lon=0`);
  console.log(
    bad.status === 400
      ? green('Validation: out-of-range latitude rejected with 400')
      : red(`Validation: expected 400, got ${bad.status}`),
  );
  if (bad.status !== 400) failures += 1;

  const missing = await fetch(`${base}/api/forecast/best`);
  console.log(
    missing.status === 400
      ? green('Validation: missing coordinates rejected with 400')
      : red(`Validation: expected 400, got ${missing.status}`),
  );
  if (missing.status !== 400) failures += 1;

  server.close();
  console.log(failures === 0 ? green('\nAll checks passed\n') : red(`\n${failures} check(s) failed\n`));
  return failures === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
