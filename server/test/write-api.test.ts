import { assertTarget, environmentSettings } from '../src/config.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { migrateDatabase } from '../src/db/migrate.js';
import { alarmEvents, dispenses, pumps, pumpStatuses } from '../src/db/schema.js';
import { testTraceStore } from './trace-store.js';

const execute = promisify(execFile);

// Opt in with a dedicated test database: this applies the committed migrations.
test('Python CLI and write API round-trip through PostgreSQL and the trace store', {
  skip: process.env.RUN_API_TESTS !== '1',
}, async (t) => {
  assertTarget(environmentSettings(), 'test');
  const { db, close } = await createDatabase();
  const store = await testTraceStore(t);
  let server: Server;
  let pumpId: number | undefined;
  t.after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      if (pumpId !== undefined) {
        await db.delete(alarmEvents).where(eq(alarmEvents.pumpId, pumpId));
        await db.delete(pumpStatuses).where(eq(pumpStatuses.pumpId, pumpId));
        await db.delete(dispenses).where(eq(dispenses.pumpId, pumpId));
        await db.delete(pumps).where(eq(pumps.id, pumpId));
      }
    } finally { await close(); }
  });
  await migrateDatabase(db, store);
  server = createApp(db, 'http://localhost', store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api`;
  const script = fileURLToPath(new URL('../../scripts/demo_data.py', import.meta.url));
  const cli = async (...args: string[]) => {
    const { stdout } = await execute(process.env.PYTHON ?? 'python3', [script, '--url', base, ...args]);
    return JSON.parse(stdout);
  };
  const request = async (path: string, body?: unknown, expected = 200, method = 'POST') => {
    const response = await fetch(base + path, body === undefined ? {} : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };

  const serial = `DEMO-TEST-${randomUUID()}`;
  const pump = await cli('pump', '--serial', serial, '--name', 'Demo pump', '--chemical', 'NEG',
    '--tool', 'TRK30', '--coater', '2-2', '--nozzle', 'R3', '--set', 'modelName=Demo',
    '--set', 'connectionDetails=private-test-value');
  pumpId = pump.id;
  const pumpPath = `/pumps/${pump.id}`;

  await t.test('pump metadata is configurable; duplicate serials do not overwrite it', async () => {
    assert.equal(pump.resistName, 'NEG');
    assert.equal(pump.coaterName, '2-2');
    assert.equal(pump.connectionDetails, undefined);
    await request('/pumps', { serialNumber: serial, pumpName: 'overwrite' }, 409);
    const changed = await cli('pump', '--id', String(pump.id), '--set', 'fluidName=Negative resist');
    assert.equal(changed.pumpName, 'Demo pump');
    assert.equal((await request(pumpPath)).fluidName, 'Negative resist');
  });

  let firstDispense: { id: number; traces: { id: number }[] };
  await t.test('phase and amplitude reach the sample API; all summary fields remain available', async () => {
    firstDispense = await cli('dispense', '--pump-id', String(pump.id), '--cycle', '101',
      '--at', '2026-10-17T12:00:00Z', '--recipe', '2', '--reference-cycle', '99',
      '--phase', '90', '--amplitude', '3', '--offset', '5', '--frequency', '1',
      '--duration', '1', '--sample-ms', '250', '--start-ms', '-500',
      '--set', 'pressureMatchPct=97', '--set', 'refAvgDispensePressurePsi="2.1234567890123456789"');
    const detail = await request(`/dispenses/${firstDispense.id}`);
    assert.equal(detail.referenceCycleNumber, 99);
    assert.equal(detail.refAvgDispensePressurePsi, '2.1234567890123456789');
    assert.equal(detail.pressureMatchPct, '97');
    assert.equal(detail.traces.length, 1);
    const samples = await request(`/dispenses/${detail.id}/traces/${detail.traces[0].channelKey}/samples?limit=2`);
    assert.deepEqual(samples.values, ['8.000000', '5.000000']);
    assert.deepEqual(samples.offsetsMs, ['-500', '-250']);
    assert.equal(samples.nextStartIndex, 2);
    const unshifted = await cli('dispense', '--pump-id', String(pump.id), '--cycle', '102', '--phase', '0');
    const other = await request(`/dispenses/${unshifted.id}/traces/${unshifted.traces[0].channelKey}/samples?limit=1`);
    assert.deepEqual(other.values, ['5.000000']);
    assert.equal((await request(`${pumpPath}/dispenses`)).items.length, 2);
  });

  await t.test('a pump cycle cannot be inserted again with a different or default trigger time', async () => {
    const before = await request(`/dispenses/${firstDispense.id}`);
    await request(`${pumpPath}/dispenses`, { cycleNumber: 101, triggeredAt: '2026-10-18T12:00:00Z' }, 409);
    await request(`${pumpPath}/dispenses`, { cycleNumber: 101 }, 409);
    assert.deepEqual(await request(`/dispenses/${firstDispense.id}`), before);
    assert.equal((await request(`${pumpPath}/dispenses`)).items.length, 2);
  });

  await t.test('multiple generated channels and payloads larger than 100 KB are supported', async () => {
    const dispense = await cli('dispense', '--pump-id', String(pump.id), '--cycle', '103',
      '--duration', '12', '--sample-ms', '5',
      '--trace', 'dispense_pressure', 'psi', '2', '5', '1', '0',
      '--trace', 'fill_pressure', 'psi', '1', '-2', '1', '90',
      '--trace', 'dispense_position', 'ml', '0.4', '0.5', '0.5', '0',
      '--trace', 'fill_position', 'ml', '0.4', '0.5', '0.5', '180');
    assert.equal(dispense.traces.length, 4);
    assert.ok(dispense.traces.every((trace: { sampleCount: number }) => trace.sampleCount === 2401));
    const fill = dispense.traces.find((trace: { channelKey: string }) => trace.channelKey === 'fill_pressure');
    const samples = await request(`/dispenses/${dispense.id}/traces/${fill.channelKey}/samples?limit=1`);
    assert.deepEqual(samples.values, ['-1.000000']);
  });

  await t.test('status and alarm records can be written by the CLI and read back', async () => {
    const status = await cli('status', '--pump-id', String(pump.id), '--code', '0', '--online',
      '--set', 'lastConfirmationPct=97', '--set', 'lastDispenseCycle=101', '--set', 'dispensePressurePsi=5.5');
    assert.equal(status.lastConfirmationPct, '97');
    assert.equal((await request(`${pumpPath}/statuses?limit=1`)).items[0].isOnline, true);
    const alarm = await cli('alarm', '--pump-id', String(pump.id), '--number', '1', '--code', '42',
      '--severity', '2', '--set', 'cycleNumber=101', '--set', 'alarmData=123');
    assert.equal(alarm.alarmData, 123);
    assert.equal((await request(`${pumpPath}/alarms`)).items[0].id, alarm.id);
  });

  await t.test('explicit samples, codes, bitfields, missing values and irregular timing work', async () => {
    const dispense = await cli('dispense', '--pump-id', String(pump.id), '--cycle', '104', '--no-traces');
    const channels = [
      { channelKey: 'system_status', unit: null, valueKind: 'code', offsetsMs: ['-5', '0', '7'], values: ['0', '1', null] },
      { channelKey: 'valve_bits', unit: null, valueKind: 'bitfield', startOffsetMs: '0', sampleIntervalMs: '5', values: ['1', '3'] },
    ];
    const attached = await cli('traces', '--dispense-id', String(dispense.id), '--data', JSON.stringify({ channels }));
    const trace = attached.items.find((item: { channelKey: string }) => item.channelKey === 'system_status');
    const samples = await request(`/dispenses/${dispense.id}/traces/${trace.channelKey}/samples`);
    assert.deepEqual(samples.values, ['0', '1', null]);
    assert.deepEqual(samples.offsetsMs, ['-5', '0', '7']);
    await request(`/dispenses/${dispense.id}/traces`, { channels }, 409);
    await request(`${pumpPath}/dispenses`, { cycleNumber: 104, triggeredAt: dispense.triggeredAt }, 409);
  });

  await t.test('invalid input and missing parents return useful HTTP errors without new records', async () => {
    await request(`${pumpPath}/dispenses`, { cycleNumber: 105, traces: [] }, 400);
    await request(`${pumpPath}/statuses`, { isOnline: 'yes' }, 400);
    await request(`${pumpPath}/alarms`, { alarmNumber: 2, alarmCode: 42, severityCode: 9 }, 400);
    await request(`${pumpPath}/dispenses`, { cycleNumber: 105, triggeredAt: 'yesterday' }, 400);
    await request(`${pumpPath}/dispenses`, { cycleNumber: 105, typo: true }, 400);
    await request('/pumps/9007199254740991/dispenses', { cycleNumber: 1 }, 404);
    assert.equal((await request(`${pumpPath}/dispenses`)).items.length, 4);
    const malformed = await fetch(base + '/pumps', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
    });
    assert.equal(malformed.status, 400);
  });

  await t.test('trace storage failure rolls back the dispense', async () => {
    const broken = createApp(db, 'http://localhost', {
      putRaw: store.putRaw.bind(store), readRaw: store.readRaw.bind(store),
      put: async () => { throw new Error('Simulated storage failure'); }, get: store.get.bind(store),
    }).listen(0, '127.0.0.1');
    await once(broken, 'listening');
    try {
      const addr = broken.address();
      assert.ok(addr && typeof addr !== 'string');
      const response = await fetch(`http://127.0.0.1:${addr.port}/api${pumpPath}/dispenses`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cycleNumber: 105, traces: [{
          channelKey: 'pressure', unit: 'psi', valueKind: 'measurement', values: ['1'],
          startOffsetMs: '0', sampleIntervalMs: '5',
        }] }),
      });
      assert.equal(response.status, 500);
      assert.equal((await request(`${pumpPath}/dispenses`)).items.length, 4);
    } finally {
      await new Promise<void>((resolve) => broken.close(() => resolve()));
    }
  });
});
