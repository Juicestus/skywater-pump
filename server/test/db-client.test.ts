import assert from 'node:assert/strict';
import test from 'node:test';
import { createDatabase } from '../src/db/client.js';
import { environmentSettings } from '../src/config.js';
const config = environmentSettings({ APP_ENV: 'test', DB_CONNECTION_MODE: 'cloudsql', DB_USER: 'postgres', DB_PASSWORD: 'unit-test-placeholder', TRACE_STORE: 'local' });

test('async initialization uses the connector and closes both resources once', async () => {
  let connectorClosed = 0; let poolClosed = 0; let options: any;
  const connection = await createDatabase(config, {
    connector: () => ({ getOptions: async (input: any) => { assert.equal(input.ipType, 'PUBLIC'); return { stream: {} } as never; }, close: () => { connectorClosed++; } }),
    pool: (input) => { options = input; return { on() {}, query: async () => ({}), end: async () => { poolClosed++; } } as never; },
  });
  assert.equal(options.database, 'skywater_test'); assert.equal(options.user, 'postgres');
  await Promise.all([connection.close(), connection.close()]);
  assert.equal(connectorClosed, 1); assert.equal(poolClosed, 1);
});

test('connector and SQL initialization failures release every acquired resource', async () => {
  for (const stage of ['connector', 'sql']) {
    let connectorClosed = 0; let poolClosed = 0;
    await assert.rejects(createDatabase(config, {
      connector: () => ({ getOptions: async () => { if (stage === 'connector') throw new Error('failure'); return {}; }, close: () => { connectorClosed++; } }),
      pool: () => ({ on() {}, query: async () => { throw new Error('secret must not appear in top-level message'); }, end: async () => { poolClosed++; } }) as never,
    }), (error: Error) => {
      assert.match(error.message, /Cloud SQL connection failed/);
      assert.equal(error.cause, undefined, 'upstream auth errors can contain credential-bearing request details');
      assert.ok(!error.message.includes('secret must not appear'));
      return true;
    });
    assert.equal(connectorClosed, 1); assert.equal(poolClosed, stage === 'sql' ? 1 : 0);
  }
});
