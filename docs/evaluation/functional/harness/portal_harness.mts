// Functional evaluation of the portal API (FC1-FC4) against the isolated local test database.
// Usage: see ../README.md. Run from server/ with the isolated test environment exported:
//   npx tsx ../docs/evaluation/functional/harness/portal_harness.mts <scratch dir> [--serve]
import { createRequire } from 'node:module';
import { readFile, writeFile, copyFile, rm, readdir, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// docs/evaluation/functional/harness/ -> repository root
const REPO = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
const S = process.argv[2];
const SERVE = process.argv.includes('--serve');
const require = createRequire(`${REPO}/server/package.json`);
const pg = require('pg');

const { environmentSettings, assertTarget } = await import(`${REPO}/server/src/config.ts`);
const { createDatabase } = await import(`${REPO}/server/src/db/client.ts`);
const { createApp } = await import(`${REPO}/server/src/app.ts`);
const { LocalCaptureObjectStore } = await import(`${REPO}/server/src/storage/object-store.ts`);
const { ingestBridge } = await import(`${REPO}/server/src/import/ingest-bridge.ts`);
const { readLocalBundle } = await import(`${REPO}/server/src/import/bridge-bundle.ts`);
const { exportChannels } = await import(`${REPO}/server/src/import/channel-mapping.ts`);

const config = environmentSettings();
assertTarget(config, 'test');
if (!config.connectionString.includes('127.0.0.1') || config.traceStore !== 'local') throw new Error('refusing: not the isolated target');
const { db, close } = await createDatabase(config);
const sql = new pg.Pool({ connectionString: config.connectionString });
const q = async (text: string, params: unknown[] = []) => (await sql.query(text, params)).rows;

let errorsLogged = 0;
const origError = console.error;
console.error = (...args: unknown[]) => { errorsLogged++; origError('[server console.error]', ...args); };

type Srv = { base: string; stop: () => Promise<void> };
async function serve(store = new LocalCaptureObjectStore(`${S}/store`), port = 0): Promise<Srv> {
  const app = createApp(db, 'http://localhost:5173', store);
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => resolve({
      base: `http://127.0.0.1:${(server.address() as { port: number }).port}/api`,
      stop: () => new Promise((r) => server.close(() => r())),
    }));
  });
}
let srv = await serve();
async function api(path: string, init?: RequestInit, base = srv.base) {
  const res = await fetch(base + path, init);
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}
const post = (path: string, body: unknown, raw = false) => api(path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body),
});
async function listAll(path: string, limit = 200, extra = '') {
  const items: any[] = [];
  let cursor: number | null = null;
  for (let guard = 0; guard < 10000; guard++) {
    const r = await api(`${path}?limit=${limit}${extra}${cursor ? `&cursor=${cursor}` : ''}`);
    if (r.status !== 200) throw new Error(`${path} -> ${r.status} ${JSON.stringify(r.body)}`);
    items.push(...r.body.items);
    cursor = r.body.nextCursor;
    if (!cursor) return items;
  }
  throw new Error('pagination did not terminate');
}

