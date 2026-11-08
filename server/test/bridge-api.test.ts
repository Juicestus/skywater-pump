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
import { dispenses, pumps, referenceProfiles, referenceVersions, dispenseTraceObjects, dispenseTraces } from '../src/db/schema.js';
import { readLocalBundle, type BridgeBundle } from '../src/import/bridge-bundle.js';
import { ingestBridge, CaptureConflict } from '../src/import/ingest-bridge.js';
import { parseBridgeMetadata } from '../src/import/bridge-metadata.js';
import { testTraceStore } from './trace-store.js';

// Invoked by the guarded API test runner; never silently select the development DB.
const enabled = process.env.RUN_API_TESTS === '1';
test('CSV bridge ingestion, safe retries, exact API samples and immutable saved references', { skip: !enabled }, async (t) => {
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
  const csvOnlyStore = {
    putRaw: store.putRaw.bind(store), readRaw: store.readRaw.bind(store),
    put: async () => { throw new Error('Bridge imports must not create JSON trace copies'); },
    get: async () => { throw new Error('CSV captures must not read JSON trace copies'); },
  };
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
  function capture(cycleNumber: number, triggeredAt: string, pumpChanges = {}) {
    const time = new Date(triggeredAt);
    const csv = Buffer.from(fixture.traceCsv.toString()
      .replace('CYCLENUM,"74645"', `CYCLENUM,"${cycleNumber}"`)
      .replace('2026-10-23 12:23:21 UTC', time.toISOString().replace('T', ' ').replace('.000Z', ' UTC'))
      .replace('1792758201', String(time.getTime() / 1000)));
    return bundle(pumpChanges, { cycle_number: cycleNumber, triggered_at: triggeredAt,
      newest_cycle_at_collection: cycleNumber, cycles_behind: 0 }, csv);
  }
  const original = bundle();
  const imports = await Promise.all([ingestBridge(db, original, csvOnlyStore), ingestBridge(db, original, csvOnlyStore)]);
  pumpId = imports[0].pumpId;
  assert.equal(imports[0].dispenseId, imports[1].dispenseId);
  assert.deepEqual(imports.map((r) => r.status).sort(), ['duplicate', 'imported']);
  const dispenseId = imports[0].dispenseId;
  assert.equal((await db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, dispenseId))).length, 0);
  assert.equal((await db.select().from(dispenseTraces).where(eq(dispenseTraces.dispenseId, dispenseId))).length, 0);
  const [originalRow] = await db.select().from(dispenses).where(eq(dispenses.id, dispenseId));

  // The bridge refreshes its shared pump.json independently of existing captures.
  const updatedPump = bundle({ read_at: '2026-10-24T13:09:45Z', pump_name: 'new installation', pump_clock_offset_sec: 75 });
  const retries = await Promise.all([
    ingestBridge(db, updatedPump, csvOnlyStore), ingestBridge(db, original, csvOnlyStore),
  ]);
  assert.ok(retries.every((result) => result.status === 'duplicate' && result.dispenseId === dispenseId));
  assert.ok(retries.every((result) => result.rawBundleSha256 === originalRow.rawBundleSha256));
  assert.deepEqual((await db.select().from(dispenses).where(eq(dispenses.id, dispenseId)))[0], originalRow);
  assert.equal((await db.select().from(pumps).where(eq(pumps.id, pumpId)))[0].pumpName, 'new installation');
  async function request(path: string, body?: unknown, status = body === undefined ? 200 : 201) {
    const response = await fetch(origin + path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await response.json(); assert.equal(response.status, status, JSON.stringify(json)); return json;
  }
  const detail = await request(`/dispenses/${dispenseId}`);
  assert.equal(detail.recordedAt, '2026-10-23T13:09:48.000Z');
  assert.equal(detail.referenceReadyPressurePsi, '2');
  assert.equal(detail.refReadyPressurePsi, undefined);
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
  assert.equal((await request(`/dispenses/${dispenseId}/traces`)).items.length, 10);
  await request(`/dispenses/${dispenseId}/traces`, { channels: [{ channelKey: 'pressure', unit: 'psi', valueKind: 'measurement',
    values: ['1'], startOffsetMs: '0', sampleIntervalMs: '5' }] }, 409);
  const reference = await request('/reference-profiles', { name: serial, chemical: 'FL955', dispenseId });
  referenceIds.push(reference.id);
  const snapshot = await db.select().from(referenceVersions).where(eq(referenceVersions.referenceId, reference.id));
  await assert.rejects(ingestBridge(db, bundle({}, {}, Buffer.from(fixture.traceCsv.toString().replace('-1.995,1.99', '-1.995,2.99'))), store), CaptureConflict);
  await assert.rejects(ingestBridge(db, bundle({}, { recipe_title: 'changed capture metadata' }), store), CaptureConflict);
  assert.deepEqual(await db.select().from(referenceVersions).where(eq(referenceVersions.referenceId, reference.id)), snapshot);
  await assert.rejects(ingestBridge(db, bundle({}, { pump_id: pumpId + 1 }), store), /pump_id/);

  // Reusing a pump/cycle with a different trigger time conflicts without changing stored data.
  await assert.rejects(ingestBridge(db, capture(74645, '2026-10-24T12:23:21Z', {
    read_at: '2026-10-25T00:00:00Z', pump_name: 'conflicting snapshot',
  }), store), CaptureConflict);
  assert.deepEqual((await db.select().from(dispenses).where(eq(dispenses.id, dispenseId)))[0], originalRow);
  assert.equal((await request(`/pumps/${pumpId}`)).pumpName, 'new installation');
  assert.deepEqual(await db.select().from(referenceVersions).where(eq(referenceVersions.referenceId, reference.id)), snapshot);

  const next = capture(74646, '2026-10-24T12:23:21Z', { read_at: '2026-10-22T00:00:00Z', pump_name: 'older snapshot' });
  const nextResult = await ingestBridge(db, next, store);
  assert.notEqual(nextResult.dispenseId, dispenseId);
  assert.notEqual((await request(`/pumps/${pumpId}`)).pumpName, 'older snapshot');

  // Old imports may have both a CSV and a JSON trace copy. Every read/snapshot must use CSV.
  const staleObject = await store.put({ version: 1, channels: [{ channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement',
    values: ['99'], startOffsetMs: '0', sampleIntervalMs: '5' }] });
  await db.insert(dispenseTraceObjects).values({ dispenseId: nextResult.dispenseId, ...staleObject });
  const csvDetail = await request(`/dispenses/${nextResult.dispenseId}`);
  const csvTrace = csvDetail.traces.find((c: any) => c.channelKey === 'dispense_pressure');
  const csvPage = await request(`/dispenses/${nextResult.dispenseId}/traces/${csvTrace.channelKey}/samples?limit=2`);
  assert.deepEqual(csvPage.values, ['1.99', '1.99']);
  const csvReference = await request('/reference-profiles', { name: serial + '-csv', chemical: 'FL955', dispenseId: nextResult.dispenseId });
  referenceIds.push(csvReference.id);
  const savedPage = await request(`/reference-profiles/${csvReference.id}/versions/${csvReference.latestVersion.id}/traces/dispense_pressure/samples?limit=2`);
  assert.deepEqual(savedPage.values, csvPage.values);
  assert.equal((await ingestBridge(db, next, csvOnlyStore)).status, 'duplicate');
  const [nextRow] = await db.select().from(dispenses).where(eq(dispenses.id, nextResult.dispenseId));
  await db.update(dispenses).set({ traceObjectUri: nextRow.traceObjectUri!.replace('/trace.csv', '/missing.csv') })
    .where(eq(dispenses.id, nextResult.dispenseId));
  await request(`/dispenses/${nextResult.dispenseId}`, undefined, 503);
  await request(`/dispenses/${nextResult.dispenseId}/traces`, undefined, 503);
  await request(`/dispenses/${nextResult.dispenseId}/traces/dispense_pressure/samples`, undefined, 503);
  await request('/reference-profiles', { name: 'Missing CSV', chemical: 'FL955', dispenseId: nextResult.dispenseId }, 503);
  assert.deepEqual((await request(`/reference-profiles/${csvReference.id}/versions/${csvReference.latestVersion.id}/traces/dispense_pressure/samples?limit=2`)).values, csvPage.values);
  await db.update(dispenses).set({ traceObjectUri: nextRow.traceObjectUri }).where(eq(dispenses.id, nextResult.dispenseId));

  // Failure after publishing objects rolls back every database row and is retryable.
  const retryBundle = capture(74647, '2026-10-25T12:23:21Z');
  const failedStore = { ...csvOnlyStore, putRaw: async (key: string, bytes: Buffer) => {
    if (key.endsWith('/trace.csv')) throw new Error('injected storage failure');
    return store.putRaw(key, bytes);
  } };
  await assert.rejects(ingestBridge(db, retryBundle, failedStore), /injected/);
  const { rows: [count] } = await db.execute<{ count: number }>(sql`select count(*)::integer as count from dispense where pump_id = ${pumpId}`);
  assert.equal(count.count, 2);
  assert.equal((await ingestBridge(db, retryBundle, store)).status, 'imported');

  // Direct SQL/GCS ingestion needs only SQL metadata and a waveform-only CSV.
  const directBundle = capture(74648, '2026-10-26T12:23:21Z');
  const directCsv = directBundle.traceCsv.subarray(directBundle.traceCsv.indexOf('"Time(sec)"'));
  const metadata = parseBridgeMetadata(JSON.parse(directBundle.pumpJson.toString()), JSON.parse(directBundle.dispenseJson.toString()));
  const directObject = await store.putRaw(`raw/direct-${randomUUID()}/trace.csv`, directCsv);
  const [direct] = await db.insert(dispenses).values({ ...metadata.dispense, pumpId, traceObjectUri: directObject.uri }).returning();
  assert.equal((await request(`/dispenses/${direct.id}`)).traces.length, 10);
  assert.deepEqual((await request(`/dispenses/${direct.id}/traces/dispense_pressure/samples?limit=2`)).values, ['1.99', '1.99']);
  assert.equal((await ingestBridge(db, directBundle, csvOnlyStore)).status, 'duplicate');
  assert.equal((await ingestBridge(db, { ...directBundle, traceCsv: directCsv }, csvOnlyStore)).status, 'duplicate');
  const directReference = await request('/reference-profiles', { name: serial + '-waveform-only', chemical: 'FL955', dispenseId: direct.id });
  referenceIds.push(directReference.id);
  const directPage = await request(`/reference-profiles/${directReference.id}/versions/${directReference.latestVersion.id}/traces/dispense_pressure/samples?limit=2`);
  assert.deepEqual(directPage.values, ['1.99', '1.99']);
  assert.deepEqual(directPage.offsetsMs, ['-1995', '-1990']);
  assert.deepEqual((await db.select().from(dispenses).where(eq(dispenses.id, direct.id)))[0], direct);
  await assert.rejects(ingestBridge(db, { ...directBundle, traceCsv: Buffer.from(directCsv.toString().replace('-1.995,1.99', '-1.995,2.99')) }, csvOnlyStore), CaptureConflict);
  await assert.rejects(ingestBridge(db, capture(74648, '2026-10-27T12:23:21Z'), csvOnlyStore), CaptureConflict);
  assert.deepEqual((await db.select().from(dispenses).where(eq(dispenses.id, direct.id)))[0], direct);
});
