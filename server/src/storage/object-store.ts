import { Storage } from '@google-cloud/storage';
import { readFile, mkdir, open, link, unlink, realpath } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AzureObjectBackend, azureContainerClient } from './azure-backend.js';
import { environmentSettings, safeObjectPath, type Environment } from '../config.js';
import { digest, encodeTrace, validateReference, validateTraceDocument, type TraceDocument, type TraceObjectReference, type TraceObjectStore } from './trace-objects.js';

export const MAX_OBJECT_BYTES = 64 * 1024 * 1024;
export interface ObjectBackend {
  create(key: string, bytes: Buffer): Promise<void>;
  read(key: string, maximum: number): Promise<Buffer>;
}
export type RawReference = { uri: string; sha256: string; byteLength: number };
export interface CaptureObjectStore extends TraceObjectStore {
  putRaw(key: string, bytes: Buffer): Promise<RawReference>;
  readRaw(uri: string, maximum?: number): Promise<Buffer>;
}

// Dependency injection keeps conditional-write and failure tests independent of Google credentials.
export class ImmutableObjectStore implements CaptureObjectStore {
  constructor(readonly backend: ObjectBackend, readonly uriBase: string) {}
  private async publish(key: string, bytes: Buffer) {
    safeObjectPath(key);
    if (!bytes.length || bytes.length > MAX_OBJECT_BYTES) throw new Error('Object size outside supported bounds');
    await this.backend.create(key, bytes);
    const saved = await this.backend.read(key, bytes.length);
    if (saved.length !== bytes.length || digest(saved) !== digest(bytes)) throw new Error('Object integrity check failed');
  }
  async put(document: TraceDocument): Promise<TraceObjectReference> {
    const bytes = encodeTrace(document);
    const sha256 = digest(bytes);
    const reference = { objectKey: `traces/${sha256}.json`, sha256, byteLength: bytes.length, formatVersion: 1 };
    await this.publish(reference.objectKey, bytes);
    return reference;
  }
  async get(reference: TraceObjectReference): Promise<TraceDocument> {
    validateReference(reference);
    if (reference.byteLength > MAX_OBJECT_BYTES) throw new Error('Trace object exceeds size bound');
    const bytes = await this.backend.read(reference.objectKey, reference.byteLength);
    if (bytes.length !== reference.byteLength || digest(bytes) !== reference.sha256) throw new Error('Trace object integrity check failed');
    const document: unknown = JSON.parse(bytes.toString('utf8'));
    validateTraceDocument(document);
    return document;
  }
  async putRaw(key: string, bytes: Buffer): Promise<RawReference> {
    if (!key.startsWith('raw/')) throw new Error('Raw captures must use raw/ keys');
    await this.publish(key, bytes);
    return { uri: `${this.uriBase}${key}#sha256=${digest(bytes)}`, sha256: digest(bytes), byteLength: bytes.length };
  }
  async readRaw(uri: string, maximum = MAX_OBJECT_BYTES): Promise<Buffer> {
    if (!Number.isSafeInteger(maximum) || maximum <= 0 || maximum > MAX_OBJECT_BYTES) throw new Error('Invalid read bound');
    if (!uri.startsWith(this.uriBase)) throw new Error('Source must be within the configured object environment');
    const [key, hash, extra] = uri.slice(this.uriBase.length).split('#');
    safeObjectPath(key);
    if (extra !== undefined || (hash !== undefined && !/^sha256=[a-f0-9]{64}$/.test(hash))) throw new Error('Invalid raw object identity');
    const bytes = await this.backend.read(key, maximum);
    if (hash && digest(bytes) !== hash.slice(7)) throw new Error('Raw object integrity check failed');
    return bytes;
  }
}

export class GcsObjectBackend implements ObjectBackend {
  readonly bucket;
  constructor(storage: Storage, bucket: string, readonly prefix: string) {
    safeObjectPath(prefix.slice(0, -1));
    if (!prefix.endsWith('/')) throw new Error('GCS prefix must end with /');
    this.bucket = storage.bucket(bucket);
  }
  private file(key: string) { return this.bucket.file(`${this.prefix}${safeObjectPath(key)}`); }
  async create(key: string, bytes: Buffer) {
    try {
      await this.file(key).save(bytes, { resumable: false, validation: 'crc32c',
        preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: 'application/octet-stream', cacheControl: 'private, no-store' } });
    } catch (error) {
      // A racing creator is safe only after the caller verifies the existing bytes.
      if (Number((error as { code?: number }).code) !== 412) throw error;
    }
  }
  async read(key: string, maximum: number) {
    const stream = this.file(key).createReadStream();
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of stream) {
      const bytes = Buffer.from(part);
      size += bytes.length;
      if (size > maximum) { stream.destroy(); throw new Error('Object exceeds bounded read size'); }
      parts.push(bytes);
    }
    return Buffer.concat(parts);
  }
}
export class GcsTraceObjectStore extends ImmutableObjectStore {
  constructor(config: Environment, storage = new Storage({ projectId: config.project, keyFilename: config.keyFilename })) {
    super(new GcsObjectBackend(storage, config.bucket, config.prefix), `gs://${config.bucket}/${config.prefix}`);
  }
}

export class AzureTraceObjectStore extends ImmutableObjectStore {
  constructor(config: Environment, container = azureContainerClient(config)) {
    super(new AzureObjectBackend(container, config.azurePrefix), `${container.url}/${config.azurePrefix}`);
  }
}

class LocalObjectBackend implements ObjectBackend {
  constructor(readonly directory: string) {}
  private path(key: string) { return join(this.directory, safeObjectPath(key)); }
  async create(key: string, bytes: Buffer) {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    // Existing symlink components must never move a capture outside its selected store.
    const root = await realpath(this.directory);
    if (!(await realpath(dirname(path))).startsWith(`${root}${sep}`)) throw new Error('Object path escapes store');
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      try { await link(temporary, path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      // Windows cannot open directories for fsync. The file itself is synced above.
      if (process.platform !== 'win32') {
        const dir = await open(dirname(path), 'r');
        try { await dir.sync(); } finally { await dir.close(); }
      }
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  }
  async read(key: string, maximum: number) {
    const path = await realpath(this.path(key));
    if (!path.startsWith(`${await realpath(this.directory)}${sep}`)) throw new Error('Object path escapes store');
    const file = await open(path, 'r');
    try {
      if ((await file.stat()).size > maximum) throw new Error('Object exceeds bounded read size');
      const bytes = await readFile(file);
      if (bytes.length > maximum) throw new Error('Object exceeds bounded read size');
      return bytes;
    } finally { await file.close(); }
  }
}
export class LocalCaptureObjectStore extends ImmutableObjectStore {
  constructor(directory: string) { super(new LocalObjectBackend(resolve(directory)), 'local:///'); }
}
export function createTraceObjectStore(config = environmentSettings()): CaptureObjectStore {
  if (config.traceStore === 'azure') return new AzureTraceObjectStore(config);
  return config.traceStore === 'gcs' ? new GcsTraceObjectStore(config) : new LocalCaptureObjectStore(config.localDirectory);
}
