"""
Unit tests for the Python data layer. Uses the fixtures the TS backend recorded
from the real API, so shapes are checked without hitting the network.

    python -m unittest backend/test_backend.py
    # or, from inside backend/:
    python -m unittest test_backend
"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from cache import TtlCache, coord_key  # noqa: E402
from normalize import (  # noqa: E402
    PRECIP_CEILING_MMH,
    WIND_CEILING_KMH,
    is_day_at,
    motion_inputs,
    normalize_air_quality,
    normalize_forecast,
    normalize_places,
    wind_vector,
)

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "test", "fixtures")


def fixture(name):
    with open(os.path.join(FIXTURES, name), encoding="utf-8") as f:
        return json.load(f)


class DeriveTests(unittest.TestCase):
    def test_wind_from_north_points_down_screen(self):
        v = wind_vector(10, 0)
        self.assertEqual(v.speed_kmh, 10)
        self.assertEqual(v.from_degrees, 0)
        self.assertAlmostEqual(v.unit_x, 0)
        self.assertAlmostEqual(v.unit_y, 1)

    def test_wind_from_west_points_right(self):
        v = wind_vector(10, 270)
        self.assertAlmostEqual(v.unit_x, 1)
        self.assertAlmostEqual(v.unit_y, 0)

    def test_wind_missing_half_is_none(self):
        self.assertIsNone(wind_vector(None, 90))
        self.assertIsNone(wind_vector(10, None))

    def test_motion_inputs_clamp_and_pass_none(self):
        m = motion_inputs(WIND_CEILING_KMH * 2, PRECIP_CEILING_MMH / 2)
        self.assertEqual(m.wind_intensity, 1)
        self.assertEqual(m.precip_intensity, 0.5)
        m = motion_inputs(None, None)
        self.assertIsNone(m.wind_intensity)
        self.assertIsNone(m.precip_intensity)

    def test_is_day_at(self):
        self.assertTrue(is_day_at("2026-09-16T12:00", "2026-09-16T06:00", "2026-09-16T18:00"))
        self.assertFalse(is_day_at("2026-09-16T18:00", "2026-09-16T06:00", "2026-09-16T18:00"))
        self.assertIsNone(is_day_at("2026-09-16T12:00", None, "2026-09-16T18:00"))


class NormalizeForecastTests(unittest.TestCase):
    def test_karachi_fixture(self):
        r = normalize_forecast(fixture("forecast-karachi.json"))
        self.assertTrue(r.ok, r.error)
        f = r.value
        self.assertEqual(f.location.timezone, "Asia/Karachi")
        self.assertEqual(f.current.temperature_c, 31.9)
        self.assertTrue(f.current.is_day)
        self.assertEqual(f.current.wind.from_degrees, 211)
        self.assertEqual(f.units.temperature, "°C")
        self.assertEqual(len(f.hourly), 48)  # fixture recorded with forecast_days=2
        self.assertEqual(len(f.daily), 2)
        self.assertIn(f.hourly[12].is_day, (True, False))
        self.assertEqual(r.gaps, [])

    def test_missing_field_becomes_none_and_gap(self):
        raw = fixture("forecast-karachi.json")
        del raw["current"]["surface_pressure"]
        raw["current"]["temperature_2m"] = None
        del raw["hourly"]["precipitation_probability"]
        r = normalize_forecast(raw)
        self.assertTrue(r.ok)
        self.assertIsNone(r.value.current.pressure_hpa)
        self.assertIsNone(r.value.current.temperature_c)
        self.assertIsNone(r.value.hourly[0].precipitation_probability_pct)
        paths = {(g.path, g.reason) for g in r.gaps}
        self.assertIn(("current.pressureHpa", "absent-from-response"), paths)
        self.assertIn(("current.temperatureC", "null-in-response"), paths)
        self.assertIn(("hourly.precipitationProbabilityPct", "absent-from-response"), paths)

    def test_no_current_block_is_invalid_response(self):
        raw = fixture("forecast-karachi.json")
        del raw["current"]
        r = normalize_forecast(raw)
        self.assertFalse(r.ok)
        self.assertEqual(r.error.kind, "invalid-response")

    def test_no_daily_means_hourly_is_day_unknown(self):
        raw = fixture("forecast-karachi.json")
        del raw["daily"]
        r = normalize_forecast(raw)
        self.assertTrue(r.ok)
        self.assertEqual(r.value.daily, [])
        self.assertIsNone(r.value.hourly[0].is_day)


class NormalizeAirQualityTests(unittest.TestCase):
    def test_karachi_fixture(self):
        r = normalize_air_quality(fixture("air-quality-karachi.json"))
        self.assertTrue(r.ok, r.error)
        self.assertEqual(r.value.current.pm2_5, 35.9)
        self.assertEqual(r.value.current.us_aqi, 87)
        self.assertGreater(len(r.value.hourly), 0)


class NormalizeGeocodeTests(unittest.TestCase):
    def test_lahore(self):
        r = normalize_places(fixture("geocode-lahore.json"), "Lahore")
        self.assertTrue(r.ok)
        self.assertEqual(r.value[0].name, "Lahore")

    def test_no_match(self):
        r = normalize_places(fixture("geocode-nomatch.json"), "zzz")
        self.assertFalse(r.ok)
        self.assertEqual(r.error.kind, "location-not-found")


class CacheTests(unittest.TestCase):
    def test_ttl_expiry_with_injected_clock(self):
        t = [1000.0]
        with tempfile.TemporaryDirectory() as d:
            c = TtlCache(d, ttl_seconds=60, now=lambda: t[0])
            self.assertIsNone(c.get("k"))
            c.set("k", {"a": 1})
            self.assertEqual(c.get("k"), {"a": 1})
            t[0] += 59
            self.assertEqual(c.get("k"), {"a": 1})
            t[0] += 2
            self.assertIsNone(c.get("k"))

    def test_survives_new_instance(self):
        with tempfile.TemporaryDirectory() as d:
            TtlCache(d, ttl_seconds=60).set("k", [1, 2])
            self.assertEqual(TtlCache(d, ttl_seconds=60).get("k"), [1, 2])

    def test_coord_key_rounds(self):
        self.assertEqual(coord_key("forecast", 24.850615, 66.992485), "forecast:24.85:66.99")


if __name__ == "__main__":
    unittest.main()
