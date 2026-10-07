import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrateDatabase } from '../src/db/migrate.js';
import { testTraceStore } from './trace-store.js';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import '../src/config.js';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema.js';
import { importProfile } from '../src/import/import-profile.js';

// Run against an explicitly provided separate test database, never the app DB.
test('PostgreSQL migrations, imports, constraints, history queries, and health', async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Set TEST_DATABASE_URL to a separate PostgreSQL test database');
  assert.notEqual(new URL(url).pathname, new URL(process.env.DATABASE_URL!).pathname,
    'The test database must have a different name from the app database');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  const db = drizzle(pool, { schema });
  const store = await testTraceStore(t);
  let pumpId: number | undefined;
  let server: Server | undefined;
  t.after(async () => {
    try {
      if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
      if (pumpId !== undefined) {
        await db.delete(schema.dispenses).where(eq(schema.dispenses.pumpId, pumpId));
        await db.delete(schema.pumps).where(eq(schema.pumps.id, pumpId));
      }
    } finally {
      await pool.end();
    }
  });
  await migrateDatabase(db, store);
  await migrateDatabase(db, store);
  const sample = await readFile(new URL('../../bridge/Docs/SampleProfile.csv', import.meta.url));
  const testSerial = `TEST-${crypto.randomUUID()}`;
  const bytes = Buffer.from(sample.toString().replace('ML08333', testSerial));

  const imported = await importProfile(db, bytes, 'integration.csv', store);
  pumpId = imported.pumpId;
  assert.equal(imported.imported, true);
  const repeated = await importProfile(db, bytes, 'integration.csv', store);
  assert.equal(repeated.imported, false);
  assert.equal(repeated.dispenseId, imported.dispenseId);

  const [summary] = await db.select().from(schema.dispenses)
    .where(eq(schema.dispenses.id, imported.dispenseId));
  assert.equal(summary.pressureMatchPct, '97');
  assert.equal(summary.refPressureMatchPct, '100');
  assert.equal(summary.referenceCycleNumber, 34812);
  assert.equal(summary.triggeredAt.getTime(), 1776666114_000);
  const [trace] = await db.select().from(schema.sampleProfileExports)
    .where(eq(schema.sampleProfileExports.dispenseId, imported.dispenseId));
  assert.deepEqual(Buffer.from(trace.sourceHeaderCsv + trace.traceCsv), bytes);
  assert.equal(trace.sampleCount, 2152);
  await db.delete(schema.dispenseTraceObjects).where(eq(schema.dispenseTraceObjects.dispenseId, imported.dispenseId));
  // An older fixture without native channels can be upgraded by concurrent seed runs.
  await db.delete(schema.dispenseTraces).where(eq(schema.dispenseTraces.dispenseId, imported.dispenseId));
  const backfilled = await Promise.all([
    importProfile(db, bytes, 'integration.csv', store), importProfile(db, bytes, 'integration.csv', store),
  ]);
  assert.ok(backfilled.every((result) => !result.imported));
  const native = await db.select().from(schema.dispenseTraces).where(eq(schema.dispenseTraces.dispenseId, imported.dispenseId));
  assert.equal(native.length, 10);

  await assert.rejects(importProfile(db,
    Buffer.from(bytes.toString().replace('COMPARE_%,97,100', 'COMPARE_%,96,100')), 'changed.csv', store), /different file/);
  const concurrentBytes = Buffer.from(bytes.toString().replace('1776666114', '1776666115'));
  const concurrent = await Promise.all([
    importProfile(db, concurrentBytes, 'same.csv', store), importProfile(db, concurrentBytes, 'same.csv', store),
  ]);
  assert.equal(concurrent[0].dispenseId, concurrent[1].dispenseId);
  assert.equal(concurrent.filter((result) => result.imported).length, 1);

  // The same cycle number at a different trigger time is a distinct event.
  const later = await importProfile(db,
    Buffer.from(bytes.toString().replace('1776666114', '1776667114')), 'later.csv', store);
  assert.equal(later.imported, true);
  const history = await db.select({ id: schema.dispenses.id }).from(schema.dispenses)
    .where(eq(schema.dispenses.pumpId, pumpId)).orderBy(sql`${schema.dispenses.triggeredAt} desc`).limit(100);
  assert.deepEqual(history.map((row) => row.id), [later.dispenseId, concurrent[0].dispenseId, imported.dispenseId]);

  await assert.rejects(db.insert(schema.alarmEvents).values({
    pumpId, alarmNumber: 1, occurredAt: new Date(), alarmCode: 1, severityCode: 9,
  }), (error: unknown) => (error as { cause?: { code: string } }).cause?.code === '23514');
  await assert.rejects(db.insert(schema.sampleProfileExports).values({
    dispenseId: 0, sampleCount: 1, sourceHeaderCsv: '', traceCsv: 'time,value\n0,0\n',
    sourceFilename: 'test.csv', sourceSha256: 'test-hash', sourceMetadata: {},
  }), (error: unknown) => (error as { cause?: { code: string } }).cause?.code === '23503');

  // Force a sample export failure to prove fixture imports remain transactional.
  const tables = [schema.pumps, schema.dispenses, schema.sampleProfileExports, schema.dispenseTraces, schema.dispenseTraceObjects];
  const countsBefore = await Promise.all(tables.map((table) => db.select({ count: sql<number>`count(*)::int` }).from(table)));
  await pool.query(`CREATE FUNCTION reject_test_trace() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'forced trace failure'; END; $$`);
  await pool.query('CREATE TRIGGER reject_test_trace BEFORE INSERT ON sample_profile_export FOR EACH ROW EXECUTE FUNCTION reject_test_trace()');
  try {
    await assert.rejects(importProfile(db,
      Buffer.from(bytes.toString().replace(testSerial, `ROLLBACK-${crypto.randomUUID()}`)), 'rollback.csv', store));
  } finally {
    await pool.query('DROP TRIGGER reject_test_trace ON sample_profile_export');
    await pool.query('DROP FUNCTION reject_test_trace()');
  }
  const countsAfter = await Promise.all(tables.map((table) => db.select({ count: sql<number>`count(*)::int` }).from(table)));
  assert.deepEqual(countsAfter, countsBefore);

  server = createApp(db, 'http://localhost:5173', store).listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server!.once('listening', resolve); server!.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/health/db`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, database: 'postgresql' });
});
