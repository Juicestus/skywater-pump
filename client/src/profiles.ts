import type { Decimal, DispenseIdentity, Pump as ApiPump } from './api'
import type { ChartAxis } from './chartAxes'

export type TraceName = 'dispensePressure' | 'dispensePosition' | 'fillPressure' | 'fillPosition'
export const CHANNELS: Record<TraceName, string> = {
  dispensePressure: 'dispense_pressure',
  dispensePosition: 'dispense_position',
  fillPressure: 'fill_pressure',
  fillPosition: 'fill_position',
}
export const TRACE_LABELS: Record<TraceName, string> = {
  dispensePressure: 'Dispense Pressure', dispensePosition: 'Dispense Position',
  fillPressure: 'Fill Pressure', fillPosition: 'Fill Position',
}

export const TRACE_OPTIONS: { value: TraceName; label: string; column: string; axis: ChartAxis; dash: number[] }[] = [
  { value: 'dispensePressure', label: 'Dispense Pressure', column: 'Disp. Press.', axis: 'pressure', dash: [] },
  { value: 'dispensePosition', label: 'Dispense Position', column: 'Disp. Pos.', axis: 'position', dash: [8, 4] },
  { value: 'fillPressure', label: 'Fill Pressure', column: 'Fill Press.', axis: 'pressure', dash: [2, 3] },
  { value: 'fillPosition', label: 'Fill Position', column: 'Fill Pos.', axis: 'position', dash: [8, 3, 2, 3] },
]

export interface Pump {
  id: number
  serial: string
  name: string
  chemical: string
  latest: DispenseIdentity | null
}

// Summaries have no sample arrays. Database IDs identify records even after cycle counters reset.
export interface Profile {
  dispenseId: number
  cycleNumber: number
  pump: Pump
  recordedAt: string
}

export interface FullTrace {
  unit: string | null
  // Keep all original decimal samples and timestamps alongside the numeric chart view.
  offsetsMs: Decimal[]
  values: (Decimal | null)[]
  times: number[]
  readings: (number | null)[]
}

export function toPump(pump: ApiPump): Pump {
  const location = [pump.toolName, pump.coaterName, pump.nozzleName, pump.resistName].filter(Boolean).join(' ')
  return {
    id: pump.id,
    serial: pump.serialNumber,
    name: pump.pumpName ?? (location || pump.serialNumber),
    chemical: pump.resistName ?? pump.fluidName ?? 'Unknown',
    latest: pump.latestDispense ?? null,
  }
}

export const toProfile = (dispense: DispenseIdentity, pump: Pump): Profile => ({
  dispenseId: dispense.id,
  cycleNumber: dispense.cycleNumber,
  pump,
  recordedAt: dispense.triggeredAt,
})

export function fullTrace(samples: { offsetsMs: Decimal[]; values: (Decimal | null)[] }, unit: string | null = null): FullTrace {
  return {
    ...samples,
    unit,
    times: samples.offsetsMs.map((offset) => Number(offset) / 1000),
    readings: samples.values.map((value) => value === null ? null : Number(value)),
  }
}

// Cursor times come from the union of the original sample times. No regular-grid rounding.
export function readingAt(trace: FullTrace | undefined, time: number): number | undefined {
  if (!trace) return undefined
  let low = 0
  let high = trace.times.length - 1
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    if (trace.times[middle] === time) return trace.readings[middle] ?? undefined
    if (trace.times[middle] < time) low = middle + 1
    else high = middle - 1
  }
  return undefined
}
