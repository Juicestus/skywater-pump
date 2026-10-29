import { createTraceObjectStore } from '../storage/object-store.js';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { dispenseTraceObjects, dispenseTraces } from './schema.js';
import type { NativeTraceSeries } from './trace-format.js';
import { type TraceObjectStore } from '../storage/trace-objects.js';

// SQL adds the reference table first. External data migration is resumable: failures
// retain all old samples and references roll back; published immutable objects are safe to reuse.
export async function externalizeLegacyTraces(db: Database, store: TraceObjectStore) {
  const { rows: [table] } = await db.execute<{ present: boolean }>(sql`select to_regclass('public.dispense_trace_chunk') is not null as present`);
  if (!table.present) return;
  await db.transaction(async (tx) => {
    // Upgrade while the app is stopped. Locks also prevent concurrent old writers/deletes.
    await tx.execute(sql`lock table dispense, dispense_trace, dispense_trace_object, dispense_trace_chunk in share row exclusive mode`);
    let previous = 0;
    while (true) {
      const { rows: [next] } = await tx.execute<{ id: string }>(sql`
        select dispense_id::text as id from dispense_trace where dispense_id > ${previous}
        order by dispense_id limit 1`);
      if (!next) break;
      const dispenseId = Number(next.id);
      if (!Number.isSafeInteger(dispenseId)) throw new Error('Dispense ID exceeds supported range');
      const metadata = await tx.select().from(dispenseTraces).where(eq(dispenseTraces.dispenseId, dispenseId));
      const channels: NativeTraceSeries[] = [];
      for (const trace of metadata) {
        const { rows: chunks } = await tx.execute<{ start: number; values: Array<string | null>; offsets: string[] | null }>(sql`
          select start_index as start, sample_values::text[] as values, offsets_ms::text[] as offsets
          from dispense_trace_chunk where trace_id = ${trace.id} order by start_index`);
        const values: Array<string | null> = [];
        const offsetsMs: string[] = [];
        for (const chunk of chunks) {
          if (chunk.start !== values.length) throw new Error('Incomplete legacy trace data; original samples retained');
          values.push(...chunk.values);
          if (trace.sampleIntervalMs === null) {
            if (!chunk.offsets) throw new Error('Missing legacy trace timing');
            offsetsMs.push(...chunk.offsets);
          }
        }
        if (values.length !== trace.sampleCount) throw new Error('Incomplete legacy trace data; original samples retained');
        channels.push({ channelKey: trace.channelKey, unit: trace.unit, valueKind: trace.valueKind, values,
          ...(trace.sampleIntervalMs === null ? { offsetsMs }
            : { startOffsetMs: trace.startOffsetMs, sampleIntervalMs: trace.sampleIntervalMs }) });
      }
      const reference = await store.put({ version: 1, channels });
      // Verify through the read interface before removing any source data.
      const saved = await store.get(reference);
      if (saved.channels.length !== channels.length) throw new Error('Trace object verification failed');
      const [existing] = await tx.select().from(dispenseTraceObjects).where(eq(dispenseTraceObjects.dispenseId, dispenseId));
      if (existing && (existing.sha256 !== reference.sha256 || existing.byteLength !== reference.byteLength)) {
        throw new Error('Existing trace object differs from legacy samples; original samples retained');
      }
      if (!existing) await tx.insert(dispenseTraceObjects).values({ dispenseId, ...reference });
      previous = dispenseId;
    }
    await tx.execute(sql`drop table dispense_trace_chunk`);
  });
}

export async function migrateDatabase(db: Database, store: TraceObjectStore = createTraceObjectStore()) {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) });
  await externalizeLegacyTraces(db, store);
}
