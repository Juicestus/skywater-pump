import assert from 'node:assert/strict'
import test from 'node:test'
import { exportFileName, localInput, toCsv, toRange } from '../src/exportData.ts'

test('CSV quotes only cells that need it and leaves missing values empty', () => {
  assert.equal(toCsv(['a', 'b'], [[1, null], ['x,y', 'say "hi"'], ['line\nbreak', '0.125']]),
    'a,b\r\n1,\r\n"x,y","say ""hi"""\r\n"line\nbreak",0.125\r\n')
})

test('file names keep the serial readable and carry the date range', () => {
  assert.equal(exportFileName('TRK30 2-1/R2.NEG', 'summaries', '2026-10-01T00:00', '2026-10-31T12:00'),
    'TRK30-2-1-R2-NEG_dispenses_2026-10-01_2026-10-31.csv')
  assert.equal(exportFileName('P1', 'traces', '2026-10-01T00:00', '2026-10-02T00:00'), 'P1_traces_2026-10-01_2026-10-02.csv')
})

test('ranges must be valid and in order, and round-trip through the local inputs', () => {
  assert.equal(toRange('2026-10-02T00:00', '2026-10-01T00:00'), null)
  assert.equal(toRange('2026-10-01T00:00', '2026-10-01T00:00'), null)
  assert.equal(toRange('', '2026-10-01T00:00'), null)
  const start = new Date(2026, 9, 1, 8, 30).getTime()
  assert.equal(localInput(start), '2026-10-01T08:30:00')
  assert.equal(localInput(start + 1_500), '2026-10-01T08:30:01', 'milliseconds are dropped, not rounded up')
  assert.deepEqual(toRange(localInput(start), localInput(start + 3_600_000)),
    { from: new Date(start).toISOString(), to: new Date(start + 3_600_000).toISOString() })
})
