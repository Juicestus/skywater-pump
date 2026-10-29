import { resolve } from 'node:path';
import { createDatabase } from '../db/client.js';
import { assertTarget, environmentSettings } from '../config.js';
import { createTraceObjectStore } from '../storage/object-store.js';
import { readGcsBundle, readLocalBundle } from '../import/bridge-bundle.js';
import { ingestBridge, reconcileBridge } from '../import/ingest-bridge.js';

const config = environmentSettings();
assertTarget(config, 'import');
const store = createTraceObjectStore(config);
const [source, path] = process.argv.slice(2);
if (!source || (source !== '--reconcile' && !path)) throw new Error('Usage: bridge:import <bundle-root> <serial/cycle/dispense.json> | --reconcile [dispense-id]');
const connection = await createDatabase(config);
try {
  if (source === '--reconcile') {
    if (path !== undefined && (!/^[1-9]\d*$/.test(path) || !Number.isSafeInteger(Number(path)))) throw new Error('Invalid dispense ID');
    const result = await reconcileBridge(connection.db, store, path === undefined ? undefined : Number(path));
    console.log(JSON.stringify(result, null, 2));
    if (result.some((item) => item.status === 'failed')) process.exitCode = 1;
  } else {
    const bundle = source.startsWith('gs://') ? await readGcsBundle(store, source, path) : await readLocalBundle(resolve(process.env.INIT_CWD ?? process.cwd(), source), path);
    console.log(JSON.stringify(await ingestBridge(connection.db, bundle, store), null, 2));
  }
} catch (error) {
  console.error(error instanceof Error && !('query' in error) ? error.message : 'Bridge import failed; check database access and metadata');
  process.exitCode = 1;
} finally { await connection.close(); }
