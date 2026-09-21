# Geolocation and multi-source selection — design

Date: 2026-09-21
Status: awaiting review
Segment: 1.5 (between the Segment 1 data layer and the Segment 2 interface)

## Problem

The app shows weather for coordinates supplied by the caller. Two things are missing:

1. It has no idea where the user is.
2. It asks exactly one weather source, and never asks whether that source is a
   good one for the requested point.

The second matters more than it sounds. Open-Meteo answers from a *grid cell*,
not from the coordinates you asked for. At 24.8607, 67.0011 (Karachi) the
answering cells range from 1.59 km to 15.49 km away depending on the model — a
tenfold difference in how well the answer describes where you actually are.

Where it bites hardest is disagreement. At Denver, catalogue models reported
8.6 °C to 13.6 °C for the same moment at the same coordinates. Today we take
whichever answer the default happens to give, with no signal that a five-degree
spread existed at all.

## What Open-Meteo actually is

Open-Meteo has **no weather stations**. It serves gridded numerical weather
model output. "Which station is closest" has no direct answer.

It does expose ~11 independent forecast **models**, and each answers from its own
grid. That gives a real, measurable version of the same question: *which model's
grid cell is closest to, and tightest around, the user's actual position?*

Every figure the selector reasons about comes back in an API response. Nothing is
estimated. This satisfies the project data rule.

## Findings from probing the live API

All verified against the live API on 2026-09-21, not assumed.

| # | Finding | Consequence |
|---|---------|-------------|
| 1 | A response echoes the grid `latitude`/`longitude` it answered from, and it differs per model. | Grid distance is a real measured input, not an estimate. |
| 2 | `elevation` is **identical across all models** at a given point (Open-Meteo returns a DEM elevation for the requested point, not each model's orography). | Elevation cannot be a scoring term. Looks useful, isn't. |
| 3 | A full single-model request returns a payload shape-identical to what `normalizeForecast` already consumes, with zero nulls. | The existing normalizer is reusable. |
| 4 | `jma_gsm`, `ukmo_*` and `meteofrance_*` return `precipitation_probability` entirely null. | Field completeness must be a scoring term, or a near model wins while silently costing the app a field. |
| 5 | Out-of-coverage regional models return a clean `{error:true, reason:"No data is available for this location"}`. | Coverage is **discovered**, not hardcoded. `fetchOpenMeteo` already maps this to a typed `AppError`. |
| 6 | `hourly` and `daily` support multi-model in one request, via per-model suffixed keys (`temperature_2m_icon_d2`). | All candidate series can be fetched in a single request. |
| 7 | `current` does **not** support multi-model. It returns one unsuffixed value, from the first model, with nothing indicating which. | A trap. Current conditions must come from a separate pinned request. |
| 8 | Open-Meteo throttles past ~5 requests in a burst: requests 1-5 took 0.5-1.5 s, 6 and 7 timed out at 30 s, 8 took 20.5 s. No rate-limit headers are exposed. | A wide per-request fan-out is impossible. This is the constraint the design is built around. |
| 9 | A model's grid cell for a given coordinate is fixed geometry — it does not change between refreshes. | Geometry can be cached far longer than weather. This is what makes the design cheap. |

## Design

### The core move: separate geometry from data

Geometry (which cell a model answers from, and whether it covers this point) is
terrain. It is discovered once per location and cached for ~30 days.

Weather is fetched every refresh, for all surviving candidates, in one request.

Steady state is **2 upstream requests per location per refresh** — fewer than the
current single-source design uses, while consulting every model.

### Flow

Warm path (geometry cached):

1. Load cached geometry for the rounded coordinate. No network.
2. Rank candidates by `gridDistanceKm + nativeResolutionKm / 2`. No network.
3. One multi-model request: `hourly` + `daily` for the ranked candidates.
4. Split the suffixed response into N single-model-shaped objects.
5. Normalize each through the existing `normalizeForecast`.
6. Reject outliers on the current hour's temperature.
7. Score survivors, pick a winner.
8. One pinned request for the winner's true `current`.
9. Return the winner's forecast plus the full ranking.

Cold path (new location): before step 1, probe each catalog model that passes the
region pre-filter with a minimal request to learn its grid cell and coverage.
Concurrency capped at 3, which stays under the burst ceiling. Paid once per
location, then cached for 30 days.

### Region pre-filter

A static bounding box per regional model, used **only to avoid pointless
requests** — not to choose a winner. Asking a German model about Colorado wastes
one of five burst slots. Anything that passes the filter still has its coverage
confirmed by the API, so a wrong box costs a request, never a wrong answer.

Global models have no box and are always candidates.

### Scoring

One dimension, all in kilometres, so any decision is explainable in a sentence:

```
effectiveRadiusKm = gridDistanceKm + (nativeResolutionKm / 2)
gapFraction       = gaps.length / TRACKED_FIELD_COUNT
score             = effectiveRadiusKm * (1 + gapFraction * GAP_WEIGHT)
lowest wins
```

- **`gridDistanceKm`** — haversine, requested point to the cell the model
  answered from. Measured.
- **`nativeResolutionKm / 2`** — half the cell width. A cell centred 1 km away
  still averages 25 km of terrain; this is the honest correction for that. A
  documented catalog constant, commented as such, never rendered as a measurement.
- **`gapFraction`** — from the normalizer's existing `FieldGap[]`. Finding 4 is
  why this term exists.

**A flat per-gap penalty in kilometres was the first design and was wrong.**
It is dimensionally incoherent: a fixed +10 km makes one missing field dominate
at close range and vanish at long range, which is backwards. Measured against
London, it also produced a clearly bad pick — AROME answers from 0.35 km with a
1.5 km grid, four times tighter around the user than ICON-EU, and lost over one
missing field out of sixteen.

The penalty is therefore **proportional**: missing a tenth of the tracked fields
costs a tenth of the effective radius. A source can never be beaten by a
materially more distant one on completeness alone.

Completeness still has a hard floor: a source missing a **critical** field
(`CRITICAL_PATHS` — currently the current and hourly temperature series) is
`unavailable`, not merely penalised. There is no sensible weather screen without
temperature.

`GAP_WEIGHT` is 1.0 and is a tuning constant, not a law.

### Outlier rejection

```
threshold = max(OUTLIER_FLOOR_C, OUTLIER_MAD_K * medianAbsoluteDeviation)
reject when |temp - median| > threshold
```

`OUTLIER_FLOOR_C` = 2.5, `OUTLIER_MAD_K` = 3.0. Runs only with **three or more**
candidates; the median of two is meaningless.

**A fixed 3.0 °C threshold was the first design and was wrong.** 3 °C of spread
is enormous on a stable tropical night and unremarkable during a frontal
passage — a constant encodes a climate assumption the selector has no basis for.
Median absolute deviation adapts to what the models are actually doing at that
place and hour, and the floor stops a tight cluster from rejecting harmless
variation.

Verified against live data: Denver's GEM outlier (8.6 °C against a 12.5 °C
median) is still rejected; London's ARPEGE (19.6 °C against 21.3 °C) correctly
survives, where a naive fixed threshold would have been a coin toss.

