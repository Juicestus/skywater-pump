import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { dispenses, pumps, type Dispense } from './schema.js';
import type { TraceObjectStore, TraceDocument } from '../storage/trace-objects.js';
import type { CaptureObjectStore } from '../storage/object-store.js';
import { parseBridgeCsv } from '../import/bridge-csv.js';
import { sampleOffset } from './trace-format.js';

export class CsvUnavailable extends Error {}
// Cache per store (and environment). Metadata changes invalidate immediately; overwritten
// objects refresh within a minute. Rejected reads are never cached.
const caches = new WeakMap<TraceObjectStore, Map<string, { expires: number; document: TraceDocument; size: number }>>();
const pending = new WeakMap<TraceObjectStore, Map<string, Promise<TraceDocument>>>();
export async function readCsvDocument(store: TraceObjectStore, dispense: Dispense, serialNumber: string): Promise<TraceDocument> {
  const raw = store as Partial<CaptureObjectStore>;
  if (!raw.readRaw || !dispense.traceObjectUri) throw new CsvUnavailable('CSV source unavailable');
  let cache = caches.get(store);
  if (!cache) { cache = new Map(); caches.set(store, cache); }
  let flights = pending.get(store);
  if (!flights) { flights = new Map(); pending.set(store, flights); }
  const key = JSON.stringify([serialNumber, dispense]);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.document;
  cache.delete(key);
  const running = flights.get(key);
  if (running) return running;
  const request = (async () => {
    try {
      const bytes = await raw.readRaw!(dispense.traceObjectUri!);
      const document: TraceDocument = { version: 1, channels: parseBridgeCsv(bytes, {
        pump: { serialNumber }, dispense: { ...dispense },
      }) };
      const size = JSON.stringify(document).length * 2;
      for (const [k, entry] of cache!) if (entry.expires <= Date.now()) cache!.delete(k);
      while (cache!.size && (cache!.size >= 16 || [...cache!.values()].reduce((n, e) => n + e.size, 0) + size > 64 * 1024 * 1024)) {
        cache!.delete(cache!.keys().next().value!);
      }
      if (size <= 64 * 1024 * 1024) cache!.set(key, { document, size, expires: Date.now() + 60_000 });
      return document;
    } catch { throw new CsvUnavailable('Trace CSV is unavailable or does not match dispense metadata'); }
  })();
  flights.set(key, request);
  try { return await request; } finally { flights.delete(key); }
}
export async function csvCapture(db: Database, store: TraceObjectStore, id: number) {
  const [row] = await db.select({ dispense: dispenses, serial: pumps.serialNumber }).from(dispenses)
    .innerJoin(pumps, eq(pumps.id, dispenses.pumpId)).where(eq(dispenses.id, id));
  if (!row?.dispense.traceObjectUri) return undefined;
  const document = await readCsvDocument(store, row.dispense, row.serial);
  const channels = [...document.channels].sort((a, b) => a.channelKey.localeCompare(b.channelKey));
  const traces = channels.map((c) => ({ dispenseId: id, channelKey: c.channelKey,
    unit: c.unit, valueKind: c.valueKind, sampleCount: c.values.length,
    startOffsetMs: c.startOffsetMs!, sampleIntervalMs: c.sampleIntervalMs!, recordedAt: row.dispense.recordedAt }));
  return { document, traces, channels };
}
export function csvSamplePage(capture: NonNullable<Awaited<ReturnType<typeof csvCapture>>>, channelKey: string, startIndex: number, limit: number) {
  const trace = capture.traces.find(t => t.channelKey === channelKey);
  if (!trace) return undefined;
  const channel = capture.channels.find(c => c.channelKey === trace.channelKey)!;
  const end = Math.min(startIndex + limit, trace.sampleCount);
  const values = channel.values.slice(startIndex, end);
  return { trace, startIndex, values,
    offsetsMs: values.map((_, i) => sampleOffset(channel.startOffsetMs!, channel.sampleIntervalMs!, startIndex + i)),
    nextStartIndex: end < trace.sampleCount ? end : null };
}
