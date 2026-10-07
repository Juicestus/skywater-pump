import { migrateDatabase } from '../db/migrate.js';
import { createDatabase } from '../db/client.js';

const { db, pool } = createDatabase();
try {
  await migrateDatabase(db);
  console.log('Database migrations applied');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Database migration failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
