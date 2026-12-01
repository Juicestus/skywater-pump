import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { pumps, dispenses } from '../db/schema.js';
import { loadCsvDocument } from '../db/csv-traces.js';
import { readDispenseDocument } from '../db/trace-reader.js';
import { digest, encodeTrace } from '../storage/trace-objects.js';
import { createTraceObjectStore, type CaptureObjectStore } from '../storage/object-store.js';
import { parseBridgeMetadata } from './bridge-metadata.js';
import { parseBridgeCsv } from './bridge-csv.js';
import { isCloudObjectUri, readArchivedBundle, readJson, type BridgeBundle } from './bridge-bundle.js';
import { safeObjectPath } from '../config.js';

export class CaptureConflict extends Error {}
export function bundleHash(bundle: BridgeBundle) {
  // Hash framed component digests so concatenation cannot introduce an ambiguous identity.
  return digest(Buffer.from([bundle.pumpJson, bundle.dispenseJson, bundle.traceCsv].map(digest).join('\n')));
}
function captureHash(bundle: BridgeBundle) {
  // pump.json is shared by every cycle and refreshed independently of a capture.
  return digest(Buffer.from([bundle.dispenseJson, bundle.traceCsv].map(digest).join('\n')));
}
export async function ingestBridge(db: Database, bundle: BridgeBundle, store: CaptureObjectStore = createTraceObjectStore()) {
  const metadata = parseBridgeMetadata(readJson(bundle.pumpJson), readJson(bundle.dispenseJson));
  const originalUri = metadata.dispense.traceObjectUri;
  if (typeof originalUri !== 'string' || !originalUri) throw new Error('trace_object_uri is required');
  if (isCloudObjectUri(originalUri)) {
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
  return db.transaction(async (tx) => {
    const [insertedPump] = await tx.insert(pumps).values(metadata.pump)
      .onConflictDoNothing({ target: pumps.serialNumber }).returning({ id: pumps.id });
    const [pump] = await tx.select().from(pumps).where(eq(pumps.serialNumber, metadata.pump.serialNumber)).for('update');
    if (!pump) throw new Error('Pump identity could not be resolved');
    const reported = metadata.reported;
    for (const id of [reported.pumpId, reported.dispensePumpId]) {
      if (id !== null && (insertedPump || id !== pump.id)) throw new Error('Reported pump_id does not identify an existing matching pump');
    }
    if (reported.createdAt && (insertedPump || reported.createdAt.getTime() !== pump.createdAt.getTime())) throw new Error('Reported created_at disagrees with pump');
    const identity = and(eq(dispenses.pumpId, pump.id), eq(dispenses.cycleNumber, metadata.dispense.cycleNumber));
    let [dispense] = await tx.select().from(dispenses).where(identity).for('update');
    if (reported.dispenseId !== null && (!dispense || dispense.id !== reported.dispenseId)) throw new Error('Reported dispense_id does not match capture identity');
    if (metadata.pump.readAt && (!pump.readAt || metadata.pump.readAt > pump.readAt)) {
      await tx.update(pumps).set(metadata.pump).where(eq(pumps.id, pump.id));
    }
    if (dispense) {
      const conflict = () => new CaptureConflict(`Capture conflicts with dispense ${dispense.id}; archived candidate ${rawBundleSha256}; existing samples and references retained`);
      if (dispense.triggeredAt.getTime() !== metadata.dispense.triggeredAt.getTime()) throw conflict();
      let duplicate = false;
      if (dispense.rawBundleSha256 && dispense.traceObjectUri) {
        // Keep the original archive and its provenance. Only dispense metadata and
        // CSV bytes define a retry; a newer pump observation can still be applied.
        const archived = await readArchivedBundle(store, dispense.traceObjectUri);
        if (bundleHash(archived) !== dispense.rawBundleSha256) throw new Error('Archived bundle hash mismatch');
        if (captureHash(archived) !== captureHash(bundle)) throw conflict();
        duplicate = true;
      } else {
        // Direct CSV writers and older JSON-only captures have no archived bundle.
        // Compare their actual samples before accepting an import of the same identity.
        const document = dispense.traceObjectUri
          ? await loadCsvDocument(store, dispense, pump.serialNumber)
          : await readDispenseDocument(tx, store, dispense, pump.serialNumber);
        if (document) {
          if (digest(encodeTrace(document)) !== digest(encodeTrace({ version: 1, channels: traces }))) throw conflict();
          duplicate = true;
        }
      }
      if (duplicate) {
        return { pumpId: pump.id, dispenseId: dispense.id, status: 'duplicate', sampleCount: metadata.dispense.sampleCount!,
          traceCount: traces.length, rawBundleSha256: dispense.rawBundleSha256 };
      }
    }
    const values = { ...metadata.dispense, pumpId: pump.id, traceObjectUri: raw.uri, rawBundleSha256, ingestedAt: new Date() };
    if (dispense) {
      [dispense] = await tx.update(dispenses).set(values).where(eq(dispenses.id, dispense.id)).returning();
    } else [dispense] = await tx.insert(dispenses).values(values).returning();
    return { pumpId: pump.id, dispenseId: dispense.id, status: 'imported', sampleCount: metadata.dispense.sampleCount!,
      traceCount: traces.length, rawBundleSha256 };
  });
}
