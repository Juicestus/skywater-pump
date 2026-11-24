import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { LocalTraceObjectStore } from '../src/storage/trace-objects.js';
import { environmentSettings } from '../src/config.js';
import { createTraceObjectStore, LocalCaptureObjectStore } from '../src/storage/object-store.js';

export async function testTraceStore(t: TestContext) {
  const config = environmentSettings();
  if (config.traceStore === 'gcs' || config.traceStore === 'azure') return createTraceObjectStore(config);
  const directory = await mkdtemp(join(tmpdir(), 'skywater-traces-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new LocalCaptureObjectStore(directory);
}

export async function testLocalTraceStore(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'skywater-local-traces-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new LocalTraceObjectStore(directory);
}
