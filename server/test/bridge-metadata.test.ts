import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getTableColumns } from 'drizzle-orm';
import { parseBridgeMetadata } from '../src/import/bridge-metadata.js';
import { writeFields } from '../src/api/write-fields.js';
import { pumps, dispenses } from '../src/db/schema.js';
import { publicPump, publicDispense } from '../src/api/public-fields.js';

const fixture = (path: string) => JSON.parse(readFileSync(new URL(`./fixtures/bridge-8122fd5/ML08333/${path}`, import.meta.url), 'utf8'));
const pump = fixture('pump.json');
const dispense = fixture('74645/dispense.json');

test('all 20 pump and 37 dispense fields map without losing units, clocks or generated IDs', () => {
  assert.equal(Object.keys(pump).length, 20);
  assert.equal(Object.keys(dispense).length, 37);
  const parsed = parseBridgeMetadata(pump, dispense);
  assert.equal(parsed.pump.id, undefined);
  assert.equal(parsed.pump.createdAt, undefined);
  assert.equal(parsed.pump.pumpClockOffsetSec, '74.43396830558777');
  assert.equal(parsed.dispense.recordedAt?.toISOString(), dispense.recorded_at.replace('Z', '.000Z'));
  assert.equal(parsed.dispense.dispenseVolumeSetpointUl, '800');
  assert.equal(parsed.dispense.dispenseVolumeMeasuredMl, '0.812');
  assert.equal(parsed.dispense.referenceReadyPressurePsi, '2');
  assert.equal(parsed.dispense.recipeTitle, 'Default Recipe One');
  assert.equal(parsed.dispense.dispensedMotorVolumeMl, undefined);
});

test('bridge fields use their exact SQL column names except the dispense pump lookup', () => {
  for (const [table, input, exceptions] of [[pumps, pump, []], [dispenses, dispense, ['serial_number']]] as const) {
    const columns = new Set(Object.values(getTableColumns(table)).map((column) => column.name));
    assert.deepEqual(Object.keys(input).filter((key) => !columns.has(key)), exceptions);
  }
});

test('incomplete headers, diagnostics, serial disagreement with status and collection counters survive', () => {
  const parsed = parseBridgeMetadata({ ...pump, serial_number_from_status: 'OTHER', problems: ['clock unset'] }, {
    ...dispense, cycle_number: 1, newest_cycle_at_collection: 2, cycles_behind: 1,
    header_available: false, recipe_title: null, ready_pressure_psi: null,
    repairs: [{ trace: 0, start: 10, reason: 'CRC', bits: [1, 4] }], blank_traces: [2],
  });
  assert.equal(parsed.dispense.recipeTitle, null);
  assert.equal(parsed.dispense.headerAvailable, false);
  assert.deepEqual(parsed.dispense.blankTraces, [2]);
  assert.equal(parsed.pump.serialNumberFromStatus, 'OTHER');
});

test('invalid metadata and contradictory identities/boundaries fail', () => {
  for (const override of [
    { serial_number: 'OTHER' }, { pump_id: -1 }, { recorded_at: null }, { triggered_at: '2026-02-30T00:00:00Z' },
    { sample_count: 0 }, { dispense_end_sample: 2145 }, { end_of_cycle_sample: 1 },
    { retries: -1 }, { problems: {} }, { repairs: ['bad'] }, { blank_traces: [10] },
    { cycles_behind: 1 }, { header_available: 'true' }, { confirmation_pct: 'NaN' },
  ]) assert.throws(() => parseBridgeMetadata(pump, { ...dispense, ...override }));
});

test('generic writes accept validated JSON but managed fields and raw diagnostics stay private', () => {
  assert.deepEqual(writeFields(pumps, { serialNumber: 'x', problems: ['ok'] }).problems, ['ok']);
  assert.throws(() => writeFields(dispenses, { rawBundleSha256: 'x' }, true));
  assert.equal(publicPump({ ...pump, connectionDetails: 'secret', problems: ['secret'] } as never).problems, undefined);
  assert.equal(publicDispense({ traceObjectUri: 'private', repairs: [{ secret: true }] } as never).traceObjectUri, undefined);
});
