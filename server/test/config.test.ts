import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { assertTarget, environmentSettings, serverDirectory } from '../src/config.js';
const base = { APP_ENV: 'test', DB_CONNECTION_MODE: 'direct', DATABASE_URL: 'postgresql://localhost/skywater_test', TRACE_STORE: 'local' };

test('targets and stores are explicit, paired, and production-safe', () => {
  assertTarget(environmentSettings(base), 'test');
  for (const env of [
    { ...base, DATABASE_URL: 'postgresql://localhost/skywater_prod' },
    { ...base, GCS_PREFIX: 'prod/' }, { ...base, GCS_PREFIX: 'test/../prod/' },
    { ...base, TRACE_STORE: 'unknown' }, { ...base, DB_NAME: 'other_test' },
  ]) assert.throws(() => environmentSettings(env));
  const prod = environmentSettings({ ...base, APP_ENV: 'prod', DATABASE_URL: 'postgresql://localhost/skywater_prod' });
  assert.throws(() => assertTarget(prod, 'import'));
  assert.throws(() => assertTarget(prod, 'test'));
  assert.throws(() => environmentSettings({}), /DB_USER/);
});

test('relative and absolute keys resolve to the same file; invalid/wrong-environment credentials fail closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skywater-key-test-'));
  const path = join(dir, 'fake.json');
  const env = { ...base, TRACE_STORE: 'gcs', GOOGLE_APPLICATION_CREDENTIALS: path };
  try {
    assert.throws(() => environmentSettings(env), /Cannot read/);
    writeFileSync(path, JSON.stringify({ type: 'service_account', project_id: 'skywater-pump', private_key: 'not a real key', client_email: 'skywater-test@skywater-pump.iam.gserviceaccount.com' }));
    assert.equal(environmentSettings(env).keyFilename, environmentSettings({ ...env, GOOGLE_APPLICATION_CREDENTIALS: relative(serverDirectory, path) }).keyFilename);
    assert.throws(() => environmentSettings({ ...env, GOOGLE_SERVICE_ACCOUNT: 'wrong@example.com' }), /identity/);
    assert.throws(() => environmentSettings({ ...env, GOOGLE_CLOUD_PROJECT: 'wrong-project' }), /project/i);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
