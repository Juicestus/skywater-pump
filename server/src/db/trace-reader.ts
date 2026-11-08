import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { dispenseTraceObjects, dispenses, pumps, type Dispense } from './schema.js';
import { readCsvDocument } from './csv-traces.js';
import { sampleOffset } from './trace-format.js';
import type { CaptureObjectStore } from '../storage/object-store.js';

// CSV is authoritative whenever its URI is present. JSON-only captures remain
// readable for older data and the native/demo writer; CSV errors never select stale JSON.
export async function readDispenseDocument(db: Pick<Database, 'select'>, store: CaptureObjectStore, dispense: Dispense, serialNumber: string) {
  if (dispense.traceObjectUri) return readCsvDocument(store, dispense, serialNumber);
  const [object] = await db.select().from(dispenseTraceObjects)
    .where(eq(dispenseTraceObjects.dispenseId, dispense.id));
  return object ? store.get(object) : undefined;
}

export async function readDispenseCapture(db: Database, store: CaptureObjectStore, id: number) {
  const [row] = await db.select({ dispense: dispenses, pump: pumps }).from(dispenses)
    .innerJoin(pumps, eq(pumps.id, dispenses.pumpId)).where(eq(dispenses.id, id));
  if (!row) return undefined;
  const document = await readDispenseDocument(db, store, row.dispense, row.pump.serialNumber);
  const channels = [...(document?.channels ?? [])].sort((a, b) => a.channelKey.localeCompare(b.channelKey));
  const traces = channels.map((channel) => ({
    dispenseId: id, channelKey: channel.channelKey, unit: channel.unit, valueKind: channel.valueKind,
    sampleCount: channel.values.length, startOffsetMs: channel.offsetsMs?.[0] ?? channel.startOffsetMs!,
    sampleIntervalMs: channel.offsetsMs === undefined ? channel.sampleIntervalMs : null,
    recordedAt: row.dispense.recordedAt,
  }));
  return { ...row, document, traces };
}

export function samplePage(capture: NonNullable<Awaited<ReturnType<typeof readDispenseCapture>>>, channelKey: string, startIndex: number, limit: number) {
  const trace = capture.traces.find((trace) => trace.channelKey === channelKey);
  const channel = capture.document?.channels.find((channel) => channel.channelKey === channelKey);
  if (!trace || !channel) return undefined;
  const end = Math.min(startIndex + limit, trace.sampleCount);
  const values = channel.values.slice(startIndex, end);
  const offsetsMs = channel.offsetsMs?.slice(startIndex, end)
    ?? values.map((_, i) => sampleOffset(channel.startOffsetMs!, channel.sampleIntervalMs!, startIndex + i));
  return { trace, startIndex, values, offsetsMs, nextStartIndex: end < trace.sampleCount ? end : null };
}
