"""
Raw Open-Meteo responses → the shapes in wx_types.

Two rules hold everywhere in this file:
  - null in, None out. Never 0 as a stand-in for a value we don't have.
  - Every missing field is recorded as a FieldGap so the caller can say
    "we don't have this" instead of rendering a blank.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

from wx_types import (
    AirQuality,
    AirQualityReading,
    CurrentConditions,
    DailyPoint,
    FieldGap,
    Forecast,
    ForecastUnits,
    HourlyPoint,
    LocationMeta,
    MotionInputs,
    Place,
    Result,
    WindVector,
    err,
    ok,
)

# ── Derived values for the motion layer ─────────────────────────────────────

# Ceilings for the normalized 0-1 motion scalars. Presentation constants, not
# measurements: 60 km/h is roughly the top of everyday wind; 10 mm/h is heavy
# rain. Values above either ceiling clamp, because motion has to stay legible
# past the point where the number keeps climbing.
WIND_CEILING_KMH = 60
PRECIP_CEILING_MMH = 10


def clamp01(value: float) -> float:
    if math.isnan(value):
        return 0.0
    return min(1.0, max(0.0, value))


def _round(value: float, decimals: int) -> float:
    rounded = round(value, decimals)
    return 0.0 if rounded == 0 else rounded  # collapse -0.0


def wind_vector(speed_kmh: Optional[float], from_degrees: Optional[float]) -> Optional[WindVector]:
    """
    Wind from the north yields unit (0, 1) — moving down the screen. Returns
    None if either half is missing; a direction without a speed is not a wind
    vector, and we do not invent the other half.
    """
    if speed_kmh is None or from_degrees is None:
        return None
    radians = math.radians(from_degrees + 180)
    return WindVector(
        speed_kmh=speed_kmh,
        from_degrees=from_degrees,
        unit_x=_round(math.sin(radians), 6),
        unit_y=_round(-math.cos(radians), 6),
    )


def motion_inputs(wind_speed_kmh: Optional[float], precipitation_mm: Optional[float]) -> MotionInputs:
    return MotionInputs(
        wind_intensity=None if wind_speed_kmh is None else _round(clamp01(wind_speed_kmh / WIND_CEILING_KMH), 4),
        precip_intensity=None
        if precipitation_mm is None
        else _round(clamp01(precipitation_mm / PRECIP_CEILING_MMH), 4),
    )


def is_day_at(time: str, sunrise: Optional[str], sunset: Optional[str]) -> Optional[bool]:
    """
    Open-Meteo returns local wall-clock ISO strings ('2026-09-16T12:45') for the
    location's own timezone when timezone=auto, so these compare correctly as
    strings — no datetime parsing, no chance of this machine's timezone leaking in.
    """
    if sunrise is None or sunset is None:
        return None
    return sunrise <= time < sunset


# ── Gap tracking ────────────────────────────────────────────────────────────


class GapCollector:
    """
    Scalar fields on `current` are recorded individually; a series records one
    gap for a missing field *array* rather than one per hour. A null at a single
    index is already visible as None in the data.
    """

    def __init__(self) -> None:
        self.gaps: List[FieldGap] = []

    def record(self, path: str, reason: str) -> None:
        self.gaps.append(FieldGap(path=path, reason=reason))

    def pick(self, path: str, obj: Dict[str, Any], key: str) -> Any:
        """Read a scalar, recording why it's missing when it is. Never substitutes."""
        if key not in obj:
            self.record(path, "absent-from-response")
            return None
        if obj[key] is None:
            self.record(path, "null-in-response")
            return None
        return obj[key]

    def series(self, path: str, obj: Dict[str, Any], key: str) -> Optional[List[Any]]:
        if key not in obj:
            self.record(path, "absent-from-response")
            return None
        return obj[key]


def _at(series: Optional[List[Any]], i: int) -> Any:
    """Index into an optional series. Absent series or out of range both read as None."""
    if series is None or i >= len(series):
        return None
    return series[i]


def _location(raw: Dict[str, Any]) -> LocationMeta:
    return LocationMeta(
        latitude=raw["latitude"],
        longitude=raw["longitude"],
        timezone=raw["timezone"],
        utc_offset_seconds=raw["utc_offset_seconds"],
        elevation_m=raw.get("elevation"),
    )


