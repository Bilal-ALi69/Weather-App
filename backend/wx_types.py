"""
The shapes the UI will consume. Mirrors src/types/domain.ts and result.ts so the
later FastAPI transition is a wrapper, not a rewrite.

Rule for every field here: if Open-Meteo can omit it, it is Optional and stays
None. There is no code path in this layer that turns a missing value into a
number.

(Named wx_types rather than types to avoid shadowing the stdlib module.)
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Generic, List, Optional, TypeVar

T = TypeVar("T")


# ── Errors and results ──────────────────────────────────────────────────────


@dataclass
class FieldGap:
    """A field the API did not give us. Carried alongside successful data."""

    path: str  # dotted path into the normalized shape, e.g. current.pressureHpa
    reason: str  # 'absent-from-response' | 'null-in-response'


@dataclass
class AppError:
    """
    kind is one of: network, timeout, location-not-found, upstream,
    invalid-response, bad-request. detail carries the human-readable why.
    """

    kind: str
    detail: str = ""
    status: Optional[int] = None  # upstream HTTP status, when there is one


@dataclass
class Result(Generic[T]):
    """
    Result of a fetch + normalize pass. `ok` with gaps is a real outcome: a
    response can be usable and incomplete at the same time.
    """

    ok: bool
    value: Optional[T] = None
    gaps: List[FieldGap] = field(default_factory=list)
    error: Optional[AppError] = None


def ok(value, gaps=None) -> Result:
    return Result(ok=True, value=value, gaps=list(gaps or []))


def err(kind: str, detail: str = "", status: Optional[int] = None) -> Result:
    return Result(ok=False, error=AppError(kind=kind, detail=detail, status=status))


# ── Domain ──────────────────────────────────────────────────────────────────


@dataclass
class WindVector:
    """
    from_degrees is meteorological (where wind blows *from*). unit_x/unit_y
    point where it travels *to*, in screen space (x right, y down), so a
    component can drift an element without redoing the sign flip.
    """

    speed_kmh: float
    from_degrees: float
    unit_x: float
    unit_y: float


@dataclass
class MotionInputs:
    """
    Derived 0-1 scalars for the motion layer. Transforms of real readings, not
    readings — they drive animation only and must never be rendered as numbers.
    """

    wind_intensity: Optional[float]
    precip_intensity: Optional[float]


@dataclass
class CurrentConditions:
    time: str
    temperature_c: Optional[float]
    apparent_temperature_c: Optional[float]
    humidity_pct: Optional[float]
    pressure_hpa: Optional[float]
    precipitation_mm: Optional[float]
    weather_code: Optional[int]
    wind: Optional[WindVector]
    is_day: Optional[bool]
    motion: MotionInputs


@dataclass
class HourlyPoint:
    time: str
    temperature_c: Optional[float]
    apparent_temperature_c: Optional[float]
    precipitation_probability_pct: Optional[float]
    precipitation_mm: Optional[float]
    humidity_pct: Optional[float]
    pressure_hpa: Optional[float]
    weather_code: Optional[int]
    wind: Optional[WindVector]
    is_day: Optional[bool]  # derived from that day's sunrise/sunset
    motion: MotionInputs


@dataclass
class DailyPoint:
    date: str  # YYYY-MM-DD in the location's own timezone
    weather_code: Optional[int]
    temperature_max_c: Optional[float]
    temperature_min_c: Optional[float]
    sunrise: Optional[str]
    sunset: Optional[str]
    precipitation_probability_max_pct: Optional[float]
    wind_speed_max_kmh: Optional[float]


@dataclass
class ForecastUnits:
    """Units as the API reported them, so the UI never hardcodes '°C'."""

    temperature: Optional[str]
    apparent_temperature: Optional[str]
    wind_speed: Optional[str]
    pressure: Optional[str]
    precipitation: Optional[str]
    humidity: Optional[str]


@dataclass
class LocationMeta:
    latitude: float
    longitude: float
    timezone: str
    utc_offset_seconds: int
    elevation_m: Optional[float]


@dataclass
class Forecast:
    location: LocationMeta
    current: CurrentConditions
    hourly: List[HourlyPoint]
    daily: List[DailyPoint]
    units: ForecastUnits


@dataclass
class AirQualityReading:
    time: str
    pm2_5: Optional[float]
    pm10: Optional[float]
    european_aqi: Optional[float]
    us_aqi: Optional[float]
    ozone: Optional[float]
    nitrogen_dioxide: Optional[float]


@dataclass
class AirQuality:
    location: LocationMeta
    current: AirQualityReading
    hourly: List[AirQualityReading]


@dataclass
class Place:
    id: int
    name: str
    latitude: float
    longitude: float
    timezone: str
    country: Optional[str]
    country_code: Optional[str]
    admin1: Optional[str]
    population: Optional[int]
