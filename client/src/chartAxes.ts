// Pressure reads off the left axis, position off the right, like the pump vendor's own tool.
export type ChartAxis = 'pressure' | 'position'

export const AXES: Record<ChartAxis, { label: string; places: number; side: 1 | 3 }> = {
  pressure: { label: 'Pressure', places: 2, side: 3 },
  position: { label: 'Position', places: 3, side: 1 },
}

export interface TraceAxis {
  axis: ChartAxis
  unit: string | null
}

// Different recorded units must never share one numeric scale without a conversion.
export const scaleKey = ({ axis, unit }: TraceAxis) => JSON.stringify([axis, unit])
// Shorter display names for long units the bridge reports; scale keys still use the raw unit.
const UNIT_LABELS: Record<string, string> = { 'fraction of stroke': 'frac. of stroke' }
const unitLabel = (unit: string) => UNIT_LABELS[unit] ?? unit
export const axisLabel = ({ axis, unit }: TraceAxis) => `${AXES[axis].label} (${unit === null ? 'unit not recorded' : unitLabel(unit)})`

export function axesFor(lines: TraceAxis[]) {
  const unique = new Map<string, TraceAxis>()
  for (const line of lines) unique.set(scaleKey(line), { axis: line.axis, unit: line.unit })
  return [...unique].map(([key, axis]) => ({
    key, label: axisLabel(axis), side: AXES[axis.axis].side,
  }))
}

export const formatNumber = (value: number, axis: ChartAxis) => value.toFixed(AXES[axis].places)
export const formatUnit = (unit: string | null) => unit === null ? '(unit not recorded)' : unitLabel(unit)
export const formatValue = (value: number, axis: ChartAxis, unit: string | null) =>
  `${formatNumber(value, axis)} ${formatUnit(unit)}`
