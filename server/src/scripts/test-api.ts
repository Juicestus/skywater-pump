import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Storage } from '@google-cloud/storage';
import { assertTarget, environmentSettings, serverDirectory } from '../config.js';
import { azureContainerClient } from '../storage/azure-backend.js';

if (process.env.TEST_DATABASE_URL) {
  process.env.APP_ENV = 'test'; process.env.DB_CONNECTION_MODE = 'direct';
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  delete process.env.DB_NAME;
  process.env.GCS_PREFIX = 'test/';
}
const config = environmentSettings();
assertTarget(config, 'test');
const prefix = `test/api-${randomUUID()}/`;
const files = ['test/write-api.test.ts', 'test/read-api.test.ts', 'test/reference-api.test.ts', 'test/bridge-api.test.ts', 'test/latest-bridge-api.test.ts', 'test/profile-import-api.test.ts'];
const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...files], {
  cwd: serverDirectory, stdio: 'inherit', env: { ...process.env, RUN_API_TESTS: '1', GCS_PREFIX: prefix, AZURE_STORAGE_PREFIX: prefix },
});
process.exitCode = await new Promise<number>((resolve, reject) => { child.on('error', reject); child.on('exit', (code) => resolve(code ?? 1)); });
if (config.traceStore === 'gcs' && process.exitCode === 0) {
  const storage = new Storage({ projectId: config.project, keyFilename: config.keyFilename });
  try {
    // Only this runner's unique prefix, never the shared test folder or unrelated records.
    const [objects] = await storage.bucket(config.bucket).getFiles({ prefix });
    for (const object of objects) {
      const [metadata] = await object.getMetadata();
      await object.delete({ ifGenerationMatch: metadata.generation });
    }
    console.log(`Cleaned ${objects.length} test objects from ${prefix}`);
  } catch { console.error(`Test object cleanup failed for ${prefix}`); process.exitCode = 1; }
}
else if (config.traceStore === 'azure' && process.exitCode === 0) {
  const container = azureContainerClient(config);
  let count = 0;
  try {
    for await (const object of container.listBlobsFlat({ prefix })) {
      await container.deleteBlob(object.name, { conditions: { ifMatch: object.properties.etag } });
      count += 1;
    }
    console.log(`Cleaned ${count} test objects from ${config.azureContainer}/${prefix}`);
  } catch { console.error(`Test object cleanup failed for ${prefix}`); process.exitCode = 1; }
}
else if (config.traceStore === 'gcs' || config.traceStore === 'azure') {
  console.error(`Failed tests retained objects at ${prefix}; inspect remaining test records before cleanup`);
}
