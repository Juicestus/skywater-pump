import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { migrateDatabase } from '../src/db/migrate.js';
import { createApp } from '../src/app.js';
import { assertTarget, environmentSettings } from '../src/config.js';
import { dispenses, pumps, referenceProfiles, referenceVersions } from '../src/db/schema.js';
import { readLocalBundle } from '../src/import/bridge-bundle.js';
import { ingestBridge } from '../src/import/ingest-bridge.js';
import { testTraceStore } from './trace-store.js';
import { getPump, getDispenses, getTraces, getAllSamples, getAllReferenceSamples, createReference } from '../../client/src/api.js';
import { fullTrace, toProfile, toPump } from '../../client/src/profiles.js';
import { SUMMARY_HEADER, TRACE_HEADER, summaryRow, traceRows, toCsv } from '../../client/src/exportData.js';

test('latest bridge output feeds client profiling, CSV export, live summaries and saved references', {
  skip: process.env.RUN_API_TESTS !== '1',
}, async (t) => {
  assertTarget(environmentSettings(), 'test');
  const connection = await createDatabase();
  const { db } = connection;
  const store = await testTraceStore(t);
  let server: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;
  let pumpId: number | undefined;
  let referenceId: number | undefined;
  t.after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    try {
      if (referenceId) {
        await db.delete(referenceVersions).where(eq(referenceVersions.referenceId, referenceId));
        await db.delete(referenceProfiles).where(eq(referenceProfiles.id, referenceId));
      }
      if (pumpId) {
        await db.delete(dispenses).where(eq(dispenses.pumpId, pumpId));
        await db.delete(pumps).where(eq(pumps.id, pumpId));
      }
    } finally { await connection.close(); }
  });
  await migrateDatabase(db, store);
  server = createApp(db, 'http://localhost', store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  // Exercise the client's actual API wrappers against Express, including export pagination.
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (input: string, init?: RequestInit) => fetch(new URL(input, origin), init));
  const fixture = await readLocalBundle(fileURLToPath(new URL('./fixtures/bridge-f477ae9/', import.meta.url)),
    'tables/dispense/INTEGRATION-MOCK_119998.json');
  const serial = `LATEST-${randomUUID()}`;
  const metadata = { ...JSON.parse(fixture.dispenseJson.toString()), serial_number: serial };
  const bundle = { ...fixture,
    pumpJson: Buffer.from(JSON.stringify({ ...JSON.parse(fixture.pumpJson.toString()), serial_number: serial })),
    dispenseJson: Buffer.from(JSON.stringify(metadata)),
  };
  const imported = await ingestBridge(db, bundle, store);
  pumpId = imported.pumpId;
  assert.equal((await ingestBridge(db, bundle, store)).status, 'duplicate');
  const pump = toPump(await getPump(pumpId));
  const { items: [latest] } = await getDispenses(pumpId, { limit: 1 });
  assert.equal(latest.id, imported.dispenseId);
  assert.equal(latest.cycleNumber, 119998);
  assert.equal(latest.dispenseVolumeMeasuredMl, '1.514');
  assert.equal(latest.confirmationPct, '97');
  assert.equal(latest.dispensedMotorVolumeMl, null, 'measured volume is distinct from motor volume');
  assert.equal(toProfile(latest, pump).dispenseId, imported.dispenseId);
  const { items: traces } = await getTraces(latest.id);
  assert.equal(traces.length, 10);
  const pressure = traces.find((trace) => trace.channelKey === 'dispense_pressure')!;
  const samples = await getAllSamples(latest.id, pressure.channelKey);
  assert.equal(samples.values.length, 2144);
  assert.deepEqual(samples.values.slice(0, 3), ['2.09', '1.88', '1.67']);
  const profile = fullTrace(samples, pressure.unit);
  assert.equal(profile.times[0], -2);
  assert.equal(profile.times[400], 0);
  assert.equal(profile.unit, 'psi');
  const csv = toCsv(TRACE_HEADER, traceRows(latest, pressure, samples));
  assert.equal(csv.trim().split('\r\n').length, 2145);
  assert.ok(csv.includes(',dispense_pressure,-2000,2.09,psi\r\n'));
  const summary = toCsv(SUMMARY_HEADER, [summaryRow(latest)]);
  assert.ok(summary.endsWith(',1.514,97\r\n'));
  const reference = await createReference({ name: serial, chemical: pump.chemical, dispenseId: latest.id });
  referenceId = reference.id;
  const version = reference.latestVersion!;
  assert.deepEqual(await getAllReferenceSamples(reference.id, version.id, pressure.channelKey), samples);

  // A subsequent capture changes the same summary endpoint polled by Status.
  const next = await ingestBridge(db, { ...bundle, dispenseJson: Buffer.from(JSON.stringify({ ...metadata,
    cycle_number: 119999, newest_cycle_at_collection: 119999, triggered_at: '2026-04-20T06:22:54Z',
  })) }, store);
  assert.equal((await getDispenses(pumpId, { limit: 1 })).items[0].id, next.dispenseId);
  const history = await getDispenses(pumpId, { limit: 1, cursor: String(next.dispenseId) });
  assert.equal(history.items[0].id, imported.dispenseId);
  assert.deepEqual(await getAllReferenceSamples(reference.id, version.id, pressure.channelKey), samples);
});
