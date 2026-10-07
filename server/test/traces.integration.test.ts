import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import '../src/config.js';
import { postgresTypes } from '../src/db/client.js';
import * as schema from '../src/db/schema.js';
import { TRACE_CHUNK_SIZE } from '../src/db/trace-format.js';
import { readTracePage, saveNativeTrace } from '../src/db/traces.js';

test('native traces preserve exact values, bounded chunks, atomic writes, and cascades', async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Set TEST_DATABASE_URL to a separate PostgreSQL test database');
  assert.notEqual(new URL(url).pathname, new URL(process.env.DATABASE_URL!).pathname);
  const pool = new pg.Pool({ connectionString: url, types: postgresTypes, connectionTimeoutMillis: 5000 });
  const db = drizzle(pool, { schema });
  let pumpId: number | undefined;
  t.after(async () => {
    try {
      if (pumpId !== undefined) {
        await db.delete(schema.dispenses).where(eq(schema.dispenses.pumpId, pumpId));
        await db.delete(schema.pumps).where(eq(schema.pumps.id, pumpId));
      }
    } finally { await pool.end(); }
  });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  const [pump] = await db.insert(schema.pumps).values({ serialNumber: `TRACE-${crypto.randomUUID()}` }).returning();
  pumpId = pump.id;
  const [dispense] = await db.insert(schema.dispenses).values({ pumpId, cycleNumber: 1, triggeredAt: new Date() }).returning();
  const exact = '12345678901234567890.1234567890123456789';
  const values: Array<string | null> = Array(TRACE_CHUNK_SIZE * 2 + 7).fill(exact);
  values[TRACE_CHUNK_SIZE] = null;
  const trace = await saveNativeTrace(db, {
    dispenseId: dispense.id, channelKey: 'precise_signal', unit: 'psi', valueKind: 'measurement',
    startOffsetMs: '-0.1234567890123456789', sampleIntervalMs: '0.0000000000000000001', values,
  });
  const chunks = await db.select().from(schema.dispenseTraceChunks).where(eq(schema.dispenseTraceChunks.traceId, trace.id));
  assert.equal(chunks.length, 3);
  assert.ok(chunks.every((chunk) => chunk.sampleValues.length <= TRACE_CHUNK_SIZE && chunk.offsetsMs === null));
  assert.equal(chunks.find((chunk) => chunk.startIndex === 0)!.sampleValues[0], exact);
  const crossing = await readTracePage(db, trace, TRACE_CHUNK_SIZE - 2, 6);
  assert.deepEqual(crossing.values, values.slice(TRACE_CHUNK_SIZE - 2, TRACE_CHUNK_SIZE + 4));
  assert.equal(crossing.nextStartIndex, TRACE_CHUNK_SIZE + 4);
  assert.equal((await readTracePage(db, trace, 0, 1)).offsetsMs[0], '-0.1234567890123456789');
  assert.equal((await readTracePage(db, trace, 1, 1)).offsetsMs[0], '-0.1234567890123456788');
  const last = await readTracePage(db, trace, values.length - 2, 100);
  assert.equal(last.values.length, 2);
  assert.equal(last.nextStartIndex, null);
  assert.deepEqual((await readTracePage(db, trace, values.length, 100)).values, []);
  assert.equal((await db.select().from(schema.sampleProfileExports).where(eq(schema.sampleProfileExports.dispenseId, dispense.id))).length, 0);

  const explicit = await saveNativeTrace(db, {
    dispenseId: dispense.id, channelKey: 'irregular_signal', unit: null, valueKind: 'code',
    offsetsMs: ['-1', '0', '0.000000000001', '12'], values: ['-1', '0', null, '2'],
  });
  const explicitPage = await readTracePage(db, explicit, 1, 2);
  assert.deepEqual(explicitPage.offsetsMs, ['0', '0.000000000001']);
  assert.deepEqual(explicitPage.values, ['0', null]);
  const pgCode = (code: string) => (error: unknown) => (error as { cause?: { code: string } }).cause?.code === code;
  await assert.rejects(saveNativeTrace(db, {
    dispenseId: dispense.id, channelKey: trace.channelKey, unit: 'psi', valueKind: 'measurement',
    startOffsetMs: '0', sampleIntervalMs: '1', values: ['1'],
  }), pgCode('23505'));
  for (const row of [
    { startIndex: 1, sampleValues: ['1'], offsetsMs: null },
    { startIndex: TRACE_CHUNK_SIZE * 3, sampleValues: [], offsetsMs: null },
    { startIndex: TRACE_CHUNK_SIZE * 3, sampleValues: ['NaN'], offsetsMs: null },
    { startIndex: TRACE_CHUNK_SIZE * 3, sampleValues: ['Infinity'], offsetsMs: null },
    { startIndex: TRACE_CHUNK_SIZE * 3, sampleValues: ['1', '2'], offsetsMs: ['0'] },
  ]) {
    await assert.rejects(db.insert(schema.dispenseTraceChunks).values({ traceId: trace.id, ...row }), pgCode('23514'));
  }
  await assert.rejects(db.insert(schema.dispenseTraces).values({
    dispenseId: 0, channelKey: 'orphan', valueKind: 'measurement', sampleCount: 1,
    startOffsetMs: '0', sampleIntervalMs: '1',
  }), pgCode('23503'));

  const before = await db.select({ count: sql<number>`count(*)::int` }).from(schema.dispenseTraceChunks);
  await pool.query(`CREATE FUNCTION reject_native_chunk() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'forced native chunk failure'; END; $$`);
  await pool.query('CREATE TRIGGER reject_native_chunk BEFORE INSERT ON dispense_trace_chunk FOR EACH ROW EXECUTE FUNCTION reject_native_chunk()');
  try {
    await assert.rejects(saveNativeTrace(db, {
      dispenseId: dispense.id, channelKey: 'must_rollback', unit: 'psi', valueKind: 'measurement',
      startOffsetMs: '0', sampleIntervalMs: '1', values: ['1'],
    }));
  } finally {
    await pool.query('DROP TRIGGER reject_native_chunk ON dispense_trace_chunk');
    await pool.query('DROP FUNCTION reject_native_chunk()');
  }
  assert.equal((await db.select().from(schema.dispenseTraces).where(eq(schema.dispenseTraces.channelKey, 'must_rollback'))).length, 0);
  assert.deepEqual(await db.select({ count: sql<number>`count(*)::int` }).from(schema.dispenseTraceChunks), before);
  // Fail closed if a stored channel is incomplete rather than returning misleading values.
  await db.delete(schema.dispenseTraceChunks).where(eq(schema.dispenseTraceChunks.traceId, explicit.id));
  await assert.rejects(readTracePage(db, explicit, 0, 1), /Incomplete trace data/);
  await db.delete(schema.dispenses).where(eq(schema.dispenses.id, dispense.id));
  assert.equal((await db.select().from(schema.dispenseTraces).where(eq(schema.dispenseTraces.dispenseId, dispense.id))).length, 0);
  assert.equal((await db.select().from(schema.dispenseTraceChunks).where(eq(schema.dispenseTraceChunks.traceId, trace.id))).length, 0);
});
