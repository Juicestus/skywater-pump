import { randomUUID } from 'node:crypto';
import type { Environment } from '../config.js';
import { createDatabase } from '../db/client.js';
import { createTraceObjectStore } from '../storage/object-store.js';
import { azureContainerClient } from '../storage/azure-backend.js';

export async function checkAzure(config: Environment) {
  const connection = await createDatabase(config);
  try {
    const result = await connection.pool.query(`select current_database() as database, current_user as username,
      (select ssl from pg_stat_ssl where pid = pg_backend_pid()) as tls`);
    if (result.rows[0].tls !== true) throw new Error('Azure PostgreSQL connection must use TLS');
    console.log('Azure PostgreSQL access', result.rows[0]);
  } finally { await connection.close(); }

  await checkAzureStorage(config);
}

export async function checkAzureStorage(config: Environment) {
  const container = azureContainerClient(config);
  if ((await container.getProperties()).blobPublicAccess) throw new Error('Azure container must have private access');
  const store = createTraceObjectStore(config);
  const key = `raw/check-${randomUUID()}/probe.txt`;
  try {
    const reference = await store.putRaw(key, Buffer.from('Skywater Azure storage preflight\n'));
    await store.readRaw(reference.uri, 1024);
    // Exercise idempotent conditional creation as well as read/hash verification.
    await store.putRaw(key, Buffer.from('Skywater Azure storage preflight\n'));
    console.log('Azure immutable create/read/hash and private container checks passed');
  } finally {
    const blob = container.getBlockBlobClient(config.azurePrefix + key);
    try {
      const properties = await blob.getProperties();
      await blob.delete({ conditions: { ifMatch: properties.etag } });
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 404) throw new Error('Azure probe cleanup failed');
    }
  }
  console.log('Shared account key: access covers this entire storage account; container selection is an application guard.');
}
