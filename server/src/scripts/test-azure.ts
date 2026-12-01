import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { environmentSettings, serverDirectory } from '../config.js';
import { azureContainerClient } from '../storage/azure-backend.js';

// A single dev account is sufficient. Create a disposable database for the final
// integration pass rather than putting fixtures in the user's blank dev database.
const config = environmentSettings();
if (config.appEnv !== 'dev' || config.traceStore !== 'azure') throw new Error('test:azure requires the Azure dev env file');
// The existing demo-data API tests need only the Python standard library.
const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const database = `skywater_${randomUUID().replaceAll('-', '')}_test`;
const adminUrl = new URL(config.connectionString!);
adminUrl.pathname = '/postgres';
const pool = new pg.Pool({ connectionString: adminUrl.href, max: 1, connectionTimeoutMillis: 15_000 });
const container = azureContainerClient({ ...config, azureContainer: 'test' });
let createdContainer = false;
let createdDatabase = false;
let success = false;
let phase = 'create disposable PostgreSQL database';
try {
  await pool.query(`CREATE DATABASE "${database}"`);
  createdDatabase = true;
  phase = 'prepare private test container';
  createdContainer = (await container.createIfNotExists()).succeeded;
  const testUrl = new URL(config.connectionString!);
  testUrl.pathname = `/${database}`;
  phase = 'run portal API integration tests';
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/scripts/test-api.ts'], {
    cwd: serverDirectory, stdio: 'inherit', env: { ...process.env, APP_ENV: 'test', DB_NAME: database,
      DB_CONNECTION_MODE: 'direct', DATABASE_URL: testUrl.href, TEST_DATABASE_URL: '', TRACE_STORE: 'azure',
      AZURE_STORAGE_CONTAINER: 'test', AZURE_STORAGE_CONNECTION_STRING: config.azureConnectionString!,
      GCS_PREFIX: 'test/', AZURE_STORAGE_PREFIX: '', PYTHON: python },
  });
  const code = await new Promise<number>((resolve, reject) => { child.on('error', reject); child.on('exit', (code) => resolve(code ?? 1)); });
  if (code !== 0) throw new Error('Azure integration tests failed');
  phase = 'clean disposable database and container';
  await pool.query(`DROP DATABASE "${database}"`);
  createdDatabase = false;
  // Never remove a pre-existing container or one holding another run's objects.
  if (createdContainer && (await container.listBlobsFlat().next()).done) await container.delete();
  success = true;
  console.log('Azure integration passed; disposable database and owned test objects removed. Dev data was untouched.');
} catch (error) {
  const timedOut = error instanceof Error && /timeout|timed out/i.test(error.message);
  console.error('Azure integration could not complete', { phase,
    code: (error as { code?: string }).code ?? (timedOut ? 'CONNECTION_TIMEOUT' : 'TEST_FAILED') });
  process.exitCode = 1;
} finally {
  await pool.end();
  if (!success && createdDatabase) console.error(`Retained ${database} and test blobs for diagnosis; no dev data was modified.`);
}
