import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { inArray, sql } from 'drizzle-orm';
import pg from 'pg';
import '../src/config.js';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema.js';
import { importProfile } from '../src/import/import-profile.js';

test('read API pagination, date filters, measurements, traces, and errors', async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Set TEST_DATABASE_URL to a separate PostgreSQL test database');
  assert.notEqual(new URL(url).pathname, new URL(process.env.DATABASE_URL!).pathname,
    'The test database must have a different name from the app database');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  const db = drizzle(pool, { schema });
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
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  const sample = await readFile(new URL('../../bridge/Docs/SampleProfile.csv', import.meta.url));
  const serial = `API-${crypto.randomUUID()}`;
  const bytes = Buffer.from(sample.toString().replace('ML08333', serial));
  const imported = await importProfile(db, bytes, 'api-test.csv');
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

  server = createApp(db, 'http://localhost:5173').listen(0, '127.0.0.1');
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
  assert.equal(detail.sampleCount, 2152);
  assert.equal(detail.traceAvailable, true);
  assert.equal(detail.triggeredAt, new Date(1776666114_000).toISOString());
  assert.equal('traceCsv' in detail, false);
  const withoutTrace = await get(`/dispenses/${newer[0].id}`);
  assert.equal(withoutTrace.traceAvailable, false);
  assert.equal(withoutTrace.sampleCount, null);
  const trace = await get(`/dispenses/${imported.dispenseId}/trace`);
  assert.equal(trace.sampleCount, 2152);
  assert.deepEqual(Buffer.from(trace.sourceHeaderCsv + trace.traceCsv), bytes);
  const download = await fetch(`${base}/dispenses/${imported.dispenseId}/trace.csv`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-type') ?? '', /text\/csv/);
  assert.equal(download.headers.get('content-disposition'), `attachment; filename="dispense-${imported.dispenseId}.csv"`);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);

  for (const path of [
    '/pumps?limit=0', '/pumps?limit=201', '/pumps?limit=1.5', '/pumps?limit=1&limit=2',
    '/pumps?limit=9007199254740992', '/pumps?cursor=-1', '/pumps?unexpected=1',
    '/pumps/0', '/pumps/abc', '/dispenses/1e2', '/dispenses/9007199254740992/trace',
    `/pumps/${imported.pumpId}/dispenses?from=2026-04-20`,
    `/pumps/${imported.pumpId}/dispenses?from=2026-02-30T00:00:00Z`,
    `/pumps/${imported.pumpId}/dispenses?from=2026-04-20T24:00:00Z`,
    `/pumps/${imported.pumpId}/dispenses?from=2026-04-21T00:00:00Z&to=2026-04-20T00:00:00Z`,
    `/pumps/${imported.pumpId}/dispenses?cursor=${foreign.id}`,
    `/pumps/${imported.pumpId}/dispenses?cursor=9007199254740991`,
  ]) {
    assert.equal(typeof (await get(path, 400)).message, 'string');
  }
  for (const path of [
    '/pumps/9007199254740991', '/pumps/9007199254740991/dispenses',
    '/dispenses/9007199254740991', '/dispenses/9007199254740991/trace',
    `/dispenses/${newer[0].id}/trace`, '/unknown',
  ]) {
    assert.equal(typeof (await get(path, 404)).message, 'string');
  }
});
