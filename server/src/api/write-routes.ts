import { Router } from 'express';
import { and, desc, eq, lt } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { alarmEvents, dispenses, pumps, pumpStatuses } from '../db/schema.js';
import { insertNativeTraces, saveNativeTraces } from '../db/traces.js';
import type { TraceObjectStore } from '../storage/trace-objects.js';
import { allowedQuery, BadRequest, page, pagination, positiveId } from './validation.js';
import { objectBody, traceChannels, writeFields } from './write-fields.js';

export function createWriteRouter(db: Database, store: TraceObjectStore) {
  const router = Router();

  router.post('/pumps', async (req, res) => {
    const fields = writeFields(pumps, req.body);
    if (!fields.serialNumber.trim()) throw new BadRequest('serialNumber must not be empty');
    const [pump] = await db.insert(pumps).values(fields).returning();
    const { connectionDetails: _private, ...publicPump } = pump;
    res.status(201).location(`/api/pumps/${pump.id}`).json(publicPump);
  });

  router.patch('/pumps/:pumpId', async (req, res) => {
    const id = positiveId(req.params.pumpId, 'pumpId');
    const fields = writeFields(pumps, req.body, true);
    if ('serialNumber' in fields) throw new BadRequest('A pump serialNumber cannot be changed');
    if (!Object.keys(fields).length) throw new BadRequest('Supply at least one field');
    const [pump] = await db.update(pumps).set(fields).where(eq(pumps.id, id)).returning();
    if (!pump) { res.status(404).json({ message: 'Pump not found' }); return; }
    const { connectionDetails: _private, ...publicPump } = pump;
    res.json(publicPump);
  });

  router.post('/pumps/:pumpId/dispenses', async (req, res) => {
    const pumpId = positiveId(req.params.pumpId, 'pumpId');
    const { traces, ...body } = objectBody(req.body);
    const fields = writeFields(dispenses, { triggeredAt: new Date().toISOString(), ...body });
    const channels = traces === undefined ? undefined : traceChannels(traces);
    const result = await db.transaction(async (tx) => {
      const [dispense] = await tx.insert(dispenses).values({ ...fields, pumpId }).returning();
      const traces = channels ? await insertNativeTraces(tx, dispense.id, channels, store) : [];
      return { ...dispense, traces };
    });
    res.status(201).location(`/api/dispenses/${result.id}`).json(result);
  });

  router.post('/dispenses/:dispenseId/traces', async (req, res) => {
    const id = positiveId(req.params.dispenseId, 'dispenseId');
    const body = objectBody(req.body);
    allowedQuery(body, ['channels']);
    const channels = traceChannels(body.channels);
    const [dispense] = await db.select({ id: dispenses.id }).from(dispenses).where(eq(dispenses.id, id)).limit(1);
    if (!dispense) { res.status(404).json({ message: 'Dispense not found' }); return; }
    const traces = await saveNativeTraces(db, id, channels, store);
    res.status(201).location(`/api/dispenses/${id}/traces`).json({ items: traces });
  });

  router.post('/pumps/:pumpId/statuses', async (req, res) => {
    const pumpId = positiveId(req.params.pumpId, 'pumpId');
    const fields = writeFields(pumpStatuses, { observedAt: new Date().toISOString(), ...objectBody(req.body) });
    const [status] = await db.insert(pumpStatuses).values({ ...fields, pumpId }).returning();
    res.status(201).json(status);
  });

  router.post('/pumps/:pumpId/alarms', async (req, res) => {
    const pumpId = positiveId(req.params.pumpId, 'pumpId');
    const fields = writeFields(alarmEvents, { occurredAt: new Date().toISOString(), ...objectBody(req.body) });
    const [alarm] = await db.insert(alarmEvents).values({ ...fields, pumpId }).returning();
    res.status(201).json(alarm);
  });

  // Expose newly added observations/events to consumers as well. Newest ID first.
  for (const [path, table] of [['statuses', pumpStatuses], ['alarms', alarmEvents]] as const) {
    router.get(`/pumps/:pumpId/${path}`, async (req, res) => {
      const pumpId = positiveId(req.params.pumpId, 'pumpId');
      allowedQuery(req.query, ['limit', 'cursor']);
      const { limit, cursor } = pagination(req.query);
      const [pump] = await db.select({ id: pumps.id }).from(pumps).where(eq(pumps.id, pumpId)).limit(1);
      if (!pump) { res.status(404).json({ message: 'Pump not found' }); return; }
      const rows = await db.select().from(table).where(and(
        eq(table.pumpId, pumpId), cursor === undefined ? undefined : lt(table.id, cursor),
      )).orderBy(desc(table.id)).limit(limit + 1);
      res.json(page(rows, limit));
    });
  }
  return router;
}
