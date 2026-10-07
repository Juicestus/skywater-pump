import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import '../src/config.js';

test('sample export migration preserves existing data and recording timestamps', async () => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Set TEST_DATABASE_URL to a separate PostgreSQL test database');
  assert.notEqual(new URL(url).pathname, new URL(process.env.DATABASE_URL!).pathname,
    'The test database must have a different name from the app database');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  // A temporary schema inside a rolled-back transaction tests the actual upgrade SQL.
  const namespace = `migration_${crypto.randomUUID().replaceAll('-', '_')}`;
  const initial = await readFile(new URL('../drizzle/0000_stiff_chat.sql', import.meta.url), 'utf8');
  const upgrade = await readFile(new URL('../drizzle/0001_isolate_sample_exports.sql', import.meta.url), 'utf8');
  const scoped = (query: string) => query.replaceAll('"public".', `"${namespace}".`);
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${namespace}"`);
    await client.query(`SET LOCAL search_path TO "${namespace}"`);
    await client.query(scoped(initial));
    const { rows: [pump] } = await client.query("INSERT INTO pump(serial_number) VALUES ('migration-test') RETURNING pump_id");
    const metadata = { CONNECTIONDETAILS: ['example-address'], EXTRA: ['preserve'] };
    const header = 'CONNECTIONDETAILS,"example-address"\r\n"END OF HEADER"\r\n';
    const trace = 'Time(sec),Pressure\r\n0,1.2300\r\n';
    const { rows: [dispense] } = await client.query(`INSERT INTO dispense(
      pump_id, cycle_number, triggered_at, ready_pressure_psi, imported_at,
      source_filename, source_sha256, source_metadata, file_exported_at
    ) VALUES ($1, 1, '2026-01-01T00:00:00Z', '1.2300', '2026-02-01T00:00:00Z',
      'example.csv', 'original-hash', $2, '2026-01-02T00:00:00Z') RETURNING dispense_id`,
    [pump.pump_id, JSON.stringify(metadata)]);
    await client.query(`INSERT INTO dispense_trace(dispense_id, sample_count, source_header_csv, trace_csv)
      VALUES ($1, 1, $2, $3)`, [dispense.dispense_id, header, trace]);
    await client.query(scoped(upgrade));
    const { rows: [saved] } = await client.query('SELECT * FROM sample_profile_export WHERE dispense_id = $1', [dispense.dispense_id]);
    assert.equal(saved.source_filename, 'example.csv');
    assert.equal(saved.source_sha256, 'original-hash');
    assert.deepEqual(saved.source_metadata, metadata);
    assert.equal(saved.file_exported_at.toISOString(), '2026-01-02T00:00:00.000Z');
    assert.equal(saved.sample_count, 1);
    assert.equal(saved.source_header_csv + saved.trace_csv, header + trace);
    const { rows: [record] } = await client.query('SELECT * FROM dispense WHERE dispense_id = $1', [dispense.dispense_id]);
    assert.equal(record.ready_pressure_psi, '1.2300');
    assert.equal(record.recorded_at.toISOString(), '2026-02-01T00:00:00.000Z');
    for (const field of ['source_filename', 'source_sha256', 'source_metadata', 'file_exported_at', 'imported_at']) {
      assert.equal(field in record, false);
    }
    // Deleting the domain record also removes its optional example export.
    await client.query('DELETE FROM dispense WHERE dispense_id = $1', [dispense.dispense_id]);
    assert.equal((await client.query('SELECT * FROM sample_profile_export')).rowCount, 0);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
