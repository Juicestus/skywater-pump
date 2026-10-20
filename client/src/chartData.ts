import type uPlot from 'uplot'

export interface TracePoints {
  times: number[]
  values: (number | null)[]
}

// Align on the original timestamps instead of rounding samples onto a synthetic grid.
// This retains irregular times, negative trigger offsets, and every downloaded point.
export function alignLines(lines: TracePoints[]): uPlot.AlignedData {
  const allTimes = new Set<number>()
  for (const line of lines) for (const time of line.times) allTimes.add(time)
  const times = Array.from(allTimes).sort((a, b) => a - b)
  const indexes = new Map(times.map((time, index) => [time, index]))
  const values = lines.map((line) => {
    const aligned: (number | null | undefined)[] = new Array(times.length)
    line.times.forEach((time, index) => { aligned[indexes.get(time)!] = line.values[index] })
    return aligned
  })
  return [times, ...values]
}
