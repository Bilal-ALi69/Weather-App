# Weather App

A weather + air-quality app built around **interface craft** — the data is ordinary, the goal is an experience that feels Apple-grade. This repo currently contains the finished **data layer**: a typed TypeScript/Express backend that fetches, normalises, caches and scores forecasts from [Open-Meteo](https://open-meteo.com).

## Why I Built It

Most weather apps look the same. I wanted to build one where motion and polish are the feature, starting with a backend solid enough that the UI never has to second-guess the data — including picking the best forecast model for where you actually are.

## Features

- **Typed Open-Meteo client** — current conditions, hourly & daily forecasts, air quality (PM2.5, PM10, AQI), geocoding and reverse geocoding
- **Normalisation layer** — converts raw responses into UI-ready `current`, hourly and daily series; derives wind vectors, 0–1 intensity values and day/night state; never invents missing values
- **Multi-model source selection** — scores several forecast models against your location and picks the best (`/api/forecast/best`)
- **Geolocation** helper page (`backend/public/locate.html`)
- **Caching** — in-memory TTL cache plus disk cache (forecast ~10 min, air quality ~30 min)
- **82 unit tests** with recorded fixtures (Vitest)

## Tech Stack

- TypeScript, Node.js (built-in `fetch`)
- Express 5
- Vitest, tsx
- Data: Open-Meteo (free, no API key)

## Setup & Run

Requires Node.js 20+.

```bash
git clone https://github.com/Bilal-ALi69/Weather-App.git
cd Weather-App
npm install
npm run dev            # backend on http://localhost:3001 (watch mode)
```

Try it:

```bash
curl "http://localhost:3001/api/health"
curl "http://localhost:3001/api/geocode?q=Karachi"
curl "http://localhost:3001/api/forecast?lat=24.86&lon=67.0"
curl "http://localhost:3001/api/air-quality?lat=24.86&lon=67.0"
curl "http://localhost:3001/api/forecast/best?lat=24.86&lon=67.0"
```

Other scripts:

```bash
npm test               # unit tests
npm run typecheck      # tsc --noEmit
npm run verify         # live end-to-end check against Open-Meteo
```

Optional: copy `.env.example` to `.env` to change the port.

See [`docs/BACKEND.md`](docs/BACKEND.md) for a full walkthrough of the backend design.

## Screenshots

> _Screenshots coming soon (UI not built yet)._

![Weather UI](docs/screenshots/weather.png)

## Project Status

**Work in progress** — the data layer/backend is done and tested; the animated React UI and the AI chat layer are next.

## License

[MIT](LICENSE)
