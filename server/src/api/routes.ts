import { Router } from 'express';
import { and, asc, desc, eq, gt, gte, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { dispenseTraces, dispenses, pumps } from '../db/schema.js';
import type { TraceObjectStore } from '../storage/trace-objects.js';
import { readTracePage } from '../db/traces.js';
import { allowedQuery, BadRequest, page, pagination, positiveId, timeRange, traceWindow } from './validation.js';

export function createDataRouter(db: Database, store: TraceObjectStore) {
  const router = Router();

  router.get('/pumps', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor']);
    const { limit, cursor } = pagination(req.query);
    // Connection details are deployment settings, not part of the public read model.
    const rows = await db.select({
      id: pumps.id, serialNumber: pumps.serialNumber, pumpName: pumps.pumpName,
      modelName: pumps.modelName, firmwareVersion: pumps.firmwareVersion,
      customerName: pumps.customerName, fabName: pumps.fabName, toolName: pumps.toolName,
      coaterName: pumps.coaterName, nozzleName: pumps.nozzleName, resistName: pumps.resistName,
      fluidName: pumps.fluidName, createdAt: pumps.createdAt,
    }).from(pumps).where(cursor === undefined ? undefined : gt(pumps.id, cursor))
      .orderBy(asc(pumps.id)).limit(limit + 1);
    res.json(page(rows, limit));
  });

  router.get('/pumps/:pumpId', async (req, res) => {
    allowedQuery(req.query, []);
    const id = positiveId(req.params.pumpId, 'pumpId');
    const pump = await db.query.pumps.findFirst({ where: eq(pumps.id, id) });
    if (!pump) { res.status(404).json({ message: 'Pump not found' }); return; }
    const { connectionDetails: _connectionDetails, ...publicPump } = pump;
    res.json(publicPump);
  });

  router.get('/pumps/:pumpId/dispenses', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor', 'from', 'to']);
    const pumpId = positiveId(req.params.pumpId, 'pumpId');
    const { limit, cursor } = pagination(req.query);
    const { from, to } = timeRange(req.query);
    const [pump] = await db.select({ id: pumps.id }).from(pumps).where(eq(pumps.id, pumpId)).limit(1);
    if (!pump) { res.status(404).json({ message: 'Pump not found' }); return; }
    if (cursor !== undefined) {
      const [anchor] = await db.select({ id: dispenses.id }).from(dispenses)
        .where(and(eq(dispenses.id, cursor), eq(dispenses.pumpId, pumpId))).limit(1);
      if (!anchor) throw new BadRequest('cursor must identify a dispense belonging to this pump');
    }
    // Compare timestamps in PostgreSQL to retain its full precision. The ID breaks ties.
    const beforeCursor = cursor === undefined ? undefined : sql`
      (${dispenses.triggeredAt}, ${dispenses.id}) < (
        select ${dispenses.triggeredAt}, ${dispenses.id} from ${dispenses}
        where ${dispenses.id} = ${cursor} and ${dispenses.pumpId} = ${pumpId}
      )`;
    const rows = await db.select({
      id: dispenses.id, pumpId: dispenses.pumpId, cycleNumber: dispenses.cycleNumber,
      triggeredAt: dispenses.triggeredAt, recipeNumber: dispenses.recipeNumber,
      referenceCycleNumber: dispenses.referenceCycleNumber,
      pressureMatchPct: dispenses.pressureMatchPct, flowMatchPct: dispenses.flowMatchPct,
      dispensedMotorVolumeMl: dispenses.dispensedMotorVolumeMl,
      avgDispensePressurePsi: dispenses.avgDispensePressurePsi,
      cycleDurationS: dispenses.cycleDurationS,
    }).from(dispenses).where(and(
      eq(dispenses.pumpId, pumpId),
      from === undefined ? undefined : gte(dispenses.triggeredAt, from),
      to === undefined ? undefined : lt(dispenses.triggeredAt, to), beforeCursor,
    )).orderBy(desc(dispenses.triggeredAt), desc(dispenses.id)).limit(limit + 1);
    res.json(page(rows, limit));
  });

  router.get('/dispenses/:dispenseId', async (req, res) => {
    allowedQuery(req.query, []);
    const id = positiveId(req.params.dispenseId, 'dispenseId');
    const dispense = await db.query.dispenses.findFirst({ where: eq(dispenses.id, id) });
    if (!dispense) { res.status(404).json({ message: 'Dispense not found' }); return; }
    const traces = await db.select().from(dispenseTraces).where(eq(dispenseTraces.dispenseId, id))
      .orderBy(asc(dispenseTraces.channelKey));
    res.json({ ...dispense, traces });
  });

  router.get('/dispenses/:dispenseId/traces', async (req, res) => {
    allowedQuery(req.query, []);
    const id = positiveId(req.params.dispenseId, 'dispenseId');
    const [dispense] = await db.select({ id: dispenses.id }).from(dispenses).where(eq(dispenses.id, id)).limit(1);
    if (!dispense) { res.status(404).json({ message: 'Dispense not found' }); return; }
    const traces = await db.select().from(dispenseTraces).where(eq(dispenseTraces.dispenseId, id))
      .orderBy(asc(dispenseTraces.channelKey));
    res.json({ items: traces });
  });

  router.get('/dispenses/:dispenseId/traces/:traceId/samples', async (req, res) => {
    allowedQuery(req.query, ['startIndex', 'limit']);
    const dispenseId = positiveId(req.params.dispenseId, 'dispenseId');
    const traceId = positiveId(req.params.traceId, 'traceId');
    const { startIndex, limit } = traceWindow(req.query);
    const [trace] = await db.select().from(dispenseTraces)
      .where(and(eq(dispenseTraces.id, traceId), eq(dispenseTraces.dispenseId, dispenseId))).limit(1);
    if (!trace) { res.status(404).json({ message: 'Trace not found' }); return; }
    res.json(await readTracePage(db, trace, startIndex, limit, store));
  });

  return router;
}
