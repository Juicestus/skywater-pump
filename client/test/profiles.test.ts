import assert from 'node:assert/strict'
import test from 'node:test'
import { getAllReferenceSamples, getAllSamples, getDispenses, getPumps, type SamplePage, type Trace } from '../src/api.ts'
import { alignLines } from '../src/chartData.ts'
import { axesFor, axisLabel, formatValue, scaleKey } from '../src/chartAxes.ts'
import { fullTrace, readingAt, toProfile, type Pump } from '../src/profiles.ts'

const metadata: Trace = {
  dispenseId: 12, channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement',
  sampleCount: 5003, startOffsetMs: '-2000', sampleIntervalMs: null, recordedAt: '2026-10-20T00:00:00Z',
}

test('summary requests stop at one page even when more history exists', async (t) => {
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    urls.push(input)
    return Response.json({ items: [], nextCursor: '99' })
  })
  await getPumps({ limit: 25, q: 'PUMP', chemical: 'NEG', hasDispenses: true })
  await getDispenses(3, { limit: 5 })
  assert.equal(urls.length, 2)
  assert.match(urls[0], /q=PUMP/)
  assert.match(urls[0], /hasDispenses=true/)
  assert.equal(urls[1], '/api/pumps/3/dispenses?limit=5')
  assert.ok(urls.every((url) => !url.includes('/samples')))
})

test('a selected trace loads every page and preserves exact decimal values, nulls, and irregular offsets', async (t) => {
  const original = {
    offsetsMs: Array.from({ length: metadata.sampleCount }, (_, index) => String(-2000 + index * index / 4)),
    values: Array.from({ length: metadata.sampleCount }, (_, index) => index === 100 ? null : `${index}.1234567890123456789`),
  }
  const starts: number[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input, 'http://test')
    assert.equal(url.pathname, '/api/dispenses/12/traces/dispense_pressure/samples')
    const startIndex = Number(url.searchParams.get('startIndex'))
    const end = Math.min(startIndex + Number(url.searchParams.get('limit')), metadata.sampleCount)
    starts.push(startIndex)
    return Response.json({
      trace: metadata, startIndex,
      offsetsMs: original.offsetsMs.slice(startIndex, end), values: original.values.slice(startIndex, end),
      nextStartIndex: end < metadata.sampleCount ? end : null,
    } satisfies SamplePage)
  })
  assert.deepEqual(await getAllSamples(12, metadata.channelKey), original)
  assert.deepEqual(starts, [0, 4096])
})

test('incomplete pages and non-advancing cursors fail instead of presenting a partial trace', async (t) => {
  for (const nextStartIndex of [null, 0, 10]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
      trace: metadata, startIndex: 0, offsetsMs: ['-2000'], values: ['1'], nextStartIndex,
    }))
    await assert.rejects(getAllSamples(12, metadata.channelKey), /Incomplete or inconsistent/)
    mock.mock.restore()
  }
})

test('removing a selected trace can cancel the remaining sample pages', async (t) => {
  const controller = new AbortController()
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    controller.abort()
    return Response.json({ trace: metadata, startIndex: 0, offsetsMs: ['-2000'], values: ['1'], nextStartIndex: 1 })
  })
  await assert.rejects(getAllSamples(12, metadata.channelKey, controller.signal), { name: 'AbortError' })
  assert.equal(requests, 1)
})

test('request concurrency is bounded and cancelled queued requests never download', async (t) => {
  const release: (() => void)[] = []
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    urls.push(input)
    await new Promise<void>((resolve) => release.push(resolve))
    return Response.json({ items: [], nextCursor: null })
  })
  const controller = new AbortController()
  const first = Array.from({ length: 6 }, (_, index) => getPumps({ q: String(index) }))
  const cancelled = getPumps({ q: 'cancelled' }, controller.signal)
  const last = getPumps({ q: 'last' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(urls.length, 6)
  controller.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  release.splice(0).forEach((resolve) => resolve())
  await new Promise((resolve) => setImmediate(resolve))
  release.splice(0).forEach((resolve) => resolve())
  await Promise.all([...first, last])
  assert.equal(urls.length, 7)
  assert.ok(urls.every((url) => !url.includes('cancelled')))
})

