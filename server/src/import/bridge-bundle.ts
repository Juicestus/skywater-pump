import { open, realpath } from 'node:fs/promises';
import { resolve, sep, posix } from 'node:path';
import { safeObjectPath } from '../config.js';
import { MAX_OBJECT_BYTES, type CaptureObjectStore } from '../storage/object-store.js';

export type BridgeBundle = { pumpJson: Buffer; dispenseJson: Buffer; traceCsv: Buffer };
export function readJson(bytes: Buffer) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('Invalid bridge JSON (UTF-8 object required)'); }
}
function pumpPath(dispensePath: string, source: Record<string, unknown>) {
  // FileDBWriter stores rows separately from waveform objects; older bundles keep
  // pump.json beside the cycle folders. Both resolve within the supplied root.
  if (posix.dirname(dispensePath) === 'tables/dispense') {
    const serial = source.serial_number;
    if (typeof serial !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(serial)) {
      throw new Error('Invalid bridge serial_number');
    }
    return `tables/pump/${serial}.json`;
  }
  return `${posix.dirname(posix.dirname(dispensePath))}/pump.json`;
}
export async function readLocalBundle(root: string, dispensePath: string): Promise<BridgeBundle> {
  const directory = await realpath(root);
  async function read(path: string, maximum = MAX_OBJECT_BYTES) {
    const file = await realpath(resolve(directory, safeObjectPath(path)));
    if (!file.startsWith(`${directory}${sep}`)) throw new Error('Bundle path escapes input directory');
    const handle = await open(file, 'r');
    try {
      if (!(await handle.stat()).isFile() || (await handle.stat()).size > maximum) throw new Error('Bundle file exceeds read bound');
      const bytes = await handle.readFile();
      if (bytes.length > maximum) throw new Error('Bundle file exceeds read bound');
      return bytes;
    } finally { await handle.close(); }
  }
  safeObjectPath(dispensePath);
  const dispenseJson = await read(dispensePath, 1024 * 1024);
  const source = readJson(dispenseJson);
  const pumpJson = await read(pumpPath(dispensePath, source), 1024 * 1024);
  const traceCsv = await read(safeObjectPath(source.trace_object_uri));
  return { pumpJson, dispenseJson, traceCsv };
}
export function isCloudObjectUri(uri: string) { return uri.startsWith('gs://') || uri.startsWith('https://'); }
export async function readCloudBundle(store: CaptureObjectStore, root: string, dispensePath: string): Promise<BridgeBundle> {
  if (!isCloudObjectUri(root) || !root.endsWith('/') || root.includes('#') || root.includes('?')) throw new Error('Cloud bundle root must end with / without a query or fragment');
  safeObjectPath(dispensePath);
  const dispenseJson = await store.readRaw(root + dispensePath, 1024 * 1024);
  const source = readJson(dispenseJson);
  const pumpJson = await store.readRaw(root + pumpPath(dispensePath, source), 1024 * 1024);
  const uri = source.trace_object_uri;
  const traceCsv = await store.readRaw(typeof uri === 'string' && isCloudObjectUri(uri) ? uri : root + safeObjectPath(uri));
  return { pumpJson, dispenseJson, traceCsv };
}
// Retain the existing import for GCP callers.
export const readGcsBundle = readCloudBundle;
export async function readArchivedBundle(store: CaptureObjectStore, traceUri: string): Promise<BridgeBundle> {
  const base = traceUri.split('#')[0];
  if (!base.endsWith('/trace.csv')) throw new Error('Expected an archived bundle ending in /trace.csv');
  const root = base.slice(0, -'trace.csv'.length);
  return { pumpJson: await store.readRaw(root + 'pump.json', 1024 * 1024),
    dispenseJson: await store.readRaw(root + 'dispense.json', 1024 * 1024), traceCsv: await store.readRaw(traceUri) };
}
