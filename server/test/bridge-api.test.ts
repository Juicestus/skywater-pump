import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { migrateDatabase } from '../src/db/migrate.js';
import { createApp } from '../src/app.js';
import { assertTarget, environmentSettings } from '../src/config.js';
import { dispenses, pumps, referenceProfiles, referenceVersions, dispenseTraceObjects } from '../src/db/schema.js';
import { readLocalBundle, type BridgeBundle } from '../src/import/bridge-bundle.js';
import { ingestBridge, reconcileBridge, CaptureConflict } from '../src/import/ingest-bridge.js';
import { testTraceStore } from './trace-store.js';

// Invoked by the guarded API test runner; never silently select the development DB.
const enabled = process.env.RUN_API_TESTS === '1';
test('bridge ingestion, concurrency, reconciliation, exact API samples and immutable saved references', { skip: !enabled }, async (t) => {
  const config = environmentSettings(); assertTarget(config, 'test');
  const connection = await createDatabase();
  const { db } = connection;
  let server: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;
  let pumpId: number | undefined;
  const referenceIds: number[] = [];
  t.after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    try {
      for (const id of referenceIds) { await db.delete(referenceVersions).where(eq(referenceVersions.referenceId, id)); await db.delete(referenceProfiles).where(eq(referenceProfiles.id, id)); }
      if (pumpId) { await db.delete(dispenses).where(eq(dispenses.pumpId, pumpId)); await db.delete(pumps).where(eq(pumps.id, pumpId)); }
    } finally { await connection.close(); }
  });
  const store = await testTraceStore(t);
  await migrateDatabase(db, store);
  server = createApp(db, 'http://localhost', store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}/api`;
  const fixture = await readLocalBundle(fileURLToPath(new URL('./fixtures/bridge-8122fd5/', import.meta.url)), 'ML08333/74645/dispense.json');
  const serial = `BRIDGE-${randomUUID()}`;
  function bundle(pumpChanges = {}, dispenseChanges = {}, csv = fixture.traceCsv): BridgeBundle {
    return { pumpJson: Buffer.from(JSON.stringify({ ...JSON.parse(fixture.pumpJson.toString()), serial_number: serial, ...pumpChanges })),
      dispenseJson: Buffer.from(JSON.stringify({ ...JSON.parse(fixture.dispenseJson.toString()), serial_number: serial, ...dispenseChanges })), traceCsv: csv };
  }
  const original = bundle();
  const imports = await Promise.all([ingestBridge(db, original, store), ingestBridge(db, original, store)]);
  pumpId = imports[0].pumpId;
  assert.equal(imports[0].dispenseId, imports[1].dispenseId);
  assert.deepEqual(imports.map((r) => r.status).sort(), ['duplicate', 'imported']);
  const dispenseId = imports[0].dispenseId;
  async function request(path: string, body?: unknown, status = body === undefined ? 200 : 201) {
    const response = await fetch(origin + path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await response.json(); assert.equal(response.status, status, JSON.stringify(json)); return json;
  }
  const detail = await request(`/dispenses/${dispenseId}`);
  assert.equal(detail.recordedAt, '2026-10-23T13:09:48.000Z');
  assert.equal(detail.traceObjectUri, undefined);
  assert.equal((await request(`/pumps/${pumpId}`)).connectionDetails, undefined);
  const trace = detail.traces.find((c: any) => c.channelKey === 'dispense_pressure');
  const values = []; const offsets = [];
  let start: number | null = 0;
  while (start !== null) {
    const page = await request(`/dispenses/${dispenseId}/traces/${trace.channelKey}/samples?startIndex=${start}&limit=1000`);
    values.push(...page.values); offsets.push(...page.offsetsMs); start = page.nextStartIndex;
  }
  assert.equal(values.length, 2145); assert.equal(values[0], '1.99'); assert.equal(offsets[0], '-1995'); assert.equal(offsets[399], '0');
  const reference = await request('/reference-profiles', { name: serial, chemical: 'FL955', dispenseId });
  referenceIds.push(reference.id);
  const snapshot = await db.select().from(referenceVersions).where(eq(referenceVersions.referenceId, reference.id));
  await assert.rejects(ingestBridge(db, bundle({}, {}, Buffer.from(fixture.traceCsv.toString().replace('-1.995,1.99', '-1.995,2.99'))), store), CaptureConflict);
  assert.deepEqual(await db.select().from(referenceVersions).where(eq(referenceVersions.referenceId, reference.id)), snapshot);
  await assert.rejects(ingestBridge(db, bundle({}, { pump_id: pumpId + 1 }), store), /pump_id/);

  // A reset uses the same cycle counter with a different trigger time, never a replacement.
  const resetCsv = Buffer.from(fixture.traceCsv.toString().replaceAll('2026-10-23 12:23:21 UTC', '2026-10-24 12:23:21 UTC').replaceAll('1792758201', '1792844601'));
  const reset = bundle({ read_at: '2026-10-22T00:00:00Z', pump_name: 'older snapshot' }, { triggered_at: '2026-10-24T12:23:21Z' }, resetCsv);
  const resetResult = await ingestBridge(db, reset, store);
  assert.notEqual(resetResult.dispenseId, dispenseId);
  assert.notEqual((await request(`/pumps/${pumpId}`)).pumpName, 'older snapshot');

  // Simulate a direct writer's pending row without touching the saved baseline.
  await db.delete(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, resetResult.dispenseId));
  const csvDetail = await request(`/dispenses/${resetResult.dispenseId}`);
  const csvTrace = csvDetail.traces.find((c: any) => c.channelKey === 'dispense_pressure');
  const csvPage = await request(`/dispenses/${resetResult.dispenseId}/traces/${csvTrace.channelKey}/samples?limit=2`);
  assert.deepEqual(csvPage.values, ['1.99', '1.99']);
  const csvReference = await request('/reference-profiles', { name: serial + '-csv', chemical: 'FL955', dispenseId: resetResult.dispenseId });
  referenceIds.push(csvReference.id);
  assert.equal((await db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, resetResult.dispenseId))).length, 0);
  const savedPage = await request(`/reference-profiles/${csvReference.id}/versions/${csvReference.latestVersion.id}/traces/dispense_pressure/samples?limit=2`);
  assert.deepEqual(savedPage.values, csvPage.values);
  const reconciled = await reconcileBridge(db, store, resetResult.dispenseId);
  assert.equal(reconciled[0].status, 'imported');
  await request(`/dispenses/${resetResult.dispenseId}`);

  // Failure after publishing objects rolls back every database row and is retryable.
  const failingCsv = Buffer.from(resetCsv.toString().replaceAll('2026-10-24 12:23:21 UTC', '2026-10-25 12:23:21 UTC').replaceAll('1792844601', '1792931001'));
  const retryBundle = bundle({}, { triggered_at: '2026-10-25T12:23:21Z' }, failingCsv);
  const failedStore = { putRaw: store.putRaw.bind(store), readRaw: store.readRaw.bind(store), get: store.get.bind(store), put: async () => { throw new Error('injected storage failure'); } };
  await assert.rejects(ingestBridge(db, retryBundle, failedStore), /injected/);
  const { rows: [count] } = await db.execute<{ count: number }>(sql`select count(*)::integer as count from dispense where pump_id = ${pumpId}`);
  assert.equal(count.count, 2);
  assert.equal((await ingestBridge(db, retryBundle, store)).status, 'imported');
});