# ── Forecast ────────────────────────────────────────────────────────────────


def normalize_forecast(raw: Dict[str, Any]) -> Result[Forecast]:
    if not raw.get("current"):
        return err("invalid-response", "forecast response has no `current` block")
    if not raw.get("hourly", {}).get("time"):
        return err("invalid-response", "forecast response has no `hourly.time`")

    gaps = GapCollector()
    daily = _normalize_daily(raw, gaps)
    sun = {d.date: (d.sunrise, d.sunset) for d in daily}

    return ok(
        Forecast(
            location=_location(raw),
            current=_normalize_current(raw["current"], gaps),
            hourly=_normalize_hourly(raw["hourly"], sun, gaps),
            daily=daily,
            units=_normalize_units(raw),
        ),
        gaps.gaps,
    )


def _normalize_current(c: Dict[str, Any], gaps: GapCollector) -> CurrentConditions:
    wind_speed = gaps.pick("current.windSpeedKmh", c, "wind_speed_10m")
    wind_direction = gaps.pick("current.windDirection", c, "wind_direction_10m")
    precipitation = gaps.pick("current.precipitationMm", c, "precipitation")
    is_day_raw = gaps.pick("current.isDay", c, "is_day")

    return CurrentConditions(
        time=c["time"],
        temperature_c=gaps.pick("current.temperatureC", c, "temperature_2m"),
        apparent_temperature_c=gaps.pick("current.apparentTemperatureC", c, "apparent_temperature"),
        humidity_pct=gaps.pick("current.humidityPct", c, "relative_humidity_2m"),
        pressure_hpa=gaps.pick("current.pressureHpa", c, "surface_pressure"),
        precipitation_mm=precipitation,
        weather_code=gaps.pick("current.weatherCode", c, "weather_code"),
        wind=wind_vector(wind_speed, wind_direction),
        is_day=None if is_day_raw is None else is_day_raw == 1,
        motion=motion_inputs(wind_speed, precipitation),
    )


def _normalize_hourly(h: Dict[str, Any], sun: Dict[str, tuple], gaps: GapCollector) -> List[HourlyPoint]:
    temperature = gaps.series("hourly.temperatureC", h, "temperature_2m")
    apparent = gaps.series("hourly.apparentTemperatureC", h, "apparent_temperature")
    precip_prob = gaps.series("hourly.precipitationProbabilityPct", h, "precipitation_probability")
    precip = gaps.series("hourly.precipitationMm", h, "precipitation")
    humidity = gaps.series("hourly.humidityPct", h, "relative_humidity_2m")
    pressure = gaps.series("hourly.pressureHpa", h, "surface_pressure")
    weather_code = gaps.series("hourly.weatherCode", h, "weather_code")
    wind_speed = gaps.series("hourly.windSpeedKmh", h, "wind_speed_10m")
    wind_direction = gaps.series("hourly.windDirection", h, "wind_direction_10m")

    points = []
    for i, time in enumerate(h["time"]):
        speed = _at(wind_speed, i)
        precipitation_mm = _at(precip, i)
        sunrise, sunset = sun.get(time[:10], (None, None))
        points.append(
            HourlyPoint(
                time=time,
                temperature_c=_at(temperature, i),
                apparent_temperature_c=_at(apparent, i),
                precipitation_probability_pct=_at(precip_prob, i),
                precipitation_mm=precipitation_mm,
                humidity_pct=_at(humidity, i),
                pressure_hpa=_at(pressure, i),
                weather_code=_at(weather_code, i),
                wind=wind_vector(speed, _at(wind_direction, i)),
                is_day=is_day_at(time, sunrise, sunset),
                motion=motion_inputs(speed, precipitation_mm),
            )
        )
    return points


