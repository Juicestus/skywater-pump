import { useEffect, useRef, useState } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'

// Pressure reads off the left axis, position off the right, like the pump vendor's own tool.
export type ChartAxis = 'pressure' | 'position'

const AXES: Record<ChartAxis, { label: string; unit: string; side: 1 | 3 }> = {
  pressure: { label: 'Pressure (psi)', unit: 'psi', side: 3 },
  position: { label: 'Position (% of stroke)', unit: '%', side: 1 },
}

// One plotted line: one trace of a profile, drawn in its row's color with its trace's dash.
export interface ChartLine {
  label: string
  color: string
  dash: number[]
  axis: ChartAxis
  sampleMs: number
  values: number[]
}

const HEIGHT = 360
// Past this many lines the hover readout only lists the line nearest the cursor.
const MAX_READOUT_ROWS = 6

interface Hover {
  x: number
  y: number
  flip: boolean
  time: number
  rows: { label: string; color: string; dash: number[]; value: number; unit: string }[]
}

// Short sample of a line's color and dash, for legends and the hover readout.
export function LineSwatch({ color, dash }: { color: string; dash: number[] }) {
  return (
    <svg className="line-swatch" width="24" height="6" viewBox="0 0 24 6" aria-hidden="true">
      <path d="M0 3h24" stroke={color} strokeWidth="2" strokeDasharray={dash.join(' ')} />
    </svg>
  )
}

// Lines may be sampled at different rates, so they share a time axis at the finest rate
// and leave gaps where a coarser line has no sample.
function alignLines(lines: ChartLine[]): uPlot.AlignedData {
  const stepMs = Math.min(...lines.map((l) => l.sampleMs))
  const spanMs = Math.max(...lines.map((l) => (l.values.length - 1) * l.sampleMs))
  const count = Math.round(spanMs / stepMs) + 1
  const time = Array.from({ length: count }, (_, i) => (i * stepMs) / 1000)
  const series = lines.map((l) => {
    const aligned: (number | null)[] = new Array(count).fill(null)
    l.values.forEach((v, i) => {
      aligned[Math.round((i * l.sampleMs) / stepMs)] = v
    })
    return aligned
  })
  return [time, ...series]
}

export function ProfileChart({ lines, emptyText }: { lines: ChartLine[]; emptyText: string }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<Hover | null>(null)

  useEffect(() => {
    const box = boxRef.current
    if (!box || lines.length === 0) return

    const css = getComputedStyle(box)
    const token = (name: string) => css.getPropertyValue(name).trim()
    const font = `12px ${token('--sans')}`
    const axis: uPlot.Axis = {
      stroke: token('--muted'),
      font,
      labelFont: font,
      grid: { stroke: token('--grid'), width: 1 },
      ticks: { stroke: token('--grid'), width: 1 },
    }
    // Only axes with a line on them; the right one draws no grid so the two don't clash.
    const used = (Object.keys(AXES) as ChartAxis[]).filter((a) => lines.some((l) => l.axis === a))
    const yAxes = used.map((a, i) => ({
      ...axis,
      scale: a,
      side: AXES[a].side,
      label: AXES[a].label,
      size: 56,
      grid: i === 0 ? axis.grid : { show: false },
    }))

    const showCursor = (u: uPlot) => {
      const { idx, left, top } = u.cursor
      if (idx == null || left == null || top == null || left < 0) {
        setHover(null)
        return
      }
      const points = lines.flatMap((l, i) => {
        const value = u.data[i + 1][idx]
        return value == null ? [] : [{ line: l, value }]
      })
      let rows = points
      if (rows.length > MAX_READOUT_ROWS) {
        const distance = (p: (typeof points)[number]) => Math.abs(u.valToPos(p.value, p.line.axis) - top)
        rows = [rows.reduce((a, b) => (distance(b) < distance(a) ? b : a))]
      }
      const over = u.over.getBoundingClientRect()
      const outer = box.getBoundingClientRect()
      setHover({
        x: over.left - outer.left + left,
        y: over.top - outer.top + top,
        flip: left > over.width / 2,
        time: u.data[0][idx],
        rows: rows.map(({ line, value }) => ({
          label: line.label,
          color: line.color,
          dash: line.dash,
          value,
          unit: AXES[line.axis].unit,
        })),
      })
    }

    const chart = new uPlot(
      {
        width: box.clientWidth,
        height: HEIGHT,
        legend: { show: false },
        cursor: { drag: { x: false, y: false }, focus: { prox: 24 } },
        focus: { alpha: 0.25 },
        scales: { x: { time: false } },
        axes: [{ ...axis, label: 'Time (s)' }, ...yAxes],
        series: [
          {},
          ...lines.map((l) => ({
            label: l.label,
            scale: l.axis,
            stroke: l.color,
            dash: l.dash,
            width: 1.5,
            spanGaps: true,
            points: { show: false },
          })),
        ],
        hooks: { setCursor: [showCursor] },
      },
      alignLines(lines),
      box,
    )

    const resize = new ResizeObserver(() => chart.setSize({ width: box.clientWidth, height: HEIGHT }))
    resize.observe(box)

    return () => {
      resize.disconnect()
      chart.destroy()
      setHover(null)
    }
  }, [lines])

  return (
    // Held at plot height: the chart is rebuilt whenever its lines change, and reading the width
    // for the new one lays out the page while the box is empty. If it collapsed then, the table
    // above would grow into the space and lose its scroll position.
    <div className="profile-chart" ref={boxRef} style={{ minHeight: HEIGHT }}>
      {lines.length === 0 && <p className="chart-empty">{emptyText}</p>}
      {hover && (
        <div
          className={`chart-readout${hover.flip ? ' flip' : ''}`}
          style={{ left: hover.x, top: hover.y }}
        >
          <div className="chart-readout-time">{hover.time.toFixed(2)} s</div>
          {hover.rows.map((row) => (
            <div key={row.label} className="chart-readout-row">
              <LineSwatch color={row.color} dash={row.dash} />
              <span className="chart-readout-label">{row.label}</span>
              {row.value.toFixed(2)} {row.unit}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
