import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { sampleProfileExports, type NewDispense, type NewPump } from '../db/schema.js';
import { compareDecimals, secondsToMilliseconds, subtractDecimals, type NativeTraceSeries } from '../db/trace-format.js';

const decimalPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function decimal(value: string | undefined, label: string): string | null {
  if (value === undefined || value.trim() === '') return null;
  const trimmed = value.trim();
  if (!decimalPattern.test(trimmed) || !Number.isFinite(Number(trimmed))) {
    throw new Error(`Invalid numeric value for ${label}`);
  }
  return trimmed;
}

function integer(value: string | undefined, label: string, required = false): number | null {
  if (value === undefined || value.trim() === '') {
    if (required) throw new Error(`Missing ${label}`);
    return null;
  }
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Invalid non-negative integer for ${label}`);
  }
  return Number(value);
}

function epoch(value: string | undefined, label: string, required = false): Date | null {
  const seconds = integer(value, label, required);
  if (seconds === null) return null;
  const result = new Date(seconds * 1000);
  if (!Number.isFinite(result.getTime())) throw new Error(`Invalid timestamp for ${label}`);
  return result;
}

export const summaryFields = {
  'READY - READY PRESSURE_PSI': ['readyPressurePsi', 'refReadyPressurePsi'],
  'READY - READY CORRECTION VOLUME_ML': ['readyCorrectionMl', 'refReadyCorrectionMl'],
  'DISPENSE - PRESSURE PROFILE COMPARE_%': ['pressureMatchPct', 'refPressureMatchPct'],
  'DISPENSE - FLOW PROFILE COMPARE_%': ['flowMatchPct', 'refFlowMatchPct'],
  'DISPENSE - MAXIMUM PRESSURE_PSI': ['maxDispensePressurePsi', 'refMaxDispensePressurePsi'],
  'DISPENSE - AVERAGE PRESSURE_PSI': ['avgDispensePressurePsi', 'refAvgDispensePressurePsi'],
  'DISPENSE - CUTOFF PRESSURE_PSI': ['cutoffPressurePsi', 'refCutoffPressurePsi'],
  'DISPENSE - AVERAGE MOTOR RATE_ML/S': ['avgDispenseRateMlS', 'refAvgDispenseRateMlS'],
  'DISPENSE - TOTAL MOTOR VOLUME_ML': ['dispensedMotorVolumeMl', 'refDispensedMotorVolumeMl'],
  'DISPENSE - AIR DETECT VOLUME_ML': ['airDetectVolumeMl', 'refAirDetectVolumeMl'],
  'DISPENSE - TOTAL FLOW VOLUME_ML': ['dispensedFlowVolumeMl', 'refDispensedFlowVolumeMl'],
  'FILTRATION - AVERAGE DELTA PRESSURE_PSI': ['avgFiltrationDeltaPsi', 'refAvgFiltrationDeltaPsi'],
  'FILTRATION - MAXIMUM UPSTREAM PRESSURE_PSI': ['maxUpstreamPressurePsi', 'refMaxUpstreamPressurePsi'],
  'VENT - TOTAL TIME_S': ['ventDurationS', 'refVentDurationS'],
  'FILL - MINIMUM FILL PRESSURE_PSI': ['minFillPressurePsi', 'refMinFillPressurePsi'],
  'FILL - AVERAGE MOTOR RATE_ML/S': ['avgFillRateMlS', 'refAvgFillRateMlS'],
  'FILL - TOTAL TIME_S': ['fillDurationS', 'refFillDurationS'],
  'CYCLE - TOTAL TIME_S': ['cycleDurationS', 'refCycleDurationS'],
  'DISPENSE - MAX PRESSURE TIME_MS': ['maxPressureTimeMs', 'refMaxPressureTimeMs'],
  'DISPENSE - PRES PROFILE CMP (IGMINI STYLE)_%': ['miniPressureMatchPct', 'refMiniPressureMatchPct'],
} as const satisfies Record<string, readonly [keyof NewDispense, keyof NewDispense]>;

export type ParsedProfile = {
  pump: NewPump;
  dispense: Omit<NewDispense, 'pumpId'>;
  sampleExport: Omit<typeof sampleProfileExports.$inferInsert, 'dispenseId'>;
  traces: NativeTraceSeries[];
};

// Mapping belongs to this example-export adapter, not the database or bridge protocol.
const exportChannels = {
  'Dispense Pressure (psi)': { channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement' },
  'Fill Pressure (psi)': { channelKey: 'fill_pressure', unit: 'psi', valueKind: 'measurement' },
  'Dispense Position (ml)': { channelKey: 'dispense_position', unit: 'ml', valueKind: 'measurement' },
  'Fill Position (ml)': { channelKey: 'fill_position', unit: 'ml', valueKind: 'measurement' },
  'Dispense Current (mA)': { channelKey: 'dispense_current', unit: 'mA', valueKind: 'measurement' },
  'System Status (code)': { channelKey: 'system_status', unit: null, valueKind: 'code' },
  'Valves Values (bit field)': { channelKey: 'valve_bits', unit: null, valueKind: 'bitfield' },
  'Flow Sensor (ml/s)': { channelKey: 'flow_rate', unit: 'ml/s', valueKind: 'measurement' },
  'N2 Supply (psi)': { channelKey: 'n2_supply_pressure', unit: 'psi', valueKind: 'measurement' },
  'Vacuum Supply (psi)': { channelKey: 'vacuum_supply_pressure', unit: 'psi', valueKind: 'measurement' },
} as const;

export function parseProfileCsv(bytes: Uint8Array, sourceFilename: string): ParsedProfile {
  // Reject non-UTF-8 input instead of silently changing original file bytes.
  const csv = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const marker = /^"?END OF HEADER"?[ \t]*(?:\r\n|\n|\r)/m.exec(csv);
  if (!marker) throw new Error('Missing END OF HEADER marker');
  const boundary = marker.index + marker[0].length;
  const sourceHeaderCsv = csv.slice(0, boundary);
  const traceCsv = csv.slice(boundary);
  const rows = parse(sourceHeaderCsv, {
    bom: true, relax_column_count: true, skip_empty_lines: true,
  }) as string[][];
  const metadata: Record<string, string[]> = Object.create(null);
  for (const [key, ...values] of rows) {
    if (!key || key === 'END OF HEADER') continue;
    if (Object.hasOwn(metadata, key)) throw new Error(`Duplicate header field: ${key}`);
    metadata[key] = values;
  }
  const field = (key: string, column = 0) => metadata[key]?.[column];
  const text = (key: string) => field(key)?.trim() || null;
  const serialNumber = text('SYSTEMSERIALNUMBER');
  if (!serialNumber) throw new Error('Missing SYSTEMSERIALNUMBER');
  const cycleNumber = integer(field('CYCLENUM'), 'CYCLENUM', true)!;
  const summaryCycle = integer(field('CYCLE_#'), 'CYCLE_#');
  if (summaryCycle !== null && summaryCycle !== cycleNumber) {
    throw new Error('CYCLENUM and CYCLE_# disagree');
  }
  const sampleIntervalMs = integer(field('SAMPLEINTERVAL_MS'), 'SAMPLEINTERVAL_MS', true)!;
  if (sampleIntervalMs <= 0) throw new Error('SAMPLEINTERVAL_MS must be positive');

  const samples = parse(traceCsv, {
    relax_column_count: true, skip_empty_lines: true,
  }) as string[][];
  const columns = samples.shift();
  if (!columns || columns[0] !== 'Time(sec)' || !columns.includes('Dispense Pressure (psi)')) {
    throw new Error('Expected a trace header with Time(sec) and Dispense Pressure (psi)');
  }
  // The vendor exports a trailing empty header cell, but no matching data cell.
  while (columns.at(-1) === '') columns.pop();
  if (new Set(columns).size !== columns.length) throw new Error('Duplicate trace column');
  if (!samples.length) throw new Error('Trace has no samples');
  let previousTime = -Infinity;
  for (const [i, row] of samples.entries()) {
    if (row.length === columns.length + 1 && row.at(-1) === '') row.pop();
    if (row.length !== columns.length) throw new Error(`Wrong column count in trace sample ${i + 1}`);
    for (const [j, value] of row.entries()) decimal(value, `${columns[j]} at sample ${i + 1}`);
    const elapsed = decimal(row[0], `time at sample ${i + 1}`);
    if (elapsed === null || Number(elapsed) <= previousTime) {
      throw new Error(`Trace times must be present and increasing (sample ${i + 1})`);
    }
    previousTime = Number(elapsed);
  }

  const offsetsMs = samples.map((row) => secondsToMilliseconds(row[0]));
  const uniform = offsetsMs.every((offset, i) => i === 0
    || compareDecimals(subtractDecimals(offset, offsetsMs[i - 1]), String(sampleIntervalMs)) === 0);
  const traces: NativeTraceSeries[] = columns.slice(1).map((column, i) => {
    const channel = exportChannels[column as keyof typeof exportChannels];
    if (!channel) throw new Error(`Unmapped example trace channel: ${column}`);
    const values = samples.map((row) => decimal(row[i + 1], column));
    const timing = uniform
      ? { startOffsetMs: offsetsMs[0], sampleIntervalMs: String(sampleIntervalMs) }
      : { offsetsMs };
    return { ...channel, values, ...timing };
  });

  const summary: Partial<Record<keyof NewDispense, string | null>> = {};
  for (const [label, [actual, reference]] of Object.entries(summaryFields)) {
    summary[actual] = decimal(field(label), label);
    summary[reference] = decimal(field(label, 1), `reference ${label}`);
  }
  // Use the summary's reference cycle when REFCYCLENUM is blank, as in the sample.
  const referenceCycleNumber = integer(field('REFCYCLENUM'), 'REFCYCLENUM')
    ?? integer(field('CYCLE_#', 1), 'reference CYCLE_#');

  return {
    pump: {
      serialNumber,
      pumpName: text('SYSTEMNAME'), modelName: text('PRODUCT_TYPE'),
      firmwareVersion: text('SYSTEM_FIRMWARE'), customerName: text('CUSTOMERNAME'),
      fabName: text('FABNAME'), toolName: text('TOOLNAME'), coaterName: text('COATERNAME'),
      nozzleName: text('NOZZLENAME'), resistName: text('RESISTNAME'), fluidName: text('FLUIDNAME'),
      systemAddress: integer(field('SYSTEMADDRESS'), 'SYSTEMADDRESS'),
      connectionDetails: text('CONNECTIONDETAILS'), moduleType: text('MODULE_TYPE'),
    },
    dispense: {
      ...(summary as Partial<NewDispense>),
      cycleNumber,
      triggeredAt: epoch(field('TIMESTAMP', 1), 'TIMESTAMP epoch', true)!,
      referenceCycleNumber,
      recipeNumber: integer(field('FILE_TYPE', 1), 'FILE_TYPE recipe number'),
      firmwareVersion: text('SYSTEM_FIRMWARE'), sampleIntervalMs,
      prefillTimeS: decimal(field('PREFILLTIME_SEC'), 'PREFILLTIME_SEC'),
      cycleStartS: decimal(field('STARTOFCYCLE_SEC'), 'STARTOFCYCLE_SEC'),
      dispenseEndS: decimal(field('DISPENSEEND_SEC'), 'DISPENSEEND_SEC'),
      filtrationEndS: decimal(field('FILTRATIONEND_SEC'), 'FILTRATIONEND_SEC'),
      cycleEndS: decimal(field('ENDOFCYCLE_SEC'), 'ENDOFCYCLE_SEC'),
      fillEndS: decimal(field('FILLEND_SEC'), 'FILLEND_SEC'),
    },
    sampleExport: {
      sourceFilename, sourceMetadata: { ...metadata },
      sourceSha256: createHash('sha256').update(bytes).digest('hex'),
      fileExportedAt: epoch(field('FILE_TIMESTAMP', 1), 'FILE_TIMESTAMP epoch'),
      sourceHeaderCsv, traceCsv, sampleCount: samples.length,
    },
    traces,
  };
}
