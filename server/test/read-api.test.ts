import { assertTarget, environmentSettings } from '../src/config.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { migrateDatabase } from '../src/db/migrate.js';
import { dispenses, pumps } from '../src/db/schema.js';
import { saveNativeTraces } from '../src/db/traces.js';
import { testTraceStore } from './trace-store.js';
import { getAllSamples } from '../../client/src/api.js';

test('paged discovery, latest summaries, cycle lookup, and complete selected traces', {
  skip: process.env.RUN_API_TESTS !== '1',
}, async (t) => {
  assertTarget(environmentSettings(), 'test');
  const { db, close } = await createDatabase();
  const store = await testTraceStore(t);
  let server: Server | undefined;
  let pumpIds: number[] = [];
  t.after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    try {
      if (pumpIds.length) {
        await db.delete(dispenses).where(inArray(dispenses.pumpId, pumpIds));
        await db.delete(pumps).where(inArray(pumps.id, pumpIds));
      }
    } finally { await close(); }
  });
  await migrateDatabase(db, store);
  const tag = `READ-${randomUUID()}`;
  const inserted = await db.insert(pumps).values([
    { serialNumber: `${tag}-1`, pumpName: `${tag} literal %_ pump`, resistName: `${tag}-A`, connectionDetails: 'private' },
    { serialNumber: `${tag}-2`, resistName: `${tag}-A` },
    { serialNumber: `${tag}-3`, fluidName: `${tag}-B` },
  ]).returning();
  pumpIds = inserted.map((pump) => pump.id);
  const history = await db.insert(dispenses).values([
    { pumpId: inserted[0].id, cycleNumber: 900, triggeredAt: new Date('2026-10-17T00:00:00Z') },
    { pumpId: inserted[0].id, cycleNumber: 2, triggeredAt: new Date('2026-10-19T00:00:00Z') },
    { pumpId: inserted[0].id, cycleNumber: 3, triggeredAt: new Date('2026-10-18T00:00:00Z') },
    { pumpId: inserted[0].id, cycleNumber: 901, triggeredAt: new Date('2026-10-16T00:00:00Z') },
    { pumpId: inserted[2].id, cycleNumber: 900, triggeredAt: new Date('2026-10-20T00:00:00Z') },
  ]).returning();
  let objectReads = 0;
  server = createApp(db, 'http://localhost', {
    putRaw: store.putRaw.bind(store), readRaw: store.readRaw.bind(store),
    put: store.put.bind(store),
    get: async (reference) => { objectReads += 1; return store.get(reference); },
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const read = async (path: string, expected = 200) => {
    const response = await fetch(`${origin}/api${path}`);
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return body;
  };

  await t.test('pump search is paged and returns the newest timestamp, not the highest cycle or ID', async () => {
    const page = await read(`/pumps?q=${tag}&limit=1`);
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].latestDispense.id, history[1].id);
    assert.equal(page.items[0].latestDispense.cycleNumber, 2);
    assert.equal(page.items[0].connectionDetails, undefined);
    const next = await read(`/pumps?q=${tag}&limit=1&cursor=${page.nextCursor}`);
    assert.equal(next.items[0].id, inserted[1].id);
    assert.equal(next.items[0].latestDispense, null);
    const literal = await read(`/pumps?q=${encodeURIComponent('%_')}`);
    assert.deepEqual(literal.items.map((pump: { id: number }) => pump.id), [inserted[0].id]);
  });
  await t.test('chemical filtering and latest-per-pump summaries skip empty pumps', async () => {
    const matching = await read(`/pumps?chemical=${tag}-A&hasDispenses=true`);
    assert.deepEqual(matching.items.map((pump: { id: number }) => pump.id), [inserted[0].id]);
    const fallback = await read(`/pumps?chemical=${tag}-B&hasDispenses=true`);
    assert.equal(fallback.items[0].id, inserted[2].id);
    const first = await read(`/chemicals?q=${tag}&limit=1`);
    assert.deepEqual(first.items, [`${tag}-A`]);
    const next = await read(`/chemicals?q=${tag}&limit=1&cursor=${first.nextCursor}`);
    assert.deepEqual(next.items, [`${tag}-B`]);
    assert.equal(next.nextCursor, null);
  });
  await t.test('history is bounded and cycle lookup is scoped to one pump', async () => {
    const path = `/pumps/${inserted[0].id}/dispenses`;
    const first = await read(`${path}?limit=2`);
    assert.deepEqual(first.items.map((dispense: { id: number }) => dispense.id), [history[1].id, history[2].id]);
    const next = await read(`${path}?limit=2&cursor=${first.nextCursor}`);
    assert.deepEqual(next.items.map((dispense: { id: number }) => dispense.id), [history[0].id, history[3].id]);
    const cycle = await read(`${path}?cycleNumber=900`);
    assert.deepEqual(cycle.items.map((dispense: { id: number }) => dispense.id), [history[0].id]);
    const otherPump = await read(`/pumps/${inserted[2].id}/dispenses?cycleNumber=900`);
    assert.deepEqual(otherPump.items.map((dispense: { id: number }) => dispense.id), [history[4].id]);
    await read(`${path}?cycleNumber=-1`, 400);
    await read('/pumps?hasDispenses=yes', 400);
    await read('/pumps?q=a&q=b', 400);
    assert.equal(objectReads, 0, 'discovery and summary requests must not open trace objects');
  });
  await t.test('the browser sample loader reads every original point through the real API', async () => {
    const values = Array.from({ length: 5003 }, (_, index) => index === 200 ? null : `${index}.1234567890123456789`);
    const offsetsMs = values.map((_, index) => String(-2000 + index * index / 4));
    const traces = await saveNativeTraces(db, history[1].id, [{
      channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement', values, offsetsMs,
    }], store);
    const realFetch = globalThis.fetch;
    const mock = t.mock.method(globalThis, 'fetch', (input: string, init?: RequestInit) => realFetch(new URL(input, origin), init));
    try {
      assert.deepEqual(await getAllSamples(history[1].id, traces[0].channelKey), { offsetsMs, values });
      assert.equal(objectReads, 2);
    } finally { mock.mock.restore(); }
    assert.equal((await db.select().from(dispenses).where(eq(dispenses.pumpId, inserted[0].id))).length, 4);
  });
});
