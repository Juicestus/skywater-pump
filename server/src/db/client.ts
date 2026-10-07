import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseSettings } from '../config.js';
import * as schema from './schema.js';

// Keep numeric arrays as decimal strings too; pg's default array parser rounds them.
export const postgresTypes = {
  getTypeParser: (oid: number, format: 'text' | 'binary' = 'text') =>
    pg.types.getTypeParser(oid === 1231 && format === 'text' ? 1009 : oid, format),
};

export function createDatabase() {
  const pool = new pg.Pool({ ...databaseSettings(), types: postgresTypes });
  pool.on('error', () => console.error('Unexpected PostgreSQL pool error'));
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Database = ReturnType<typeof createDatabase>['db'];
