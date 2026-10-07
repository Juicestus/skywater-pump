import { sql } from 'drizzle-orm';
import { createDatabase } from '../db/client.js';

const { db, pool } = createDatabase();
try {
  const result = await db.execute(sql`select current_database() as database, version() as version`);
  console.log(JSON.stringify(result.rows[0], null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Database connection failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
