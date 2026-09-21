"""
Open-Meteo request construction and fetching. stdlib only (urllib) — no pip
install needed to run this backend.

One place knows what we ask for, so the normalizers can be checked against a
single list of fields.
"""
from __future__ import annotations

import json
import socket
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from wx_types import Result, err, ok

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"

DEFAULT_TIMEOUT_S = 10

FORECAST_CURRENT_FIELDS = [
    "temperature_2m",
    "apparent_temperature",
    "relative_humidity_2m",
    "precipitation",
    "weather_code",
    "surface_pressure",
    "wind_speed_10m",
    "wind_direction_10m",
    "is_day",
]

FORECAST_HOURLY_FIELDS = [
    "temperature_2m",
    "apparent_temperature",
    "precipitation_probability",
    "precipitation",
    "relative_humidity_2m",
    "surface_pressure",
    "weather_code",
    "wind_speed_10m",
    "wind_direction_10m",
]

FORECAST_DAILY_FIELDS = [
    "weather_code",
    "temperature_2m_max",
    "temperature_2m_min",
    "sunrise",
    "sunset",
    "precipitation_probability_max",
    "wind_speed_10m_max",
]

AIR_QUALITY_FIELDS = [
    "pm2_5",
    "pm10",
    "european_aqi",
    "us_aqi",
    "ozone",
    "nitrogen_dioxide",
]


def forecast_url(latitude: float, longitude: float, forecast_days: int = 7) -> str:
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "current": ",".join(FORECAST_CURRENT_FIELDS),
        "hourly": ",".join(FORECAST_HOURLY_FIELDS),
        "daily": ",".join(FORECAST_DAILY_FIELDS),
        "timezone": "auto",
        "forecast_days": forecast_days,
    }
    return f"{FORECAST_URL}?{urllib.parse.urlencode(params)}"


def air_quality_url(latitude: float, longitude: float, forecast_days: int = 3) -> str:
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "current": ",".join(AIR_QUALITY_FIELDS),
        "hourly": ",".join(AIR_QUALITY_FIELDS),
        "timezone": "auto",
        "forecast_days": forecast_days,
    }
    return f"{AIR_QUALITY_URL}?{urllib.parse.urlencode(params)}"


def geocode_url(query: str, count: int = 5) -> str:
    params = {"name": query, "count": count, "language": "en", "format": "json"}
    return f"{GEOCODING_URL}?{urllib.parse.urlencode(params)}"


# Open-Meteo has no reverse-geocoding endpoint — deliberately not implemented
# rather than faked from a bundled city list.


def fetch_json(url: str, timeout_s: float = DEFAULT_TIMEOUT_S) -> Result[Any]:
    """
    Fetch and parse JSON from Open-Meteo, mapping every failure mode onto a typed
    AppError. Nothing raises past this boundary — callers branch on the Result.
    """
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            status = resp.status
            raw = resp.read()
    except urllib.error.HTTPError as e:
        # 4xx/5xx still carry a body; Open-Meteo puts {error: true, reason} in it.
        status = e.code
        try:
            raw = e.read()
        except Exception:
            raw = b""
    except (socket.timeout, TimeoutError):
        return err("timeout", f"no response within {timeout_s}s")
    except urllib.error.URLError as e:
        reason = e.reason
        if isinstance(reason, (socket.timeout, TimeoutError)):
            return err("timeout", f"no response within {timeout_s}s")
        return err("network", str(reason))
    except OSError as e:
        return err("network", str(e))

    try:
        body = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return err("invalid-response", f"Open-Meteo returned non-JSON (HTTP {status})")

    if isinstance(body, dict) and body.get("error") is True:
        reason = str(body.get("reason", ""))
        if status == 400:
            return err("bad-request", reason)
        return err("upstream", reason, status=status)

    if not 200 <= status < 300:
        return err("upstream", "", status=status)

    return ok(body)
