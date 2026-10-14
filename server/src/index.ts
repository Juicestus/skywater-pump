import { createApp } from './app.js';
import { serverSettings } from './config.js';
import { createDatabase } from './db/client.js';

const { db, pool } = createDatabase();
const { port, clientUrl } = serverSettings();
try {
  await pool.query('select 1');
} catch {
  console.error('Could not connect to PostgreSQL. Check DATABASE_URL and database availability.');
  await pool.end();
  process.exit(1);
}

const server = createApp(db, clientUrl).listen(port, () => console.log(`server on :${port}`));
server.on('error', async () => {
  console.error(`Could not start server on port ${port}`);
  await pool.end();
  process.exitCode = 1;
});

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const timeout = setTimeout(() => process.exit(1), 10_000);
  timeout.unref();
  server.close(async () => {
    await pool.end();
    clearTimeout(timeout);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
