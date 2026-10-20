// Pumps and recorded dispenses for the UI, loaded from the server and reshaped to what the
// pages draw. Falls back to the mock data when the server can't be reached.

import { createContext, useContext } from 'react'
import {
  getAllDispenses,
  getAllPumps,
  getAllSamples,
  getTraces,
  type DispenseSummary,
  type Pump as ApiPump,
} from './api'
import { PROFILES as MOCK_PROFILES, PUMPS as MOCK_PUMPS } from './mockProfiles'

export type TraceName = 'dispensePressure' | 'dispensePosition' | 'fillPressure' | 'fillPosition'

export interface Pump {
  serial: string
  name: string
  chemical: string
}

// One recorded dispense. Every trace is laid on the same time grid: index i is i * sampleMs
// after the profile's first sample. Null where that trace has no reading.
export interface Profile {
  // The pump's own cycle number. Only unique within a pump.
  dispenseId: number
  pumpSerial: string
  recordedAt: string
  sampleMs: number
  traces: Record<TraceName, (number | null)[]>
}

export interface ProfileData {
  // 'mock' when the server couldn't be reached; fallbackReason says why.
  source: 'server' | 'mock'
  fallbackReason?: string
  pumps: Pump[]
  profiles: Profile[]
  chemicals: string[]
  findPump: (serial: string) => Pump | undefined
  // Dispense IDs are only unique within a pump, so lookups need both.
  findProfile: (pumpSerial: string, dispenseId: number) => Profile | undefined
  // Undefined for a pump with no recorded dispenses.
  latestProfile: (serial: string) => Profile | undefined
}

// The server's channel for each trace the UI plots.
const CHANNELS: Record<TraceName, string> = {
  dispensePressure: 'dispense_pressure',
  dispensePosition: 'dispense_position',
  fillPressure: 'fill_pressure',
  fillPosition: 'fill_position',
}
const TRACE_NAMES = Object.keys(CHANNELS) as TraceName[]

function toPump(pump: ApiPump): Pump {
  const location = [pump.toolName, pump.coaterName, pump.nozzleName, pump.resistName]
    .filter(Boolean)
    .join(' ')
  return {
    serial: pump.serialNumber,
    name: pump.pumpName ?? (location || pump.serialNumber),
    chemical: pump.resistName ?? pump.fluidName ?? 'Unknown',
  }
}

// Fetches a dispense's plotted channels and puts them on one shared time grid.
async function loadProfile(
  serial: string,
  dispense: DispenseSummary,
  signal: AbortSignal,
): Promise<Profile> {
  const { items } = await getTraces(dispense.id, signal)
  const series = await Promise.all(
    TRACE_NAMES.map(async (name) => {
      const trace = items.find((t) => t.channelKey === CHANNELS[name])
      if (!trace) return { name, offsets: [], values: [] }
      const { offsetsMs, values } = await getAllSamples(dispense.id, trace.id, signal)
      return {
        name,
        offsets: offsetsMs.map(Number),
        values: values.map((v) => (v === null ? null : Number(v))),
      }
    }),
  )

  // The grid starts at the earliest sample (which may be before the trigger) and steps at the
  // finest spacing any channel uses.
  let start = Infinity
  let sampleMs = Infinity
  for (const { offsets } of series) {
    offsets.forEach((offset, i) => {
      start = Math.min(start, offset)
      if (i > 0) sampleMs = Math.min(sampleMs, offset - offsets[i - 1])
    })
  }
  if (!Number.isFinite(start)) start = 0
  if (!Number.isFinite(sampleMs) || sampleMs <= 0) sampleMs = 1

  const traces = {} as Profile['traces']
  for (const { name, offsets, values } of series) {
    const indexes = offsets.map((offset) => Math.round((offset - start) / sampleMs))
    const grid: (number | null)[] = new Array(indexes.length ? Math.max(...indexes) + 1 : 0).fill(null)
    indexes.forEach((index, i) => {
      grid[index] = values[i]
    })
    traces[name] = grid
  }

  return {
    dispenseId: dispense.cycleNumber,
    pumpSerial: serial,
    recordedAt: dispense.triggeredAt,
    sampleMs,
    traces,
  }
}

async function loadFromServer(signal: AbortSignal) {
  const apiPumps = await getAllPumps(signal)
  const perPump = await Promise.all(
    apiPumps.map(async (pump) => {
      // Newest first. Cycle counters can reset, so a repeated cycle number keeps only its newest dispense.
      const dispenses = await getAllDispenses(pump.id, {}, signal)
      const seen = new Set<number>()
      const unique = dispenses.filter((d) => !seen.has(d.cycleNumber) && seen.add(d.cycleNumber))
      return Promise.all(unique.map((d) => loadProfile(pump.serialNumber, d, signal)))
    }),
  )
  return { pumps: apiPumps.map(toPump), profiles: perPump.flat() }
}

function buildProfileData(
  pumps: Pump[],
  profiles: Profile[],
  source: ProfileData['source'],
  fallbackReason?: string,
): ProfileData {
  const findProfile = (pumpSerial: string, dispenseId: number) =>
    profiles.find((p) => p.pumpSerial === pumpSerial && p.dispenseId === dispenseId)
  const latestProfile = (serial: string) =>
    profiles
      .filter((p) => p.pumpSerial === serial)
      .reduce<Profile | undefined>((a, b) => (!a || b.dispenseId > a.dispenseId ? b : a), undefined)
  return {
    source,
    fallbackReason,
    pumps,
    profiles,
    chemicals: [...new Set(pumps.map((p) => p.chemical))],
    findPump: (serial) => pumps.find((p) => p.serial === serial),
    findProfile,
    latestProfile,
  }
}

export async function loadProfileData(signal: AbortSignal): Promise<ProfileData> {
  try {
    const { pumps, profiles } = await loadFromServer(signal)
    return buildProfileData(pumps, profiles, 'server')
  } catch (error) {
    // A cancelled load isn't a failure; let the caller drop it.
    if (signal.aborted) throw error
    console.warn('Using mock profiles; the server could not be loaded.', error)
    const reason = error instanceof Error ? error.message : String(error)
    return buildProfileData(MOCK_PUMPS, MOCK_PROFILES, 'mock', reason)
  }
}

export const ProfileDataContext = createContext<ProfileData | null>(null)

export function useProfileData() {
  const data = useContext(ProfileDataContext)
  if (!data) throw new Error('useProfileData needs a loaded ProfileDataContext')
  return data
}
