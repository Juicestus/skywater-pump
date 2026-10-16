import { useEffect, useRef, useState } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'

// One plotted line: a profile's trace, drawn in its row's color.
export interface ChartLine {
  label: string
  color: string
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
  rows: { label: string; color: string; value: number }[]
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

export function ProfileChart({
  lines,
  yLabel,
  unit,
}: {
  lines: ChartLine[]
  yLabel: string
  unit: string
}) {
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

    const showCursor = (u: uPlot) => {
      const { idx, left, top } = u.cursor
      if (idx == null || left == null || top == null || left < 0) {
        setHover(null)
        return
      }
      let rows = lines.flatMap((l, i) => {
        const value = u.data[i + 1][idx]
        return value == null ? [] : [{ label: l.label, color: l.color, value }]
      })
      if (rows.length > MAX_READOUT_ROWS) {
        const distance = (value: number) => Math.abs(u.valToPos(value, 'y') - top)
        rows = [rows.reduce((a, b) => (distance(b.value) < distance(a.value) ? b : a))]
      }
      const over = u.over.getBoundingClientRect()
      const outer = box.getBoundingClientRect()
      setHover({
        x: over.left - outer.left + left,
        y: over.top - outer.top + top,
        flip: left > over.width / 2,
        time: u.data[0][idx],
        rows,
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
        axes: [
          { ...axis, label: 'Time (s)' },
          { ...axis, label: yLabel, size: 56 },
        ],
        series: [
          {},
          ...lines.map((l) => ({
            label: l.label,
            stroke: l.color,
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
  }, [lines, yLabel])

  return (
    <div className="profile-chart" ref={boxRef}>
      {lines.length === 0 && <p className="chart-empty">Profile Not Selected</p>}
      {hover && (
        <div
          className={`chart-readout${hover.flip ? ' flip' : ''}`}
          style={{ left: hover.x, top: hover.y }}
        >
          <div className="chart-readout-time">{hover.time.toFixed(2)} s</div>
          {hover.rows.map((row) => (
            <div key={row.label} className="chart-readout-row">
              <span className="chart-readout-swatch" style={{ background: row.color }} />
              <span className="chart-readout-label">{row.label}</span>
              {row.value.toFixed(2)} {unit}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
