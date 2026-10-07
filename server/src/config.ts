import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

// Resolve relative to the server package, for both src/ and compiled dist/.
// Explicit environment variables take precedence over server/.env.
loadEnv({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });

export function traceObjectDirectory() {
  // Relative settings are resolved against server/, regardless of the launch directory.
  return resolve(fileURLToPath(new URL('../', import.meta.url)), process.env.TRACE_OBJECT_DIR ?? 'data/trace-objects');
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function databaseSettings() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Configure server/.env or the process environment.');
  }
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use postgres:// or postgresql://');
  }

  return {
    connectionString,
    max: positiveInteger(process.env.DATABASE_POOL_MAX, 10, 'DATABASE_POOL_MAX'),
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  };
}

export function serverSettings() {
  const port = positiveInteger(process.env.PORT, 5000, 'PORT');
  if (port > 65535) throw new Error('PORT must be at most 65535');
  return { port, clientUrl: process.env.CLIENT_URL ?? 'http://localhost:5173' };
}
