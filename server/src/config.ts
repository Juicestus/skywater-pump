import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { config as loadEnv } from 'dotenv';

export const serverDirectory = fileURLToPath(new URL('../', import.meta.url));
// An explicit private bundle replaces .env; it never merges credentials from another file.
loadEnv({ path: resolve(serverDirectory, process.env.ENV_FILE ?? '.env'), quiet: true });

export function traceObjectDirectory() {
  return resolve(serverDirectory, process.env.TRACE_OBJECT_DIR ?? 'data/trace-objects');
}
function required(env: NodeJS.ProcessEnv, key: string) {
  const value = env[key];
  if (!value) throw new Error(`${key} is required; configure server/.env or ENV_FILE`);
  return value;
}
function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer`);
  return parsed;
}
export function safeObjectPath(key: string) {
  if (!key || key.length > 1000 || !/^[A-Za-z0-9_./-]+$/.test(key)
    || key.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Invalid object path');
  return key;
}

export function environmentSettings(env: NodeJS.ProcessEnv = process.env) {
  const appEnv = env.APP_ENV ?? 'dev';
  if (!['dev', 'test', 'prod'].includes(appEnv)) throw new Error('APP_ENV must be dev, test, or prod');
  const mode = env.DB_CONNECTION_MODE ?? 'cloudsql';
  if (!['cloudsql', 'direct'].includes(mode)) throw new Error('DB_CONNECTION_MODE must be cloudsql or direct');
  const traceStore = env.TRACE_STORE ?? 'gcs';
  if (!['gcs', 'azure', 'local'].includes(traceStore)) throw new Error('TRACE_STORE must be gcs, azure, or local');
  const project = env.GOOGLE_CLOUD_PROJECT ?? 'skywater-pump';
  let database = env.DB_NAME ?? `skywater_${appEnv}`;
  let connectionString: string | undefined;
  if (mode === 'direct') {
    connectionString = required(env, 'DATABASE_URL');
    let url: URL;
    try { url = new URL(connectionString); } catch { throw new Error('DATABASE_URL must be a valid PostgreSQL URL'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DATABASE_URL must use postgres:// or postgresql://');
    database = decodeURIComponent(url.pathname.slice(1));
    if (env.DB_NAME && env.DB_NAME !== database) throw new Error('DB_NAME and DATABASE_URL disagree');
  }
  // Keep the legacy local development database explicit; tests must always end in _test.
  if (!database.endsWith(`_${appEnv}`) && !(mode === 'direct' && appEnv === 'dev' && database === 'skywater')) {
    throw new Error('Database name must match APP_ENV (ending in _dev, _test, or _prod)');
  }
  let azureConnectionString: string | undefined;
  let azureAccount: string | undefined;
  const azureContainer = env.AZURE_STORAGE_CONTAINER ?? appEnv;
  const azurePrefix = env.AZURE_STORAGE_PREFIX ?? '';
  if (traceStore === 'azure') {
    if (mode !== 'direct') throw new Error('Azure storage requires DB_CONNECTION_MODE=direct');
    const url = new URL(connectionString!);
    if (url.searchParams.get('sslmode') !== 'verify-full' || [...url.searchParams].length !== 1) {
      throw new Error('Azure DATABASE_URL requires sslmode=verify-full without TLS overrides');
    }
    if (azureContainer !== appEnv) throw new Error('AZURE_STORAGE_CONTAINER must match APP_ENV');
    if (azurePrefix) {
      if (appEnv !== 'test' || !azurePrefix.endsWith('/')) throw new Error('Only test permits an AZURE_STORAGE_PREFIX ending in /');
      safeObjectPath(azurePrefix.slice(0, -1));
    }
    azureConnectionString = required(env, 'AZURE_STORAGE_CONNECTION_STRING');
    const fields = Object.fromEntries(azureConnectionString.split(';').filter(Boolean).map((part) => {
      const split = part.indexOf('=');
      return [part.slice(0, split), part.slice(split + 1)];
    }));
    azureAccount = fields.AccountName;
    if (fields.DefaultEndpointsProtocol !== 'https' || fields.EndpointSuffix !== 'core.windows.net'
      || !/^[a-z0-9]{3,24}$/.test(azureAccount ?? '') || !fields.AccountKey
      || Object.keys(fields).some((key) => !['DefaultEndpointsProtocol', 'AccountName', 'AccountKey', 'EndpointSuffix'].includes(key))) {
      throw new Error('Configure an HTTPS Azure Storage account-key connection string for core.windows.net');
    }
  }
  const prefix = env.GCS_PREFIX ?? `${appEnv}/`;
  if (!prefix.endsWith('/') || !(prefix === `${appEnv}/` || (appEnv === 'test' && prefix.startsWith('test/')))) {
    throw new Error('GCS_PREFIX must match APP_ENV; only test permits a run subdirectory');
  }
  safeObjectPath(prefix.slice(0, -1));
  const bucket = env.GCS_BUCKET ?? 'skywater-pump-pump-data';
  if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) throw new Error('Invalid GCS_BUCKET');
  let keyFilename: string | undefined;
  let serviceAccount: string | undefined;
  if (env.GOOGLE_APPLICATION_CREDENTIALS && (mode === 'cloudsql' || traceStore === 'gcs')) {
    keyFilename = resolve(serverDirectory, env.GOOGLE_APPLICATION_CREDENTIALS);
    let key: Record<string, unknown>;
    try { key = JSON.parse(readFileSync(keyFilename, 'utf8')); } catch { throw new Error('Cannot read the configured service-account JSON file'); }
    if (key.type !== 'service_account' || key.project_id !== project || typeof key.private_key !== 'string' || typeof key.client_email !== 'string') {
      throw new Error('Credential file must be a service-account key for GOOGLE_CLOUD_PROJECT');
    }
    serviceAccount = key.client_email;
    const expected = env.GOOGLE_SERVICE_ACCOUNT ?? `skywater-${appEnv}@${project}.iam.gserviceaccount.com`;
    if (serviceAccount !== expected) throw new Error('Credential identity does not match the selected environment; check GOOGLE_SERVICE_ACCOUNT');
  }
  const instance = env.INSTANCE_CONNECTION_NAME ?? `${project}:us-central1:skywater-pump`;
  if (mode === 'cloudsql' && (!/^[^:]+:[^:]+:[^:]+$/.test(instance) || !instance.startsWith(`${project}:`))) throw new Error('Invalid INSTANCE_CONNECTION_NAME for project');
  return {
    appEnv, mode, traceStore, project, database, connectionString, bucket, prefix, keyFilename, serviceAccount, instance,
    azureConnectionString, azureAccount, azureContainer, azurePrefix,
    user: mode === 'cloudsql' ? required(env, 'DB_USER') : undefined,
    password: mode === 'cloudsql' ? required(env, 'DB_PASSWORD') : undefined,
    localDirectory: resolve(serverDirectory, env.TRACE_OBJECT_DIR ?? 'data/trace-objects'),
    max: positiveInteger(env.DATABASE_POOL_MAX, 10, 'DATABASE_POOL_MAX'),
  };
}
export type Environment = ReturnType<typeof environmentSettings>;

export function assertTarget(config: Environment, purpose: 'migrate' | 'import' | 'test' | 'check') {
  if (purpose === 'test' && (config.appEnv !== 'test' || !config.database.endsWith('_test'))) throw new Error('Tests require an explicit APP_ENV=test database');
  if ((purpose === 'import' || purpose === 'test') && config.appEnv === 'prod') throw new Error('Development import/test commands cannot target production');
  console.log(JSON.stringify({ purpose, environment: config.appEnv, database: config.database, mode: config.mode,
    store: config.traceStore, ...(config.traceStore === 'gcs' ? { bucket: config.bucket, prefix: config.prefix } : {}),
    ...(config.traceStore === 'azure' ? { account: config.azureAccount, container: config.azureContainer, prefix: config.azurePrefix } : {}) }));
}

export function databaseSettings() {
  const config = environmentSettings();
  if (config.mode !== 'direct') throw new Error('Cloud SQL requires the asynchronous database factory');
  return { connectionString: config.connectionString!, max: config.max, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 };
}
export function serverSettings() {
  const port = positiveInteger(process.env.PORT, 5001, 'PORT');
  if (port > 65535) throw new Error('PORT must be at most 65535');
  return { port, clientUrl: process.env.CLIENT_URL ?? 'http://localhost:5173' };
}
