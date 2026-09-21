/**
 * Catalog liveness.
 *
 * Every model id in the catalog is a string Open-Meteo has to recognise. If a
 * provider retires a model or renames an id, the selector would quietly lose a
 * source and nobody would notice, because a missing source looks exactly like
 * one that is out of coverage.
 *
 *   npm run verify:catalog
 *
 * Probes inside each model's own domain, sequentially with a pause, because
 * Open-Meteo throttles past roughly five requests in a burst.
 */
import { CATALOG, type SourceModel } from '../src/sources/catalog';
import { geometryProbeUrl } from '../src/openmeteo/endpoints';
import { fetchOpenMeteo } from '../src/openmeteo/fetch';
import type { RawForecastResponse } from '../src/openmeteo/raw.types';

const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

/** A point each model should be able to answer for: its domain's centre. */
function probePoint(model: SourceModel): { latitude: number; longitude: number } {
  if (!model.region) return { latitude: 48.1351, longitude: 11.582 };
  return {
    latitude: (model.region.latMin + model.region.latMax) / 2,
    longitude: (model.region.lonMin + model.region.lonMax) / 2,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<number> {
  let failures = 0;
  console.log(`\nProbing ${CATALOG.length} catalog models at their domain centres\n`);

  for (const model of CATALOG) {
    const point = probePoint(model);
    const raw = await fetchOpenMeteo<RawForecastResponse>(geometryProbeUrl(point, model.id), 30_000);

    if (raw.ok) {
      console.log(
        `  ${green('✓')} ${model.id.padEnd(30)} ${dim(`grid ${raw.value.latitude}, ${raw.value.longitude}`)}`,
      );
    } else {
      // "No data is available for this location" from a domain centre means the
      // box is wrong. Anything else means the id is.
      console.log(`  ${red('✗')} ${model.id.padEnd(30)} ${red(JSON.stringify(raw.error))}`);
      failures += 1;
    }

    await sleep(1200);
  }

  console.log(
    failures === 0
      ? green(`\nAll ${CATALOG.length} catalog ids resolve\n`)
      : red(`\n${failures} catalog id(s) did not resolve\n`),
  );
  return failures === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => { console.error(e); process.exit(1); },
);
