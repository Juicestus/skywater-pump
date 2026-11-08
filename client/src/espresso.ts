// Easter egg: typing "coffee" in a pump search and pressing Enter picks this pump. It never appears in any
// list. It lives entirely in the browser; negative IDs keep it apart from database records, and `get` in
// api.ts answers any request for a negative ID from here instead of the server.
import { ApiError, type Dispense, type DispenseSummary, type Page, type Pump, type Trace } from './api'
import { CHANNELS, type TraceName } from './profiles'

const PUMP_ID = -9
const SAMPLE_MS = 100
const DURATION_MS = 30_000
// 9 bar, the textbook espresso pressure
const BREW_PSI = 130.53
const SHOTS = 7

export const espressoPump: Pump = {
  id: PUMP_ID, serialNumber: 'BREW-01', pumpName: 'Espresso', modelName: 'Barista Mk. II', firmwareVersion: null,
  customerName: null, fabName: null, toolName: null, coaterName: null, nozzleName: null,
  resistName: 'Coffee', fluidName: 'Espresso', createdAt: '2026-10-31T07:30:00Z', latestDispense: null,
}

// One shot a morning at 7:30, most recent first.
const lastMorning = new Date()
lastMorning.setHours(7, 30, 0, 0)
if (lastMorning.getTime() > Date.now()) lastMorning.setDate(lastMorning.getDate() - 1)
const shots: DispenseSummary[] = Array.from({ length: SHOTS }, (_, index) => {
  const at = new Date(lastMorning)
  at.setDate(at.getDate() - index)
  return {
    id: -(901 + index), pumpId: PUMP_ID, cycleNumber: SHOTS - index, triggeredAt: at.toISOString(),
    recipeNumber: 9, referenceCycleNumber: null, pressureMatchPct: '100.000', flowMatchPct: '100.000',
    dispensedMotorVolumeMl: '36.0', avgDispensePressurePsi: String(BREW_PSI), cycleDurationS: '28.0',
    dispenseVolumeMeasuredMl: null, confirmationPct: null,
  }
})
espressoPump.latestDispense = shots[0]

const ramp = (t: number, start: number, end: number) => {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)))
  return x * x * (3 - 2 * x)
}
// Pre-infusion, then a perfectly flat 9 bar until the shot is pulled, then the refill. Every shot is identical.
const SHOT: Record<TraceName, number[]> = { dispensePressure: [], dispensePosition: [], fillPressure: [], fillPosition: [] }
for (let ms = 0; ms <= DURATION_MS; ms += SAMPLE_MS) {
  const t = ms / 1000
  SHOT.dispensePressure.push(Math.round((29 * ramp(t, 0.5, 1.5) + (BREW_PSI - 29) * ramp(t, 5, 7) - BREW_PSI * ramp(t, 27, 28)) * 100) / 100)
  SHOT.dispensePosition.push(Math.round(ramp(t, 1, 27.5) * 1000) / 1000)
  SHOT.fillPressure.push(Math.round(-4 * (ramp(t, 28.2, 28.5) - ramp(t, 29.3, 29.7)) * 100) / 100)
  SHOT.fillPosition.push(Math.round(ramp(t, 28.3, 29.6) * 1000) / 1000)
}

const names = Object.keys(CHANNELS) as TraceName[]
const traces = (shot: DispenseSummary): Trace[] => names.map((name) => ({
  dispenseId: shot.id, channelKey: CHANNELS[name],
  unit: name.endsWith('Pressure') ? 'psi' : 'fraction of stroke', valueKind: 'measurement',
  sampleCount: SHOT[name].length, startOffsetMs: '0', sampleIntervalMs: String(SAMPLE_MS), recordedAt: shot.triggeredAt,
}))

export function espressoGet(path: string, query: Record<string, string | number | undefined>): unknown {
  const limit = Number(query.limit ?? 50)
  if (path === `/pumps/${PUMP_ID}`) return espressoPump
  if (path === `/pumps/${PUMP_ID}/dispenses`) {
    const matches = shots.filter((shot) => (query.cycleNumber === undefined || shot.cycleNumber === Number(query.cycleNumber))
      && (query.from === undefined || shot.triggeredAt >= String(query.from))
      && (query.to === undefined || shot.triggeredAt < String(query.to)))
    const start = query.cursor ? matches.findIndex((shot) => shot.id === Number(query.cursor)) + 1 : 0
    const items = matches.slice(start, start + limit)
    return { items, nextCursor: start + limit < matches.length ? String(items[items.length - 1].id) : null } satisfies Page<DispenseSummary>
  }
  const match = /^\/dispenses\/(-\d+)(?:\/traces(?:\/([^/]+)\/samples)?)?$/.exec(path)
  const shot = match && shots.find((item) => item.id === Number(match[1]))
  if (!match || !shot) throw new ApiError(404, 'Out of coffee')
  const metadata = traces(shot)
  if (path.endsWith('/traces')) return { items: metadata }
  if (!match[2]) return { ...shot, traces: metadata, jobInfo: 'Double shot', firmwareVersion: null,
    sampleIntervalMs: SAMPLE_MS, recordedAt: shot.triggeredAt } satisfies Dispense
  const trace = metadata.find((item) => item.channelKey === decodeURIComponent(match[2]))
  if (!trace) throw new ApiError(404, 'Out of coffee')
  const values = SHOT[names.find((name) => CHANNELS[name] === trace.channelKey)!]
  const startIndex = Number(query.startIndex ?? 0)
  const end = Math.min(startIndex + limit, values.length)
  return {
    trace, startIndex, values: values.slice(startIndex, end).map(String),
    offsetsMs: Array.from({ length: end - startIndex }, (_, index) => String((startIndex + index) * SAMPLE_MS)),
    nextStartIndex: end < values.length ? end : null,
  }
}
