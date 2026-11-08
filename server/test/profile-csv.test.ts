import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseProfileCsv } from '../src/import/profile-csv.js';

const sample = readFileSync(new URL('../../bridge/Docs/SampleProfile.csv', import.meta.url));
const parse = (csv: string) => parseProfileCsv(Buffer.from(csv), 'test.csv');

test('imports real vendor metadata, decimal measurements, and reference values', () => {
  const profile = parseProfileCsv(sample, 'sample.csv');
  assert.equal(profile.pump.serialNumber, 'ML08333');
  assert.equal(profile.pump.toolName, 'TRK30');
  assert.equal(profile.pump.coaterName, '2-2');
  assert.equal(profile.pump.resistName, 'FL955');
  assert.equal(profile.dispense.cycleNumber, 34829);
  assert.equal(profile.dispense.referenceCycleNumber, 34812);
  assert.equal(profile.dispense.pressureMatchPct, '97');
  assert.equal(profile.dispense.refPressureMatchPct, '100');
  assert.equal(profile.dispense.referenceReadyPressurePsi, '1.99');
  assert.equal(profile.dispense.readyCorrectionMl, '-0.02');
  assert.equal(profile.dispense.dispensedFlowVolumeMl, '0.00');
  assert.equal(profile.dispense.sampleIntervalMs, 5);
  assert.equal(profile.dispense.triggeredAt.getTime(), 1776666114_000);
  assert.equal(profile.sampleExport.sampleCount, 2152);
  assert.equal(profile.traces.length, 10);
  const pressure = profile.traces.find((trace) => trace.channelKey === 'dispense_pressure')!;
  assert.equal(pressure.unit, 'psi');
  assert.equal(pressure.startOffsetMs, '-2000');
  assert.equal(pressure.sampleIntervalMs, '5');
  assert.equal(pressure.values.length, 2152);
  assert.equal(pressure.values[0], '2');
  assert.equal(profile.traces.find((trace) => trace.channelKey === 'valve_bits')!.valueKind, 'bitfield');
});

test('preserves original header, samples, negative pre-trigger times, and line endings', () => {
  for (const newline of ['\n', '\r\n']) {
    const csv = sample.toString().replace(/\r?\n/g, newline);
    const profile = parse(csv);
    assert.equal(profile.sampleExport.sourceHeaderCsv + profile.sampleExport.traceCsv, csv);
    assert.ok(profile.sampleExport.traceCsv.includes('-2.000,2,4.86'));
    assert.equal(profile.sampleExport.sampleCount, 2152);
  }
});

test('parses quoted metadata with commas and preserves unknown header fields', () => {
  const csv = sample.toString().replace('TOOLNAME,"TRK30"', 'TOOLNAME,"TRK30, south"')
    .replace('"END OF HEADER"', 'VENDOR_EXTRA,"keep this"\n"END OF HEADER"');
  const profile = parse(csv);
  assert.equal(profile.pump.toolName, 'TRK30, south');
  assert.deepEqual(profile.sampleExport.sourceMetadata.VENDOR_EXTRA, ['keep this']);
});

test('rejects malformed identity and timestamp fields before writing to the database', () => {
  const csv = sample.toString();
  assert.throws(() => parse(csv.replace('SYSTEMSERIALNUMBER,"ML08333"', 'SYSTEMSERIALNUMBER,""')), /SYSTEMSERIALNUMBER/);
  assert.throws(() => parse(csv.replace('CYCLENUM,"34829"', 'CYCLENUM,"34830"')), /disagree/);
  assert.throws(() => parse(csv.replace('1776666114', 'not-an-epoch')), /TIMESTAMP epoch/);
  assert.throws(() => parse(csv.replace('SAMPLEINTERVAL_MS,"5"', 'SAMPLEINTERVAL_MS,"0"')), /positive/);
  assert.throws(() => parse(csv.replace('"END OF HEADER"', '')), /END OF HEADER/);
});

test('rejects invalid measurements and malformed trace data', () => {
  const csv = sample.toString();
  assert.throws(() => parse(csv.replace('COMPARE_%,97,100', 'COMPARE_%,bad,100')), /Invalid numeric/);
  assert.throws(() => parse(csv.replace('-1.995,2,4.85', '-2.000,2,4.85')), /increasing/);
  assert.throws(() => parse(csv.replace('-1.995,2,4.85', '-1.995,2')), /column count/);
  assert.throws(() => parseProfileCsv(Buffer.from([0xff]), 'invalid.csv'), /encoded data/);
});

test('example adapter preserves irregular timing and absent channel measurements', () => {
  const csv = sample.toString().replace('-1.995,2,4.85', '-1.994,,4.85');
  const trace = parse(csv).traces.find((trace) => trace.channelKey === 'dispense_pressure')!;
  assert.equal(trace.sampleIntervalMs, undefined);
  assert.deepEqual(trace.offsetsMs?.slice(0, 3), ['-2000', '-1994', '-1990']);
  assert.equal(trace.values[1], null);
});
