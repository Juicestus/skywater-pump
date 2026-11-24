import { resolve } from 'node:path';
import { createDatabase } from '../db/client.js';
import { assertTarget, environmentSettings } from '../config.js';
import { createTraceObjectStore } from '../storage/object-store.js';
import { isCloudObjectUri, readCloudBundle, readLocalBundle } from '../import/bridge-bundle.js';
import { ingestBridge } from '../import/ingest-bridge.js';

const [source, path, ...extra] = process.argv.slice(2);
if (source === '--reconcile') throw new Error('Reconciliation is no longer needed; CSV traces are read directly from trace_object_uri');
if (!source || !path || extra.length) throw new Error('Usage: bridge:import <bundle-root> <relative-dispense-json-path>');
const config = environmentSettings();
assertTarget(config, 'import');
const store = createTraceObjectStore(config);
const connection = await createDatabase(config);
try {
  const bundle = isCloudObjectUri(source) ? await readCloudBundle(store, source, path) : await readLocalBundle(resolve(process.env.INIT_CWD ?? process.cwd(), source), path);
  console.log(JSON.stringify(await ingestBridge(connection.db, bundle, store), null, 2));
} catch (error) {
  console.error(error instanceof Error && !('query' in error) ? error.message : 'Bridge import failed; check database access and metadata');
  process.exitCode = 1;
} finally { await connection.close(); }