Rejected candidates stay in the payload with `status: 'rejected-outlier'` and a
reason. They are demoted, never hidden.

Observed working on live data: at Denver, GEM reported 8.6 °C against a 12.6 °C
median and was correctly rejected.

If the candidates form no cluster at all, reject nothing, rank on distance alone,
and report the spread in `agreement`. A real number with a stated caveat beats no
number.

### Never blend

The returned `Forecast` is the winning model's, verbatim. No medians, no
averages, no interpolation across sources. A blended temperature would be a
number that no API ever returned, which the project data rule forbids. The
consensus calculation decides *which source to trust*; it never becomes a
displayed value.

## Module layout

```
backend/src/
  sources/
    catalog.ts      model id, label, documented native resolution, region box
    distance.ts     haversine
    geometry.ts     discover + cache per-(model, coord) grid cell and coverage
    split.ts        multi-model response -> N single-model-shaped responses
    score.ts        pure: candidates -> ranking. no I/O, no clock
    select.ts       orchestration
  routes/
    bestForecast.ts route handler
  public/
    locate.html     throwaway verification harness
```

Changes to existing files:

- `openmeteo/endpoints.ts` — `forecastUrl` gains optional `models` and field-set
  overrides.
- `routes/forecast.ts` — register the new resource.
- `server.ts` — serve `public/`, add the route.
- `normalize/forecast.ts` — **unchanged** (finding 3).

`createCachedResource` is deliberately left alone. It is single-URL by design and
the fan-out is a genuinely different shape; a sibling is cleaner than a flag.

## Data shapes

```ts
interface SourceCandidate {
  id: string;                    // 'icon_d2'
  label: string;                 // 'ICON-D2 (DWD)'
  gridLatitude: number;          // from the response
  gridLongitude: number;         // from the response
  gridDistanceKm: number;        // computed
  nativeResolutionKm: number;    // catalog constant, NOT a measurement
  gaps: FieldGap[];              // from the existing normalizer
  score: number;
  status: 'selected' | 'candidate' | 'rejected-outlier' | 'unavailable';
  note: string | null;           // why it lost
}

interface SourceSelection {
  requested: Coordinates;
  selected: SourceCandidate;
  candidates: SourceCandidate[];       // all, ranked, losers included
  agreement: {
    field: 'temperatureC';
    minC: number; maxC: number; spreadC: number;
  } | null;
}

interface RankedForecast {
  forecast: Forecast;                  // the winner's, verbatim
  sources: SourceSelection;
}
```

## Catalog

Explicit model ids with a single true resolution. Deliberately **not** the
`_seamless` variants, whose effective resolution changes by region (ICON is 2 km
over Germany and 11 km globally) — that would make `nativeResolutionKm` a lie.

Starting set: `icon_d2`, `icon_eu`, `icon_global`, `meteofrance_arome_france_hd`,
`meteofrance_arpege_europe`, `ecmwf_ifs025`, `gfs_hrrr`, `gfs_global`,
`ukmo_ukv`, `gem_global`, `jma_gsm`.

