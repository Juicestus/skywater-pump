import type { ReferenceProfile, ReferenceVersion } from './api'
import type { Profile } from './profiles'

export type ReferenceSelection = { kind: 'dispense'; profile: Profile }
  | { kind: 'saved'; reference: ReferenceProfile; version: ReferenceVersion }

export interface ReferenceSlot {
  key: number
  // Index into the chart palette, kept for the slot's lifetime; the base is 0. Letters are assigned by list position instead.
  color: number
  selection: ReferenceSelection
  hidden: boolean
}

export interface ProfilingState {
  base: Profile | null
  references: ReferenceSlot[]
  nextKey: number
}

export const initialProfilingState: ProfilingState = { base: null, references: [], nextKey: 0 }

export const sourceDispenseId = (selection: ReferenceSelection) => selection.kind === 'dispense'
  ? selection.profile.dispenseId : selection.version.source.dispenseId

export function profileLetter(index: number): string {
  let label = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label
  }
  return label
}

type Action = { type: 'base'; profile: Profile }
  | { type: 'add'; selection: ReferenceSelection }
  | { type: 'replace'; key: number; profile: Profile }
  | { type: 'toggle' | 'remove'; key: number }
  | { type: 'clear' }

export function profilingReducer(state: ProfilingState, action: Action): ProfilingState {
  if (action.type === 'clear') return initialProfilingState
  if (action.type === 'replace') {
    // Swaps a reference's dispense in place, keeping its color; ignored if that dispense is already listed.
    const id = action.profile.dispenseId
    if (id === state.base?.dispenseId || state.references.some((slot) => sourceDispenseId(slot.selection) === id)) return state
    return { ...state, references: state.references.map((slot) => slot.key === action.key
      ? { ...slot, selection: { kind: 'dispense', profile: action.profile } } : slot) }
  }
  if (action.type === 'base') return {
    ...state, base: action.profile,
    references: state.references.filter((slot) => sourceDispenseId(slot.selection) !== action.profile.dispenseId),
  }
  if (action.type === 'add') {
    const id = sourceDispenseId(action.selection)
    if (!state.base || id === state.base.dispenseId) return state
    const existing = state.references.find((slot) => sourceDispenseId(slot.selection) === id)
    if (existing) return existing.selection.kind === 'dispense' && action.selection.kind === 'saved'
      ? { ...state, references: state.references.map((slot) => slot.key === existing.key ? { ...slot, selection: action.selection } : slot) }
      : state
    let color = 1
    while (state.references.some((slot) => slot.color === color)) color += 1
    return { ...state, nextKey: state.nextKey + 1, references: [...state.references, {
      key: state.nextKey, color, selection: action.selection, hidden: false,
    }] }
  }
  return { ...state, references: action.type === 'remove'
    ? state.references.filter((slot) => slot.key !== action.key)
    : state.references.map((slot) => slot.key === action.key ? { ...slot, hidden: !slot.hidden } : slot) }
}
