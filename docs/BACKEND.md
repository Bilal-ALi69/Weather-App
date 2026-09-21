# The backend, end to end

Everything the server does, why it does it that way, and where each piece lives.
Written to be read start to finish.

---

## 1. What this backend is

A small local Express server that sits between the browser and
[Open-Meteo](https://open-meteo.com). It does four things:

1. **Fetches** weather and air-quality data from Open-Meteo.
2. **Normalises** it into shapes the interface can consume, without ever
   inventing a value.
3. **Caches** responses, so the interface can be re-rendered freely.
4. **Chooses** which of several forecast models to believe for a given point.

It runs on `localhost` only. There is no deployment, no hosting, no live URL.

**Language:** TypeScript on Node. **Framework:** Express 5. **Dependencies:**
Express and nothing else at runtime — all HTTP uses Node's built-in `fetch`.

---

## 2. The thing that surprises everybody: there are no weather stations

This is the single most important idea in the whole backend, so it goes first.

**Open-Meteo does not serve weather-station observations.** It serves output
from *numerical weather prediction models*. A model divides the planet into a
grid of cells and computes a forecast for each cell. When you ask for the
weather at 24.8607, 67.0011, you do not get a reading taken at that point. You
get the value for whichever grid cell contains it.

That has two consequences the rest of this document keeps returning to:

**Consequence one: the answer is for somewhere slightly else.** The response
tells you where, by echoing back the grid cell's own coordinates:

```
requested: 24.8607, 67.0011
returned:  25.0,    67.0        <- 15.49 km away
```

**Consequence two: different models give different answers.** They have
different grids, different physics and different starting data. Asked about the
same point at the same moment, they disagree — sometimes by a fraction of a
degree, sometimes by five.

So "which weather station is closest to me" has no direct answer. But a real
question does exist underneath it, and it is the one this backend answers:

> Of the models that can answer for this point, which one's grid cell is
> closest to it and tightest around it?

Every number that goes into answering it arrives in an API response. Nothing is
estimated.

---

## 3. The models (the "stations")

Ten models, from six national weather services. They fall into two tiers.

### Regional models — small area, fine grid

| Model | Provider | Grid | Covers |
|-------|----------|------|--------|
| `meteofrance_arome_france_hd` | Météo-France | **1.5 km** | France and neighbours, incl. southern England |
| `icon_d2` | DWD, Germany | **2.2 km** | Central Europe |
| `gfs_hrrr` | NOAA, USA | **3 km** | Continental United States |
| `icon_eu` | DWD, Germany | **7 km** | Europe |
| `meteofrance_arpege_europe` | Météo-France | **11 km** | Europe, wider |

### Global models — whole planet, coarse grid

| Model | Provider | Grid |
|-------|----------|------|
| `icon_global` | DWD, Germany | 11 km |
| `gfs_global` | NOAA, USA | 13 km |
| `gem_global` | CMC, Canada | 15 km |
| `ecmwf_ifs025` | ECMWF | 25 km |
| `jma_gsm` | JMA, Japan | 55 km |

Defined in **`backend/src/sources/catalog.ts`**.

### Why no `_seamless` models

Open-Meteo also offers ids like `icon_seamless`, which automatically blend a
provider's models by region and forecast horizon. They are excluded, because
under one id the effective resolution changes — ICON is 2 km over Germany and
11 km over Karachi. The scorer needs one true grid spacing per entry, and a
`_seamless` id cannot give one without lying.

### `nativeResolutionKm` is a constant, not a measurement

It comes from provider documentation, not from an API response. It is commented
as such at its definition and is never rendered as a reading. This matters
because the project's data rule is that no displayed number may be invented, and
the easiest way to break that rule is to let a constant drift into a place where
it looks measured.

---

## 4. The two limits everything is designed around

Both were measured against the live API, not assumed.

### Limit one: Open-Meteo throttles bursts, silently

Sequential requests from one machine:

```
request 1-5   0.5-1.5 s   fine
request 6     30 s        timeout
request 7     30 s        timeout
request 8     20.5 s      slow
```

No `X-RateLimit` headers are returned, so a client cannot detect this. It just
hangs. Asking ten models one-by-one on every page load is therefore impossible:
measured, it took **20.7 seconds** and silently dropped HRRR — the best model
for Denver — because the budget ran out before reaching it.

### Limit two: `current` does not support multiple models

Requesting several models with `&current=` returns **one unlabelled block**,
from the first model in the list, with nothing to say which one it was. Asking
would invite attributing one model's reading to all of them.

`hourly` and `daily` *do* support multiple models, via suffixed keys:

```
hourly: { time, temperature_2m_icon_d2, temperature_2m_gfs_global, ... }
```

---

## 5. The central idea: geometry is not weather

The insight that makes this cheap:

> **The grid cell a model answers from never changes.** It is a property of that
> model's grid — terrain, effectively — not of today's weather.

So the two are cached on completely different clocks:

| What | Changes | Cached for |
|------|---------|-----------|
| Which cell each model answers from | never | **30 days**, on disk |
| The weather in that cell | constantly | **10 minutes**, in memory |

A location seen before costs **two upstream requests** to refresh. That is fewer
than the original single-source design used, while consulting every model.

---

## 6. Request flow

### Warm path — location seen before

```
GET /api/forecast/best?lat=24.8607&lon=67.0011
   │
   ├─ 1. Validate coordinates                             no network
   ├─ 2. Load cached geometry for every catalog model      no network, from disk
   ├─ 3. Rank by grid distance, keep nearest 6             no network
   │
   ├─ 4. ONE request: hourly + daily for all 6 models      ← upstream call 1
   ├─ 5. Split suffixed keys into 6 normal responses
   ├─ 6. Normalise each through normalizeForecast
   ├─ 7. Reject outliers, score survivors, pick a winner   no network
   │
   ├─ 8. ONE request: `current`, pinned to the winner      ← upstream call 2
   └─ 9. Return the winner's forecast + the full ranking
```

### Cold path — location never seen

Before step 2, each unknown model is probed with a minimal request to learn its
grid cell — **three at a time**, to stay under the burst limit. Results are
written to disk and that cost is never paid again for that location.

Models that answer "No data is available for this location" are how coverage is
*discovered* rather than hardcoded. A model with no domain here simply says so.

---

## 7. How the winner is chosen

All of this lives in **`backend/src/sources/score.ts`**, which is pure — no
network, no clock, no I/O — which is why it can be tested offline.

### It is arithmetic, not an AI

Deliberately. The inputs are a distance, a documented constant and a median. A
language model would be slower, non-reproducible, and would put hallucination
risk directly in the path of a displayed number.

### The score

```
effectiveRadiusKm = gridDistanceKm + (nativeResolutionKm / 2)
gapFraction       = missingFieldCount / 22
score             = effectiveRadiusKm × (1 + gapFraction)

lowest score wins
```

**Why half the cell width?** Proximity to a cell *centre* flatters a coarse
model. A 25 km cell centred 1 km away still describes 25 km of averaged terrain.
Adding half the width approximates how far away the edge of the described area
is. It is what lets a 3 km model 5 km away beat a 25 km model 1 km away.

**Why is the gap penalty proportional?** Because an absolute one was wrong. The
first version added a flat 10 km per missing field, which is dimensionally
incoherent — a fixed penalty dominates at close range and vanishes at long
range. It produced a visibly bad pick at London, where AROME answers from
0.35 km on a 1.5 km grid, four times tighter than the alternative, and lost over
one missing field out of twenty-two.

**The hard floor.** A source missing a *critical* field — currently temperature —
is marked `unavailable`, not merely penalised. There is no weather screen worth
drawing without a temperature.

### The consensus check

Models occasionally produce a wild value. Before scoring, they vote:

```
threshold = max(2.5 °C, 3 × medianAbsoluteDeviation)
reject any source further than `threshold` from the median
```

Runs only with **three or more** sources — a median of two is meaningless.

**Why median absolute deviation and not standard deviation?** The thing being
detected is a single wild reading, and a single wild reading inflates a standard
deviation enough to hide inside it. MAD does not move.

**Why not a fixed threshold?** 3 °C of spread is enormous on a stable tropical
night and unremarkable during a frontal passage. A constant would encode a
climate assumption the selector has no basis for. Observed live: Denver's GEM at
8.6 °C against a 12.5 °C median was rejected; London's ARPEGE at 19.6 °C against
21.3 °C correctly survived.

**If nothing agrees with anything**, nothing is rejected. The spread is reported
instead. A real reading with a stated caveat beats refusing to show a number.

### Nothing is ever blended

The returned forecast is **the winning model's, verbatim**. No averaging across
sources. A mean temperature would be a number no API ever returned, and showing
it would break the project's central data rule. The consensus maths decides
*which source to trust*; it never becomes a displayed value.

### Losers are kept

Every model consulted stays in the response, ranked, with its status and the
reason it lost:

| Status | Meaning |
|--------|---------|
| `selected` | the source being shown |
| `candidate` | usable, scored worse |
| `rejected-outlier` | disagreed with the consensus |
| `unavailable` | no domain here, failed, or beyond the nearest six |

---

## 8. Worked example

Live output for Munich, 48.1351, 11.582:

```
● AROME France HD    0.56 km   ~1.5 km   16.1 °C   score  1.31   ← selected
· ICON-D2           0.56 km   ~2.2 km   15.1 °C   score  1.66
· ICON-EU           1.83 km   ~7 km     14.2 °C   score  5.33
· ICON Global       3.38 km   ~11 km    14.0 °C   score  8.88
· ARPEGE Europe     4.13 km   ~11 km    14.0 °C   score  9.63
· GEM Global        2.90 km   ~15 km    13.6 °C   score 10.40
· GFS Global        5.24 km   ~13 km        —       not consulted — beyond the nearest 6
```

AROME and ICON-D2 answer from the *same distance*, 0.56 km. AROME wins on grid
alone: 1.5 km versus 2.2 km. `0.56 + 0.75 = 1.31` against `0.56 + 1.1 = 1.66`.

The spread across all six is 13.6–16.1 °C — two and a half degrees, at the same
moment, for the same spot. That is the disagreement the selector exists to
resolve, and it is why picking a source deliberately is worth doing.

---

## 9. Naming the location

Open-Meteo has **no reverse-geocoding endpoint** — coordinates cannot be turned
into a place name. A third-party geocoder was declined: it adds a dependency
outside Open-Meteo and sends the user's position to a service with no other role
here.

So the label degrades through tiers, and **always reports which tier it came
from** (`backend/src/sources/place.ts`):

| `source` | Example | From |
|----------|---------|------|
| `user-named` | `Home` | what the user typed, kept in `localStorage` |
| `geocoded` | `Lahore` | the `/api/geocode` search, when the user searched |
| `timezone` | `Asia/Karachi` | the `timezone` field on the forecast response |
| `coordinates` | `-30.000, -140.000` | last resort |

**The timezone label is kept whole on purpose.** Reducing `Europe/Berlin` to
`Berlin` produces something that reads as a city — and it is the *wrong* city
for a user in Munich. `Europe/Berlin` is unmistakably a timezone. Offset-only
zones like `Etc/GMT+9` name no place at all and fall through to coordinates.

---

## 10. Never inventing a value

The rule: **no number is displayed that did not come from an API response.**

Mechanically enforced by two pieces:

**`normalize/gaps.ts`** — the `GapCollector`. Every field read goes through
`pick()` or `series()`, which return `null` for anything absent and record *why*:

```ts
{ path: 'current.pressureHpa', reason: 'null-in-response' }
```

**`types/result.ts`** — a success carries its gaps:

```ts
type DataState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T; gaps: FieldGap[] }
  | { status: 'error'; error: AppError }
```

A response can be usable and incomplete at once. Pressure missing while
everything else arrived is a *success with one gap* — not an error, and
emphatically not a pressure of zero. The interface says "we don't have this"
instead of rendering a plausible lie.

---

## 11. Every file

```
backend/
├── public/
│   └── locate.html          geolocation harness (throwaway; not the UI)
├── scripts/
│   ├── verify.ts            Segment 1 live check
│   ├── verifySources.ts     multi-source live check
│   └── verifyCatalog.ts     every model id still resolves
├── src/
│   ├── server.ts            Express app and routes
│   ├── cache/
│   │   ├── ttlCache.ts      in-memory TTL, for weather
│   │   └── diskCache.ts     on-disk TTL, for geometry
│   ├── openmeteo/
│   │   ├── endpoints.ts     every URL this app builds
│   │   ├── fetch.ts         fetch + typed error mapping; nothing throws past here
│   │   └── raw.types.ts     Open-Meteo's shapes, mirrored exactly
│   ├── normalize/
│   │   ├── forecast.ts      raw -> Forecast
│   │   ├── airQuality.ts    raw -> AirQuality
│   │   ├── geocode.ts       raw -> Place[]
│   │   ├── gaps.ts          records what was missing, never substitutes
│   │   └── derive.ts        wind vectors, 0-1 motion scalars, day/night
│   ├── sources/
│   │   ├── catalog.ts       the ten models, resolutions, region boxes
│   │   ├── distance.ts      haversine
│   │   ├── geometry.ts      discover + cache each model's grid cell
│   │   ├── split.ts         multi-model response -> N normal responses
│   │   ├── score.ts         PURE. the whole decision.
│   │   ├── select.ts        orchestration: geometry -> weather -> decision
│   │   └── place.ts         the location label and its provenance
│   ├── routes/
│   │   ├── bestForecast.ts  GET /api/forecast/best
│   │   ├── forecast.ts      GET /api/forecast, /api/air-quality
│   │   ├── geocode.ts       GET /api/geocode
│   │   ├── cachedResource.ts  factory for single-URL cached routes
│   │   ├── params.ts        query validation
│   │   └── respond.ts       response envelope, X-Cache, status codes
│   └── types/
│       ├── domain.ts        what the UI consumes
│       └── result.ts        Result, AppError, DataState, FieldGap
└── test/                    82 tests
```

---

## 12. The API

### `GET /api/forecast/best?lat=&lon=[&name=]`

The multi-source route. Returns the best model's forecast plus the full ranking.

```jsonc
{
  "status": "success",
  "data": {
    "forecast": { "location": {...}, "current": {...}, "hourly": [...], "daily": [...] },
    "sources": {
      "requested": { "latitude": 48.1351, "longitude": 11.582 },
      "place":     { "label": "Europe/Berlin", "source": "timezone", ... },
      "selected":  { "id": "meteofrance_arome_france_hd", "score": 1.31, ... },
      "candidates": [ /* every model consulted, ranked */ ],
      "agreement": {
        "sourceCount": 6, "medianC": 14.1,
        "minC": 13.6, "maxC": 16.1, "spreadC": 2.5, "thresholdC": 2.5
      }
    }
  },
  "gaps": []
}
```

### The others

| Route | Purpose |
|-------|---------|
| `GET /api/forecast?lat=&lon=` | single-source forecast (Open-Meteo's default model) |
| `GET /api/air-quality?lat=&lon=` | PM2.5, PM10, AQI, ozone, NO₂ |
| `GET /api/geocode?q=` | city name → coordinates; also the location-denied fallback |
| `GET /api/health` | liveness |

### Response envelope

Every route returns `DataState` minus `loading`, so a parsed body drops straight
into component state. Headers: `X-Cache: HIT|MISS`, `Cache-Control: private,
max-age=<remaining ttl>`.

Errors map to real status codes: `bad-request` → 400, `location-not-found` →
404, `timeout` → 504, everything upstream → 502.

---

## 13. Geolocation

`navigator.geolocation.getCurrentPosition()` in the browser, then
`/api/forecast/best` with the coordinates.

Permission state is **explicit** — `prompt | granted | denied | unavailable` —
never inferred from a missing coordinate.

**When denied, unavailable, or timed out**, the user searches for a city, and the
choice is kept in `localStorage` so they are never asked twice. That path is the
"search another city" feature the interface needs anyway.

**No IP-based fallback.** It would add a non-Open-Meteo dependency, leak the IP
to a third party, and is city-level accurate — which would quietly defeat a
selector built on sub-kilometre grid distances.

Geolocation requires a secure context, but **`localhost` counts as secure**, so
no certificate setup is needed.

---

## 14. Running and testing

```bash
npm install

npm run dev              # server on http://localhost:3001
npm test                 # 82 tests, offline, ~0.6 s
npm run typecheck        # tsc --noEmit

npm run verify           # Segment 1, live API
npm run verify:sources   # multi-source ranking tables, live API
npm run verify:catalog   # every model id still resolves, live API
```

Then open **http://localhost:3001/locate.html**, allow location, and watch the
ranking for wherever you actually are.

### What the tests cover

Offline (`backend/test/sources.test.ts`): haversine against known distances and
the antimeridian; catalog coverage and ordering; the scoring trade-offs
including the London case that killed the flat penalty; outlier rejection
against the real Denver and London readings; the floor and the no-cluster case;
suffix splitting including models whose ids share a prefix; the timezone label
tiers; local-hour conversion across positive, negative and half-hour offsets.

Live: catalog liveness, and full ranking tables with a cache-hit assertion.

### A bug worth knowing about

`verifySources` caught one that the unit tests could not. Open-Meteo writes
series times in **local** time with no offset suffix. Comparing them against a
UTC instant read the wrong hour — at Karachi it compared models on the afternoon
peak while displaying the evening value, a discrepancy of several degrees
between the number shown and the source credited for it. Fixed in
`localHourKey()`, and now covered by tests. It is the reason the live scripts
exist alongside the unit tests.

---

## 15. Known limits

- **No real reverse geocoding.** See §9. A geolocated user sees a timezone, not
  a city, unless they name the place themselves.
- **Air quality is single-source.** Open-Meteo's air-quality API offers only CAMS
  European and CAMS global, a much narrower choice. Worth revisiting.
- **Region boxes are approximate.** They only avoid pointless requests, never
  choose a winner, so a wrong box costs one wasted request — never a wrong
  answer.
- **The burst limit is undocumented** and could change. Mitigated by the
  concurrency cap and by geometry caching keeping the steady state at two
  requests.
- **`nativeResolutionKm` needs occasional review.** If a provider upgrades a
  model's grid, the constant goes stale. `verify:catalog` proves the id still
  resolves; it cannot prove the resolution is current.
