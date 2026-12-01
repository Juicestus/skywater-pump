import type { Dispense } from './schema.js';
import type { TraceDocument } from '../storage/trace-objects.js';
import type { CaptureObjectStore } from '../storage/object-store.js';
import { parseBridgeCsv } from '../import/bridge-csv.js';

export class CsvUnavailable extends Error {}
type CsvStore = Pick<CaptureObjectStore, 'readRaw'>;

// Imports use a fresh read when comparing a candidate against an existing capture.
export async function loadCsvDocument(store: CsvStore, dispense: Dispense, serialNumber: string): Promise<TraceDocument> {
  if (!dispense.traceObjectUri) throw new CsvUnavailable('CSV source unavailable');
  try {
    const bytes = await store.readRaw(dispense.traceObjectUri);
    return { version: 1, channels: parseBridgeCsv(bytes, {
      pump: { serialNumber }, dispense: { ...dispense },
    }) };
  } catch { throw new CsvUnavailable('Trace CSV is unavailable or does not match dispense metadata'); }
}

// Cache per store (and environment). Metadata changes invalidate immediately; overwritten
// objects refresh within a minute. Rejected reads are never cached.
const caches = new WeakMap<CsvStore, Map<string, { expires: number; document: TraceDocument; size: number }>>();
const pending = new WeakMap<CsvStore, Map<string, Promise<TraceDocument>>>();
export async function readCsvDocument(store: CsvStore, dispense: Dispense, serialNumber: string): Promise<TraceDocument> {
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
    const document = await loadCsvDocument(store, dispense, serialNumber);
    const size = JSON.stringify(document).length * 2;
    for (const [k, entry] of cache!) if (entry.expires <= Date.now()) cache!.delete(k);
    while (cache!.size && (cache!.size >= 16 || [...cache!.values()].reduce((n, e) => n + e.size, 0) + size > 64 * 1024 * 1024)) {
      cache!.delete(cache!.keys().next().value!);
    }
    if (size <= 64 * 1024 * 1024) cache!.set(key, { document, size, expires: Date.now() + 60_000 });
    return document;
  })();
  flights.set(key, request);
  try { return await request; } finally { flights.delete(key); }
}
