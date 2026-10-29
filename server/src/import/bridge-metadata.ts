import { getTableColumns } from 'drizzle-orm';
import { pumps, dispenses, type NewPump, type NewDispense } from '../db/schema.js';
import { objectBody, writeFields } from '../api/write-fields.js';
import { timestamp } from '../api/validation.js';

// Every bridge field has a SQL column except the identity/alias fields handled below.
export const pumpSourceFields = Object.fromEntries(Object.entries(getTableColumns(pumps)).map(([key, column]) => [column.name, key]));
export const dispenseSourceFields = {
  ...Object.fromEntries(Object.entries(getTableColumns(dispenses)).map(([key, column]) => [column.name, key])),
  serial_number: 'serialNumber', reference_ready_pressure_psi: 'refReadyPressurePsi',
};

function translate(value: unknown, mapping: Record<string, string>) {
  const body = objectBody(value);
  const result: Record<string, unknown> = {};
  for (const [source, value] of Object.entries(body)) {
    if (!Object.hasOwn(mapping, source)) throw new Error(`Unknown bridge field: ${source}`);
    const key = mapping[source];
    if (Object.hasOwn(result, key)) throw new Error(`Duplicate bridge mapping: ${source}`);
    result[key] = value;
  }
  return result;
}

function optionalId(value: unknown, name: string) {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || Number(value) <= 0) throw new Error(`Invalid ${name}`);
  return Number(value);
}

export function parseBridgeMetadata(pumpInput: unknown, dispenseInput: unknown) {
  const { id: pumpId, createdAt, ...pumpFields } = translate(pumpInput, pumpSourceFields);
  const { id: dispenseId, pumpId: reportedPumpId, serialNumber, recordedAt, ...dispenseFields } = translate(dispenseInput, dispenseSourceFields);
  const pump = writeFields(pumps, pumpFields) as NewPump;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(pump.serialNumber)) throw new Error('Invalid bridge serial_number');
  if (serialNumber !== pump.serialNumber) throw new Error('Pump and dispense serial_number disagree');
  const dispense = writeFields(dispenses, dispenseFields) as Omit<NewDispense, 'pumpId'>;
  if (dispense.cycleNumber < 0) throw new Error('cycle_number must be non-negative');
  if (recordedAt === null || recordedAt === undefined) throw new Error('recorded_at collection time is required');
  dispense.recordedAt = timestamp(recordedAt, 'recorded_at')!;
  if (dispense.sampleIntervalMs != null && dispense.sampleIntervalMs <= 0) throw new Error('sample_interval_ms must be positive');
  if (dispense.sampleCount != null && dispense.sampleCount <= 0) throw new Error('sample_count must be positive');
  let previous = -1;
  for (const key of ['startOfCycleSample', 'dispenseEndSample', 'filtrationEndSample', 'fillEndSample', 'endOfCycleSample'] as const) {
    const index = dispense[key];
    if (index == null) continue;
    if (index < previous || (dispense.sampleCount != null && index >= dispense.sampleCount)) throw new Error(`Invalid ${key} boundary`);
    previous = index;
  }
  if (dispense.newestCycleAtCollection != null && dispense.cyclesBehind != null
    && dispense.newestCycleAtCollection - dispense.cycleNumber !== dispense.cyclesBehind) throw new Error('Collection cycle counters disagree');
  return { pump, dispense, reported: {
    pumpId: optionalId(pumpId, 'pump_id'), dispensePumpId: optionalId(reportedPumpId, 'pump_id'),
    dispenseId: optionalId(dispenseId, 'dispense_id'),
    createdAt: createdAt == null ? null : timestamp(createdAt, 'created_at')!,
  } };
}
