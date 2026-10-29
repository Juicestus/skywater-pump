import { sql } from 'drizzle-orm';
import { createDatabase } from '../db/client.js';
import { assertTarget, environmentSettings } from '../config.js';
const config = environmentSettings(); assertTarget(config, 'check');
const connection = await createDatabase(config);
try {
  const result = await connection.db.execute(sql`select current_database() as database, current_user as username, version() as version`);
  console.log(JSON.stringify(result.rows[0], null, 2));
} catch {
  console.error('Database check failed'); process.exitCode = 1;
} finally { await connection.close(); }
