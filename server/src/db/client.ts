import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseSettings } from '../config.js';
import * as schema from './schema.js';

export function createDatabase() {
  const pool = new pg.Pool(databaseSettings());
  pool.on('error', () => console.error('Unexpected PostgreSQL pool error'));
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Database = ReturnType<typeof createDatabase>['db'];
