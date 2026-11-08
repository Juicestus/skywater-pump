import assert from 'node:assert/strict'
import test from 'node:test'
import { getAllSamples, getDispenses, getTraces } from '../src/api.ts'
import { TRACE_HEADER, toCsv, traceRows } from '../src/exportData.ts'

test('coffee profiles and exports use channel-name sample routes without contacting the server', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Coffee must stay in the browser') })
  const { items: [shot] } = await getDispenses(-9, { limit: 1 })
  const { items: traces } = await getTraces(shot.id)
  assert.equal(traces.length, 4)
  const trace = traces[0]
  const samples = await getAllSamples(shot.id, trace.channelKey)
  assert.equal(samples.values.length, trace.sampleCount)
  assert.equal(samples.offsetsMs.at(-1), '30000')
  assert.ok(samples.values.includes('130.53'))
  const csv = toCsv(TRACE_HEADER, traceRows(shot, trace, samples))
  assert.equal(csv.trim().split('\r\n').length, trace.sampleCount + 1)
  assert.ok(csv.includes(',dispense_pressure,0,0,psi\r\n'))
  await assert.rejects(getAllSamples(shot.id, 'missing_channel'), /Out of coffee/)
})
