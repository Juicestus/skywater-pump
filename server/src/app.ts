import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import { sql } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { createDataRouter } from './api/routes.js';
import { LocalTraceObjectStore, type TraceObjectStore } from './storage/trace-objects.js';
import { BadRequest } from './api/validation.js';

export function createApp(db: Database, clientUrl: string, store: TraceObjectStore = new LocalTraceObjectStore()) {
  const app = express();
  app.use(cors({ origin: clientUrl }));
  app.use(express.json());
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/health/db', async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ ok: true, database: 'postgresql' });
    } catch {
      res.status(503).json({ ok: false, database: 'postgresql' });
    }
  });
  app.use('/api', createDataRouter(db, store));
  app.use((_req, res) => res.status(404).json({ message: 'Route not found' }));
  const errorHandler: ErrorRequestHandler = (_err, _req, res, _next) => {
    if (_err instanceof BadRequest) {
      res.status(400).json({ message: _err.message });
      return;
    }
    console.error('Request failed');
    res.status(500).json({ message: 'Server error' });
  };
  app.use(errorHandler);
  return app;
}