// deterministic RNG
let seed = 20261117;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
const shuffle = <T>(xs: T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const results: any = { fc1: {}, fc2: {}, fc3: {}, fc4: [], d6: [], notes: [] };
const fc4 = (id: string, condition: string, expected: string, observed: string, handled: boolean, flagged: string) => {
  results.fc4.push({ id, fc: 'FC4', condition, expected, observed, handled, flagged });
  console.log(`[${handled ? 'PASS' : 'FAIL'}] ${id} ${condition}: ${observed}`);
};

// start from the bridge harness output only, so the run is repeatable
await q(`delete from alarm_event where pump_id in (select pump_id from pump where serial_number not like 'SIM-%')`);
await q(`delete from pump_status where pump_id in (select pump_id from pump where serial_number not like 'SIM-%')`);
await q(`delete from dispense where pump_id in (select pump_id from pump where serial_number not like 'SIM-%')`);
await q(`delete from pump where serial_number not like 'SIM-%'`);

// ---------------------------------------------------------------- replayed sponsor captures (ingest path)
const FIX = `${REPO}/server/test/fixtures`;
const ingested: Record<string, any> = {};
for (const cycle of [74645, 74643, 74644]) {  // deliberately out of order
  const bundle = await readLocalBundle(`${FIX}/bridge-8122fd5`, `ML08333/${cycle}/dispense.json`);
  ingested[`ML08333/${cycle}`] = { result: await ingestBridge(db, bundle, srv && new LocalCaptureObjectStore(`${S}/store`)),
    source: JSON.parse(bundle.dispenseJson.toString()), csv: bundle.traceCsv.toString() };
}
{
  const bundle = await readLocalBundle(`${FIX}/bridge-f477ae9`, 'tables/dispense/INTEGRATION-MOCK_119998.json');
  ingested['INTEGRATION-MOCK/119998'] = { result: await ingestBridge(db, bundle, new LocalCaptureObjectStore(`${S}/store`)),
    source: JSON.parse(bundle.dispenseJson.toString()), csv: bundle.traceCsv.toString() };
}
console.log('ingested', Object.fromEntries(Object.entries(ingested).map(([k, v]) => [k, v.result.status])));

// ---------------------------------------------------------------- synthetic fleet (API write path)
const DAY = 86_400_000;
const BASE = Date.UTC(2026, 7, 1);
const syn: { id: number; serial: string; dispenses: any[]; alarms: any[] }[] = [];
const synTraces: Record<number, any[]> = {};
let deviations = 0;
for (let p = 1; p <= 6; p++) {
  const serial = `SYN-0${p}`;
  const pump = await post('/pumps', { serialNumber: serial, pumpName: `TRK40 ${p}-1 R1.SYN`, toolName: 'TRK40', resistName: 'Synthetic Resist' });
  const times = Array.from({ length: 150 }, () => BASE + Math.floor(rnd() * 90 * DAY));
  for (let k = 0; k < 15; k++) times[Math.floor(rnd() * 150)] = times[Math.floor(rnd() * 150)];  // timestamp ties
  times.sort((a, b) => a - b);
  const planned = times.map((t, i) => {
    const deviant = rnd() < 0.05;
    if (deviant) deviations++;
    return { cycleNumber: 1000 + i, triggeredAt: new Date(t).toISOString(), recipeNumber: pick([1, 2, 3]),
      pressureMatchPct: deviant ? (60 + rnd() * 15).toFixed(1) : (97 + rnd() * 3).toFixed(1),
      flowMatchPct: (96 + rnd() * 4).toFixed(1), confirmationPct: deviant ? 71 : 98, deviant };
  });
  const dispenses: any[] = [];
  for (const d of shuffle(planned)) {
    const { deviant, ...body } = d;
    let traces: any[] | undefined;
    if (rnd() < 0.1) {
      const n = 600;
      const values = Array.from({ length: n }, (_, i) => (i > 200 && i < 210) ? null : (10 + 5 * Math.sin(i / 40) + rnd()).toFixed(2));
      const irregular = rnd() < 0.5;
      traces = [
        { channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement', values,
          ...(irregular ? { offsetsMs: Array.from({ length: n }, (_, i) => String(-2000 + i * 5 + (i % 7 === 0 ? 0.5 : 0))) }
            : { startOffsetMs: '-2000', sampleIntervalMs: '5' }) },
        { channelKey: 'flow_rate', unit: 'ml/s', valueKind: 'measurement', values: values.map((v) => v === null ? null : (Number(v) / 10).toFixed(3)),
          startOffsetMs: '-2000', sampleIntervalMs: '5' },
      ];
    }
    const r = await post(`/pumps/${pump.body.id}/dispenses`, traces ? { ...body, traces } : body);
    if (r.status !== 201) throw new Error(`seed failed ${r.status} ${JSON.stringify(r.body)}`);
    dispenses.push({ ...d, id: r.body.id, t: Date.parse(d.triggeredAt) });
    if (traces) synTraces[r.body.id] = traces;
  }
  const alarms: any[] = [];
  for (let a = 0; a < 10; a++) {
    const t = BASE + Math.floor((0.1 + rnd() * 0.9) * 90 * DAY);
    const r = await post(`/pumps/${pump.body.id}/alarms`, { alarmNumber: 800 + a, alarmCode: pick([2101, 1305, 4410]), severityCode: pick([1, 2, 3]),
      occurredAt: new Date(t).toISOString(), cycleNumber: 0 });
    if (r.status !== 201) throw new Error(`alarm failed ${JSON.stringify(r.body)}`);
    alarms.push({ id: r.body.id, t });
  }
  syn.push({ id: pump.body.id, serial, dispenses, alarms });
}
console.log('synthetic fleet seeded:', syn.length, 'pumps,', syn.reduce((n, p) => n + p.dispenses.length, 0), 'dispenses,',
  syn.reduce((n, p) => n + p.alarms.length, 0), 'alarms,', deviations, 'injected deviations');

// ---------------------------------------------------------------- FC1 data correctness
function parseCsv(text: string) {
  // independent of the server's parser: these files never quote a comma, so a plain split is exact
  const split = (l: string) => l.split(',').map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.length);
  const start = lines.findIndex((l) => split(l)[0] === 'Time(sec)');
  const cols = split(lines[start]).filter((c, i, a) => !(c === '' && i === a.length - 1));
  const rows = lines.slice(start + 1).map(split);
  return { cols, rows };
}
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const sameValue = (a: unknown, b: unknown) => (a === null || a === undefined || a === '') ? (b === null || b === undefined || b === '')
  : (b === null || b === undefined) ? false
    : (typeof a === 'string' && isNaN(Number(a))) || typeof a === 'boolean' ? (Date.parse(String(a)) && Date.parse(String(b)) ? Date.parse(String(a)) === Date.parse(String(b)) : String(a) === String(b))
      : Number(a) === Number(b);