A test asserts every catalog id still resolves against the live API, so the
catalog cannot rot silently.

## Geolocation

`navigator.geolocation.getCurrentPosition` -> `/api/forecast/best?lat&lon`.

Permission state is explicit — `prompt | granted | denied | unavailable` — never
inferred from a missing coordinate.

On denial, timeout or unsupported: fall through to the existing `/api/geocode`
search, persist the choice in `localStorage`, and do not ask again. This doubles
as the "search another city" path the UI needs anyway.

No IP-based fallback. It adds a non-Open-Meteo dependency, leaks the IP to a
third party, and is city-level accurate — which would quietly defeat a selector
built on sub-kilometre grid distances.

## Naming the location

Showing a geolocated user `24.86, 67.00` is a real failure — a location the user
cannot recognise is not "their location" in any useful sense. But no third-party
geocoder and no vendored city dataset.

`sources/place.ts` resolves a label with an explicit provenance field, degrading
in this order:

| `source` | Label | Where it comes from |
|----------|-------|---------------------|
| `user-named` | whatever the user typed | `localStorage`, echoed by the client |
| `geocoded` | `"Lahore, Pakistan"` | the existing `/api/geocode` path, when the user searched |
| `timezone` | `"Asia/Karachi"` | `timezone` on the forecast response |
| `coordinates` | `"24.861, 67.001"` | last resort |

The `timezone` tier is free, comes from the API, and needs no new dependency.
It is labelled as a timezone and never as a city, because someone in Hyderabad
also gets `Asia/Karachi` and presenting that as their city would be a fabricated
claim about where they are.

This leaves a clean seam: adding a real city dataset later means adding one tier,
not reworking anything.

## Caching

| Cache | Key | TTL | Rationale |
|-------|-----|-----|-----------|
| geometry | model + rounded coord | 30 days | fixed terrain, not weather |
| ranked forecast | rounded coord | 10 min | matches existing forecast TTL |

A partial fan-out (4 of 6 candidates answered) caches normally. It is a success
with `unavailable` entries, not an error.

`X-Cache` keeps its current meaning.

## Error handling

Reuses the existing `Result` / `AppError` / `DataState` machinery unchanged.

- Some candidates fail -> success, those marked `unavailable`.
- Every candidate fails -> existing `AppError` path.
- Geometry probe fails for one model -> that model is skipped this round; the
  negative result is cached briefly so it is not retried on every refresh.
- Burst throttling -> concurrency cap of 3 plus one retry with backoff.

## Testing

Offline, no network — the scoring and geometry logic are pure:

- haversine against known distances
- Karachi: `icon_global` wins
- Munich: `icon_d2` wins from 0.56 km
- Denver: `gfs_hrrr` wins from 0.90 km
- Denver: GEM rejected as an outlier at 8.6 °C vs a 12.6 °C median
- London: AROME is nearest at 0.35 km but loses on the gap penalty (this
  documents the tuning trade-off rather than hiding it)
- no-cluster case: nothing rejected, spread reported
- total failure: correct `AppError`
- the multi-model splitter, against a captured suffixed fixture

Network, run deliberately:

- catalog liveness — every id still resolves
- `npm run verify` — extended to print the ranking table per location

Browser: `locate.html` on localhost. Geolocation works on localhost without
HTTPS, so there is no certificate setup.

## Out of scope

- The UI, motion, and the chatbot. This settles the data shape Segment 2 consumes.
- **True reverse geocoding.** Open-Meteo has no endpoint for it — already
  documented in `endpoints.ts` — and a third-party geocoder was declined for the
  same reasons as IP lookup. See "Naming the location" for what ships instead.
- Air quality multi-sourcing. Open-Meteo's air-quality API exposes CAMS European
  and global, a much narrower choice. Worth revisiting after this lands.

## Risks

| Risk | Mitigation |
|------|-----------|
| Burst throttling is undocumented and may change. | Concurrency cap, retry with backoff, partial results are a success. Geometry caching keeps steady-state at 2 requests. |
| `GAP_PENALTY_KM` and `OUTLIER_THRESHOLD_C` are judgement calls. | Both isolated as named constants in a pure module with tests pinning current behaviour, so retuning is a one-line change. |
| Catalog resolutions are documentation constants, not measurements. | Commented as such at the definition, typed separately from measured fields, never rendered as a reading. |
| Cold start for a new location costs several probes. | Once per location per 30 days. Falls back to global models if probing is throttled. |

## Decisions taken

1. Scope: geolocation plus selection now; UI in its own pass.
2. Backend: TypeScript/Express. The parallel Python implementation is deleted so
   there is one source of truth.
3. Selector: deterministic code, not an LLM. It is haversine plus a constant
   table — an LLM would be slower, non-reproducible, and would put hallucination
   risk directly in the number path, which the project rules forbid.
4. Denial path: geocode search, remembered in `localStorage`.
5. Fetch strategy: geometry/data split, after the naive wide fan-out was measured
   at 20.7 s with dropped models.
