/**
 * Segment 1 verification.
 *
 * Boots the real server on an ephemeral port, geocodes Karachi and Lahore, and
 * pulls forecast + air quality for each — twice, so the cache is proven by the
 * X-Cache header rather than assumed. Prints the normalized shapes so they can
 * be eyeballed before any UI exists.
 *
 *   npm run verify
 */
import type { AddressInfo } from 'node:net';
import { createServer } from '../src/server';
import type { AirQuality, Forecast, Place } from '../src/types/domain';
import type { AppError, FieldGap } from '../src/types/result';

type Body<T> =
  | { status: 'success'; data: T; gaps: FieldGap[] }
  | { status: 'error'; error: AppError };

interface Fetched<T> {
  body: Body<T>;
  cache: string;
}

const CITIES = ['Karachi', 'Lahore'];

/** Missing values print as an em dash. A blank or a 0 here would be a bug. */
const show = (value: number | null, unit: string | null): string =>
  value === null ? '—' : `${value}${unit ?? ''}`;

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;

async function get<T>(base: string, path: string): Promise<Fetched<T>> {
  const res = await fetch(`${base}${path}`);
  return { body: (await res.json()) as Body<T>, cache: res.headers.get('x-cache') ?? '?' };
}

function printForecast(forecast: Forecast, gaps: FieldGap[]): void {
  const { current, units, hourly, daily } = forecast;

  console.log(`  ${bold('current')}  ${current.time}  ${current.isDay ? 'day' : 'night'}`);
  console.log(
    `    temp ${show(current.temperatureC, units.temperature)}` +
      `  feels ${show(current.apparentTemperatureC, units.apparentTemperature)}` +
      `  humidity ${show(current.humidityPct, units.humidity)}` +
      `  pressure ${show(current.pressureHpa, units.pressure)}`,
  );
  console.log(
    `    wind ${current.wind ? `${current.wind.speedKmh}${units.windSpeed ?? ''} from ${current.wind.fromDegrees}°` : '—'}` +
      `  precip ${show(current.precipitationMm, units.precipitation)}` +
      `  wmo ${current.weatherCode ?? '—'}`,
  );
  console.log(
    dim(
      `    motion  windIntensity ${current.motion.windIntensity ?? '—'}` +
        `  precipIntensity ${current.motion.precipIntensity ?? '—'}` +
        `  vector ${current.wind ? `(${current.wind.unit.x}, ${current.wind.unit.y})` : '—'}`,
    ),
  );

  console.log(`  ${bold('hourly')}   ${hourly.length} points`);
  for (const h of hourly.slice(0, 3)) {
    console.log(
      `    ${h.time}  ${show(h.temperatureC, units.temperature).padEnd(7)}` +
        `  rain ${show(h.precipitationProbabilityPct, '%').padEnd(5)}` +
        `  ${h.isDay === null ? '?' : h.isDay ? 'day  ' : 'night'}` +
        dim(`  wi ${h.motion.windIntensity?.toFixed(3) ?? '—'}`),
    );
  }
  console.log(dim(`    … ${Math.max(0, hourly.length - 3)} more`));

  console.log(`  ${bold('daily')}    ${daily.length} days`);
  for (const d of daily.slice(0, 2)) {
    console.log(
      `    ${d.date}  ${show(d.temperatureMinC, '')}–${show(d.temperatureMaxC, units.temperature)}` +
        `  sunrise ${d.sunrise?.slice(11) ?? '—'}  sunset ${d.sunset?.slice(11) ?? '—'}`,
    );
  }

  printGaps(gaps);
}

function printAirQuality(air: AirQuality, gaps: FieldGap[]): void {
  const c = air.current;
  console.log(`  ${bold('air')}      ${c.time}`);
  console.log(
    `    pm2.5 ${show(c.pm2_5, ' µg/m³')}  pm10 ${show(c.pm10, ' µg/m³')}` +
      `  EAQI ${show(c.europeanAqi, '')}  US AQI ${show(c.usAqi, '')}`,
  );
  console.log(dim(`    hourly ${air.hourly.length} points`));
  printGaps(gaps);
}

function printGaps(gaps: FieldGap[]): void {
  if (gaps.length === 0) {
    console.log(dim('    gaps: none'));
    return;
  }
  console.log(`    gaps: ${gaps.map((g) => `${g.path} (${g.reason})`).join(', ')}`);
}

async function main(): Promise<number> {
  const server = createServer().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  console.log(dim(`server on ${base}\n`));

  let failures = 0;

  for (const pass of [1, 2]) {
    console.log(bold(`═══ pass ${pass} ${pass === 2 ? '(expecting cache hits)' : ''}`));

    for (const city of CITIES) {
      const geo = await get<Place[]>(base, `/api/geocode?q=${encodeURIComponent(city)}`);
      if (geo.body.status === 'error') {
        console.error(`✗ ${city}: geocode failed — ${geo.body.error.kind}`);
        failures++;
        continue;
      }
      const place = geo.body.data[0]!;
      const coords = `lat=${place.latitude}&lon=${place.longitude}`;

      const [forecast, air] = await Promise.all([
        get<Forecast>(base, `/api/forecast?${coords}`),
        get<AirQuality>(base, `/api/air-quality?${coords}`),
      ]);

      console.log(
        `\n${bold(place.name)}, ${place.admin1 ?? '—'}, ${place.country ?? '—'} ` +
          dim(`(${place.latitude}, ${place.longitude} · ${place.timezone})`) +
          `  cache: geocode ${geo.cache} · forecast ${forecast.cache} · air ${air.cache}`,
      );

      if (forecast.body.status === 'success') {
        printForecast(forecast.body.data, forecast.body.gaps);
      } else {
        console.error(`  ✗ forecast failed — ${JSON.stringify(forecast.body.error)}`);
        failures++;
      }

      if (air.body.status === 'success') {
        printAirQuality(air.body.data, air.body.gaps);
      } else {
        console.error(`  ✗ air quality failed — ${JSON.stringify(air.body.error)}`);
        failures++;
      }

      if (pass === 2) {
        for (const [label, got] of [
          ['forecast', forecast.cache],
          ['air-quality', air.cache],
          ['geocode', geo.cache],
        ] as const) {
          if (got !== 'HIT') {
            console.error(`  ✗ expected ${label} cache HIT on pass 2, got ${got}`);
            failures++;
          }
        }
      }
    }
    console.log('');
  }

  console.log(bold('═══ error states'));
  const missing = await get<Place[]>(base, '/api/geocode?q=zzzzqqqnotacity');
  console.log(`  unknown city  → ${JSON.stringify(missing.body)}`);
  if (missing.body.status !== 'error' || missing.body.error.kind !== 'location-not-found') {
    console.error('  ✗ expected location-not-found');
    failures++;
  }

  const badCoords = await get<Forecast>(base, '/api/forecast?lat=999&lon=0');
  console.log(`  lat out of range → ${JSON.stringify(badCoords.body)}`);
  if (badCoords.body.status !== 'error' || badCoords.body.error.kind !== 'bad-request') {
    console.error('  ✗ expected bad-request');
    failures++;
  }

  const noParams = await get<Forecast>(base, '/api/forecast');
  console.log(`  missing params   → ${JSON.stringify(noParams.body)}`);
  if (noParams.body.status !== 'error' || noParams.body.error.kind !== 'bad-request') {
    console.error('  ✗ expected bad-request');
    failures++;
  }

  server.close();

  console.log('');
  console.log(failures === 0 ? bold('✓ all checks passed') : bold(`✗ ${failures} check(s) failed`));
  return failures === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
