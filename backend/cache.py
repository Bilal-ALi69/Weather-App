"""
A small TTL cache backed by JSON files.

The TS version kept a dict in memory because the Express process was long-lived.
A script exits after every run, so the cache lives on disk instead — that is the
only way a second `python main.py` can actually be a cache hit. The clock is
injectable so expiry can be tested without waiting on real time.
"""
from __future__ import annotations

import hashlib
import json
import os
import time
from typing import Any, Callable, Optional


class TtlCache:
    def __init__(self, directory: str, ttl_seconds: float, now: Callable[[], float] = time.time):
        self.directory = directory
        self.ttl_seconds = ttl_seconds
        self.now = now
        os.makedirs(directory, exist_ok=True)

    def _path(self, key: str) -> str:
        # Keys contain ':' and user text; hash them so they are always a safe filename.
        return os.path.join(self.directory, hashlib.sha1(key.encode("utf-8")).hexdigest() + ".json")

    def get(self, key: str) -> Optional[Any]:
        path = self._path(key)
        try:
            with open(path, encoding="utf-8") as f:
                entry = json.load(f)
        except (FileNotFoundError, json.JSONDecodeError):
            return None

        if self.now() >= entry["expires_at"]:
            try:
                os.remove(path)
            except FileNotFoundError:
                pass
            return None
        return entry["value"]

    def set(self, key: str, value: Any) -> None:
        entry = {"key": key, "expires_at": self.now() + self.ttl_seconds, "value": value}
        with open(self._path(key), "w", encoding="utf-8") as f:
            json.dump(entry, f)

    def ttl_seconds_for(self, key: str) -> int:
        """Seconds until this key expires. 0 if absent."""
        try:
            with open(self._path(key), encoding="utf-8") as f:
                entry = json.load(f)
        except (FileNotFoundError, json.JSONDecodeError):
            return 0
        return max(0, round(entry["expires_at"] - self.now()))


def coord_key(prefix: str, latitude: float, longitude: float) -> str:
    """
    Cache key for a coordinate pair, rounded to 2dp (~1.1km) so near-identical
    lookups hit. Costs nothing in accuracy: Open-Meteo snaps requests to its own
    model grid anyway — asking for 24.86 returns data labelled 24.850615.
    """
    return f"{prefix}:{latitude:.2f}:{longitude:.2f}"
