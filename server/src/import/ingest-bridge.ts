import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { pumps, dispenses, dispenseTraceObjects, dispenseTraces } from '../db/schema.js';
import { digest } from '../storage/trace-objects.js';
import { createTraceObjectStore, type CaptureObjectStore } from '../storage/object-store.js';
import { parseBridgeMetadata } from './bridge-metadata.js';
import { parseBridgeCsv } from './bridge-csv.js';
import { readArchivedBundle, readJson, type BridgeBundle } from './bridge-bundle.js';
import { safeObjectPath } from '../config.js';

export class CaptureConflict extends Error {}
export function bundleHash(bundle: BridgeBundle) {
  // Hash framed component digests so concatenation cannot introduce an ambiguous identity.
  return digest(Buffer.from([bundle.pumpJson, bundle.dispenseJson, bundle.traceCsv].map(digest).join('\n')));
}
export async function ingestBridge(db: Database, bundle: BridgeBundle, store: CaptureObjectStore = createTraceObjectStore()) {
  const metadata = parseBridgeMetadata(readJson(bundle.pumpJson), readJson(bundle.dispenseJson));
  const originalUri = metadata.dispense.traceObjectUri;
  if (typeof originalUri !== 'string' || !originalUri) throw new Error('trace_object_uri is required');
  if (originalUri.startsWith('gs://')) {
    const uri = new URL(originalUri);
    safeObjectPath(uri.pathname.slice(1));
    if (uri.search || uri.username || uri.password) throw new Error('Invalid bridge source URI');
  } else safeObjectPath(originalUri);
  const traces = parseBridgeCsv(bundle.traceCsv, metadata);
  const rawBundleSha256 = bundleHash(bundle);
  const capture = digest(Buffer.from(`${metadata.pump.serialNumber}\n${metadata.dispense.cycleNumber}\n${metadata.dispense.triggeredAt.toISOString()}`));
  const prefix = `raw/${metadata.pump.serialNumber}/${capture}/${rawBundleSha256}`;
  // Archive before conflict detection: alternate captures remain available for diagnosis.
  await store.putRaw(`${prefix}/pump.json`, bundle.pumpJson);
  await store.putRaw(`${prefix}/dispense.json`, bundle.dispenseJson);
  const raw = await store.putRaw(`${prefix}/trace.csv`, bundle.traceCsv);
  const reference = await store.put({ version: 1, channels: traces });
  const result = await db.transaction(async (tx) => {
    const [insertedPump] = await tx.insert(pumps).values(metadata.pump)
      .onConflictDoNothing({ target: pumps.serialNumber }).returning({ id: pumps.id });
    const [pump] = await tx.select().from(pumps).where(eq(pumps.serialNumber, metadata.pump.serialNumber)).for('update');
    if (!pump) throw new Error('Pump identity could not be resolved');
    const reported = metadata.reported;
    for (const id of [reported.pumpId, reported.dispensePumpId]) {
      if (id !== null && (insertedPump || id !== pump.id)) throw new Error('Reported pump_id does not identify an existing matching pump');
    }
    if (reported.createdAt && (insertedPump || reported.createdAt.getTime() !== pump.createdAt.getTime())) throw new Error('Reported created_at disagrees with pump');
    const identity = and(eq(dispenses.pumpId, pump.id), eq(dispenses.cycleNumber, metadata.dispense.cycleNumber), eq(dispenses.triggeredAt, metadata.dispense.triggeredAt));
    let [dispense] = await tx.select().from(dispenses).where(identity).for('update');
    if (reported.dispenseId !== null && (!dispense || dispense.id !== reported.dispenseId)) throw new Error('Reported dispense_id does not match capture identity');
    if (dispense) {
      const [existing] = await tx.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, dispense.id));
      if (existing) {
        if (existing.sha256 !== reference.sha256 || (dispense.rawBundleSha256 && dispense.rawBundleSha256 !== rawBundleSha256)) {
          throw new CaptureConflict(`Capture conflicts with dispense ${dispense.id}; archived candidate ${rawBundleSha256}; existing samples and references retained`);
        }
        await store.get(existing);
        return { pumpId: pump.id, dispenseId: dispense.id, status: 'duplicate', sampleCount: metadata.dispense.sampleCount!, traceCount: traces.length };
      }
    }
    if (metadata.pump.readAt && (!pump.readAt || metadata.pump.readAt > pump.readAt)) {
      await tx.update(pumps).set(metadata.pump).where(eq(pumps.id, pump.id));
    }
    const values = { ...metadata.dispense, pumpId: pump.id, traceObjectUri: raw.uri, rawBundleSha256, ingestedAt: new Date() };
    if (dispense) {
      [dispense] = await tx.update(dispenses).set(values).where(eq(dispenses.id, dispense.id)).returning();
      // A pending direct upload may contain channel metadata but has no published object.
      await tx.delete(dispenseTraces).where(eq(dispenseTraces.dispenseId, dispense.id));
    } else [dispense] = await tx.insert(dispenses).values(values).returning();
    await tx.insert(dispenseTraceObjects).values({ dispenseId: dispense.id, ...reference });
    await tx.insert(dispenseTraces).values(traces.map((c) => ({
      dispenseId: dispense.id, channelKey: c.channelKey, unit: c.unit, valueKind: c.valueKind, sampleCount: c.values.length,
      startOffsetMs: c.startOffsetMs!, sampleIntervalMs: c.sampleIntervalMs!,
    })));
    return { pumpId: pump.id, dispenseId: dispense.id, status: 'imported', sampleCount: metadata.dispense.sampleCount!, traceCount: traces.length };
  });
  return { ...result, rawBundleSha256 };
}

export async function reconcileBridge(db: Database, store: CaptureObjectStore, dispenseId?: number) {
  const pending = await db.select({ id: dispenses.id, uri: dispenses.traceObjectUri, hash: dispenses.rawBundleSha256 })
    .from(dispenses).leftJoin(dispenseTraceObjects, eq(dispenses.id, dispenseTraceObjects.dispenseId))
    .where(and(isNotNull(dispenses.traceObjectUri), isNull(dispenseTraceObjects.dispenseId),
      dispenseId === undefined ? undefined : eq(dispenses.id, dispenseId))).orderBy(dispenses.id).limit(100);
  const results = [];
  for (const row of pending) {
    try {
      const bundle = await readArchivedBundle(store, row.uri!);
      if (row.hash && bundleHash(bundle) !== row.hash) throw new Error('Archived bundle hash mismatch');
      const source = parseBridgeMetadata(readJson(bundle.pumpJson), readJson(bundle.dispenseJson));
      const [target] = await db.select({ pumpId: dispenses.pumpId, serial: pumps.serialNumber, cycle: dispenses.cycleNumber, time: dispenses.triggeredAt })
        .from(dispenses).innerJoin(pumps, eq(pumps.id, dispenses.pumpId)).where(eq(dispenses.id, row.id));
      if (!target || target.serial !== source.pump.serialNumber || target.cycle !== source.dispense.cycleNumber
        || target.time.getTime() !== source.dispense.triggeredAt.getTime()) throw new Error('Archive identity disagrees with pending row');
      results.push(await ingestBridge(db, bundle, store));
    } catch (error) {
      // Do not persist arbitrary exception/connection strings in public metadata.
      results.push({ dispenseId: row.id, status: 'failed', reason: error instanceof CaptureConflict ? 'capture conflict' : 'bundle validation, storage, or database operation failed' });
    }
  }
  return results;
}
