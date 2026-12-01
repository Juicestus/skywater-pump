import assert from 'node:assert/strict'
import test from 'node:test'
import { BASE_KEY, initialProfilingState, profilingReducer, sourceDispenseId, type ReferenceSelection } from '../src/profilingState.ts'
import type { Profile } from '../src/profiles.ts'
import type { ReferenceProfile, ReferenceVersion } from '../src/api.ts'

const dispense = (id: number, pumpId = 1, cycleNumber = id): Profile => ({
  dispenseId: id, cycleNumber, recordedAt: `2026-10-20T00:0${id}:00Z`,
  pump: { id: pumpId, serial: `P${pumpId}`, name: `Pump ${pumpId}`, chemical: 'NEG', latest: null },
})
const selected = (profile: Profile): ReferenceSelection => ({ kind: 'dispense', profile })
const version = (id: number, sourceId: number, versionNumber: number): ReferenceVersion => ({
  id, referenceId: 1, versionNumber, createdAt: '2026-10-20T12:00:00Z', notes: null, channels: [],
  source: { kind: 'dispense', dispenseId: sourceId, pumpSerial: 'P2', pumpName: 'Pump 2', chemical: 'NEG',
    cycleNumber: sourceId, triggeredAt: '2026-10-20T00:00:00Z', recipeNumber: 3, referenceCycleNumber: 2,
    pressureMatchPct: '97.125', flowMatchPct: null },
})
const saved = (chosen: ReferenceVersion): ReferenceSelection => ({ kind: 'saved', version: chosen,
  reference: { id: 1, name: 'NEG baseline', chemical: 'NEG', description: null,
    createdAt: '2026-10-20T12:00:00Z', latestVersion: version(12, 4, 2) } satisfies ReferenceProfile })

test('choose one base before adding references; cycles shared across pumps retain separate dispenses', () => {
  assert.equal(profilingReducer(initialProfilingState, { type: 'add', selection: selected(dispense(2)) }), initialProfilingState)
  let state = profilingReducer(initialProfilingState, { type: 'base', profile: dispense(1) })
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(1)) })
  assert.equal(state.references.length, 0, 'the base cannot be added as its own reference')
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(2)) })
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(3, 2, 2)) })
  assert.equal(state.base!.dispenseId, 1)
  assert.deepEqual(state.references.map((slot) => sourceDispenseId(slot.selection)), [2, 3])
  assert.equal(profilingReducer(state, { type: 'add', selection: selected(dispense(2)) }), state)
})

test('changing the base keeps other references and removes a reference that becomes the base', () => {
  let state = profilingReducer(initialProfilingState, { type: 'base', profile: dispense(1) })
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(2)) })
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(3, 2)) })
  state = profilingReducer(state, { type: 'base', profile: dispense(2) })
  assert.equal(state.base!.dispenseId, 2)
  assert.deepEqual(state.references.map((slot) => sourceDispenseId(slot.selection)), [3])
  assert.equal(state.references[0].color, 2, 'remaining references keep their colors')
  state = profilingReducer(state, { type: 'base', profile: dispense(4) })
  assert.equal(state.base!.dispenseId, 4)
  assert.equal(state.references.length, 1)
})

test('saving a selected reference retains its row and chosen version without changing the base or pump DC', () => {
  let state = profilingReducer(initialProfilingState, { type: 'base', profile: dispense(1) })
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(2, 2)) })
  const originalRow = state.references[0]
  state = profilingReducer(state, { type: 'add', selection: saved(version(11, 2, 1)) })
  assert.equal(state.references.length, 1)
  assert.equal(state.references[0].key, originalRow.key)
  assert.equal(state.references[0].color, originalRow.color)
  const selection = state.references[0].selection
  assert.equal(selection.kind, 'saved')
  if (selection.kind !== 'saved') return
  assert.equal(selection.version.id, 11, 'the selected older version stays selected despite a newer library version')
  assert.equal(selection.version.source.pressureMatchPct, '97.125')
  assert.equal(state.base!.dispenseId, 1)
  state = profilingReducer(state, { type: 'base', profile: dispense(5) })
  assert.equal((state.references[0].selection as Extract<ReferenceSelection, { kind: 'saved' }>).version.id, 11)
})

test('hiding/removing references keeps the base, and bulk actions preserve the selected base', () => {
  let state = profilingReducer(initialProfilingState, { type: 'base', profile: dispense(1) })
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(2)) })
  const key = state.references[0].key
  state = profilingReducer(state, { type: 'toggle', key })
  assert.equal(state.references[0].hidden, true)
  assert.equal(state.base!.dispenseId, 1)
  state = profilingReducer(state, { type: 'remove', keys: [key, BASE_KEY] })
  assert.equal(state.references.length, 0)
  assert.equal(state.base!.dispenseId, 1)
  state = profilingReducer(state, { type: 'add', selection: selected(dispense(3)) })
  assert.equal(state.references[0].color, 1, 'a freed color is reused')
  state = profilingReducer(state, { type: 'setHidden', keys: [BASE_KEY, state.references[0].key], hidden: true })
  assert.equal(state.baseHidden, true)
  assert.equal(state.references[0].hidden, true)
  state = profilingReducer(state, { type: 'base', profile: dispense(4) })
  assert.equal(state.baseHidden, false)
  assert.equal(state.references[0].hidden, true)
})
