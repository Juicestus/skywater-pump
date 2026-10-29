import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { environmentSettings, assertTarget } from '../src/config.js';
import { dispenses, pumps, dispenseTraceObjects } from '../src/db/schema.js';
import { importProfile } from '../src/import/import-profile.js';
import { testTraceStore } from './trace-store.js';

test('vendor example importer uses the selected cloud store and remains idempotent', { skip: process.env.RUN_API_TESTS !== '1' }, async (t) => {
  assertTarget(environmentSettings(), 'test');
  const connection = await createDatabase();
  const store = await testTraceStore(t);
  let pumpId: number | undefined;
  t.after(async () => {
    try { if (pumpId) { await connection.db.delete(dispenses).where(eq(dispenses.pumpId, pumpId)); await connection.db.delete(pumps).where(eq(pumps.id, pumpId)); } }
    finally { await connection.close(); }
  });
  const source = await readFile(new URL('../../bridge/Docs/SampleProfile.csv', import.meta.url), 'utf8');
  const serial = `EXAMPLE-${randomUUID()}`;
  const bytes = Buffer.from(source.replace(/^SYSTEMSERIALNUMBER,.*$/m, `SYSTEMSERIALNUMBER,"${serial}"`));
  const imported = await importProfile(connection.db, bytes, 'SampleProfile.csv', store); pumpId = imported.pumpId;
  const duplicate = await importProfile(connection.db, bytes, 'SampleProfile.csv', store);
  assert.equal(duplicate.dispenseId, imported.dispenseId); assert.equal(duplicate.imported, false);
  const before = await connection.db.select().from(dispenses).where(eq(dispenses.pumpId, pumpId));
  const changedTime = Buffer.from(bytes.toString().replace('"1776666114"', '"1776666115"'));
  assert.notDeepEqual(changedTime, bytes);
  await assert.rejects(importProfile(connection.db, changedTime, 'ChangedProfile.csv', store), /different file already exists for this pump and cycle/);
  assert.deepEqual(await connection.db.select().from(dispenses).where(eq(dispenses.pumpId, pumpId)), before);
  const [reference] = await connection.db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, imported.dispenseId));
  const document = await store.get(reference);
  assert.equal(document.channels.length, 10);
  assert.equal(document.channels[0].values.length, imported.sampleCount);
});