const FIELDS = ['cycle_number', 'triggered_at', 'recipe_number', 'job_info', 'reference_cycle_number', 'sample_interval_ms', 'sample_count',
  'start_of_cycle_sample', 'dispense_end_sample', 'filtration_end_sample', 'fill_end_sample', 'end_of_cycle_sample', 'recipe_title',
  'dispense_volume_setpoint_ul', 'dispense_volume_measured_ml', 'confirmation_pct', 'ready_pressure_psi', 'reference_ready_pressure_psi',
  'header_available', 'blank_traces', 'reconstructed', 'cycles_behind'];

async function allSamples(dispenseId: number, channelKey: string, base = srv.base) {
  const values: any[] = []; const offsets: any[] = [];
  let start: number | null = 0;
  while (start !== null) {
    const r = await api(`/dispenses/${dispenseId}/traces/${channelKey}/samples?startIndex=${start}&limit=4096`, undefined, base);
    if (r.status !== 200) return { status: r.status, body: r.body };
    values.push(...r.body.values); offsets.push(...r.body.offsetsMs);
    start = r.body.nextStartIndex;
  }
  return { status: 200, values, offsets };
}

const fc1 = { points: 0, pointMismatch: 0, offsetMismatch: 0, gridMismatch: 0, unitMismatch: 0, fields: 0, fieldMismatch: 0,
  dispenses: 0, bySource: {} as Record<string, any>, mismatches: [] as any[], traceable: 0, traceableOf: 0 };
const bump = (src: string, key: string, n = 1) => { fc1.bySource[src] ??= { dispenses: 0, points: 0, pointMismatch: 0, fields: 0, fieldMismatch: 0 }; fc1.bySource[src][key] += n; };

const pumps = await listAll('/pumps');
const pumpDispenses: Record<number, any[]> = {};
for (const pump of pumps) {
  const dispenses = await listAll(`/pumps/${pump.id}/dispenses`);
  pumpDispenses[pump.id] = dispenses;
  for (const summary of dispenses) {
    const [row] = await q('select trace_object_uri, raw_bundle_sha256 from dispense where dispense_id=$1', [summary.id]);
    const detail = (await api(`/dispenses/${summary.id}`)).body;
    let src: string; let sourceRow: any = null; let csvText: string | null = null;
    if (pump.serialNumber.startsWith('SIM-')) {
      src = 'bridge (simulated pumps, direct writer)';
      sourceRow = JSON.parse(await readFile(`${S}/bridge-out/tables/dispense/${pump.serialNumber}_${summary.cycleNumber}.json`, 'utf8'));
      csvText = await readFile(`${S}/store/${row.trace_object_uri.slice('local:///'.length)}`, 'utf8');
    } else if (pump.serialNumber.startsWith('SYN-')) {
      src = 'synthetic (API write path)';
    } else {
      src = 'replayed sponsor/bridge captures (ingest path)';
      const key = `${pump.serialNumber}/${summary.cycleNumber}`;
      sourceRow = ingested[key].source; csvText = ingested[key].csv;
    }
    fc1.dispenses++; bump(src, 'dispenses');
    // D2 traceability: a raw record behind every displayed dispense
    if (!pump.serialNumber.startsWith('SYN-')) {
      fc1.traceableOf++;
      const path = row.trace_object_uri?.slice('local:///'.length).split('#')[0];
      if (path && existsSync(`${S}/store/${path}`)) fc1.traceable++;
    }
    if (sourceRow) {
      for (const f of FIELDS) {
        if (!(f in sourceRow)) continue;
        const a = sourceRow[f]; const b = detail[camel(f)];
        const ok = Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b) : sameValue(a, b);
        fc1.fields++; bump(src, 'fields');
        if (!ok) { fc1.fieldMismatch++; bump(src, 'fieldMismatch'); fc1.mismatches.push({ dispense: summary.id, serial: pump.serialNumber, field: f, source: a, api: b }); }
      }
    }
    const expected: Record<string, { values: (string | null)[]; offsets: number[]; unit: string | null }> = {};
    if (csvText) {
      const { cols, rows } = parseCsv(csvText);
      cols.slice(1).forEach((title, c) => {
        const m = (exportChannels as any)[title];
        expected[m.channelKey] = { unit: m.unit, values: rows.map((r) => r[c + 1]?.trim() || null), offsets: rows.map((r) => Number(r[0]) * 1000) };
      });
    } else if (synTraces[summary.id]) {
      for (const t of synTraces[summary.id]) {
        expected[t.channelKey] = { unit: t.unit, values: t.values,
          offsets: t.offsetsMs ? t.offsetsMs.map(Number) : t.values.map((_: unknown, i: number) => Number(t.startOffsetMs) + i * Number(t.sampleIntervalMs)) };
      }
    }
    for (const [channelKey, exp] of Object.entries(expected)) {
      // the bridge leaves undecodable traces blank; the portal must not invent values for them
      const trace = detail.traces.find((t: any) => t.channelKey === channelKey);
      if (!trace) { fc1.mismatches.push({ dispense: summary.id, channelKey, problem: 'channel missing from API' }); fc1.pointMismatch += exp.values.length; continue; }
      if (trace.unit !== exp.unit) fc1.unitMismatch++;
      const got = await allSamples(summary.id, channelKey);
      if (got.status !== 200) { fc1.mismatches.push({ dispense: summary.id, channelKey, status: got.status }); fc1.pointMismatch += exp.values.length; continue; }
      for (let i = 0; i < exp.values.length; i++) {
        fc1.points++; bump(src, 'points');
        if (!sameValue(exp.values[i], got.values![i])) {
          fc1.pointMismatch++; bump(src, 'pointMismatch');
          if (fc1.mismatches.length < 50) fc1.mismatches.push({ dispense: summary.id, channelKey, i, source: exp.values[i], api: got.values![i] });
        }
        if (Math.abs(Number(got.offsets![i]) - exp.offsets[i]) > 1e-6) fc1.offsetMismatch++;
        if (detail.sampleIntervalMs && detail.startOfCycleSample != null
          && Math.abs(Number(got.offsets![i]) - (i - detail.startOfCycleSample) * detail.sampleIntervalMs) > 1e-6) fc1.gridMismatch++;
      }
      if (got.values!.length !== exp.values.length) { fc1.pointMismatch++; fc1.mismatches.push({ dispense: summary.id, channelKey, lengths: [exp.values.length, got.values!.length] }); }
    }
  }
}
results.fc1 = fc1;

