import { createTraceObjectStore } from '../storage/object-store.js';
import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { dispenseTraceObjects, dispenseTraces, dispenses } from './schema.js';
import type { NativeTraceSeries } from './trace-format.js';
import { type TraceObjectStore } from '../storage/trace-objects.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export class TraceObjectExists extends Error {}

// Compatibility writer for native/demo samples. Bridge captures use their CSV directly.
export async function insertNativeTraces(tx: Transaction, dispenseId: number, channels: NativeTraceSeries[], store: TraceObjectStore) {
  if (!Number.isSafeInteger(dispenseId) || dispenseId <= 0) throw new Error('Invalid dispense ID');
  const [parent] = await tx.select({ id: dispenses.id, traceObjectUri: dispenses.traceObjectUri }).from(dispenses)
    .where(eq(dispenses.id, dispenseId)).for('update');
  if (!parent) throw new Error('Dispense not found');
  if (parent.traceObjectUri) throw new TraceObjectExists('CSV trace samples already exist for this dispense');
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
