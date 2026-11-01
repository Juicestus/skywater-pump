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
  baseHidden: boolean
  references: ReferenceSlot[]
  nextKey: number
}

// The base row's slot key, used when toggling its visibility.
export const BASE_KEY = -1

export const initialProfilingState: ProfilingState = { base: null, baseHidden: false, references: [], nextKey: 0 }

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
  | { type: 'toggle'; key: number }
  // The base is never removed; its key is ignored here.
  | { type: 'remove'; keys: number[] }
  | { type: 'setHidden'; keys: number[]; hidden: boolean }

export function profilingReducer(state: ProfilingState, action: Action): ProfilingState {
  if (action.type === 'toggle' && action.key === BASE_KEY) return { ...state, baseHidden: !state.baseHidden }
  if (action.type === 'setHidden') return {
    ...state, baseHidden: action.keys.includes(BASE_KEY) ? action.hidden : state.baseHidden,
    references: state.references.map((slot) => action.keys.includes(slot.key) ? { ...slot, hidden: action.hidden } : slot),
  }
  if (action.type === 'replace') {
    // Swaps a reference's dispense in place, keeping its color; ignored if that dispense is already listed.
    const id = action.profile.dispenseId
    if (id === state.base?.dispenseId || state.references.some((slot) => sourceDispenseId(slot.selection) === id)) return state
    return { ...state, references: state.references.map((slot) => slot.key === action.key
      ? { ...slot, selection: { kind: 'dispense', profile: action.profile } } : slot) }
  }
  // A newly chosen base always starts out shown.
  if (action.type === 'base') return {
    ...state, base: action.profile, baseHidden: false,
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
  if (action.type === 'remove') return { ...state, references: state.references.filter((slot) => !action.keys.includes(slot.key)) }
  return { ...state, references: state.references.map((slot) => slot.key === action.key ? { ...slot, hidden: !slot.hidden } : slot) }
}
