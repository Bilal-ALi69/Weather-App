"""
Weather + air quality backend — plain Python, stdlib only, runs in the terminal.

    python backend/main.py                 # Karachi and Lahore
    python backend/main.py Karachi Tokyo   # any cities

Geocodes each city, fetches forecast and air quality from Open-Meteo, normalizes
the responses, and prints them. Responses are cached on disk in backend/.cache/
(forecast 10 min, air quality 30 min, geocode 24 h) so a second run is a HIT.

This is the temporary stand-in for the HTTP server; the functions in here are
what the FastAPI routes will call later.
"""
from __future__ import annotations

import os
import sys
from dataclasses import asdict
from typing import Callable, Dict, List, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from cache import TtlCache, coord_key  # noqa: E402
from normalize import normalize_air_quality, normalize_forecast, normalize_places  # noqa: E402
from openmeteo import air_quality_url, fetch_json, forecast_url, geocode_url  # noqa: E402
from wx_types import AirQuality, FieldGap, Forecast, Place, Result, err  # noqa: E402

CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")

FORECAST_TTL_S = 10 * 60
AIR_QUALITY_TTL_S = 30 * 60
GEOCODE_TTL_S = 24 * 60 * 60

forecast_cache = TtlCache(CACHE_DIR, FORECAST_TTL_S)
air_quality_cache = TtlCache(CACHE_DIR, AIR_QUALITY_TTL_S)
geocode_cache = TtlCache(CACHE_DIR, GEOCODE_TTL_S)


# ── Data access (what the API routes will wrap later) ───────────────────────


def _cached_fetch(cache: TtlCache, key: str, url: str, normalize: Callable[[dict], Result]) -> Tuple[Result, str]:
    """Fetch raw JSON through the cache, then normalize. Returns (result, 'HIT'|'MISS')."""
    raw = cache.get(key)
    if raw is not None:
        return normalize(raw), "HIT"

    fetched = fetch_json(url)
    if not fetched.ok:
        return fetched, "MISS"

    cache.set(key, fetched.value)
    return normalize(fetched.value), "MISS"


def validate_coords(latitude: float, longitude: float) -> Optional[Result]:
    if not -90 <= latitude <= 90:
        return err("bad-request", f"latitude {latitude} out of range -90..90")
    if not -180 <= longitude <= 180:
        return err("bad-request", f"longitude {longitude} out of range -180..180")
    return None


def get_forecast(latitude: float, longitude: float) -> Tuple[Result[Forecast], str]:
    bad = validate_coords(latitude, longitude)
    if bad:
        return bad, "MISS"
    return _cached_fetch(
        forecast_cache, coord_key("forecast", latitude, longitude), forecast_url(latitude, longitude), normalize_forecast
    )


def get_air_quality(latitude: float, longitude: float) -> Tuple[Result[AirQuality], str]:
    bad = validate_coords(latitude, longitude)
    if bad:
        return bad, "MISS"
    return _cached_fetch(
        air_quality_cache,
        coord_key("air-quality", latitude, longitude),
        air_quality_url(latitude, longitude),
        normalize_air_quality,
    )


def geocode(query: str) -> Tuple[Result[List[Place]], str]:
    query = query.strip()
    if not query:
        return err("bad-request", "empty query"), "MISS"
    return _cached_fetch(
        geocode_cache, f"geocode:{query.lower()}", geocode_url(query), lambda raw: normalize_places(raw, query)
    )


# ── Terminal output ─────────────────────────────────────────────────────────


def dim(s: str) -> str:
    return f"\x1b[2m{s}\x1b[0m"


def bold(s: str) -> str:
    return f"\x1b[1m{s}\x1b[0m"


def show(value, unit: Optional[str]) -> str:
    """Missing values print as an em dash. A blank or a 0 here would be a bug."""
    return "—" if value is None else f"{value}{unit or ''}"


def print_gaps(gaps: List[FieldGap]) -> None:
    if not gaps:
        print(dim("    gaps: none"))
    else:
        print("    gaps: " + ", ".join(f"{g.path} ({g.reason})" for g in gaps))


