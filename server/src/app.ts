import { CsvUnavailable } from './db/csv-traces.js';
import { createTraceObjectStore } from './storage/object-store.js';
import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import { sql } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { createDataRouter } from './api/routes.js';
import { createWriteRouter } from './api/write-routes.js';
import { TraceObjectExists } from './db/traces.js';
import { type TraceObjectStore } from './storage/trace-objects.js';
import { BadRequest } from './api/validation.js';
import { createReferenceRouter, MissingReference } from './api/reference-routes.js';

export function createApp(db: Database, clientUrl: string, store: TraceObjectStore = createTraceObjectStore()) {
  const app = express();
  app.use(cors({ origin: clientUrl }));
  app.use(express.json({ limit: '10mb' }));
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
  app.use('/api', createWriteRouter(db, store));
  app.use('/api', createReferenceRouter(db, store));
  app.use((_req, res) => res.status(404).json({ message: 'Route not found' }));
  const errorHandler: ErrorRequestHandler = (_err, _req, res, _next) => {
    if (_err instanceof CsvUnavailable) { res.status(503).json({ message: _err.message, traceStatus: 'pending' }); return; }
    if (_err instanceof MissingReference) {
      res.status(404).json({ message: _err.message });
      return;
    }
    if (_err instanceof BadRequest) {
      res.status(400).json({ message: _err.message });
      return;
    }
    if (_err instanceof TraceObjectExists) {
      res.status(409).json({ message: _err.message });
      return;
    }
    if (_err.type === 'entity.parse.failed' || _err.type === 'entity.too.large') {
      res.status(_err.status).json({ message: _err.type === 'entity.too.large' ? 'JSON body exceeds 10 MB' : 'Invalid JSON body' });
      return;
    }
    // Drizzle wraps PostgreSQL errors in cause. Keep database internals out of responses.
    const code = (_err.cause ?? _err).code;
    if (code === '23505') { res.status(409).json({ message: 'Record already exists' }); return; }
    if (code === '23503') { res.status(404).json({ message: 'Referenced pump or dispense not found' }); return; }
    if (['23502', '23514', '22003', '22007', '22P02'].includes(code)) {
      res.status(400).json({ message: 'A field value does not fit the database schema' });
      return;
    }
    console.error('Request failed');
    res.status(500).json({ message: 'Server error' });
  };
  app.use(errorHandler);
  return app;
}
