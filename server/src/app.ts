import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import { sql } from 'drizzle-orm';
import type { Database } from './db/client.js';

export function createApp(db: Database, clientUrl: string) {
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
  const errorHandler: ErrorRequestHandler = (_err, _req, res, _next) => {
    console.error('Request failed');
    res.status(500).json({ message: 'Server error' });
  };
  app.use(errorHandler);
  return app;
}
