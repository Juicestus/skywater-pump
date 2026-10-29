import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseBridgeCsv } from '../src/import/bridge-csv.js';
import { parseBridgeMetadata } from '../src/import/bridge-metadata.js';
import { readLocalBundle } from '../src/import/bridge-bundle.js';
import { sampleOffset } from '../src/db/trace-format.js';
const root = new URL('./fixtures/bridge-8122fd5/', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const pump = json('ML08333/pump.json');
const dispense = json('ML08333/74645/dispense.json');
const bytes = readFileSync(new URL('ML08333/74645/trace.csv', root));
const metadata = () => parseBridgeMetadata(pump, dispense);

test('three pinned bridge captures preserve exact values, units and pre-trigger timing', () => {
  const counts = new Set();
  for (const cycle of [74643, 74644, 74645]) {
    const d = json(`ML08333/${cycle}/dispense.json`);
    const traces = parseBridgeCsv(readFileSync(new URL(`ML08333/${cycle}/trace.csv`, root)), parseBridgeMetadata(pump, d));
    assert.equal(traces.length, 10);
    assert.equal(traces[0].values.length, d.sample_count);
    counts.add(d.sample_count);
    assert.equal(sampleOffset(traces[0].startOffsetMs!, traces[0].sampleIntervalMs!, d.start_of_cycle_sample), '0');
    assert.equal(traces[0].unit, 'psi');
    assert.equal(traces[5].valueKind, 'code');
    assert.equal(traces[6].valueKind, 'bitfield');
  }
  const traces = parseBridgeCsv(bytes, metadata());
  assert.equal(traces[0].values.length, 2145);
  assert.equal(traces[0].startOffsetMs, '-1995');
  assert.equal(traces[0].sampleIntervalMs, '5');
  assert.equal(traces[0].values[0], '1.99');
  assert.equal(traces[2].values[0], '2.677');
  assert.equal(traces[9].values[0], '-11.25');
});

test('short captures without optional headers retain null versus zero and exact decimals', () => {
  const d = { ...dispense, sample_count: 3, start_of_cycle_sample: 1, dispense_end_sample: null,
    filtration_end_sample: null, fill_end_sample: null, end_of_cycle_sample: null, header_available: false, blank_traces: [1] };
  const csv = Buffer.from('END OF HEADER\nTime(sec),Dispense Pressure (psi),Fill Pressure (psi)\n-0.005,1.0000000000000000001,\n0.000,0,\n0.005,,\n');
  const traces = parseBridgeCsv(csv, parseBridgeMetadata(pump, d));
  assert.deepEqual(traces[0].values, ['1.0000000000000000001', '0', null]);
  assert.deepEqual(traces[1].values, [null, null, null]);
});

test('identity, timing, counts, phase indexes, blank declarations and integer channels are checked', () => {
  for (const [before, after] of [
    ['"74645"', '"74646"'], ['"2145"', '"2144"'], ['"1792758201"', '"1792758202"'],
    ['"399"', '"398"'], ['"257"', '"258"'], ['-1.990,', '-1.989,'],
    ['19,0,0,0.000', '19,0.1,0,0.000'], ['-1.995,1.99', '-1.995,NaN'],
  ]) assert.throws(() => parseBridgeCsv(Buffer.from(bytes.toString().replace(before, after)), metadata()));
  assert.throws(() => parseBridgeCsv(bytes, parseBridgeMetadata(pump, { ...dispense, blank_traces: [0] })), /blank_traces/);
});

test('local bundle loading rejects traversal and symlink escapes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'skywater-bundle-'));
  try {
    await mkdir(join(directory, 'bundle/ML08333/74645'), { recursive: true });
    await writeFile(join(directory, 'bundle/ML08333/pump.json'), JSON.stringify(pump));
    const path = join(directory, 'bundle/ML08333/74645/dispense.json');
    await writeFile(path, JSON.stringify({ ...dispense, trace_object_uri: '../outside.csv' }));
    await assert.rejects(readLocalBundle(join(directory, 'bundle'), 'ML08333/74645/dispense.json'), /path/);
    await writeFile(join(directory, 'outside.csv'), bytes);
    await symlink(join(directory, 'outside.csv'), join(directory, 'bundle/ML08333/74645/trace.csv'));
    await writeFile(path, JSON.stringify(dispense));
    await assert.rejects(readLocalBundle(join(directory, 'bundle'), 'ML08333/74645/dispense.json'), /escapes/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('GCS bundle sources stay within their environment and malformed JSON errors do not echo payloads', async () => {
  const { ImmutableObjectStore } = await import('../src/storage/object-store.js');
  const { readGcsBundle, readJson } = await import('../src/import/bridge-bundle.js');
  const objects = new Map<string, Buffer>();
  const store = new ImmutableObjectStore({
    create: async (key, value) => { objects.set(key, value); },
    read: async (key, maximum) => { const value = objects.get(key); if (!value || value.length > maximum) throw new Error('missing or oversized'); return value; },
  }, 'gs://bucket/test/run/');
  const base = 'raw/incoming/';
  objects.set(base + 'ML08333/pump.json', Buffer.from(JSON.stringify(pump)));
  objects.set(base + 'ML08333/74645/dispense.json', Buffer.from(JSON.stringify(dispense)));
  objects.set(base + 'ML08333/74645/trace.csv', bytes);
  const bundle = await readGcsBundle(store, 'gs://bucket/test/run/raw/incoming/', 'ML08333/74645/dispense.json');
  assert.deepEqual(bundle.traceCsv, bytes);
  objects.set(base + 'ML08333/74645/dispense.json', Buffer.from(JSON.stringify({ ...dispense, trace_object_uri: 'gs://bucket/prod/trace.csv' })));
  await assert.rejects(readGcsBundle(store, 'gs://bucket/test/run/raw/incoming/', 'ML08333/74645/dispense.json'), /environment/);
  assert.throws(() => readJson(Buffer.from('{"connection_details":"private-value"')), { message: 'Invalid bridge JSON (UTF-8 object required)' });
});
