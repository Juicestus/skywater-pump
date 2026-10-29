import { csvCapture, csvSamplePage } from '../db/csv-traces.js';
import { publicPump, publicDispense } from './public-fields.js';
import { Router } from 'express';
import { and, asc, desc, eq, gt, gte, ilike, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { dispenseTraceObjects, dispenseTraces, dispenses, pumps } from '../db/schema.js';
import type { TraceObjectStore } from '../storage/trace-objects.js';
import { readTracePage } from '../db/traces.js';
import { allowedQuery, BadRequest, cycleNumber, page, pagination, positiveId, queryBoolean, queryText, timeRange, traceWindow } from './validation.js';

// Use the same chemical grouping as the UI, including pumps without a resist name.
const chemicalName = sql<string>`coalesce(${pumps.resistName}, ${pumps.fluidName}, 'Unknown')`;
const literalSearch = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

export function createDataRouter(db: Database, store: TraceObjectStore) {
  const router = Router();

  router.get('/pumps', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor', 'q', 'chemical', 'hasDispenses']);
    const { limit, cursor } = pagination(req.query);
    const search = queryText(req.query.q, 'q');
    const chemical = queryText(req.query.chemical, 'chemical');
    const hasDispenses = queryBoolean(req.query.hasDispenses, 'hasDispenses');
    // A lateral LIMIT 1 uses dispense_history_idx without loading each pump's history.
    const latest = db.select({
      id: dispenses.id, pumpId: dispenses.pumpId, cycleNumber: dispenses.cycleNumber,
      triggeredAt: dispenses.triggeredAt,
    }).from(dispenses).where(eq(dispenses.pumpId, pumps.id))
      .orderBy(desc(dispenses.triggeredAt), desc(dispenses.id)).limit(1).as('latest_dispense');
    // Connection details are deployment settings, not part of the public read model.
    const rows = await db.select({
      id: pumps.id, serialNumber: pumps.serialNumber, pumpName: pumps.pumpName,
      modelName: pumps.modelName, firmwareVersion: pumps.firmwareVersion,
      customerName: pumps.customerName, fabName: pumps.fabName, toolName: pumps.toolName,
      coaterName: pumps.coaterName, nozzleName: pumps.nozzleName, resistName: pumps.resistName,
      fluidName: pumps.fluidName, createdAt: pumps.createdAt,
      latestDispense: {
        id: latest.id, pumpId: latest.pumpId, cycleNumber: latest.cycleNumber, triggeredAt: latest.triggeredAt,
      },
    }).from(pumps).leftJoinLateral(latest, sql`true`).where(and(
      cursor === undefined ? undefined : gt(pumps.id, cursor),
      search === undefined ? undefined : or(ilike(pumps.serialNumber, literalSearch(search)), ilike(pumps.pumpName, literalSearch(search))),
      chemical === undefined ? undefined : eq(chemicalName, chemical),
      hasDispenses ? isNotNull(latest.id) : undefined,
    ))
      .orderBy(asc(pumps.id)).limit(limit + 1);
    res.json(page(rows, limit));
  });

  router.get('/chemicals', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor', 'q']);
    const { limit } = pagination({ limit: req.query.limit });
    const cursor = queryText(req.query.cursor, 'cursor');
    const search = queryText(req.query.q, 'q');
    const rows = await db.selectDistinct({ name: chemicalName }).from(pumps).where(and(
      cursor === undefined ? undefined : gt(chemicalName, cursor),
      search === undefined ? undefined : ilike(chemicalName, literalSearch(search)),
    )).orderBy(asc(chemicalName)).limit(limit + 1);
    const items = rows.slice(0, limit).map((row) => row.name);
    res.json({ items, nextCursor: rows.length > limit ? items[items.length - 1] : null });
  });

  router.get('/pumps/:pumpId', async (req, res) => {
    allowedQuery(req.query, []);
    const id = positiveId(req.params.pumpId, 'pumpId');
    const pump = await db.query.pumps.findFirst({ where: eq(pumps.id, id) });
    if (!pump) { res.status(404).json({ message: 'Pump not found' }); return; }
    res.json(publicPump(pump));
  });

  router.get('/pumps/:pumpId/dispenses', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor', 'from', 'to', 'cycleNumber']);
    const pumpId = positiveId(req.params.pumpId, 'pumpId');
    const { limit, cursor } = pagination(req.query);
    const { from, to } = timeRange(req.query);
    const cycle = cycleNumber(req.query.cycleNumber);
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
      cycle === undefined ? undefined : eq(dispenses.cycleNumber, cycle),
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
    if (dispense.traceObjectUri) {
      const [object] = await db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, id));
      if (!object) { const capture = await csvCapture(db, store, id); res.json({ ...publicDispense(dispense), traces: capture!.traces }); return; }
    }
    const traces = await db.select().from(dispenseTraces).where(eq(dispenseTraces.dispenseId, id))
      .orderBy(asc(dispenseTraces.channelKey));
    res.json({ ...publicDispense(dispense), traces });
  });

  router.get('/dispenses/:dispenseId/traces', async (req, res) => {
    allowedQuery(req.query, []);
    const id = positiveId(req.params.dispenseId, 'dispenseId');
    const [dispense] = await db.select({ id: dispenses.id, traceObjectUri: dispenses.traceObjectUri }).from(dispenses).where(eq(dispenses.id, id)).limit(1);
    if (!dispense) { res.status(404).json({ message: 'Dispense not found' }); return; }
    if (dispense.traceObjectUri) {
      const [object] = await db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, id));
      if (!object) { const capture = await csvCapture(db, store, id); res.json({ items: capture!.traces }); return; }
    }
    const traces = await db.select().from(dispenseTraces).where(eq(dispenseTraces.dispenseId, id))
      .orderBy(asc(dispenseTraces.channelKey));
    res.json({ items: traces });
  });

  router.get('/dispenses/:dispenseId/traces/:channelKey/samples', async (req, res) => {
    allowedQuery(req.query, ['startIndex', 'limit']);
    const dispenseId = positiveId(req.params.dispenseId, 'dispenseId');
    const channelKey = req.params.channelKey;
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(channelKey)) throw new BadRequest('Invalid channelKey');
    const { startIndex, limit } = traceWindow(req.query);
    const [object] = await db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, dispenseId));
    if (!object) {
      const capture = await csvCapture(db, store, dispenseId);
      const result = capture && csvSamplePage(capture, channelKey, startIndex, limit);
      if (!result) { res.status(404).json({ message: 'Trace not found' }); return; }
      res.json(result); return;
    }
    const [trace] = await db.select().from(dispenseTraces)
      .where(and(eq(dispenseTraces.channelKey, channelKey), eq(dispenseTraces.dispenseId, dispenseId))).limit(1);
    if (!trace) { res.status(404).json({ message: 'Trace not found' }); return; }
    res.json(await readTracePage(db, trace, startIndex, limit, store));
  });

  return router;
}
