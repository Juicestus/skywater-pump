// Checks the ?demo=2 user-study data still gives the answers in docs/user-evaluation/answer-key.md.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Dispense, DispenseSummary, Page, Pump, SamplePage } from '../src/api.ts'
import { mockGet } from '../src/studyMockApi.ts'
import { DISPENSES_PER_PUMP, STUDY_ANSWERS, STUDY_PUMPS } from '../src/studyMockProfiles.ts'

const pumpBySerial = (serial: string) => {
  const { items } = mockGet('/pumps', { q: serial }) as Page<Pump>
  assert.equal(items.length, 1, `exactly one pump matches ${serial}`)
  return items[0]
}
const dispenses = (serial: string, limit = 1000) =>
  (mockGet(`/pumps/${pumpBySerial(serial).id}/dispenses`, { limit }) as Page<DispenseSummary>).items
const samples = (dispenseId: number, channel: string) =>
  (mockGet(`/dispenses/${dispenseId}/traces/${channel}/samples`, { limit: 100_000 }) as SamplePage).values.map(Number)

test('every pump has enough dispenses with filled-in summaries', () => {
  assert.ok(STUDY_PUMPS.length >= 6)
  for (const pump of STUDY_PUMPS) {
    const items = dispenses(pump.serial)
    assert.equal(items.length, DISPENSES_PER_PUMP)
    for (const item of items) {
      for (const [key, value] of Object.entries(item)) {
        if (key !== 'referenceCycleNumber') assert.notEqual(value, null, `${pump.serial} ${item.cycleNumber} ${key}`)
      }
    }
    // Newest first, strictly ordered by both time and cycle number.
    for (let i = 1; i < items.length; i++) {
      assert.ok(items[i - 1].triggeredAt > items[i].triggeredAt)
      assert.ok(items[i - 1].cycleNumber > items[i].cycleNumber)
    }
  }
})

test('task 1: the pump is found by serial and shows its chemical', () => {
  assert.equal(pumpBySerial(STUDY_ANSWERS.task1.serial).resistName, STUDY_ANSWERS.task1.chemical)
})

test('task 2: the latest dispense has a confirmation % no other pump shows', () => {
  const latest = (serial: string) => {
    const pump = pumpBySerial(serial)
    return mockGet(`/dispenses/${pump.latestDispense!.id}`, {}) as Dispense
  }
  assert.equal(latest(STUDY_ANSWERS.task2.serial).confirmationPct, STUDY_ANSWERS.task2.confirmationPct)
  for (const pump of STUDY_PUMPS.filter((item) => item.serial !== STUDY_ANSWERS.task2.serial)) {
    assert.notEqual(latest(pump.serial).confirmationPct, STUDY_ANSWERS.task2.confirmationPct)
  }
})

test('task 3: exactly one of the newest 11 dispenses stands out, in the curves only', () => {
  const recent = dispenses(STUDY_ANSWERS.task3.serial, 11)
  const curves = recent.map((item) => ['dispense_position', 'fill_pressure'].flatMap((channel) => samples(item.id, channel)))
  const median = curves[0].map((_, i) => curves.map((curve) => curve[i]).sort((a, b) => a - b)[5])
  const distance = curves.map((curve) => Math.sqrt(curve.reduce((sum, v, i) => sum + (v - median[i]) ** 2, 0) / curve.length))
  const worst = distance.indexOf(Math.max(...distance))
  assert.equal(worst, STUDY_ANSWERS.task3.newestIndex)
  const others = distance.filter((_, i) => i !== worst)
  assert.ok(distance[worst] > 5 * Math.max(...others), `odd dispense is not clearly different: ${distance}`)
  // Summary numbers stay within the normal range, so participants must use the profiles.
  const odd = recent[worst]
  const confirmation = recent.map((item) => Number(item.confirmationPct))
  assert.ok(Number(odd.confirmationPct) >= Math.min(...confirmation.filter((_, i) => i !== worst)) - 1)
  const motor = recent.map((item) => Number(item.dispensedMotorVolumeMl))
  assert.ok(Math.abs(motor[worst] - motor[0]) < 0.02)
})

test('task 4: same chemical, and one clearly reaches the higher dispense pressure', () => {
  const peak = (serial: string) => Math.max(...samples(dispenses(serial, 1)[0].id, 'dispense_pressure'))
  const { higher, lower, chemical } = STUDY_ANSWERS.task4
  assert.equal(pumpBySerial(higher).resistName, chemical)
  assert.equal(pumpBySerial(lower).resistName, chemical)
  assert.ok(peak(higher) - peak(lower) >= 2, `${peak(higher)} vs ${peak(lower)}`)
})

test('task 5: the older cycle needs a search (not on the first page of 10)', () => {
  const { serial, newestIndex } = STUDY_ANSWERS.task5
  const target = dispenses(serial)[newestIndex]
  const pump = pumpBySerial(serial)
  const firstPage = (mockGet(`/pumps/${pump.id}/dispenses`, { limit: 10 }) as Page<DispenseSummary>).items
  assert.ok(!firstPage.some((item) => item.cycleNumber === target.cycleNumber))
  const found = (mockGet(`/pumps/${pump.id}/dispenses`, { cycleNumber: target.cycleNumber }) as Page<DispenseSummary>).items
  assert.deepEqual(found.map((item) => item.id), [target.id])
})

test('task 6: the pump has at least the requested number of dispenses', () => {
  assert.ok(dispenses(STUDY_ANSWERS.task6.serial).length >= STUDY_ANSWERS.task6.count)
})

test('no SkyWater serial from the bridge fixtures appears in the study data', () => {
  assert.ok(!STUDY_PUMPS.some((pump) => pump.serial === 'ML08333' || pump.name.includes('FL955')))
})
