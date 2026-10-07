import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { LocalTraceObjectStore } from '../src/storage/trace-objects.js';

export async function testTraceStore(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'skywater-traces-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new LocalTraceObjectStore(directory);
}
