import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Readable } from 'node:stream';
import { LocalTraceObjectStore, type TraceDocument } from '../src/storage/trace-objects.js';
import { GcsObjectBackend, ImmutableObjectStore } from '../src/storage/object-store.js';

const document: TraceDocument = { version: 1, channels: [{ channelKey: 'pressure', unit: 'psi', valueKind: 'measurement',
  values: ['1.00000000000000001', null, '0'], startOffsetMs: '-10', sampleIntervalMs: '5' }] };
function fakeStorage() {
  const objects = new Map<string, Buffer>();
  let denied = false;
  const storage = { bucket: (bucket: string) => ({ file: (name: string) => ({
    save: async (bytes: Buffer, options: any) => {
      assert.equal(options.preconditionOpts.ifGenerationMatch, 0);
      assert.equal(options.validation, 'crc32c');
      if (denied) throw Object.assign(new Error('denied'), { code: 403 });
      if (objects.has(`${bucket}/${name}`)) throw Object.assign(new Error('exists'), { code: 412 });
      objects.set(`${bucket}/${name}`, bytes);
    },
    createReadStream: () => {
      const bytes = objects.get(`${bucket}/${name}`);
      if (denied || !bytes) return new Readable({ read() { this.destroy(Object.assign(new Error(denied ? 'denied' : 'missing'), { code: denied ? 403 : 404 })); } });
      return Readable.from([bytes]);
    },
  }) }) };
  return { storage, objects, deny: () => { denied = true; } };
}

test('GCS canonical parity, conditional concurrent creation, duplicates and environment isolation', async () => {
  const fake = fakeStorage();
  const store = new ImmutableObjectStore(new GcsObjectBackend(fake.storage as never, 'bucket', 'test/run/'), 'gs://bucket/test/run/');
  const directory = await mkdtemp(join(tmpdir(), 'skywater-parity-'));
  try {
    const local = new LocalTraceObjectStore(directory);
    const [a, b, c] = await Promise.all([store.put(document), store.put(document), local.put(document)]);
    assert.deepEqual(a, b); assert.deepEqual(a, c);
    assert.deepEqual(await store.get(a), await local.get(c));
    assert.equal(fake.objects.size, 1);
    assert.ok(fake.objects.has(`bucket/test/run/${a.objectKey}`));
    const raw = await store.putRaw('raw/capture/trace.csv', Buffer.from('original bytes'));
    assert.equal((await store.readRaw(raw.uri)).toString(), 'original bytes');
    await assert.rejects(store.readRaw('gs://bucket/prod/raw/x'), /environment/);
    for (const path of ['../prod/x', 'raw/../x', 'raw/%2e/x', 'raw//x', '/raw/x']) await assert.rejects(store.putRaw(path, Buffer.from('x')));
    await assert.rejects(store.readRaw(raw.uri, 2), /bound/);
    fake.objects.set(`bucket/test/run/${a.objectKey}`, Buffer.from('corrupt'));
    await assert.rejects(store.get(a), /integrity/);
    await assert.rejects(store.put(document), /integrity/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('GCS missing and denied objects propagate, without local fallback', async () => {
  const fake = fakeStorage();
  const store = new ImmutableObjectStore(new GcsObjectBackend(fake.storage as never, 'bucket', 'dev/'), 'gs://bucket/dev/');
  await assert.rejects(store.readRaw('gs://bucket/dev/raw/missing'), /missing/);
  fake.deny();
  await assert.rejects(store.put(document), /denied/);
  await assert.rejects(store.readRaw('gs://bucket/dev/raw/missing'), /denied/);
});
