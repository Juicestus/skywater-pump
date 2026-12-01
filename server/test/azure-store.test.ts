import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { environmentSettings } from '../src/config.js';
import { AzureObjectBackend } from '../src/storage/azure-backend.js';
import { ImmutableObjectStore } from '../src/storage/object-store.js';
import { readCloudBundle } from '../src/import/bridge-bundle.js';

const base = { APP_ENV: 'dev', DB_CONNECTION_MODE: 'direct', TRACE_STORE: 'azure',
  DATABASE_URL: 'postgresql://user:placeholder@server.postgres.database.azure.com/skywater_dev?sslmode=verify-full',
  AZURE_STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountName=unitaccount;AccountKey=dW5pdA==;EndpointSuffix=core.windows.net' };

test('Azure settings require explicit TLS, environment pairing, and account-key credentials', () => {
  const config = environmentSettings(base);
  assert.equal(config.azureContainer, 'dev');
  assert.equal(config.azureAccount, 'unitaccount');
  assert.equal(config.azurePrefix, '');
  for (const extra of [
    { DATABASE_URL: base.DATABASE_URL.replace('verify-full', 'no-verify') },
    { DATABASE_URL: base.DATABASE_URL + '&ssl=0' },
    { DATABASE_URL: base.DATABASE_URL + '&sslmode=no-verify' },
    { AZURE_STORAGE_CONTAINER: 'prod' }, { AZURE_STORAGE_PREFIX: 'other/' },
    { AZURE_STORAGE_CONNECTION_STRING: base.AZURE_STORAGE_CONNECTION_STRING.replace('https', 'http') },
    { AZURE_STORAGE_CONNECTION_STRING: base.AZURE_STORAGE_CONNECTION_STRING + ';BlobEndpoint=https://other.example' },
  ]) assert.throws(() => environmentSettings({ ...base, ...extra }));
  assert.equal(environmentSettings({ ...base, APP_ENV: 'test', DATABASE_URL: base.DATABASE_URL.replace('_dev', '_test'),
    AZURE_STORAGE_PREFIX: 'test/run-1/' }).azurePrefix, 'test/run-1/');
});

function fakeContainer() {
  const objects = new Map<string, Buffer>();
  let failure: string | undefined;
  let omitLength = false;
  const container = { getBlockBlobClient: (name: string) => ({
    uploadData: async (bytes: Buffer, options: any) => {
      assert.deepEqual(options.conditions, { ifNoneMatch: '*' });
      if (failure) throw Object.assign(new Error(failure), { code: failure });
      if (objects.has(name)) throw Object.assign(new Error('exists'), { code: 'ConditionNotMet' });
      objects.set(name, bytes);
    },
    download: async () => {
      if (failure) throw Object.assign(new Error(failure), { code: failure });
      const bytes = objects.get(name);
      if (!bytes) throw Object.assign(new Error('missing'), { code: 'BlobNotFound' });
      return { contentLength: omitLength ? undefined : bytes.length, readableStreamBody: Readable.from([bytes]) };
    },
  }) };
  return { container, objects, fail: (code: string) => { failure = code; }, noLength: () => { omitLength = true; } };
}

test('Azure immutable retries verify existing bytes, enforce read bounds and isolate URIs', async () => {
  const fake = fakeContainer();
  const root = 'https://unitaccount.blob.core.windows.net/test/run/';
  const store = new ImmutableObjectStore(new AzureObjectBackend(fake.container as never, 'run/'), root);
  const bytes = Buffer.from('exact,1.234567890123456789\n');
  const [a, b] = await Promise.all([store.putRaw('raw/x.csv', bytes), store.putRaw('raw/x.csv', bytes)]);
  assert.deepEqual(a, b);
  assert.equal(fake.objects.size, 1);
  assert.deepEqual(await store.readRaw(a.uri), bytes);
  await assert.rejects(store.putRaw('raw/x.csv', Buffer.from('different')), /bound|integrity/);
  for (const uri of [root.replace('/test/', '/prod/') + 'raw/x.csv', root + '../x', root + 'raw/%2e/x', root + 'raw/x.csv?sig=token']) {
    await assert.rejects(store.readRaw(uri));
  }
  await assert.rejects(store.readRaw(a.uri, 1), /bound/);
  fake.noLength();
  await assert.rejects(store.readRaw(a.uri, 1), /bound/);
  await assert.rejects(store.readRaw(root + 'missing'), /missing/);
  fake.fail('AuthorizationFailure');
  await assert.rejects(store.putRaw('raw/y', bytes), /AuthorizationFailure/);
  await assert.rejects(store.readRaw(a.uri), /AuthorizationFailure/);
});

test('Azure cloud bundles support relative and absolute CSV paths and reject a foreign container', async () => {
  const fake = fakeContainer();
  const root = 'https://unitaccount.blob.core.windows.net/test/';
  const store = new ImmutableObjectStore(new AzureObjectBackend(fake.container as never), root);
  fake.objects.set('incoming/tables/pump/PUMP.json', Buffer.from('{"serial_number":"PUMP"}'));
  fake.objects.set('incoming/objects/profile.csv', Buffer.from('original bytes'));
  for (const uri of ['objects/profile.csv', root + 'incoming/objects/profile.csv']) {
    fake.objects.set('incoming/tables/dispense/PUMP_1.json', Buffer.from(JSON.stringify({ serial_number: 'PUMP', trace_object_uri: uri })));
    assert.equal((await readCloudBundle(store, root + 'incoming/', 'tables/dispense/PUMP_1.json')).traceCsv.toString(), 'original bytes');
  }
  fake.objects.set('incoming/tables/dispense/PUMP_1.json', Buffer.from(JSON.stringify({ serial_number: 'PUMP', trace_object_uri: root.replace('/test/', '/prod/') + 'objects/profile.csv' })));
  await assert.rejects(readCloudBundle(store, root + 'incoming/', 'tables/dispense/PUMP_1.json'), /environment/);
});
