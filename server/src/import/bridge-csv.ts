import { parse } from 'csv-parse/sync';
import { compareDecimals, decimalParts, secondsToMilliseconds, sampleOffset, validateNativeTrace, type NativeTraceSeries } from '../db/trace-format.js';
import { exportChannels } from './channel-mapping.js';
import { parseBridgeMetadata } from './bridge-metadata.js';

type Metadata = Pick<ReturnType<typeof parseBridgeMetadata>, 'pump' | 'dispense'>;
export function parseBridgeCsv(bytes: Uint8Array, metadata: Metadata): NativeTraceSeries[] {
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const rows: string[][] = parse(csv, { bom: true, relax_column_count: true, skip_empty_lines: true });
  let columnsIndex = 0;
  const header = new Map<string, string[]>();
  // Direct uploads can contain just the waveform table; SQL supplies its metadata.
  // A metadata preamble still needs its separator so malformed exports are rejected.
  if (rows[0]?.[0] !== 'Time(sec)') {
    const marker = rows.findIndex((row) => row[0] === 'END OF HEADER');
    if (marker < 0) throw new Error('Missing END OF HEADER marker');
    columnsIndex = marker + 1;
    for (const [key, ...values] of rows.slice(0, marker)) {
      if (header.has(key)) throw new Error(`Duplicate CSV header: ${key}`);
      header.set(key, values);
    }
  }
  const field = (key: string, index = 0) => header.get(key)?.[index]?.trim() || undefined;
  const d = metadata.dispense;
  function agree(key: string, expected: number | string | null | undefined, index = 0) {
    const value = field(key, index);
    if (value !== undefined && expected != null && compareDecimals(value, String(expected)) !== 0) throw new Error(`CSV and metadata disagree: ${key}`);
  }
  agree('CYCLENUM', d.cycleNumber);
  agree('SAMPLEINTERVAL_MS', d.sampleIntervalMs);
  agree('SAMPLES', d.sampleCount);
  agree('TIMESTAMP', d.triggeredAt.getTime() / 1000, 1);
  const timestamp = field('TIMESTAMP');
  if (timestamp && new Date(timestamp).getTime() !== d.triggeredAt.getTime()) throw new Error('CSV and metadata disagree: TIMESTAMP');
  const serial = field('SYSTEMSERIALNUMBER');
  if (serial && serial !== metadata.pump.serialNumber) throw new Error('CSV and metadata disagree: serial_number');
  if (d.profileType != null && d.encoding != null) agree('TYPE_ENCODING', d.profileType * 256 + d.encoding);
  const columns = rows[columnsIndex]?.slice();
  if (!columns || columns[0] !== 'Time(sec)') throw new Error('Expected Time(sec) column');
  while (columns.at(-1) === '') columns.pop();
  if (columns.length < 2 || new Set(columns).size !== columns.length) throw new Error('Missing or duplicate trace channels');
  const samples = rows.slice(columnsIndex + 1);
  if (!samples.length || samples.length > 1_000_000) throw new Error('Trace sample count outside supported bounds');
  if (d.sampleCount != null && d.sampleCount !== samples.length) throw new Error('CSV sample count disagrees with metadata');
  agree('SAMPLES', samples.length);
  d.sampleCount ??= samples.length;
  const interval = d.sampleIntervalMs ?? Number(field('SAMPLEINTERVAL_MS'));
  if (!Number.isSafeInteger(interval) || interval <= 0) throw new Error('A positive sample interval is required');
  d.sampleIntervalMs ??= interval;
  for (const row of samples) {
    if (row.length === columns.length + 1 && row.at(-1) === '') row.pop();
    if (row.length !== columns.length) throw new Error('Wrong CSV sample column count');
  }
  const offsets = samples.map((row) => secondsToMilliseconds(row[0].trim()));
  for (let i = 0; i < offsets.length; i++) {
    if (compareDecimals(offsets[i], sampleOffset(offsets[0], String(interval), i)) !== 0) throw new Error('CSV timing disagrees with sample interval');
  }
  const phases = [
    ['STARTOFCYCLE_SEC', 'startOfCycleSample'], ['DISPENSEEND_SEC', 'dispenseEndSample'],
    ['FILTRATIONEND_SEC', 'filtrationEndSample'], ['FILLEND_SEC', 'fillEndSample'], ['ENDOFCYCLE_SEC', 'endOfCycleSample'],
  ] as const;
  for (const [headerKey, jsonKey] of phases) {
    const index = d[jsonKey];
    agree(headerKey, index, 1);
    const headerIndex = field(headerKey, 1);
    const resolvedIndex = index ?? (headerIndex === undefined ? undefined : Number(headerIndex));
    if (resolvedIndex == null) continue;
    if (!Number.isInteger(resolvedIndex) || resolvedIndex < 0 || resolvedIndex >= samples.length) throw new Error(`Invalid ${headerKey} index`);
    const seconds = field(headerKey);
    if (seconds !== undefined && compareDecimals(secondsToMilliseconds(seconds), offsets[resolvedIndex]) !== 0) throw new Error(`CSV phase time disagrees: ${headerKey}`);
    if (jsonKey === 'startOfCycleSample' && compareDecimals(offsets[resolvedIndex], '0') !== 0) throw new Error('Trigger sample must occur at zero');
  }
  const allChannels = Object.values(exportChannels);
  const traces: NativeTraceSeries[] = columns.slice(1).map((name, index) => {
    const channel = exportChannels[name as keyof typeof exportChannels];
    if (!channel) throw new Error(`Unmapped bridge trace channel: ${name}`);
    const values = samples.map((row) => {
      const value = row[index + 1].trim();
      if (!value) return null;
      decimalParts(value);
      return value;
    });
    const channelIndex = allChannels.findIndex((c) => c.channelKey === channel.channelKey);
    if (d.blankTraces?.includes(channelIndex) && values.some((v) => v !== null)) throw new Error('blank_traces contradicts CSV values');
    const trace: NativeTraceSeries = { ...channel, values, startOffsetMs: offsets[0], sampleIntervalMs: String(interval) };
    validateNativeTrace({ ...trace, dispenseId: 1 });
    return trace;
  });
  return traces;
}
