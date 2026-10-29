import { createApp } from './app.js';
import { environmentSettings, serverSettings } from './config.js';
import { createDatabase } from './db/client.js';
import { createTraceObjectStore } from './storage/object-store.js';

try {
  const config = environmentSettings();
  const store = createTraceObjectStore(config);
  const connection = await createDatabase(config);
  const { port, clientUrl } = serverSettings();
  const server = createApp(connection.db, clientUrl, store).listen(port, () => console.log(`server on :${port} (${config.appEnv}, ${config.database}, ${config.traceStore})`));
  server.on('error', async () => {
    console.error(`Could not start server on port ${port}`);
    await connection.close();
    process.exitCode = 1;
  });
  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 10_000); timeout.unref();
    server.close(async () => { await connection.close(); clearTimeout(timeout); });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Startup failed');
  process.exitCode = 1;
}