// coupled pumps: SIM-P1 and SIM-P2 dispense at the same true moments; SIM-P2's clock runs 37 s fast
{
  const byCycle = (serial: string) => Object.fromEntries(pumpDispenses[pumps.find((p: any) => p.serialNumber === serial).id].map((d) => [d.cycleNumber, d]));
  const a = byCycle('SIM-P1'); const b = byCycle('SIM-P2');
  const common = Object.keys(a).filter((c) => b[c]);
  const absDiff = common.map((c) => (Date.parse(b[c].triggeredAt) - Date.parse(a[c].triggeredAt)) / 1000);
  let relEqual = 0; let relCompared = 0;
  for (const c of common.slice(0, 4)) {
    const sa = await allSamples(a[c].id, 'dispense_pressure'); const sb = await allSamples(b[c].id, 'dispense_pressure');
    sa.offsets!.forEach((o: any, i: number) => { relCompared++; if (Number(o) === Number(sb.offsets![i])) relEqual++; });
  }
  const p2 = (await api(`/pumps/${pumps.find((p: any) => p.serialNumber === 'SIM-P2').id}`)).body;
  results.fc1.coupled = { commonCycles: common.length, absoluteOffsetSeconds: [...new Set(absDiff)], relativeAxisPointsCompared: relCompared,
    relativeAxisPointsEqual: relEqual, apiPumpClockOffsetSec: p2.pumpClockOffsetSec };
  console.log('coupled pumps', results.fc1.coupled);
}
console.log('FC1', { dispenses: fc1.dispenses, points: fc1.points, pointMismatch: fc1.pointMismatch, offsetMismatch: fc1.offsetMismatch,
  gridMismatch: fc1.gridMismatch, fields: fc1.fields, fieldMismatch: fc1.fieldMismatch, traceable: `${fc1.traceable}/${fc1.traceableOf}` });

// ---------------------------------------------------------------- FC2 retrieval
const fc2: any = { listings: 0, listingFailures: 0, windows: 0, windowFailures: 0, prefault: 0, prefaultFailures: 0, prefaultDispenses: 0,
  prefaultTraceFetches: 0, prefaultTraceFailures: 0, alarmsStored: 0, alarmsRetrieved: 0, boundary: [], failures: [] };
