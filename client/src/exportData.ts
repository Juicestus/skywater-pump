import type { DispenseSummary, Trace } from './api'

// CSV building for the Export Data page. Values are written as the API sent them, so exact decimals stay exact.

export type Cell = string | number | null

const cell = (value: Cell) => {
  if (value === null) return ''
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const toCsv = (header: string[], rows: Cell[][]) =>
  [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'

export const SUMMARY_HEADER = ['dispense_id', 'cycle_number', 'triggered_at', 'recipe_number', 'reference_cycle_number',
  'pressure_match_pct', 'flow_match_pct', 'dispensed_motor_volume_ml', 'avg_dispense_pressure_psi', 'cycle_duration_s',
  'dispense_volume_measured_ml', 'confirmation_pct']

export const summaryRow = (dispense: DispenseSummary): Cell[] => [dispense.id, dispense.cycleNumber, dispense.triggeredAt,
  dispense.recipeNumber, dispense.referenceCycleNumber, dispense.pressureMatchPct, dispense.flowMatchPct,
  dispense.dispensedMotorVolumeMl, dispense.avgDispensePressurePsi, dispense.cycleDurationS,
  dispense.dispenseVolumeMeasuredMl, dispense.confirmationPct]

// Long format: one row per sample, so any mix of dispenses and channels fits one file.
export const TRACE_HEADER = ['dispense_id', 'cycle_number', 'triggered_at', 'channel', 'offset_ms', 'value', 'unit']

export const traceRows = (dispense: DispenseSummary, trace: Trace, samples: { offsetsMs: string[]; values: (string | null)[] }): Cell[][] =>
  samples.values.map((value, index) => [dispense.id, dispense.cycleNumber, dispense.triggeredAt, trace.channelKey,
    samples.offsetsMs[index], value, trace.unit])

export const exportFileName = (serial: string, content: 'summaries' | 'traces', from: string, to: string) =>
  `${serial.replace(/[^A-Za-z0-9]+/g, '-')}_${content === 'summaries' ? 'dispenses' : 'traces'}_${from.slice(0, 10)}_${to.slice(0, 10)}.csv`

// `<input type="datetime-local">` works in local time without a zone; seconds are kept so a range can start
// exactly at a given dispense.
export const localInput = (ms: number) => {
  const offset = new Date(ms).getTimezoneOffset() * 60_000
  return new Date(ms - offset).toISOString().slice(0, 19)
}

// The API's range, `from` inclusive and `to` exclusive; null unless both are valid and in order.
export const toRange = (from: string, to: string) => {
  const start = new Date(from)
  const end = new Date(to)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) return null
  return { from: start.toISOString(), to: end.toISOString() }
}
