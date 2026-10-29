import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseBridgeMetadata } from '../src/import/bridge-metadata.js';
import { readCsvDocument, csvCapture, csvSamplePage, CsvUnavailable } from '../src/db/csv-traces.js';
import type { Dispense } from '../src/db/schema.js';
import type { CaptureObjectStore } from '../src/storage/object-store.js';
const root = new URL('./fixtures/bridge-8122fd5/', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const metadata = parseBridgeMetadata(json('ML08333/pump.json'), json('ML08333/74645/dispense.json'));
const dispense = { ...metadata.dispense, id: 123, pumpId: 12, traceObjectUri: 'gs://bucket/dev/trace.csv' } as Dispense;
const bytes = readFileSync(new URL('ML08333/74645/trace.csv', root));
function setup() {
  let reads = 0;
  let fail = false;
  const store = { readRaw: async () => { reads++; if (fail) throw Error('missing'); return bytes; },
    put: async () => { throw Error('Read must not write objects'); }, get: async () => { throw Error('Read must not need processed objects'); } } as unknown as CaptureObjectStore;
  return { store, reads: () => reads, fail: (value: boolean) => { fail = value; } };
}
test('SQL metadata plus CSV serves exact samples without JSON companions or storage writes', async () => {
  const s = setup();
  const db = { select: () => ({ from: () => ({ innerJoin: () => ({ where: async () => [{ dispense, serial: 'ML08333' }] }) }) }) };
  const capture = (await csvCapture(db as never, s.store, 123))!;
  assert.equal(capture.traces.length, 10);
  const trace = capture.traces.find(t => t.channelKey === capture.document.channels[0].channelKey)!;
  const page = csvSamplePage(capture, trace.channelKey, 0, 2)!;
  assert.deepEqual(page.values, ['1.99', '1.99']);
  assert.deepEqual(page.offsetsMs, ['-1995', '-1990']);
  assert.equal(page.nextStartIndex, 2);
  assert.equal(csvSamplePage(capture, trace.channelKey, 2144, 1000)!.nextStartIndex, null);
  assert.equal(csvSamplePage(capture, 'unknown_channel', 0, 2), undefined);
});
test('concurrent and repeated channel reads share cache; metadata and store changes invalidate', async () => {
  const s = setup();
  await Promise.all(Array.from({ length: 10 }, () => readCsvDocument(s.store, dispense, 'ML08333')));
  assert.equal(s.reads(), 1);
  await readCsvDocument(s.store, { ...dispense, traceObjectUri: 'gs://bucket/dev/new.csv' }, 'ML08333');
  assert.equal(s.reads(), 2);
  const other = setup();
  await readCsvDocument(other.store, dispense, 'ML08333');
  assert.equal(other.reads(), 1);
});
test('missing CSV retries successfully and contradictory SQL metadata fails closed', async () => {
  const s = setup(); s.fail(true);
  await assert.rejects(readCsvDocument(s.store, dispense, 'ML08333'), CsvUnavailable);
  s.fail(false);
  await readCsvDocument(s.store, dispense, 'ML08333');
  assert.equal(s.reads(), 2);
  await assert.rejects(readCsvDocument(s.store, { ...dispense, cycleNumber: 1 }, 'ML08333'), CsvUnavailable);
  await assert.rejects(readCsvDocument(s.store, { ...dispense, sampleCount: 1 }, 'ML08333'), CsvUnavailable);
});
test('cache refreshes an unchanged URI after its TTL', async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const s = setup();
  await readCsvDocument(s.store, dispense, 'ML08333');
  now += 60_001;
  await readCsvDocument(s.store, dispense, 'ML08333');
  assert.equal(s.reads(), 2);
});
