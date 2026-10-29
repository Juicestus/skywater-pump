import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, index, integer, jsonb, numeric, pgTable,
  text, timestamp, uniqueIndex,
} from 'drizzle-orm/pg-core';
import { type TraceValueKind } from './trace-format.js';
import type { ReferenceChannel, ReferenceSource } from '../../../shared/src/references.js';

export type Diagnostic = string | { [key: string]: unknown };

const id = (name: string) => bigint(name, { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const pumps = pgTable('pump', {
  id: id('pump_id'),
  serialNumber: text('serial_number').notNull().unique(),
  pumpName: text('pump_name'),
  modelName: text('model_name'),
  firmwareVersion: text('firmware_version'),
  customerName: text('customer_name'),
  fabName: text('fab_name'),
  toolName: text('tool_name'),
  coaterName: text('coater_name'),
  nozzleName: text('nozzle_name'),
  resistName: text('resist_name'),
  fluidName: text('fluid_name'),
  systemAddress: integer('system_address'),
  connectionDetails: text('connection_details'),
  moduleType: text('module_type'),
  createdAt: time('created_at').defaultNow().notNull(),
  serialNumberFromStatus: text('serial_number_from_status'),
  readAt: time('read_at'),
  pumpClockOffsetSec: numeric('pump_clock_offset_sec'),
  problems: jsonb('problems').$type<Diagnostic[]>(),
}, (table) => [
  index('pump_resist_idx').on(table.resistName),
  check('pump_problems_check', sql`jsonb_typeof(${table.problems}) = 'array'`),
  check('pump_clock_check', sql`${table.pumpClockOffsetSec} not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)`),
]);

export const pumpStatuses = pgTable('pump_status', {
  id: id('status_id'),
  pumpId: bigint('pump_id', { mode: 'number' }).notNull().references(() => pumps.id),
  observedAt: time('observed_at').notNull(),
  statusCode: integer('status_code'),
  lastDispenseCycle: bigint('last_dispense_cycle', { mode: 'number' }),
  lastConfirmationPct: numeric('last_confirmation_pct'),
  unclearedAlarmCount: integer('uncleared_alarm_count'),
  dispensePressurePsi: numeric('dispense_pressure_psi'),
  fillPressurePsi: numeric('fill_pressure_psi'),
  n2SupplyPsi: numeric('n2_supply_psi'),
  vacuumSupplyPsi: numeric('vacuum_supply_psi'),
  fluidViscosityCp: numeric('fluid_viscosity_cp'),
  readyPressureSetpointPsi: numeric('ready_pressure_setpoint_psi'),
  filtrationSetpointPsi: numeric('filtration_setpoint_psi'),
  isOnline: boolean('is_online'),
}, (table) => [index('pump_status_history_idx').on(table.pumpId, table.observedAt.desc())]);

export const alarmEvents = pgTable('alarm_event', {
  id: id('alarm_event_id'),
  pumpId: bigint('pump_id', { mode: 'number' }).notNull().references(() => pumps.id),
  alarmNumber: bigint('alarm_number', { mode: 'number' }).notNull(),
  recordNumber: bigint('record_number', { mode: 'number' }),
  cycleNumber: bigint('cycle_number', { mode: 'number' }),
  occurredAt: time('occurred_at').notNull(),
  alarmCode: integer('alarm_code').notNull(),
  severityCode: integer('severity_code').notNull(),
  alarmData: bigint('alarm_data', { mode: 'number' }),
}, (table) => [
  uniqueIndex('alarm_event_identity_idx').on(table.pumpId, table.alarmNumber, table.occurredAt),
  index('alarm_event_history_idx').on(table.pumpId, table.occurredAt.desc()),
  check('alarm_event_severity_check', sql`${table.severityCode} between 0 and 4`),
]);

// Exact decimal measurements are strings in TypeScript to avoid rounding.
export const dispenses = pgTable('dispense', {
  id: id('dispense_id'),
  pumpId: bigint('pump_id', { mode: 'number' }).notNull().references(() => pumps.id),
  cycleNumber: bigint('cycle_number', { mode: 'number' }).notNull(),
  triggeredAt: time('triggered_at').notNull(),
  recipeNumber: integer('recipe_number'),
  jobInfo: text('job_info'),
  referenceCycleNumber: bigint('reference_cycle_number', { mode: 'number' }),
  firmwareVersion: text('firmware_version'),
  sampleIntervalMs: integer('sample_interval_ms'),
  traceObjectUri: text('trace_object_uri'),
  rawBundleSha256: text('raw_bundle_sha256'),
  ingestedAt: time('ingested_at'),
  sampleCount: integer('sample_count'),
  startOfCycleSample: integer('start_of_cycle_sample'),
  dispenseEndSample: integer('dispense_end_sample'),
  filtrationEndSample: integer('filtration_end_sample'),
  fillEndSample: integer('fill_end_sample'),
  endOfCycleSample: integer('end_of_cycle_sample'),
  profileType: integer('profile_type'),
  encoding: integer('encoding'),
  slotId: integer('slot_id'),
  recipeTitle: text('recipe_title'),
  dispenseVolumeSetpointUl: numeric('dispense_volume_setpoint_ul'),
  dispenseVolumeMeasuredMl: numeric('dispense_volume_measured_ml'),
  confirmationPct: numeric('confirmation_pct'),
  headerAvailable: boolean('header_available'),
  reconstructed: boolean('reconstructed'),
  newestCycleAtCollection: bigint('newest_cycle_at_collection', { mode: 'number' }),
  cyclesBehind: bigint('cycles_behind', { mode: 'number' }),
  retries: integer('retries'),
  failedChunks: integer('failed_chunks'),
  decoderVersion: integer('decoder_version'),
  repairs: jsonb('repairs').$type<Record<string, unknown>[]>(),
  blankTraces: jsonb('blank_traces').$type<number[]>(),
  problems: jsonb('problems').$type<Diagnostic[]>(),
  prefillTimeS: numeric('prefill_time_s'),
  cycleStartS: numeric('cycle_start_s'),
  dispenseEndS: numeric('dispense_end_s'),
  filtrationEndS: numeric('filtration_end_s'),
  cycleEndS: numeric('cycle_end_s'),
  fillEndS: numeric('fill_end_s'),
  recordedAt: time('recorded_at').defaultNow().notNull(),
  readyPressurePsi: numeric('ready_pressure_psi'),
  readyCorrectionMl: numeric('ready_correction_ml'),
  pressureMatchPct: numeric('pressure_match_pct'),
  flowMatchPct: numeric('flow_match_pct'),
  maxDispensePressurePsi: numeric('max_dispense_pressure_psi'),
  avgDispensePressurePsi: numeric('avg_dispense_pressure_psi'),
  cutoffPressurePsi: numeric('cutoff_pressure_psi'),
  avgDispenseRateMlS: numeric('avg_dispense_rate_ml_s'),
  dispensedMotorVolumeMl: numeric('dispensed_motor_volume_ml'),
  airDetectVolumeMl: numeric('air_detect_volume_ml'),
  dispensedFlowVolumeMl: numeric('dispensed_flow_volume_ml'),
  avgFiltrationDeltaPsi: numeric('avg_filtration_delta_psi'),
  maxUpstreamPressurePsi: numeric('max_upstream_pressure_psi'),
  ventDurationS: numeric('vent_duration_s'),
  minFillPressurePsi: numeric('min_fill_pressure_psi'),
  avgFillRateMlS: numeric('avg_fill_rate_ml_s'),
  fillDurationS: numeric('fill_duration_s'),
  cycleDurationS: numeric('cycle_duration_s'),
  maxPressureTimeMs: numeric('max_pressure_time_ms'),
  miniPressureMatchPct: numeric('mini_pressure_match_pct'),
  referenceReadyPressurePsi: numeric('reference_ready_pressure_psi'),
  refReadyCorrectionMl: numeric('ref_ready_correction_ml'),
  refPressureMatchPct: numeric('ref_pressure_match_pct'),
  refFlowMatchPct: numeric('ref_flow_match_pct'),
  refMaxDispensePressurePsi: numeric('ref_max_dispense_pressure_psi'),
  refAvgDispensePressurePsi: numeric('ref_avg_dispense_pressure_psi'),
  refCutoffPressurePsi: numeric('ref_cutoff_pressure_psi'),
  refAvgDispenseRateMlS: numeric('ref_avg_dispense_rate_ml_s'),
  refDispensedMotorVolumeMl: numeric('ref_dispensed_motor_volume_ml'),
  refAirDetectVolumeMl: numeric('ref_air_detect_volume_ml'),
  refDispensedFlowVolumeMl: numeric('ref_dispensed_flow_volume_ml'),
  refAvgFiltrationDeltaPsi: numeric('ref_avg_filtration_delta_psi'),
  refMaxUpstreamPressurePsi: numeric('ref_max_upstream_pressure_psi'),
  refVentDurationS: numeric('ref_vent_duration_s'),
  refMinFillPressurePsi: numeric('ref_min_fill_pressure_psi'),
  refAvgFillRateMlS: numeric('ref_avg_fill_rate_ml_s'),
  refFillDurationS: numeric('ref_fill_duration_s'),
  refCycleDurationS: numeric('ref_cycle_duration_s'),
  refMaxPressureTimeMs: numeric('ref_max_pressure_time_ms'),
  refMiniPressureMatchPct: numeric('ref_mini_pressure_match_pct'),
}, (table) => [
  // Include trigger time: cycle counters can reset.
  uniqueIndex('dispense_identity_idx').on(table.pumpId, table.cycleNumber, table.triggeredAt),
  index('dispense_history_idx').on(table.pumpId, table.triggeredAt.desc(), table.id.desc()),
  check('dispense_sample_interval_check', sql`${table.sampleIntervalMs} > 0`),
  check('dispense_sample_count_check', sql`${table.sampleCount} > 0`),
  check('dispense_bridge_arrays_check', sql`jsonb_typeof(${table.repairs}) = 'array' and jsonb_typeof(${table.blankTraces}) = 'array' and jsonb_typeof(${table.problems}) = 'array'`),
  check('dispense_raw_hash_check', sql`${table.rawBundleSha256} ~ '^[a-f0-9]{64}$'`),
  ...[table.startOfCycleSample, table.dispenseEndSample, table.filtrationEndSample, table.fillEndSample, table.endOfCycleSample]
    .map((column) => check(`dispense_${column.name}_check`, sql`${column} >= 0 and (${table.sampleCount} is null or ${column} < ${table.sampleCount})`)),
  ...[table.profileType, table.encoding, table.slotId, table.newestCycleAtCollection, table.cyclesBehind, table.retries, table.failedChunks, table.decoderVersion]
    .map((column) => check(`dispense_${column.name}_check`, sql`${column} >= 0`)),
  ...[table.dispenseVolumeSetpointUl, table.dispenseVolumeMeasuredMl, table.confirmationPct]
    .map((column) => check(`dispense_${column.name}_check`, sql`${column} not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)`)),
]);

// Legacy/native trace metadata. Bridge channels are read directly from the CSV.
// A null interval uses explicit per-sample offsets.
export const dispenseTraces = pgTable('dispense_trace', {
  id: id('trace_id'),
  dispenseId: bigint('dispense_id', { mode: 'number' }).notNull()
    .references(() => dispenses.id, { onDelete: 'cascade' }),
  channelKey: text('channel_key').notNull(),
  unit: text('unit'),
  valueKind: text('value_kind').$type<TraceValueKind>().notNull(),
  sampleCount: integer('sample_count').notNull(),
  startOffsetMs: numeric('start_offset_ms').notNull(),
  sampleIntervalMs: numeric('sample_interval_ms'),
  recordedAt: time('recorded_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('dispense_trace_channel_idx').on(table.dispenseId, table.channelKey),
  check('dispense_trace_channel_check', sql`${table.channelKey} ~ '^[a-z][a-z0-9_]{0,63}$'`),
  check('dispense_trace_kind_check', sql`${table.valueKind} in ('measurement', 'code', 'bitfield')`),
  check('dispense_trace_count_check', sql`${table.sampleCount} > 0`),
  check('dispense_trace_start_check', sql`${table.startOffsetMs} not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)`),
  check('dispense_trace_interval_check', sql`${table.sampleIntervalMs} is null or
    (${table.sampleIntervalMs} > 0 and ${table.sampleIntervalMs} < 'Infinity'::numeric)`),
]);

// Compatibility references for JSON-only captures and native/demo writes.
// Bridge imports use dispense.traceObjectUri instead.
export const dispenseTraceObjects = pgTable('dispense_trace_object', {
  dispenseId: bigint('dispense_id', { mode: 'number' }).primaryKey()
    .references(() => dispenses.id, { onDelete: 'cascade' }),
  objectKey: text('object_key').notNull(),
  sha256: text('sha256').notNull(),
  byteLength: bigint('byte_length', { mode: 'number' }).notNull(),
  formatVersion: integer('format_version').notNull(),
  recordedAt: time('recorded_at').defaultNow().notNull(),
}, (table) => [
  check('dispense_trace_object_key_check', sql`${table.objectKey} = 'traces/' || ${table.sha256} || '.json'`),
  check('dispense_trace_object_hash_check', sql`${table.sha256} ~ '^[a-f0-9]{64}$'`),
  check('dispense_trace_object_size_check', sql`${table.byteLength} > 0`),
  check('dispense_trace_object_version_check', sql`${table.formatVersion} = 1`),
]);

// Development fixture provenance only. This is not the bridge trace storage model.
// Keep the original example export without imposing its format on pump records.
export const sampleProfileExports = pgTable('sample_profile_export', {
  dispenseId: bigint('dispense_id', { mode: 'number' }).primaryKey()
    .references(() => dispenses.id, { onDelete: 'cascade' }),
  sourceFilename: text('source_filename').notNull(),
  sourceSha256: text('source_sha256').notNull(),
  sourceMetadata: jsonb('source_metadata').$type<Record<string, string[]>>().notNull(),
  fileExportedAt: time('file_exported_at'),
  sampleCount: integer('sample_count').notNull(),
  sourceHeaderCsv: text('source_header_csv').notNull(),
  traceCsv: text('trace_csv').notNull(),
}, (table) => [check('sample_profile_export_sample_count_check', sql`${table.sampleCount} > 0`)]);

export type Pump = typeof pumps.$inferSelect;
export type NewPump = typeof pumps.$inferInsert;
export type Dispense = typeof dispenses.$inferSelect;
export type NewDispense = typeof dispenses.$inferInsert;

export const referenceProfiles = pgTable('reference_profile', {
  id: id('reference_id'),
  name: text('name').notNull(),
  chemical: text('chemical').notNull(),
  description: text('description'),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  index('reference_profile_chemical_idx').on(table.chemical, table.id),
  check('reference_profile_name_check', sql`length(trim(${table.name})) between 1 and 120`),
  check('reference_profile_chemical_check', sql`length(trim(${table.chemical})) between 1 and 200`),
]);

// Append-only through the API. Each version owns a snapshot of provenance and an immutable
// object reference; choosing another baseline never changes a recorded pump comparison.
export const referenceVersions = pgTable('reference_version', {
  id: id('version_id'),
  referenceId: bigint('reference_id', { mode: 'number' }).notNull().references(() => referenceProfiles.id),
  versionNumber: integer('version_number').notNull(),
  notes: text('notes'),
  sourceDispenseId: bigint('source_dispense_id', { mode: 'number' }).notNull().references(() => dispenses.id),
  source: jsonb('source').$type<ReferenceSource>().notNull(),
  channels: jsonb('channels').$type<ReferenceChannel[]>().notNull(),
  objectKey: text('object_key').notNull(),
  sha256: text('sha256').notNull(),
  byteLength: bigint('byte_length', { mode: 'number' }).notNull(),
  formatVersion: integer('format_version').notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('reference_version_number_idx').on(table.referenceId, table.versionNumber),
  check('reference_version_number_check', sql`${table.versionNumber} > 0`),
  check('reference_version_object_check', sql`${table.objectKey} = 'traces/' || ${table.sha256} || '.json'
    and ${table.sha256} ~ '^[a-f0-9]{64}$' and ${table.byteLength} > 0 and ${table.formatVersion} = 1`),
  check('reference_version_channels_check', sql`jsonb_typeof(${table.channels}) = 'array' and jsonb_array_length(${table.channels}) > 0`),
  check('reference_version_source_check', sql`coalesce(${table.source}->>'kind' = 'dispense'
    and ${table.source}->>'dispenseId' = ${table.sourceDispenseId}::text, false)`),
]);