def _normalize_daily(raw: Dict[str, Any], gaps: GapCollector) -> List[DailyPoint]:
    d = raw.get("daily")
    if not d or not d.get("time"):
        gaps.record("daily", "absent-from-response")
        return []

    weather_code = gaps.series("daily.weatherCode", d, "weather_code")
    t_max = gaps.series("daily.temperatureMaxC", d, "temperature_2m_max")
    t_min = gaps.series("daily.temperatureMinC", d, "temperature_2m_min")
    sunrise = gaps.series("daily.sunrise", d, "sunrise")
    sunset = gaps.series("daily.sunset", d, "sunset")
    precip_prob_max = gaps.series("daily.precipitationProbabilityMaxPct", d, "precipitation_probability_max")
    wind_max = gaps.series("daily.windSpeedMaxKmh", d, "wind_speed_10m_max")

    return [
        DailyPoint(
            date=date,
            weather_code=_at(weather_code, i),
            temperature_max_c=_at(t_max, i),
            temperature_min_c=_at(t_min, i),
            sunrise=_at(sunrise, i),
            sunset=_at(sunset, i),
            precipitation_probability_max_pct=_at(precip_prob_max, i),
            wind_speed_max_kmh=_at(wind_max, i),
        )
        for i, date in enumerate(d["time"])
    ]


def _normalize_units(raw: Dict[str, Any]) -> ForecastUnits:
    current_units = raw.get("current_units") or {}
    hourly_units = raw.get("hourly_units") or {}

    def unit(key: str) -> Optional[str]:
        return current_units.get(key) or hourly_units.get(key)

    return ForecastUnits(
        temperature=unit("temperature_2m"),
        apparent_temperature=unit("apparent_temperature"),
        wind_speed=unit("wind_speed_10m"),
        pressure=unit("surface_pressure"),
        precipitation=unit("precipitation"),
        humidity=unit("relative_humidity_2m"),
    )


# ── Air quality ─────────────────────────────────────────────────────────────


def normalize_air_quality(raw: Dict[str, Any]) -> Result[AirQuality]:
    if not raw.get("current"):
        return err("invalid-response", "air-quality response has no `current` block")

    gaps = GapCollector()
    c = raw["current"]
    current = AirQualityReading(
        time=c["time"],
        pm2_5=gaps.pick("airQuality.current.pm2_5", c, "pm2_5"),
        pm10=gaps.pick("airQuality.current.pm10", c, "pm10"),
        european_aqi=gaps.pick("airQuality.current.europeanAqi", c, "european_aqi"),
        us_aqi=gaps.pick("airQuality.current.usAqi", c, "us_aqi"),
        ozone=gaps.pick("airQuality.current.ozone", c, "ozone"),
        nitrogen_dioxide=gaps.pick("airQuality.current.nitrogenDioxide", c, "nitrogen_dioxide"),
    )
    return ok(AirQuality(location=_location(raw), current=current, hourly=_normalize_aq_hourly(raw, gaps)), gaps.gaps)


def _normalize_aq_hourly(raw: Dict[str, Any], gaps: GapCollector) -> List[AirQualityReading]:
    h = raw.get("hourly")
    if not h or not h.get("time"):
        gaps.record("airQuality.hourly", "absent-from-response")
        return []

    pm2_5 = gaps.series("airQuality.hourly.pm2_5", h, "pm2_5")
    pm10 = gaps.series("airQuality.hourly.pm10", h, "pm10")
    european_aqi = gaps.series("airQuality.hourly.europeanAqi", h, "european_aqi")
    us_aqi = gaps.series("airQuality.hourly.usAqi", h, "us_aqi")
    ozone = gaps.series("airQuality.hourly.ozone", h, "ozone")
    no2 = gaps.series("airQuality.hourly.nitrogenDioxide", h, "nitrogen_dioxide")

    return [
        AirQualityReading(
            time=time,
            pm2_5=_at(pm2_5, i),
            pm10=_at(pm10, i),
            european_aqi=_at(european_aqi, i),
            us_aqi=_at(us_aqi, i),
            ozone=_at(ozone, i),
            nitrogen_dioxide=_at(no2, i),
        )
        for i, time in enumerate(h["time"])
    ]


# ── Geocoding ───────────────────────────────────────────────────────────────


def normalize_places(raw: Dict[str, Any], query: str) -> Result[List[Place]]:
    """
    Open-Meteo omits `results` entirely when nothing matches — it does not send
    an empty array — so "no match" is a distinct, typed outcome.
    """
    results = raw.get("results")
    if not results:
        return err("location-not-found", query)
    return ok(
        [
            Place(
                id=r["id"],
                name=r["name"],
                latitude=r["latitude"],
                longitude=r["longitude"],
                timezone=r["timezone"],
                country=r.get("country"),
                country_code=r.get("country_code"),
                admin1=r.get("admin1"),
                population=r.get("population"),
            )
            for r in results
        ]
    )
