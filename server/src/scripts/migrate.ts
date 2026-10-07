import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from '../db/client.js';

const { db, pool } = createDatabase();
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) });
  console.log('Database migrations applied');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Database migration failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
