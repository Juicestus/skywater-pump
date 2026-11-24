import { randomUUID } from 'node:crypto';
import { Storage } from '@google-cloud/storage';
import { GoogleAuth } from 'google-auth-library';
import { assertTarget, environmentSettings } from '../config.js';
import { createDatabase } from '../db/client.js';
import { createTraceObjectStore } from '../storage/object-store.js';
import { checkAzure } from './check-azure.js';

const config = environmentSettings(); assertTarget(config, 'check');
if (config.traceStore === 'azure') {
  await checkAzure(config);
} else {
if (config.mode !== 'cloudsql' || config.traceStore !== 'gcs') throw new Error('Cloud checks require cloudsql and gcs');
const connection = await createDatabase(config);
try {
  console.log('SQL access', (await connection.pool.query('select current_database() as database, current_user as username')).rows[0]);
  const tables = await connection.pool.query("select tablename, tableowner from pg_tables where schemaname='public' order by tablename");
  console.log('Schema owners', tables.rows);
} finally { await connection.close(); }
const storage = new Storage({ projectId: config.project, keyFilename: config.keyFilename });
const store = createTraceObjectStore(config);
const key = `raw/check-${randomUUID()}/probe.txt`;
try {
  const reference = await store.putRaw(key, Buffer.from('Skywater scoped storage preflight\n'));
  await store.readRaw(reference.uri, 1024);
  console.log('GCS immutable write/read/hash check passed');
} finally {
  const object = storage.bucket(config.bucket).file(config.prefix + key);
  try { const [metadata] = await object.getMetadata(); await object.delete({ ifGenerationMatch: metadata.generation }); }
  catch (error) { if (Number((error as { code?: number }).code) !== 404) throw new Error('Preflight cleanup failed for its own probe'); }
}
if (config.appEnv !== 'prod') {
  // Read-only probe. A 404 for a random absent production object means read permission
  // was granted; only a 403 demonstrates denial. Never create a production probe.
  try {
    await storage.bucket(config.bucket).file(`prod/permission-probe-${randomUUID()}`).getMetadata();
    console.error('BLOCKER: identity can read production objects'); process.exitCode = 1;
  } catch (error) {
    const code = Number((error as { code?: number }).code);
    if (code === 403) console.log('Production object read denied as required');
    else if (code === 404) { console.error('BLOCKER: identity has production object read permission (absent probe returned 404)'); process.exitCode = 1; }
    else { console.error('Production permission check inconclusive'); process.exitCode = 1; }
  }
}
const auth = new GoogleAuth({ keyFilename: config.keyFilename, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
try {
  const { data } = await auth.request<{ softDeletePolicy?: unknown; versioning?: unknown; iamConfiguration?: unknown }>({ url: `https://storage.googleapis.com/storage/v1/b/${config.bucket}` });
  console.log('Bucket recovery', { softDeletePolicy: data.softDeletePolicy, versioning: data.versioning, iamConfiguration: data.iamConfiguration });
} catch { console.log('Bucket recovery settings unavailable to this identity; record them via an administrator'); }
}
