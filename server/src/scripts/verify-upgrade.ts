import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Storage } from '@google-cloud/storage';
import { assertTarget, environmentSettings, serverDirectory } from '../config.js';
import { createDatabase } from '../db/client.js';
import { migrateDatabase } from '../db/migrate.js';
import { createTraceObjectStore } from '../storage/object-store.js';

const config = environmentSettings(); assertTarget(config, 'test');
config.prefix = `test/upgrade-${randomUUID()}/`;
const connection = await createDatabase(config);
const store = createTraceObjectStore(config);
const temporary = await mkdtemp(join(tmpdir(), 'skywater-upgrade-'));
let pumpId: number | undefined; let referenceId: number | undefined; let objectKey: string | undefined;
try {
  const { rows } = await connection.pool.query("select tablename from pg_tables where schemaname in ('public','drizzle')");
  if (rows.length) throw new Error('Upgrade verification requires an empty dedicated test database; refuses to reset existing data');
  const migrations = join(serverDirectory, 'drizzle');
  const journal = JSON.parse(await readFile(join(migrations, 'meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 5);
  await mkdir(join(temporary, 'meta'));
  await writeFile(join(temporary, 'meta/_journal.json'), JSON.stringify(journal));
  for (const entry of journal.entries) await copyFile(join(migrations, `${entry.tag}.sql`), join(temporary, `${entry.tag}.sql`));
  await migrate(connection.db, { migrationsFolder: temporary });
  const query = connection.pool.query.bind(connection.pool);
  pumpId = Number((await query("insert into pump(serial_number) values($1) returning pump_id", [`UPGRADE-${randomUUID()}`])).rows[0].pump_id);
  const pressure = '2.1234567890123456789';
  const dispenseId = Number((await query("insert into dispense(pump_id,cycle_number,triggered_at,ref_ready_pressure_psi) values($1,7,'2026-10-01T00:00:00Z',$2) returning dispense_id", [pumpId, pressure])).rows[0].dispense_id);
  const document = { version: 1 as const, channels: [{ channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement' as const, values: ['1.1234567890123456789', null, '0'], startOffsetMs: '-5', sampleIntervalMs: '5' }] };
  const reference = await store.put(document); objectKey = reference.objectKey;
  const traceId = Number((await query("insert into dispense_trace(dispense_id,channel_key,unit,value_kind,sample_count,start_offset_ms,sample_interval_ms) values($1,'dispense_pressure','psi','measurement',3,-5,5) returning trace_id", [dispenseId])).rows[0].trace_id);
  await query("insert into dispense_trace_chunk(trace_id,start_index,sample_values) values($1,0,$2::numeric[])", [traceId, document.channels[0].values]);
  referenceId = Number((await query("insert into reference_profile(name,chemical) values('upgrade test','test') returning reference_id")).rows[0].reference_id);
  await query("insert into reference_version(reference_id,version_number,source_dispense_id,source,channels,object_key,sha256,byte_length,format_version) values($1,1,$2,$3,$4,$5,$6,$7,1)",
    [referenceId, dispenseId, JSON.stringify({ kind: 'dispense', dispenseId }), JSON.stringify([{ channelKey: 'dispense_pressure', sampleCount: 3 }]), reference.objectKey, reference.sha256, reference.byteLength]);
  const before = (await query('select * from reference_version where reference_id=$1', [referenceId])).rows;
  // The previous schema allowed cycle reuse. A failed upgrade must retain both captures.
  const reusedId = (await query("insert into dispense(pump_id,cycle_number,triggered_at) values($1,7,'2026-10-02T00:00:00Z') returning dispense_id", [pumpId])).rows[0].dispense_id;
  await assert.rejects(migrateDatabase(connection.db, store), (error: unknown) => {
    const failure = error as { code?: string; cause?: { code?: string } };
    return (failure.cause?.code ?? failure.code) === '23505';
  });
  assert.equal((await query('select count(*)::int as count from dispense where pump_id=$1', [pumpId])).rows[0].count, 2);
  assert.equal((await query('select ref_ready_pressure_psi from dispense where dispense_id=$1', [dispenseId])).rows[0].ref_ready_pressure_psi, pressure);
  assert.equal((await query("select to_regclass('public.dispense_identity_idx') as original_index")).rows[0].original_index, 'dispense_identity_idx');
  assert.deepEqual((await query('select * from reference_version where reference_id=$1', [referenceId])).rows, before);
  await query('delete from dispense where dispense_id=$1', [reusedId]);
  await migrateDatabase(connection.db, store);
  assert.deepEqual((await query('select * from reference_version where reference_id=$1', [referenceId])).rows, before);
  const row = (await query('select sample_count,header_available,raw_bundle_sha256 from dispense where dispense_id=$1', [dispenseId])).rows[0];
  assert.deepEqual(row, { sample_count: null, header_available: null, raw_bundle_sha256: null });
  assert.equal((await query('select reference_ready_pressure_psi from dispense where dispense_id=$1', [dispenseId])).rows[0].reference_ready_pressure_psi, pressure);
  assert.equal((await query("select column_name from information_schema.columns where table_schema='public' and table_name='dispense' and column_name='ref_ready_pressure_psi'")).rows.length, 0);
  assert.equal((await query("select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.dispense'::regclass and conname='dispense_pump_cycle_key'")).rows[0].definition, 'UNIQUE (pump_id, cycle_number)');
  assert.equal((await query("select to_regclass('public.dispense_identity_idx') as original_index")).rows[0].original_index, null);
  await assert.rejects(query("insert into dispense(pump_id,cycle_number,triggered_at) values($1,7,'2026-10-02T00:00:00Z')", [pumpId]), { code: '23505', constraint: 'dispense_pump_cycle_key' });
  assert.equal((await query("insert into dispense(pump_id,cycle_number,triggered_at) values($1,7,'2026-10-02T00:00:00Z') on conflict on constraint dispense_pump_cycle_key do nothing returning dispense_id", [pumpId])).rows.length, 0);
  const object = (await query('select sha256 from dispense_trace_object where dispense_id=$1', [dispenseId])).rows[0];
  assert.equal(object.sha256, reference.sha256);
  assert.deepEqual(await store.get(reference), document);
  assert.equal((await query("select to_regclass('public.dispense_trace_chunk') as legacy")).rows[0].legacy, null);
  console.log('PASS: duplicate cycles block upgrade without data loss; unique pump/cycle, exact pressure, legacy samples and saved references verified');
} finally {
  try {
    if (referenceId) { await connection.pool.query('delete from reference_version where reference_id=$1', [referenceId]); await connection.pool.query('delete from reference_profile where reference_id=$1', [referenceId]); }
    if (pumpId) { await connection.pool.query('delete from dispense where pump_id=$1', [pumpId]); await connection.pool.query('delete from pump where pump_id=$1', [pumpId]); }
    if (objectKey && config.traceStore === 'gcs') {
      const object = new Storage({ keyFilename: config.keyFilename, projectId: config.project }).bucket(config.bucket).file(config.prefix + objectKey);
      const [metadata] = await object.getMetadata(); await object.delete({ ifGenerationMatch: metadata.generation });
    }
  } finally { await connection.close(); await rm(temporary, { recursive: true, force: true }); }
}
