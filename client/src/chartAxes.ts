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
export const axisLabel = ({ axis, unit }: TraceAxis) => `${AXES[axis].label} (${unit ?? 'unit not recorded'})`

export function axesFor(lines: TraceAxis[]) {
  const unique = new Map<string, TraceAxis>()
  for (const line of lines) unique.set(scaleKey(line), { axis: line.axis, unit: line.unit })
  return [...unique].map(([key, axis]) => ({
    key, label: axisLabel(axis), side: AXES[axis.axis].side,
  }))
}

export const formatValue = (value: number, axis: ChartAxis, unit: string | null) =>
  `${value.toFixed(AXES[axis].places)} ${unit ?? '(unit not recorded)'}`
