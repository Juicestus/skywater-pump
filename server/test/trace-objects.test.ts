import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { testLocalTraceStore as testTraceStore } from './trace-store.js';
import type { TraceDocument } from '../src/storage/trace-objects.js';

const document: TraceDocument = { version: 1, channels: [{
  channelKey: 'pressure', unit: 'psi', valueKind: 'measurement',
  startOffsetMs: '-2000', sampleIntervalMs: '5', values: ['1.2300', null, '99999999999999.123456789'],
}] };

test('local objects publish atomically, deduplicate, and preserve exact domain data', async (t) => {
  const store = await testTraceStore(t);
  const results = await Promise.all(Array.from({ length: 8 }, () => store.put(document)));
  assert.ok(results.every((result) => result.sha256 === results[0].sha256));
  assert.deepEqual(await store.get(results[0]), document);
  assert.deepEqual(await readdir(join(store.directory, 'traces')), [results[0].objectKey.slice('traces/'.length)]);
  assert.equal((await readFile(join(store.directory, results[0].objectKey))).length, results[0].byteLength);
  await assert.rejects(store.put({ version: 1, channels: [document.channels[0], document.channels[0]] }), /Duplicate/);
  await assert.rejects(store.put({ version: 1, channels: [] }), /empty/);
  await assert.rejects(store.put({ version: 1, channels: [{ ...document.channels[0], values: '12' }] } as unknown as TraceDocument), /sample count/);
});

test('object references cannot traverse paths; tampered data and unsupported formats fail closed', async (t) => {
  const store = await testTraceStore(t);
  const reference = await store.put(document);
  await assert.rejects(store.get({ ...reference, objectKey: '../secret' }), /Invalid/);
  await assert.rejects(store.get({ ...reference, formatVersion: 2 }), /Invalid/);
  await writeFile(join(store.directory, reference.objectKey), '{}');
  await assert.rejects(store.get(reference), /integrity/);
  await assert.rejects(store.put(document), /integrity/);
});
