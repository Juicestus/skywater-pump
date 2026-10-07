import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import '../src/config.js';
import * as schema from '../src/db/schema.js';
import { migrateDatabase } from '../src/db/migrate.js';
import { readTracePage, saveNativeTraces } from '../src/db/traces.js';
import { testTraceStore } from './trace-store.js';

test('one immutable trace object per dispense preserves exact values and transactional references', async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Set TEST_DATABASE_URL to a separate PostgreSQL test database');
  assert.notEqual(new URL(url).pathname, new URL(process.env.DATABASE_URL!).pathname);
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  const db = drizzle(pool, { schema });
  const store = await testTraceStore(t);
  let pumpId: number | undefined;
  t.after(async () => {
    try {
      if (pumpId !== undefined) {
        await db.delete(schema.dispenses).where(eq(schema.dispenses.pumpId, pumpId));
        await db.delete(schema.pumps).where(eq(schema.pumps.id, pumpId));
      }
    } finally { await pool.end(); }
  });
  await migrateDatabase(db, store);
  const [pump] = await db.insert(schema.pumps).values({ serialNumber: `TRACE-${crypto.randomUUID()}` }).returning();
  pumpId = pump.id;
  const [dispense] = await db.insert(schema.dispenses).values({ pumpId, cycleNumber: 1, triggeredAt: new Date() }).returning();
  const exact = '12345678901234567890.1234567890123456789';
  const values: Array<string | null> = Array(4103).fill(exact);
  values[2048] = null;
  const regular = { channelKey: 'precise_signal', unit: 'psi', valueKind: 'measurement' as const,
    startOffsetMs: '-0.1234567890123456789', sampleIntervalMs: '0.0000000000000000001', values };
  const irregular = { channelKey: 'irregular_signal', unit: null, valueKind: 'code' as const,
    offsetsMs: ['-1', '0', '0.000000000001', '12'], values: ['-1', '0', null, '2'] };
  const [trace, explicit] = await saveNativeTraces(db, dispense.id, [regular, irregular], store);
  const [reference] = await db.select().from(schema.dispenseTraceObjects).where(eq(schema.dispenseTraceObjects.dispenseId, dispense.id));
  assert.equal((await store.get(reference)).channels.length, 2);
  assert.equal((await pool.query("select to_regclass('public.dispense_trace_chunk') as name")).rows[0].name, null);
  const crossing = await readTracePage(db, trace, 2046, 6, store);
  assert.deepEqual(crossing.values, values.slice(2046, 2052));
  assert.equal(crossing.nextStartIndex, 2052);
  assert.equal((await readTracePage(db, trace, 0, 1, store)).offsetsMs[0], '-0.1234567890123456789');
  assert.equal((await readTracePage(db, trace, 1, 1, store)).offsetsMs[0], '-0.1234567890123456788');
  const last = await readTracePage(db, trace, values.length - 2, 100, store);
  assert.equal(last.values.length, 2);
  assert.equal(last.nextStartIndex, null);
  assert.deepEqual((await readTracePage(db, trace, values.length, 100, store)).values, []);
  assert.equal((await db.select().from(schema.sampleProfileExports).where(eq(schema.sampleProfileExports.dispenseId, dispense.id))).length, 0);
  const explicitPage = await readTracePage(db, explicit, 1, 2, store);
  assert.deepEqual(explicitPage.offsetsMs, ['0', '0.000000000001']);
  assert.deepEqual(explicitPage.values, ['0', null]);
  await assert.rejects(saveNativeTraces(db, dispense.id, [regular], store), /already exists/);
  await assert.rejects(saveNativeTraces(db, 0, [regular], store), /Invalid dispense ID/);

  const [other] = await db.insert(schema.dispenses).values({ pumpId, cycleNumber: 2, triggeredAt: new Date() }).returning();
  await assert.rejects(saveNativeTraces(db, other.id, [regular], {
    put: async () => { throw new Error('Object store unavailable'); }, get: store.get.bind(store),
  }), /unavailable/);
  assert.equal((await db.select().from(schema.dispenseTraceObjects).where(eq(schema.dispenseTraceObjects.dispenseId, other.id))).length, 0);
  assert.equal((await db.select().from(schema.dispenseTraces).where(eq(schema.dispenseTraces.dispenseId, other.id))).length, 0);
  await pool.query(`CREATE FUNCTION reject_native_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'forced metadata failure'; END; $$`);
  await pool.query('CREATE TRIGGER reject_native_metadata BEFORE INSERT ON dispense_trace FOR EACH ROW EXECUTE FUNCTION reject_native_metadata()');
  try { await assert.rejects(saveNativeTraces(db, other.id, [regular], store)); }
  finally {
    await pool.query('DROP TRIGGER reject_native_metadata ON dispense_trace');
    await pool.query('DROP FUNCTION reject_native_metadata()');
  }
  assert.equal((await db.select().from(schema.dispenseTraceObjects).where(eq(schema.dispenseTraceObjects.dispenseId, other.id))).length, 0);
  const concurrent = await Promise.allSettled([
    saveNativeTraces(db, other.id, [regular], store), saveNativeTraces(db, other.id, [regular], store),
  ]);
  assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);

  const filename = join(store.directory, reference.objectKey);
  const original = await readFile(filename);
  await writeFile(filename, '{}');
  await assert.rejects(readTracePage(db, trace, 0, 1, store), /integrity/);
  await writeFile(filename, original);
  await assert.rejects(readTracePage(db, { ...trace, sampleCount: 1 }, 0, 1, store), /metadata/);
  await unlink(filename);
  await assert.rejects(readTracePage(db, trace, 0, 1, store), { code: 'ENOENT' });
  await db.delete(schema.dispenses).where(eq(schema.dispenses.id, dispense.id));
  assert.equal((await db.select().from(schema.dispenseTraces).where(eq(schema.dispenseTraces.dispenseId, dispense.id))).length, 0);
  assert.equal((await db.select().from(schema.dispenseTraceObjects).where(eq(schema.dispenseTraceObjects.dispenseId, dispense.id))).length, 0);
});
