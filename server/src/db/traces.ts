import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { dispenseTraceChunks, dispenseTraces } from './schema.js';
import { TRACE_CHUNK_SIZE, validateNativeTrace, type NativeTraceInput } from './trace-format.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

// Persists decoded domain data inside the caller's transaction. No source/polling assumptions.
export async function insertNativeTrace(tx: Transaction, input: NativeTraceInput) {
  validateNativeTrace(input);
  const [trace] = await tx.insert(dispenseTraces).values({
    dispenseId: input.dispenseId, channelKey: input.channelKey, unit: input.unit,
    valueKind: input.valueKind, sampleCount: input.values.length,
    startOffsetMs: input.offsetsMs?.[0] ?? input.startOffsetMs!,
    sampleIntervalMs: input.offsetsMs === undefined ? input.sampleIntervalMs : null,
  }).returning();
  // Bounded writes even for long series; metadata and samples commit atomically.
  for (let batch = 0; batch < input.values.length; batch += TRACE_CHUNK_SIZE * 64) {
    const rows = [];
    for (let startIndex = batch; startIndex < Math.min(input.values.length, batch + TRACE_CHUNK_SIZE * 64); startIndex += TRACE_CHUNK_SIZE) {
      rows.push({ traceId: trace.id, startIndex,
        sampleValues: input.values.slice(startIndex, startIndex + TRACE_CHUNK_SIZE),
        offsetsMs: input.offsetsMs?.slice(startIndex, startIndex + TRACE_CHUNK_SIZE) ?? null });
    }
    await tx.insert(dispenseTraceChunks).values(rows);
  }
  return trace;
}

export function saveNativeTrace(db: Database, input: NativeTraceInput) {
  return db.transaction((tx) => insertNativeTrace(tx, input));
}

export async function readTracePage(db: Database, trace: typeof dispenseTraces.$inferSelect, startIndex: number, limit: number) {
  const end = Math.min(startIndex + limit, trace.sampleCount);
  if (startIndex >= trace.sampleCount) return { trace, startIndex, offsetsMs: [], values: [], nextStartIndex: null };
  const firstChunk = Math.floor(startIndex / TRACE_CHUNK_SIZE) * TRACE_CHUNK_SIZE;
  const lastChunk = Math.floor((end - 1) / TRACE_CHUNK_SIZE) * TRACE_CHUNK_SIZE;
  const chunks = await db.select({
    startIndex: dispenseTraceChunks.startIndex,
    // pg's default numeric[] parser uses floating point; text[] keeps every decimal exact.
    values: sql<Array<string | null>>`${dispenseTraceChunks.sampleValues}::text[]`,
    offsetsMs: sql<string[] | null>`${dispenseTraceChunks.offsetsMs}::text[]`,
  }).from(dispenseTraceChunks).where(and(eq(dispenseTraceChunks.traceId, trace.id),
    gte(dispenseTraceChunks.startIndex, firstChunk), lte(dispenseTraceChunks.startIndex, lastChunk)))
    .orderBy(asc(dispenseTraceChunks.startIndex));
  const values: Array<string | null> = [];
  let offsetsMs: string[] = [];
  for (const [index, chunk] of chunks.entries()) {
    if (chunk.startIndex !== firstChunk + index * TRACE_CHUNK_SIZE) throw new Error('Incomplete trace data');
    const from = Math.max(0, startIndex - chunk.startIndex);
    const to = Math.min(chunk.values.length, end - chunk.startIndex);
    values.push(...chunk.values.slice(from, to));
    if (trace.sampleIntervalMs === null) {
      if (!chunk.offsetsMs) throw new Error('Missing trace timing');
      offsetsMs.push(...chunk.offsetsMs.slice(from, to));
    }
  }
  if (values.length !== end - startIndex) throw new Error('Incomplete trace data');
  if (trace.sampleIntervalMs !== null) {
    const { rows: [clock] } = await db.execute<{ offsets: string[] }>(sql`
      select array_agg((${trace.startOffsetMs}::numeric + ${trace.sampleIntervalMs}::numeric * i)::text order by i) as offsets
      from generate_series(${startIndex}::int, ${end - 1}::int) as i`);
    offsetsMs = clock.offsets;
  }
  if (offsetsMs.length !== values.length) throw new Error('Incomplete trace timing');
  return { trace, startIndex, offsetsMs, values, nextStartIndex: end < trace.sampleCount ? end : null };
}