const ids = (xs: any[]) => xs.map((x) => x.id).sort((x, y) => x - y).join(',');
const inRange = (ds: any[], from: number, to: number) => ds.filter((d) => d.t >= from && d.t < to);
for (const p of syn) {
  for (const limit of [1, 7, 50, 200]) {
    const got = await listAll(`/pumps/${p.id}/dispenses`, limit);
    fc2.listings++;
    const sorted = got.every((d, i) => i === 0 || Date.parse(got[i - 1].triggeredAt) > Date.parse(d.triggeredAt)
      || (Date.parse(got[i - 1].triggeredAt) === Date.parse(d.triggeredAt) && got[i - 1].id > d.id));
    if (ids(got) !== ids(p.dispenses) || got.length !== p.dispenses.length || !sorted) { fc2.listingFailures++; fc2.failures.push({ pump: p.serial, limit, got: got.length }); }
  }
  for (let w = 0; w < 25; w++) {
    const a = BASE + Math.floor(rnd() * 90 * DAY); const span = Math.floor(rnd() * 20 * DAY) + 1;
    const from = w < 3 ? pick(p.dispenses).t : a;  // windows starting exactly on a stored timestamp
    const to = w >= 3 && w < 6 ? pick(p.dispenses).t + 0 : from + span;
    if (to <= from) continue;
    const got = await listAll(`/pumps/${p.id}/dispenses`, 13, `&from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`);
    fc2.windows++;
    if (ids(got) !== ids(inRange(p.dispenses, from, to))) { fc2.windowFailures++; fc2.failures.push({ pump: p.serial, from, to }); }
  }
  for (const alarm of p.alarms) for (const hours of [6, 72]) {
    const from = alarm.t - hours * 3600_000;
    const got = await listAll(`/pumps/${p.id}/dispenses`, 50, `&from=${new Date(from).toISOString()}&to=${new Date(alarm.t).toISOString()}`);
    fc2.prefault++;
    const exp = inRange(p.dispenses, from, alarm.t);
    fc2.prefaultDispenses += exp.length;
    if (ids(got) !== ids(exp)) { fc2.prefaultFailures++; fc2.failures.push({ pump: p.serial, alarm: alarm.id }); }
    for (const d of got) if (synTraces[d.id]) {
      fc2.prefaultTraceFetches++;
      const t = await api(`/dispenses/${d.id}/traces`);
      if (t.status !== 200 || t.body.items.length !== 2) fc2.prefaultTraceFailures++;
    }
  }
  const alarms = await listAll(`/pumps/${p.id}/alarms`, 3);
  fc2.alarmsStored += p.alarms.length;
  fc2.alarmsRetrieved += alarms.filter((a) => p.alarms.some((b) => b.id === a.id)).length;
}
// windows widened to the 6-hour pre-fault convention but over a whole day too
// the bridge-written pumps: everything the bridge stored is listed
for (const pump of pumps.filter((p: any) => !p.serialNumber.startsWith('SYN-'))) {
  const stored = await q('select dispense_id as id from dispense where pump_id=$1', [pump.id]);
  fc2.listings++;
  if (ids(stored) !== ids(pumpDispenses[pump.id])) { fc2.listingFailures++; fc2.failures.push({ pump: pump.serialNumber }); }
}
{
  const p = syn[0]; const d = p.dispenses[10];
  const inc = await listAll(`/pumps/${p.id}/dispenses`, 50, `&from=${new Date(d.t).toISOString()}&to=${new Date(d.t + 1).toISOString()}`);
  const exc = await listAll(`/pumps/${p.id}/dispenses`, 50, `&from=${new Date(d.t - 1).toISOString()}&to=${new Date(d.t).toISOString()}`);
  fc2.boundary.push({ case: 'from is inclusive', ok: inc.some((x) => x.id === d.id) }, { case: 'to is exclusive', ok: !exc.some((x) => x.id === d.id) });
  const alarmRange = await api(`/pumps/${p.id}/alarms?from=${new Date(BASE).toISOString()}&to=${new Date(BASE + 90 * DAY).toISOString()}`);
  fc2.alarmDateRangeQuery = { status: alarmRange.status, message: alarmRange.body?.message };
  const reversed = await api(`/pumps/${p.id}/dispenses?from=${new Date(BASE + DAY).toISOString()}&to=${new Date(BASE).toISOString()}`);
  fc2.reversedRange = reversed.status;
}
fc2.ties = syn.reduce((n, p) => n + p.dispenses.length - new Set(p.dispenses.map((d: any) => d.t)).size, 0);
results.fc2 = fc2;
console.log('FC2', { ...fc2, failures: fc2.failures.length });

