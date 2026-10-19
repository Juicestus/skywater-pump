// Pressure reads off the left axis, position off the right, like the pump vendor's own tool.
export type ChartAxis = 'pressure' | 'position'

export const AXES: Record<ChartAxis, { label: string; unit: string; places: number; side: 1 | 3 }> = {
  pressure: { label: 'Pressure (psi)', unit: 'psi', places: 2, side: 3 },
  // Position is the fraction of the full stroke, 0 to 1, so it has no unit.
  position: { label: 'Position (fraction of stroke)', unit: '', places: 3, side: 1 },
}

export const formatValue = (value: number, axis: ChartAxis) =>
  `${value.toFixed(AXES[axis].places)}${AXES[axis].unit ? ` ${AXES[axis].unit}` : ''}`
