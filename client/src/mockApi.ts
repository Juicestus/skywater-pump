// Loaded only after the user explicitly opens ?demo=1.
import { ApiError, type Dispense, type DispenseSummary, type Page, type Pump, type Trace } from './api'
import { PUMPS, PROFILES } from './mockProfiles'
import { CHANNELS, type TraceName } from './profiles'

const summaries: DispenseSummary[] = PROFILES.map((profile, index) => ({
  id: index + 1,
  pumpId: PUMPS.findIndex((pump) => pump.serial === profile.pumpSerial) + 1,
  cycleNumber: profile.dispenseId,
  triggeredAt: profile.recordedAt,
  recipeNumber: null, referenceCycleNumber: null, pressureMatchPct: null, flowMatchPct: null,
  dispensedMotorVolumeMl: null, avgDispensePressurePsi: null, cycleDurationS: null,
  dispenseVolumeMeasuredMl: null, confirmationPct: null,
}))
const newest = (items: DispenseSummary[]) => [...items].sort((a, b) => b.triggeredAt.localeCompare(a.triggeredAt) || b.id - a.id)
const pumps: Pump[] = PUMPS.map((pump, index) => ({
  id: index + 1, serialNumber: pump.serial, pumpName: pump.name,
  resistName: pump.chemical, fluidName: null, modelName: null, firmwareVersion: null,
  customerName: null, fabName: null, toolName: null, coaterName: null, nozzleName: null,
  createdAt: '2026-10-09T00:00:00Z',
  latestDispense: newest(summaries.filter((dispense) => dispense.pumpId === index + 1))[0] ?? null,
}))
const names = Object.keys(CHANNELS) as TraceName[]
function traces(dispenseId: number): Trace[] {
  const profile = PROFILES[dispenseId - 1]
  return names.map((name) => ({
    dispenseId, channelKey: CHANNELS[name],
    unit: name.endsWith('Pressure') ? 'psi' : 'fraction of stroke', valueKind: 'measurement',
    sampleCount: profile.traces[name].length, startOffsetMs: '0',
    sampleIntervalMs: String(profile.sampleMs), recordedAt: profile.recordedAt,
  }))
}
function page<T>(items: T[], limit: number, cursor: (item: T) => string): Page<T> {
  const selected = items.slice(0, limit)
  return { items: selected, nextCursor: items.length > limit ? cursor(selected[selected.length - 1]) : null }
}

export function mockGet(path: string, query: Record<string, string | number | undefined>): unknown {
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
    const chemicals = [...new Set(PUMPS.map((pump) => pump.chemical))].sort()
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
        sampleIntervalMs: PROFILES[id - 1].sampleMs, recordedAt: summary.triggeredAt } satisfies Dispense
    }
    const trace = metadata.find((item) => item.channelKey === match![2])
    if (!trace) throw new ApiError(404, 'Trace not found')
    const profile = PROFILES[id - 1]
    const name = names.find((key) => CHANNELS[key] === trace.channelKey)!
    const startIndex = Number(query.startIndex ?? 0)
    const end = Math.min(startIndex + limit, trace.sampleCount)
    return {
      trace, startIndex, values: profile.traces[name].slice(startIndex, end).map(String),
      offsetsMs: Array.from({ length: end - startIndex }, (_, index) => String((startIndex + index) * profile.sampleMs)),
      nextStartIndex: end < trace.sampleCount ? end : null,
    }
  }
  throw new ApiError(404, 'Route not found')
}
