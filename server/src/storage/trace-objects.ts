import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { traceObjectDirectory } from '../config.js';
import { validateNativeTrace, type NativeTraceSeries } from '../db/trace-format.js';

export type TraceDocument = { version: 1; channels: NativeTraceSeries[] };
export type TraceObjectReference = { objectKey: string; sha256: string; byteLength: number; formatVersion: number };

// Both storage adapters preserve these database references and canonical bytes.
export interface TraceObjectStore {
  put(document: TraceDocument): Promise<TraceObjectReference>;
  get(reference: TraceObjectReference): Promise<TraceDocument>;
}

export function validateTraceDocument(value: unknown): asserts value is TraceDocument {
  const document = value as TraceDocument;
  if (!document || document.version !== 1 || !Array.isArray(document.channels) || !document.channels.length) {
    throw new Error('Unsupported or empty trace object');
  }
  const keys = new Set<string>();
  for (const channel of document.channels) {
    validateNativeTrace({ ...channel, dispenseId: 1 });
    if (keys.has(channel.channelKey)) throw new Error('Duplicate trace channel');
    keys.add(channel.channelKey);
  }
}

export function encodeTrace(document: TraceDocument) {
  validateTraceDocument(document);
  // Only domain fields are serialized; caller IDs/source headers cannot leak into objects.
  const channels = [...document.channels].sort((a, b) => a.channelKey.localeCompare(b.channelKey)).map((c) => ({
    channelKey: c.channelKey, unit: c.unit, valueKind: c.valueKind, values: c.values,
    ...(c.offsetsMs === undefined
      ? { startOffsetMs: c.startOffsetMs, sampleIntervalMs: c.sampleIntervalMs }
      : { offsetsMs: c.offsetsMs }),
  }));
  return Buffer.from(JSON.stringify({ version: 1, channels }));
}

export function digest(bytes: Uint8Array) { return createHash('sha256').update(bytes).digest('hex'); }

export function validateReference(reference: TraceObjectReference) {
    if (reference.formatVersion !== 1 || !/^[a-f0-9]{64}$/.test(reference.sha256)
      || reference.objectKey !== `traces/${reference.sha256}.json`
      || !Number.isSafeInteger(reference.byteLength) || reference.byteLength <= 0) {
      throw new Error('Invalid trace object reference');
    }
}

export class LocalTraceObjectStore implements TraceObjectStore {
  readonly directory: string;
  constructor(directory = traceObjectDirectory()) { this.directory = resolve(directory); }

  private path(reference: TraceObjectReference) {
    validateReference(reference);
    return join(this.directory, reference.objectKey);
  }

  async put(document: TraceDocument): Promise<TraceObjectReference> {
    const bytes = encodeTrace(document);
    const sha256 = digest(bytes);
    const reference = { objectKey: `traces/${sha256}.json`, sha256, byteLength: bytes.length, formatVersion: 1 };
    const destination = this.path(reference);
    await mkdir(dirname(destination), { recursive: true });
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      // Publish atomically without overwriting an existing immutable object.
      try { await link(temporary, destination); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      if (process.platform !== 'win32') {
        const directory = await open(dirname(destination), 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      }
      const saved = await readFile(destination);
      if (saved.length !== bytes.length || digest(saved) !== sha256) throw new Error('Trace object integrity check failed');
      return reference;
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  }

  async get(reference: TraceObjectReference): Promise<TraceDocument> {
    const bytes = await readFile(this.path(reference));
    if (bytes.length !== reference.byteLength || digest(bytes) !== reference.sha256) throw new Error('Trace object integrity check failed');
    const document: unknown = JSON.parse(bytes.toString('utf8'));
    validateTraceDocument(document);
    return document;
  }
}
