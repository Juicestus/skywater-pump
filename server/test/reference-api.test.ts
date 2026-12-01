import { assertTarget, environmentSettings } from '../src/config.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { migrateDatabase } from '../src/db/migrate.js';
import { dispenses, pumps, referenceProfiles, referenceVersions } from '../src/db/schema.js';
import { saveNativeTraces } from '../src/db/traces.js';
import { testTraceStore } from './trace-store.js';
import { getAllReferenceSamples } from '../../client/src/api.js';

test('portal references preserve original pump facts, immutable versions, and full samples', {
  skip: process.env.RUN_API_TESTS !== '1',
}, async (t) => {
  assertTarget(environmentSettings(), 'test');
  const { db, close } = await createDatabase();
  const store = await testTraceStore(t);
  let server: Server | undefined;
  let pumpId: number | undefined;
  const referenceIds: number[] = [];
  t.after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    try {
      if (referenceIds.length) {
        await db.delete(referenceVersions).where(inArray(referenceVersions.referenceId, referenceIds));
        await db.delete(referenceProfiles).where(inArray(referenceProfiles.id, referenceIds));
      }
      if (pumpId) {
        await db.delete(dispenses).where(eq(dispenses.pumpId, pumpId));
        await db.delete(pumps).where(eq(pumps.id, pumpId));
      }
    } finally { await close(); }
  });
  await migrateDatabase(db, store);
  const tag = `REF-${randomUUID()}`;
  const [pump] = await db.insert(pumps).values({ serialNumber: tag, resistName: tag, connectionDetails: 'private' }).returning();
  pumpId = pump.id;
  const history = await db.insert(dispenses).values([
    { pumpId, cycleNumber: 2, triggeredAt: new Date('2026-10-19T00:00:00Z'), recipeNumber: 3, referenceCycleNumber: 900, pressureMatchPct: '97.125', refPressureMatchPct: '100' },
    { pumpId, cycleNumber: 3, triggeredAt: new Date('2026-10-20T00:00:00Z'), recipeNumber: 3, referenceCycleNumber: 1, pressureMatchPct: '99' },
    { pumpId, cycleNumber: 4, triggeredAt: new Date('2026-10-20T01:00:00Z') },
  ]).returning();
  const originals = {
    values: Array.from({ length: 5003 }, (_, i) => i === 29 ? null : `${i}.1234567890123456789`),
    offsetsMs: Array.from({ length: 5003 }, (_, i) => String(-2000 + i * i / 4)),
  };
  await saveNativeTraces(db, history[0].id, [{ channelKey: 'dispense_position', unit: 'ml', valueKind: 'measurement', ...originals }], store);
  await saveNativeTraces(db, history[1].id, [{ channelKey: 'dispense_position', unit: 'ml', valueKind: 'measurement', startOffsetMs: '-5', sampleIntervalMs: '5', values: ['0.5', '0.6250'] }], store);
  let objectReads = 0;
  server = createApp(db, 'http://localhost', {
    putRaw: store.putRaw.bind(store), readRaw: store.readRaw.bind(store),
    put: store.put.bind(store), get: async (reference) => { objectReads += 1; return store.get(reference); },
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  async function request(path: string, body?: unknown, expected = body === undefined ? 200 : 201) {
    const response = await fetch(`${origin}/api${path}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = await response.json();
    assert.equal(response.status, expected, JSON.stringify(json));
    if (path === '/reference-profiles' && response.status === 201) referenceIds.push(json.id);
    return json;
  }
  let first: Awaited<ReturnType<typeof request>>;

  await t.test('saving a baseline captures the database identity and leaves recorded pump comparisons unchanged', async () => {
    first = await request('/reference-profiles', { name: `${tag} %_ baseline`, chemical: tag, dispenseId: history[0].id });
    assert.equal(first.latestVersion.versionNumber, 1);
    assert.equal(first.latestVersion.source.dispenseId, history[0].id);
    assert.equal(first.latestVersion.source.cycleNumber, 2);
    assert.equal(first.latestVersion.source.referenceCycleNumber, 900);
    assert.equal(first.latestVersion.source.pressureMatchPct, '97.125');
    assert.equal(first.latestVersion.channels[0].unit, 'ml');
    assert.equal(first.latestVersion.objectKey, undefined);
    assert.equal(first.latestVersion.source.connectionDetails, undefined);
    const original = await request(`/dispenses/${history[0].id}`);
    assert.equal(original.pressureMatchPct, '97.125');
    assert.equal(original.refPressureMatchPct, '100');
    assert.equal(original.referenceCycleNumber, 900);
  });

  await t.test('library discovery is paged, chemical-filtered, literal-searchable, and opens no trace objects', async () => {
    await request('/reference-profiles', { name: `${tag} second`, chemical: `${tag}-other`, dispenseId: history[1].id });
    const reads = objectReads;
    const filtered = await request(`/reference-profiles?chemical=${tag}`);
    assert.deepEqual(filtered.items.map((reference: { id: number }) => reference.id), [first.id]);
    const literal = await request(`/reference-profiles?q=${encodeURIComponent('%_')}`);
    assert.equal(literal.items[0].id, first.id);
    const page = await request(`/reference-profiles?q=${tag}&limit=1`);
    assert.equal(page.items.length, 1);
    const next = await request(`/reference-profiles?q=${tag}&limit=1&cursor=${page.nextCursor}`);
    assert.equal(next.items[0].id, first.id);
    assert.equal(next.nextCursor, null);
    assert.equal(objectReads, reads);
  });

  await t.test('concurrent additions create distinct versions while the chosen older version remains reproducible', async () => {
    const added = await Promise.all([1, 2].map(() => request(`/reference-profiles/${first.id}/versions`, { dispenseId: history[1].id })));
    assert.deepEqual(added.map((version) => version.versionNumber).sort(), [2, 3]);
    const old = await request(`/reference-profiles/${first.id}/versions/${first.latestVersion.id}`);
    assert.equal(old.source.dispenseId, history[0].id);
    assert.equal(old.source.pressureMatchPct, '97.125');
    const latest = await request(`/reference-profiles/${first.id}`);
    assert.equal(latest.latestVersion.versionNumber, 3);
    const versions = await request(`/reference-profiles/${first.id}/versions?limit=2`);
    assert.deepEqual(versions.items.map((version: { versionNumber: number }) => version.versionNumber), [3, 2]);
    const older = await request(`/reference-profiles/${first.id}/versions?limit=2&cursor=${versions.nextCursor}`);
    assert.equal(older.items[0].id, first.latestVersion.id);
  });

  await t.test('a pinned reference fetches every exact original sample across pages', async () => {
    const realFetch = globalThis.fetch;
    const mock = t.mock.method(globalThis, 'fetch', (input: string, init?: RequestInit) => realFetch(new URL(input, origin), init));
    const reads = objectReads;
    try { assert.deepEqual(await getAllReferenceSamples(first.id, first.latestVersion.id, 'dispense_position'), originals); }
    finally { mock.mock.restore(); }
    assert.equal(objectReads - reads, 2);
    await request(`/reference-profiles/${referenceIds[1]}/versions/${first.latestVersion.id}`, undefined, 404);
  });

  await t.test('invalid or missing sources cannot create empty references or change pump records', async () => {
    const before = (await db.select().from(referenceProfiles)).length;
    for (const source of [{}, { dispenseId: history[0].id, upload: {} }, { dispenseId: '1' },
      { dispenseId: history[2].id }, { upload: { filename: '../bad.csv', base64: 'YQ==' } },
      { upload: { filename: 'bad.csv', base64: 'not base64' } }, { upload: { filename: 'bad.csv', base64: 'YQ==' } }]) {
      await request('/reference-profiles', { name: 'Invalid', chemical: tag, ...source }, 400);
    }
    await request('/reference-profiles', { name: 'Missing', chemical: tag, dispenseId: Number.MAX_SAFE_INTEGER }, 404);
    await request(`/reference-profiles/${first.id}/versions`, { dispenseId: history[0].id, versionNumber: 1 }, 400);
    await request(`/reference-profiles/${first.id}/versions/${first.latestVersion.id}/traces/missing/samples`, undefined, 404);
    await request('/comparisons', undefined, 404);
    assert.equal((await db.select().from(referenceProfiles)).length, before);
    assert.equal((await request(`/dispenses/${history[0].id}`)).pressureMatchPct, '97.125');
  });
});
