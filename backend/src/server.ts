import { join } from 'node:path';
import express from 'express';
import { bestForecastHandler } from './routes/bestForecast';
import { airQualityResource, forecastResource } from './routes/forecast';
import { geocodeHandler } from './routes/geocode';

export const PORT = Number(process.env['PORT'] ?? 3001);

export function createServer() {
  const app = express();

  // The Vite dev server proxies /api to this process, so requests are
  // same-origin in normal use. This header only covers hitting the port
  // directly from a browser tab while developing.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  });

  // Serves backend/public, which holds the geolocation harness. The real
  // interface is a separate Vite app; this exists so the permission flow can be
  // exercised end to end before any of it is built.
  app.use(express.static(join(process.cwd(), 'backend', 'public')));

  app.get('/api/forecast/best', bestForecastHandler);
  app.get('/api/forecast', forecastResource.handler);
  app.get('/api/air-quality', airQualityResource.handler);
  app.get('/api/geocode', geocodeHandler);

  app.use((_req, res) => {
    res.status(404).json({
      status: 'error',
      error: { kind: 'bad-request', detail: 'no such route' },
    });
  });

  return app;
}

// Only listen when run directly, so tests can import createServer() freely.
if (import.meta.url === `file://${process.argv[1]}`) {
  createServer().listen(PORT, () => {
    console.log(`weather backend listening on http://localhost:${PORT}`);
  });
}