test('cycle numbers shared across pumps retain distinct dispense IDs and original sample times', () => {
  const pump: Pump = { id: 1, serial: 'P1', name: 'Pump', chemical: 'NEG', latest: null }
  const otherPump: Pump = { ...pump, id: 2, serial: 'P2' }
  const older = toProfile({ id: 10, pumpId: 1, cycleNumber: 900, triggeredAt: '2026-10-18T00:00:00Z' }, pump)
  const newer = toProfile({ id: 11, pumpId: 2, cycleNumber: 900, triggeredAt: '2026-10-19T00:00:00Z' }, otherPump)
  assert.notEqual(older.dispenseId, newer.dispenseId)
  const original = { offsetsMs: ['-20', '0', '7.25', '1000'], values: ['1.1234567890123456789', null, '3', '4'] }
  const trace = fullTrace(original)
  assert.deepEqual(trace.values, original.values)
  assert.deepEqual(trace.offsetsMs, original.offsetsMs)
  assert.equal(readingAt(trace, 0.00725), 3)
  assert.equal(readingAt(trace, 0), undefined)
  const aligned = alignLines([
    { times: trace.times, values: trace.readings },
    { times: [-0.01, 0.5], values: [8, 9] },
  ])
  assert.deepEqual(aligned[0], [-0.02, -0.01, 0, 0.00725, 0.5, 1])
  assert.equal(aligned[1][2], null)
  assert.equal(aligned[1][3], 3)
  assert.equal(aligned[1][5], 4)
})

test('recorded trace units reach axes and readings without relabeling or converting samples', () => {
  const source = { offsetsMs: ['-20', '0', '20'], values: ['0.125', '0.500', null] }
  const trace = fullTrace(source, 'ml')
  assert.equal(trace.unit, 'ml')
  assert.deepEqual(trace.values, source.values)
  assert.deepEqual(trace.readings, [0.125, 0.5, null])
  assert.equal(axisLabel({ axis: 'position', unit: trace.unit }), 'Position (ml)')
  assert.equal(formatValue(readingAt(trace, 0)!, 'position', trace.unit), '0.500 ml')
  assert.equal(formatValue(2, 'pressure', 'bar'), '2.00 bar')
  assert.equal(axisLabel({ axis: 'position', unit: null }), 'Position (unit not recorded)')
  assert.equal(formatValue(0.5, 'position', null), '0.500 (unit not recorded)')
  assert.equal(axisLabel({ axis: 'position', unit: 'fraction of stroke' }), 'Position (fraction of stroke)')
})

test('incompatible units use separate scales instead of sharing a mislabeled axis', () => {
  const axes = axesFor([
    { axis: 'pressure', unit: 'psi' }, { axis: 'pressure', unit: 'psi' },
    { axis: 'pressure', unit: 'bar' }, { axis: 'position', unit: 'ml' },
    { axis: 'position', unit: 'fraction of stroke' }, { axis: 'position', unit: null },
  ])
  assert.deepEqual(axes.map((axis) => axis.label), [
    'Pressure (psi)', 'Pressure (bar)', 'Position (ml)', 'Position (fraction of stroke)', 'Position (unit not recorded)',
  ])
  assert.equal(new Set(axes.map((axis) => axis.key)).size, 5)
  assert.notEqual(scaleKey({ axis: 'pressure', unit: null }), scaleKey({ axis: 'pressure', unit: 'unit not recorded' }))
})

test('reference pages must belong to the pinned version and channel and cannot silently return partial data', async (t) => {
  for (const [versionId, channelKey, sampleCount] of [[18, 'dispense_position', 1], [17, 'dispense_pressure', 1], [17, 'dispense_position', 2]] as const) {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
      versionId, trace: { channelKey, sampleCount }, startIndex: 0, offsetsMs: ['0'], values: ['0.5000'], nextStartIndex: null,
    }))
    await assert.rejects(getAllReferenceSamples(4, 17, 'dispense_position'), /Incomplete or inconsistent/)
    mock.mock.restore()
  }
})

test('sample responses must match the requested channel name', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    trace: { ...metadata, channelKey: 'fill_pressure', sampleCount: 1 },
    startIndex: 0, offsetsMs: ['0'], values: ['1'], nextStartIndex: null,
  }));
  await assert.rejects(getAllSamples(12, 'dispense_pressure'), /Incomplete or inconsistent/);
});

test('demo samples use the same channel-name route', async () => {
  const { mockGet } = await import('../src/mockApi.ts');
  const detail = mockGet('/dispenses/1', {}) as { traces: Trace[] };
  const trace = detail.traces[0];
  const page = mockGet(`/dispenses/1/traces/${trace.channelKey}/samples`, { limit: 2 }) as SamplePage;
  assert.equal(page.trace.channelKey, trace.channelKey);
  assert.equal(page.values.length, 2);
  assert.throws(() => mockGet('/dispenses/1/traces/missing_channel/samples', {}), /Trace not found/);
});
