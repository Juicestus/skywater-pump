import { createTraceObjectStore } from '../storage/object-store.js';
import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { dispenseTraceObjects, dispenseTraces, dispenses } from './schema.js';
import { compareDecimals, sampleOffset, type NativeTraceSeries } from './trace-format.js';
import { type TraceObjectStore } from '../storage/trace-objects.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export class TraceObjectExists extends Error {}

// All channels of a dispense share one immutable object, independent of the input adapter.
export async function insertNativeTraces(tx: Transaction, dispenseId: number, channels: NativeTraceSeries[], store: TraceObjectStore) {
  if (!Number.isSafeInteger(dispenseId) || dispenseId <= 0) throw new Error('Invalid dispense ID');
  const [parent] = await tx.select({ id: dispenses.id }).from(dispenses).where(eq(dispenses.id, dispenseId)).for('update');
  if (!parent) throw new Error('Dispense not found');
  const [existing] = await tx.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, dispenseId));
  if (existing) throw new TraceObjectExists('Trace object already exists for this dispense');
  // Publish first: a rollback can leave an unreferenced object, never a dangling committed reference.
  const reference = await store.put({ version: 1, channels });
  await tx.insert(dispenseTraceObjects).values({ dispenseId, ...reference });
  return tx.insert(dispenseTraces).values(channels.map((c) => ({
    dispenseId, channelKey: c.channelKey, unit: c.unit, valueKind: c.valueKind,
    sampleCount: c.values.length, startOffsetMs: c.offsetsMs?.[0] ?? c.startOffsetMs!,
    sampleIntervalMs: c.offsetsMs === undefined ? c.sampleIntervalMs : null,
  }))).returning();
}

export function saveNativeTraces(db: Database, dispenseId: number, channels: NativeTraceSeries[], store: TraceObjectStore = createTraceObjectStore()) {
  return db.transaction((tx) => insertNativeTraces(tx, dispenseId, channels, store));
}

export async function readTracePage(db: Database, trace: typeof dispenseTraces.$inferSelect, startIndex: number, limit: number,
  store: TraceObjectStore = createTraceObjectStore()) {
  const [reference] = await db.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, trace.dispenseId));
  if (!reference) throw new Error('Missing trace object reference');
  const document = await store.get(reference);
  const channel = document.channels.find((c) => c.channelKey === trace.channelKey);
  if (!channel || channel.values.length !== trace.sampleCount || channel.unit !== trace.unit || channel.valueKind !== trace.valueKind
    || compareDecimals(channel.offsetsMs?.[0] ?? channel.startOffsetMs!, trace.startOffsetMs) !== 0
    || (channel.offsetsMs === undefined
      ? trace.sampleIntervalMs === null || compareDecimals(channel.sampleIntervalMs, trace.sampleIntervalMs) !== 0
      : trace.sampleIntervalMs !== null)) throw new Error('Trace object does not match database metadata');
  const end = Math.min(startIndex + limit, trace.sampleCount);
  const values = channel.values.slice(startIndex, end);
  const offsetsMs = channel.offsetsMs?.slice(startIndex, end)
    ?? values.map((_, index) => sampleOffset(channel.startOffsetMs!, channel.sampleIntervalMs!, startIndex + index));
  return { trace, startIndex, offsetsMs, values, nextStartIndex: end < trace.sampleCount ? end : null };
}
