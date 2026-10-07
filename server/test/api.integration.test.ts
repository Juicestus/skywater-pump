import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrateDatabase } from '../src/db/migrate.js';
import { testTraceStore } from './trace-store.js';
import { inArray, sql } from 'drizzle-orm';
import pg from 'pg';
import '../src/config.js';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema.js';
import { importProfile } from '../src/import/import-profile.js';
import { saveNativeTraces } from '../src/db/traces.js';
import { parseProfileCsv } from '../src/import/profile-csv.js';

test('read API pagination, date filters, measurements, and source-independent records', async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Set TEST_DATABASE_URL to a separate PostgreSQL test database');
  assert.notEqual(new URL(url).pathname, new URL(process.env.DATABASE_URL!).pathname,
    'The test database must have a different name from the app database');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  const db = drizzle(pool, { schema });
  const store = await testTraceStore(t);
  const pumpIds: number[] = [];
  let server: Server | undefined;
  t.after(async () => {
    try {
      if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
      if (pumpIds.length) {
        await db.delete(schema.dispenses).where(inArray(schema.dispenses.pumpId, pumpIds));
        await db.delete(schema.pumps).where(inArray(schema.pumps.id, pumpIds));
      }
    } finally {
      await pool.end();
    }
  });
  await migrateDatabase(db, store);
  const sample = await readFile(new URL('../../bridge/Docs/SampleProfile.csv', import.meta.url));
  const serial = `API-${crypto.randomUUID()}`;
  const bytes = Buffer.from(sample.toString().replace('ML08333', serial));
  const imported = await importProfile(db, bytes, 'api-test.csv', store);
  pumpIds.push(imported.pumpId);
  const additionalPumps = await db.insert(schema.pumps).values([
    { serialNumber: `EMPTY-${crypto.randomUUID()}`, connectionDetails: 'private-connection-settings' },
    { serialNumber: `OTHER-${crypto.randomUUID()}` },
  ]).returning({ id: schema.pumps.id });
  pumpIds.push(...additionalPumps.map((row) => row.id));
  const emptyPumpId = additionalPumps[0].id;
  const otherPumpId = additionalPumps[1].id;
  // Distinct timestamps within the same millisecond, plus an exact timestamp tie.
  const newer = await db.insert(schema.dispenses).values([
    { pumpId: imported.pumpId, cycleNumber: 400, triggeredAt: sql`'2026-04-20T07:41:55.123001Z'::timestamptz` },
    { pumpId: imported.pumpId, cycleNumber: 400, triggeredAt: sql`'2026-04-20T07:41:55.123999Z'::timestamptz` },
    { pumpId: imported.pumpId, cycleNumber: 401, triggeredAt: sql`'2026-04-20T07:41:55.123999Z'::timestamptz` },
  ]).returning({ id: schema.dispenses.id });
  const [foreign] = await db.insert(schema.dispenses).values({
    pumpId: otherPumpId, cycleNumber: 1, triggeredAt: new Date(),
  }).returning({ id: schema.dispenses.id });
  const [directTrace] = await saveNativeTraces(db, newer[0].id, [{ channelKey: 'custom_signal', unit: 'psi', valueKind: 'measurement',
    values: ['1.23', null, '99999999999999.123456789'], offsetsMs: ['-1.5', '0', '0.1'],
  }], store);

  server = createApp(db, 'http://localhost:5173', store).listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server!.once('listening', resolve); server!.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/api`;
  async function get(path: string, status = 200) {
    const response = await fetch(base + path);
    assert.equal(response.status, status, path);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/);
    return response.json();
  }

  const pumpPage = await get(`/pumps?limit=1&cursor=${imported.pumpId}`);
  assert.deepEqual(pumpPage.items.map((pump: { id: number }) => pump.id), [emptyPumpId]);
  assert.equal(pumpPage.nextCursor, String(emptyPumpId));
  assert.equal('connectionDetails' in pumpPage.items[0], false);
  const pumpEnd = await get(`/pumps?limit=1&cursor=${pumpPage.nextCursor}`);
  assert.deepEqual(pumpEnd.items.map((pump: { id: number }) => pump.id), [otherPumpId]);
  assert.equal(pumpEnd.nextCursor, null);
  assert.deepEqual(await get(`/pumps?cursor=${otherPumpId}`), { items: [], nextCursor: null });
  assert.equal((await get(`/pumps/${imported.pumpId}`)).serialNumber, serial);
  assert.equal('connectionDetails' in await get(`/pumps/${emptyPumpId}`), false);
  assert.deepEqual(await get(`/pumps/${emptyPumpId}/dispenses`), { items: [], nextCursor: null });

  const expectedOrder = [...newer.map((row) => row.id).reverse(), imported.dispenseId];
  const actualOrder: number[] = [];
  let cursor: string | null = null;
  do {
    const history = await get(`/pumps/${imported.pumpId}/dispenses?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
    assert.equal(history.items.length, 1);
    assert.equal('traceCsv' in history.items[0], false);
    assert.equal('sourceMetadata' in history.items[0], false);
    actualOrder.push(history.items[0].id);
    cursor = history.nextCursor;
    assert.ok(actualOrder.length <= expectedOrder.length, 'pagination must terminate without duplicate pages');
  } while (cursor !== null);
  assert.deepEqual(actualOrder, expectedOrder);
  const filtered = await get(`/pumps/${imported.pumpId}/dispenses?from=2026-04-20T07:41:55.123Z&to=2026-04-20T07:41:55.124Z`);
  assert.deepEqual(filtered.items.map((row: { id: number }) => row.id), expectedOrder.slice(0, 3));
  const offsetFiltered = await get(`/pumps/${imported.pumpId}/dispenses?from=2026-04-20T02:41:55.123-05:00&to=2026-04-20T02:41:55.124-05:00`);
  assert.deepEqual(offsetFiltered.items.map((row: { id: number }) => row.id), expectedOrder.slice(0, 3));
  const boundary = await get(`/pumps/${imported.pumpId}/dispenses?from=2026-04-20T00:00:00Z&to=2026-04-20T07:41:55Z`);
  assert.deepEqual(boundary.items.map((row: { id: number }) => row.id), [imported.dispenseId]);
  assert.equal(boundary.items[0].pressureMatchPct, '97');

  const detail = await get(`/dispenses/${imported.dispenseId}`);
  assert.equal(detail.pressureMatchPct, '97');
  assert.equal(detail.refPressureMatchPct, '100');
  assert.equal(detail.referenceCycleNumber, 34812);
  assert.equal(detail.triggeredAt, new Date(1776666114_000).toISOString());
  // The same API reads records created directly without any CSV export or sample row.
  const directRecord = await get(`/dispenses/${newer[0].id}`);
  assert.equal(directRecord.cycleNumber, 400);
  assert.equal(directRecord.pressureMatchPct, null);
  for (const response of [detail, directRecord]) {
    assert.equal(JSON.stringify(response).includes('objectKey'), false);
    assert.ok(Number.isFinite(Date.parse(response.recordedAt)));
    for (const field of ['sourceFilename', 'sourceSha256', 'sourceMetadata', 'fileExportedAt',
      'sourceHeaderCsv', 'traceCsv', 'sampleCount', 'traceAvailable']) {
      assert.equal(field in response, false, `API must not expose fixture field ${field}`);
    }
  }
  assert.equal(detail.traces.length, 10);
  const list = await get(`/dispenses/${imported.dispenseId}/traces`);
  assert.deepEqual(list.items, detail.traces);
  assert.deepEqual(await get(`/dispenses/${foreign.id}/traces`), { items: [] });
  const pressure = list.items.find((trace: { channelKey: string }) => trace.channelKey === 'dispense_pressure');
  assert.equal(pressure.unit, 'psi');
  assert.equal(pressure.startOffsetMs, '-2000');
  assert.equal(pressure.sampleIntervalMs, '5');
  const sourceValues = parseProfileCsv(bytes, 'api-test.csv', store).traces.find((trace) => trace.channelKey === 'dispense_pressure')!.values;
  const allValues: Array<string | null> = [];
  let startIndex: number | null = 0;
  do {
    const samples = await get(`/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?startIndex=${startIndex}&limit=1000`);
    allValues.push(...samples.values);
    assert.equal(samples.offsetsMs.length, samples.values.length);
    assert.equal(samples.offsetsMs[0], String(-2000 + startIndex * 5));
    startIndex = samples.nextStartIndex;
    assert.ok(allValues.length <= sourceValues.length);
  } while (startIndex !== null);
  assert.deepEqual(allValues, sourceValues);
  const crossing = await get(`/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?startIndex=2047&limit=5`);
  assert.deepEqual(crossing.values, sourceValues.slice(2047, 2052));
  const beyond = await get(`/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?startIndex=2152`);
  assert.deepEqual(beyond.values, []);
  assert.equal(beyond.nextStartIndex, null);
  const nativeSamples = await get(`/dispenses/${newer[0].id}/traces/${directTrace.id}/samples`);
  assert.deepEqual(nativeSamples.values, ['1.23', null, '99999999999999.123456789']);
  assert.deepEqual(nativeSamples.offsetsMs, ['-1.5', '0', '0.1']);
  assert.equal(nativeSamples.trace.sampleIntervalMs, null);

  for (const path of [
    '/pumps?limit=0', '/pumps?limit=201', '/pumps?limit=1.5', '/pumps?limit=1&limit=2',
    '/pumps?limit=9007199254740992', '/pumps?cursor=-1', '/pumps?unexpected=1',
    '/pumps/0', '/pumps/abc', '/dispenses/1e2', '/dispenses/9007199254740992',
    `/pumps/${imported.pumpId}/dispenses?from=2026-04-20`,
    `/pumps/${imported.pumpId}/dispenses?from=2026-02-30T00:00:00Z`,
    `/pumps/${imported.pumpId}/dispenses?from=2026-04-20T24:00:00Z`,
    `/pumps/${imported.pumpId}/dispenses?from=2026-04-21T00:00:00Z&to=2026-04-20T00:00:00Z`,
    `/pumps/${imported.pumpId}/dispenses?cursor=${foreign.id}`,
    `/pumps/${imported.pumpId}/dispenses?cursor=9007199254740991`,
    `/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?limit=4097`,
    `/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?startIndex=-1`,
    `/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?startIndex=1.5`,
    `/dispenses/${imported.dispenseId}/traces/${pressure.id}/samples?startIndex=0&startIndex=1`,
    `/dispenses/${imported.dispenseId}/traces/0/samples`,
  ]) {
    assert.equal(typeof (await get(path, 400)).message, 'string');
  }
  for (const path of [
    '/pumps/9007199254740991', '/pumps/9007199254740991/dispenses',
    '/dispenses/9007199254740991', '/dispenses/9007199254740991/trace',
    `/dispenses/${imported.dispenseId}/trace`, `/dispenses/${imported.dispenseId}/trace.csv`, '/unknown',
    '/dispenses/9007199254740991/traces',
    `/dispenses/${foreign.id}/traces/${pressure.id}/samples`,
  ]) {
    assert.equal(typeof (await get(path, 404)).message, 'string');
  }
});
