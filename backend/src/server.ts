import express from 'express';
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