// ---------------------------------------------------------------- FC3 alerting
{
  const probe: Record<string, number> = {};
  for (const path of ['/alerts', '/alarms', '/events', `/pumps/${syn[0].id}/alerts`, `/pumps/${syn[0].id}/events`, `/pumps/${syn[0].id}/limits`]) {
    probe[path.replace(String(syn[0].id), ':id')] = (await api(path)).status;
  }
  const configure = await api(`/pumps/${syn[0].id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pressureMatchMinPct: 90 }) });
  const simAlarms = await q(`select count(*)::int n from alarm_event a join pump p using (pump_id) where p.serial_number like 'SIM-%'`);
  results.fc3 = {
    injectedAlarms: syn.reduce((n, p) => n + p.alarms.length, 0),
    alarmsStoredAndRetrievableByApi: fc2.alarmsRetrieved,
    mockPumpAlarmsHeld: 2 * 3, mockPumpAlarmsCollectedByBridge: simAlarms[0].n,
    injectedDeviations: deviations, alertEndpoints: probe,
    configureRange: { status: configure.status, message: configure.body?.message },
  };
  console.log('FC3', results.fc3);
}

// ---------------------------------------------------------------- FC4 portal-side robustness
// duplicates through the ingest path
{
  const before = (await q('select count(*)::int n from dispense'))[0].n;
  const bundle = await readLocalBundle(`${FIX}/bridge-8122fd5`, 'ML08333/74645/dispense.json');
  const again = await ingestBridge(db, bundle, new LocalCaptureObjectStore(`${S}/store`));
  const after = (await q('select count(*)::int n from dispense'))[0].n;
  fc4('P1', 'identical capture imported twice (ingest path)', "status 'duplicate', no new row", `status=${again.status}, rows ${before}->${after}`,
    again.status === 'duplicate' && before === after, 'import result reports duplicate');

  const csv = bundle.traceCsv.toString().split('\n');
  const idx = csv.findIndex((l) => l.startsWith('Time(sec)')) + 50;
  const cells = csv[idx].split(','); cells[1] = String(Number(cells[1]) + 1.25); csv[idx] = cells.join(',');
  const detailBefore = (await api(`/dispenses/${ingested['ML08333/74645'].result.dispenseId}/traces/dispense_pressure/samples?startIndex=0&limit=200`)).body.values;
  let conflict = '';
  try { await ingestBridge(db, { ...bundle, traceCsv: Buffer.from(csv.join('\n')) }, new LocalCaptureObjectStore(`${S}/store`)); }
  catch (error) { conflict = `${(error as Error).constructor.name}: ${(error as Error).message}`; }
  const detailAfter = (await api(`/dispenses/${ingested['ML08333/74645'].result.dispenseId}/traces/dispense_pressure/samples?startIndex=0&limit=200`)).body.values;
  fc4('P2', 'conflicting capture for an existing pump/cycle (ingest path)', 'rejected, original kept, candidate archived',
    `${conflict.slice(0, 120)}; original unchanged=${JSON.stringify(detailBefore) === JSON.stringify(detailAfter)}`,
    !!conflict && JSON.stringify(detailBefore) === JSON.stringify(detailAfter), 'import error names the conflicting dispense and archive hash');

  const ml = pumps.find((p: any) => p.serialNumber === 'ML08333');
  const latest = (await api(`/pumps/${ml.id}/dispenses?limit=1`)).body.items[0];
  fc4('P3', 'captures imported out of order (74645, 74643, 74644)', 'latest view shows 74645', `latest cycle=${latest.cycleNumber}`,
    latest.cycleNumber === 74645, 'n/a (ordering by trigger time)');

  const p = syn[0];
  const newest = (await api(`/pumps/${p.id}/dispenses?limit=1`)).body.items[0];
  const late = await post(`/pumps/${p.id}/dispenses`, { cycleNumber: 999, triggeredAt: new Date(BASE - DAY).toISOString() });
  const newest2 = (await api(`/pumps/${p.id}/dispenses?limit=1`)).body.items[0];
  p.dispenses.push({ id: late.body.id, t: BASE - DAY });
  fc4('P4', 'older dispense arrives after newer ones (API write path)', 'latest view unchanged', `latest before=${newest.id}, after=${newest2.id}`,
    newest.id === newest2.id, 'n/a');
}
// malformed writes
{
  const p = syn[1];
  const count = async () => (await q('select (select count(*) from dispense)::int + (select count(*) from alarm_event)::int + (select count(*) from dispense_trace)::int n'))[0].n;
  const before = await count();
  const cases: [string, () => Promise<{ status: number; body: any }>, number[]][] = [
    ['unparseable timestamp', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5001, triggeredAt: '17/11/2026 10:00' }), [400]],
    ['timestamp without time zone', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5002, triggeredAt: '2026-11-17T10:00:00' }), [400]],
    ['NaN measurement', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5003, confirmationPct: 'NaN' }), [400]],
    ['negative sample count', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5004, sampleCount: -5 }), [400]],
    ['unknown field', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5005, pressure: 12 }), [400]],
    ['truncated JSON body', () => post(`/pumps/${p.id}/dispenses`, '{"cycleNumber": 5006, "triggeredAt": "2026-1', true), [400]],
    ['duplicate pump/cycle', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: p.dispenses[0].cycleNumber }), [409]],
    ['trace offsets/values length mismatch', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5007, traces: [{ channelKey: 'flow_rate', unit: 'ml/s', valueKind: 'measurement', values: ['1', '2', '3'], offsetsMs: ['0', '5'] }] }), [400]],
    ['non-numeric trace value', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5008, traces: [{ channelKey: 'flow_rate', unit: 'ml/s', valueKind: 'measurement', values: ['1', 'abc'], startOffsetMs: '0', sampleIntervalMs: '5' }] }), [400]],
    ['decreasing explicit offsets', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5009, traces: [{ channelKey: 'flow_rate', unit: 'ml/s', valueKind: 'measurement', values: ['1', '2'], offsetsMs: ['5', '0'] }] }), [400]],
    ['alarm severity out of range', () => post(`/pumps/${p.id}/alarms`, { alarmNumber: 1, alarmCode: 1, severityCode: 9 }), [400]],
    ['record for unknown pump', () => post(`/pumps/99999/dispenses`, { cycleNumber: 1 }), [404]],
    ['phase index beyond sample count', () => post(`/pumps/${p.id}/dispenses`, { cycleNumber: 5010, sampleCount: 100, dispenseEndSample: 150 }), [400]],
  ];
  const outcomes = [];
  for (const [name, run, expect] of cases) { const r = await run(); outcomes.push({ name, status: r.status, ok: expect.includes(r.status), message: r.body?.message }); }
  const after = await count();
  const ok = outcomes.filter((o) => o.ok).length;
  for (const o of outcomes) {
    fc4(`P5-${outcomes.indexOf(o) + 1}`, `malformed write: ${o.name}`, 'rejected with 4xx, nothing stored', `HTTP ${o.status} "${o.message}"`, o.ok, 'HTTP error to the writer; not logged by the server');
  }
  fc4('P5-stored', 'malformed writes leave no partial records', 'row count unchanged', `rows ${before}->${after}`, before === after, 'n/a');
  void ok;
}
// malformed or missing stored trace CSVs, each read by a fresh store so no cached copy can mask the damage
{
  const sim = pumps.find((p: any) => p.serialNumber === 'SIM-P3');
  const target = pumpDispenses[sim.id][0];
  const [{ trace_object_uri: uri }] = await q('select trace_object_uri from dispense where dispense_id=$1', [target.id]);
  const file = `${S}/store/${uri.slice('local:///'.length)}`;
  const original = await readFile(file, 'utf8');
  const lines = original.split('\n');
  const mut = (f: (l: string[]) => string[]) => f([...lines]).join('\n');
  const corruptions: [string, string | null][] = [
    ['truncated file (last 300 samples missing)', mut((l) => l.slice(0, l.length - 301))],
    ['non-numeric value in a sample', mut((l) => { const c = l[500].split(','); c[1] = 'x1'; l[500] = c.join(','); return l; })],
    ['row with a missing column', mut((l) => { l[700] = l[700].split(',').slice(0, -2).join(','); return l; })],
    ['time column out of step with the sample interval', mut((l) => { const c = l[900].split(','); c[0] = String(Number(c[0]) + 0.003); l[900] = c.join(','); return l; })],
    ['unknown channel in header', mut((l) => { l[0] = l[0].replace('Fill Pressure (psi)', 'Mystery (psi)'); return l; })],
    ['empty file', ''],
    ['file missing', null],
  ];
  for (const [name, content] of corruptions) {
    if (content === null) await rm(file); else await writeFile(file, content);
    const fresh = await serve(new LocalCaptureObjectStore(`${S}/store`));
    const errs = errorsLogged;
    const r = await api(`/dispenses/${target.id}/traces/dispense_pressure/samples?limit=10`, undefined, fresh.base);
    const list = await api(`/pumps/${sim.id}/dispenses?limit=200`, undefined, fresh.base);
    await fresh.stop();
    fc4(`P6-${corruptions.findIndex((c) => c[0] === name) + 1}`, `stored trace CSV: ${name}`, 'trace flagged unavailable, no values shown',
      `HTTP ${r.status} "${r.body?.message}" traceStatus=${r.body?.traceStatus}; dispense still listed=${list.body.items.some((d: any) => d.id === target.id)}; server log lines=${errorsLogged - errs}`,
      r.status === 503 && !r.body?.values, 'API 503 + UI "Could not load trace"; no server-side log entry');
    await writeFile(file, original);
  }
  // integrity: a plausible but altered value in storage
  const alter = mut((l) => { const c = l[1000].split(','); c[1] = String(Number(c[1]) + 1.5); l[1000] = c.join(','); return l; });
  await writeFile(file, alter);
  let fresh = await serve(new LocalCaptureObjectStore(`${S}/store`));
  const direct = await api(`/dispenses/${target.id}/traces/dispense_pressure/samples?startIndex=999&limit=1`, undefined, fresh.base);
  await fresh.stop(); await writeFile(file, original);
  const ingestedId = ingested['ML08333/74644'].result.dispenseId;
  const [{ trace_object_uri: iuri }] = await q('select trace_object_uri from dispense where dispense_id=$1', [ingestedId]);
  const ifile = `${S}/store/${iuri.slice('local:///'.length).split('#')[0]}`;
  const ioriginal = await readFile(ifile, 'utf8');
  const il = ioriginal.split('\n'); const k = il.findIndex((l) => l.startsWith('Time(sec)')) + 1000;
  const ic = il[k].split(','); ic[1] = String(Number(ic[1]) + 1.5); il[k] = ic.join(',');
  await writeFile(ifile, il.join('\n'));
  fresh = await serve(new LocalCaptureObjectStore(`${S}/store`));
  const hashed = await api(`/dispenses/${ingestedId}/traces/dispense_pressure/samples?startIndex=999&limit=1`, undefined, fresh.base);
  await fresh.stop(); await writeFile(ifile, ioriginal);
  results.integrity = {
    directWriterAlteredValue: { status: direct.status, served: direct.body?.values?.[0], original: lines[1000].split(',')[1] },
    ingestAlteredValue: { status: hashed.status, message: hashed.body?.message },
  };
  console.log('integrity', results.integrity);
}
// stale / offline pump (T5)
{
  const pump = await post('/pumps', { serialNumber: 'SYN-STALE', pumpName: 'TRK40 9-9 R1.SYN', resistName: 'Synthetic Resist' });
  await post(`/pumps/${pump.body.id}/dispenses`, { cycleNumber: 1, triggeredAt: new Date(Date.now() - 5 * DAY).toISOString() });
  await post(`/pumps/${pump.body.id}/statuses`, { isOnline: false, statusCode: 0 });
  const listed = (await listAll('/pumps')).find((p: any) => p.id === pump.body.id);
  const flagKeys = Object.keys(listed).concat(Object.keys(listed.latestDispense ?? {})).filter((k) => /stale|online|age|fresh|gap|offline/i.test(k));
  results.stale = { pumpId: pump.body.id, latestDispenseAt: listed.latestDispense.triggeredAt, stalenessFieldsInPumpListing: flagKeys };
  fc4('P7', 'pump silent for 5 days and reported offline', 'pump flagged stale/offline', `staleness fields in API listing: ${JSON.stringify(flagKeys)}; offline status stored but not read by the client`,
    flagKeys.length > 0, 'none (UI shows the last dispense date only)');
}
// D6 isolation guards
{
  const guard = (name: string, env: Record<string, string>, purpose?: 'test' | 'import') => {
    try { const c = environmentSettings(env as any); if (purpose) assertTarget(c, purpose); return { name, refused: false }; }
    catch (error) { return { name, refused: true, reason: (error as Error).message }; }
  };
  const base = { DB_CONNECTION_MODE: 'direct', TRACE_STORE: 'local' };
  results.d6 = [
    guard('test run pointed at a _prod database', { ...base, APP_ENV: 'test', DATABASE_URL: 'postgresql://u@h/skywater_prod' }),
    guard('test run with the prod/ object prefix', { ...base, APP_ENV: 'test', DATABASE_URL: 'postgresql://u@h/skywater_test', GCS_PREFIX: 'prod/' }),
    guard('test harness against APP_ENV=prod', { ...base, APP_ENV: 'prod', DATABASE_URL: 'postgresql://u@h/skywater_prod' }, 'test'),
    guard('import into APP_ENV=prod', { ...base, APP_ENV: 'prod', DATABASE_URL: 'postgresql://u@h/skywater_prod' }, 'import'),
  ];
  console.log('D6', results.d6);
}
results.serverErrorsLogged = errorsLogged;
await writeFile(`${S}/results/portal.json`, JSON.stringify(results, null, 1));
console.log('written', `${S}/results/portal.json`);

if (SERVE) {
  await srv.stop();
  srv = await serve(new LocalCaptureObjectStore(`${S}/store`), 5001);
  console.log('serving test data on', srv.base, 'stale pump id', results.stale.pumpId, 'alarm pump id', syn[0].id);
} else {
  await srv.stop(); await sql.end(); await close();
}
void copyFile; void readdir; void mkdir; void join;
