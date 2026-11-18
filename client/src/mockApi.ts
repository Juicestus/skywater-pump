// Loaded only after the user explicitly opens ?demo=1 (or ?demo=2, through studyMockApi.ts).
import { ApiError, type Dispense, type DispenseSummary, type Page, type Pump, type Trace } from './api'
import { PUMPS, PROFILES } from './mockProfiles'
import { CHANNELS, type TraceName } from './profiles'

type Query = Record<string, string | number | undefined>
type SummaryFields = Omit<DispenseSummary, 'id' | 'pumpId' | 'cycleNumber' | 'triggeredAt'>
export type MockTraces = Record<TraceName, number[]>

export interface MockPump {
  serial: string
  name: string
  chemical: string
  toolName?: string
  coaterName?: string
  nozzleName?: string
}

export interface MockDispense {
  pumpSerial: string
  cycleNumber: number
  recordedAt: string
  sampleMs: number
  // Missing fields are sent as null, like a pump that did not report them.
  summary?: Partial<SummaryFields>
}

export interface MockData {
  pumps: MockPump[]
  dispenses: MockDispense[]
  // Samples for dispenses[index]. Called lazily and cached, so large datasets load quickly.
  traces: (index: number) => MockTraces
  units: Record<TraceName, string>
}

const BLANK: SummaryFields = {
  recipeNumber: null, referenceCycleNumber: null, pressureMatchPct: null, flowMatchPct: null,
  dispensedMotorVolumeMl: null, avgDispensePressurePsi: null, cycleDurationS: null,
  dispenseVolumeMeasuredMl: null, confirmationPct: null,
}
const names = Object.keys(CHANNELS) as TraceName[]
const newest = (items: DispenseSummary[]) => [...items].sort((a, b) => b.triggeredAt.localeCompare(a.triggeredAt) || b.id - a.id)
function page<T>(items: T[], limit: number, cursor: (item: T) => string): Page<T> {
  const selected = items.slice(0, limit)
  return { items: selected, nextCursor: items.length > limit ? cursor(selected[selected.length - 1]) : null }
}

export function createMockGet(data: MockData) {
  const summaries: DispenseSummary[] = data.dispenses.map((dispense, index) => ({
    ...BLANK, ...dispense.summary,
    id: index + 1,
    pumpId: data.pumps.findIndex((pump) => pump.serial === dispense.pumpSerial) + 1,
    cycleNumber: dispense.cycleNumber,
    triggeredAt: dispense.recordedAt,
  }))
  const pumps: Pump[] = data.pumps.map((pump, index) => ({
    id: index + 1, serialNumber: pump.serial, pumpName: pump.name,
    resistName: pump.chemical, fluidName: null, modelName: null, firmwareVersion: null,
    customerName: null, fabName: null, toolName: pump.toolName ?? null, coaterName: pump.coaterName ?? null,
    nozzleName: pump.nozzleName ?? null, createdAt: '2026-10-09T00:00:00Z',
    latestDispense: newest(summaries.filter((dispense) => dispense.pumpId === index + 1))[0] ?? null,
  }))
  const cache = new Map<number, MockTraces>()
  const samplesFor = (dispenseId: number) => {
    let samples = cache.get(dispenseId)
    if (!samples) cache.set(dispenseId, samples = data.traces(dispenseId - 1))
    return samples
  }
  function traces(dispenseId: number): Trace[] {
    const samples = samplesFor(dispenseId)
    const dispense = data.dispenses[dispenseId - 1]
    return names.map((name) => ({
      dispenseId, channelKey: CHANNELS[name], unit: data.units[name], valueKind: 'measurement',
      sampleCount: samples[name].length, startOffsetMs: '0',
      sampleIntervalMs: String(dispense.sampleMs), recordedAt: dispense.recordedAt,
    }))
  }

  return function mockGet(path: string, query: Query): unknown {
    const limit = Number(query.limit ?? 50)
    const q = String(query.q ?? '').toLowerCase()
    if (path === '/reference-profiles') return { items: [], nextCursor: null }
    if (path === '/pumps') {
      return page(pumps.filter((pump) => (!query.cursor || pump.id > Number(query.cursor))
        && (!query.chemical || pump.resistName === query.chemical)
        && (query.hasDispenses !== 'true' || pump.latestDispense)
        && `${pump.serialNumber} ${pump.pumpName}`.toLowerCase().includes(q)), limit, (pump) => String(pump.id))
    }
    if (path === '/chemicals') {
      const chemicals = [...new Set(data.pumps.map((pump) => pump.chemical))].sort()
        .filter((name) => name.toLowerCase().includes(q) && (!query.cursor || name > String(query.cursor)))
      return page(chemicals, limit, (name) => name)
    }
    let match = /^\/pumps\/(\d+)(\/dispenses)?$/.exec(path)
    if (match) {
      const pump = pumps.find((item) => item.id === Number(match![1]))
      if (!pump) throw new ApiError(404, 'Pump not found')
      if (!match[2]) return pump
      const items = newest(summaries.filter((dispense) => dispense.pumpId === pump.id
        && (query.cycleNumber === undefined || dispense.cycleNumber === Number(query.cycleNumber))
        && (query.from === undefined || dispense.triggeredAt >= String(query.from))
        && (query.to === undefined || dispense.triggeredAt < String(query.to))))
      const start = query.cursor ? items.findIndex((dispense) => dispense.id === Number(query.cursor)) + 1 : 0
      return page(items.slice(start), limit, (dispense) => String(dispense.id))
    }
    match = /^\/dispenses\/(\d+)(?:\/traces(?:\/([a-z][a-z0-9_]*)\/samples)?)?$/.exec(path)
    if (match) {
      const id = Number(match[1])
      const summary = summaries.find((dispense) => dispense.id === id)
      if (!summary) throw new ApiError(404, 'Dispense not found')
      const metadata = traces(id)
      if (!path.endsWith('/samples')) {
        if (path.endsWith('/traces')) return { items: metadata }
        return { ...summary, traces: metadata, jobInfo: null, firmwareVersion: null,
          sampleIntervalMs: data.dispenses[id - 1].sampleMs, recordedAt: summary.triggeredAt } satisfies Dispense
      }
      const trace = metadata.find((item) => item.channelKey === match![2])
      if (!trace) throw new ApiError(404, 'Trace not found')
      const sampleMs = data.dispenses[id - 1].sampleMs
      const name = names.find((key) => CHANNELS[key] === trace.channelKey)!
      const startIndex = Number(query.startIndex ?? 0)
      const end = Math.min(startIndex + limit, trace.sampleCount)
      return {
        trace, startIndex, values: samplesFor(id)[name].slice(startIndex, end).map(String),
        offsetsMs: Array.from({ length: end - startIndex }, (_, index) => String((startIndex + index) * sampleMs)),
        nextStartIndex: end < trace.sampleCount ? end : null,
      }
    }
    throw new ApiError(404, 'Route not found')
  }
}

// The general ?demo=1 dataset: four pumps, blank summaries.
export const mockGet = createMockGet({
  pumps: PUMPS,
  dispenses: PROFILES.map((profile) => ({
    pumpSerial: profile.pumpSerial, cycleNumber: profile.dispenseId,
    recordedAt: profile.recordedAt, sampleMs: profile.sampleMs,
  })),
  traces: (index) => PROFILES[index].traces,
  units: { dispensePressure: 'psi', fillPressure: 'psi', dispensePosition: 'fraction of stroke', fillPosition: 'fraction of stroke' },
})