def print_forecast(f: Forecast, gaps: List[FieldGap]) -> None:
    c, u = f.current, f.units
    day = "?" if c.is_day is None else ("day" if c.is_day else "night")
    print(f"  {bold('current')}  {c.time}  {day}")
    print(
        f"    temp {show(c.temperature_c, u.temperature)}"
        f"  feels {show(c.apparent_temperature_c, u.apparent_temperature)}"
        f"  humidity {show(c.humidity_pct, u.humidity)}"
        f"  pressure {show(c.pressure_hpa, u.pressure)}"
    )
    wind = f"{c.wind.speed_kmh}{u.wind_speed or ''} from {c.wind.from_degrees}°" if c.wind else "—"
    print(f"    wind {wind}  precip {show(c.precipitation_mm, u.precipitation)}  wmo {show(c.weather_code, '')}")
    vector = f"({c.wind.unit_x}, {c.wind.unit_y})" if c.wind else "—"
    print(
        dim(
            f"    motion  windIntensity {show(c.motion.wind_intensity, '')}"
            f"  precipIntensity {show(c.motion.precip_intensity, '')}  vector {vector}"
        )
    )

    print(f"  {bold('hourly')}   {len(f.hourly)} points")
    for h in f.hourly[:3]:
        day = "?" if h.is_day is None else ("day  " if h.is_day else "night")
        wi = "—" if h.motion.wind_intensity is None else f"{h.motion.wind_intensity:.3f}"
        print(
            f"    {h.time}  {show(h.temperature_c, u.temperature):<7}"
            f"  rain {show(h.precipitation_probability_pct, '%'):<5}  {day}" + dim(f"  wi {wi}")
        )
    print(dim(f"    … {max(0, len(f.hourly) - 3)} more"))

    print(f"  {bold('daily')}    {len(f.daily)} days")
    for d in f.daily[:2]:
        sunrise = d.sunrise[11:] if d.sunrise else "—"
        sunset = d.sunset[11:] if d.sunset else "—"
        print(
            f"    {d.date}  {show(d.temperature_min_c, '')}–{show(d.temperature_max_c, u.temperature)}"
            f"  sunrise {sunrise}  sunset {sunset}"
        )
    print_gaps(gaps)


def print_air_quality(a: AirQuality, gaps: List[FieldGap]) -> None:
    c = a.current
    print(f"  {bold('air')}      {c.time}")
    print(
        f"    pm2.5 {show(c.pm2_5, ' µg/m³')}  pm10 {show(c.pm10, ' µg/m³')}"
        f"  EAQI {show(c.european_aqi, '')}  US AQI {show(c.us_aqi, '')}"
    )
    print(dim(f"    hourly {len(a.hourly)} points"))
    print_gaps(gaps)


def print_error(label: str, result: Result) -> None:
    e = result.error
    extra = f" (HTTP {e.status})" if e.status else ""
    print(f"  ✗ {label} failed — {e.kind}{extra}{': ' + e.detail if e.detail else ''}")


def run_city(city: str) -> int:
    """Print everything for one city. Returns number of failures."""
    geo, geo_cache = geocode(city)
    if not geo.ok:
        print(f"\n{bold(city)}")
        print_error("geocode", geo)
        return 1

    place = geo.value[0]
    forecast, forecast_cache_state = get_forecast(place.latitude, place.longitude)
    air, air_cache_state = get_air_quality(place.latitude, place.longitude)

    print(
        f"\n{bold(place.name)}, {place.admin1 or '—'}, {place.country or '—'} "
        + dim(f"({place.latitude}, {place.longitude} · {place.timezone})")
        + f"  cache: geocode {geo_cache} · forecast {forecast_cache_state} · air {air_cache_state}"
    )

    failures = 0
    if forecast.ok:
        print_forecast(forecast.value, forecast.gaps)
    else:
        print_error("forecast", forecast)
        failures += 1

    if air.ok:
        print_air_quality(air.value, air.gaps)
    else:
        print_error("air quality", air)
        failures += 1
    return failures


def main(argv: List[str]) -> int:
    cities = argv or ["Karachi", "Lahore"]
    failures = sum(run_city(city) for city in cities)
    print()
    print(bold("✓ done") if failures == 0 else bold(f"✗ {failures} failure(s)"))
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
