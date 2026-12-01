import { migrateDatabase } from '../db/migrate.js';
import { createDatabase } from '../db/client.js';
import { assertTarget, environmentSettings } from '../config.js';
import { createTraceObjectStore } from '../storage/object-store.js';

const config = environmentSettings();
assertTarget(config, 'migrate');
const store = createTraceObjectStore(config);
const connection = await createDatabase(config);
try {
  await migrateDatabase(connection.db, store);
  console.log('Database migrations applied');
} catch {
  console.error('Database migration failed; check schema compatibility, SQL ownership and selected object store access');
  process.exitCode = 1;
} finally { await connection.close(); }
