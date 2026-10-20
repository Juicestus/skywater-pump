import { useEffect, useRef, useState } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { AXES, formatValue, type ChartAxis } from './chartAxes'

// One plotted line: one trace of a profile, drawn in its row's color with its trace's dash.
// Lines from the same profile share a group, so the whole profile can be highlighted at once.
export interface ChartLine {
  label: string
  group: string
  color: string
  dash: number[]
  axis: ChartAxis
  sampleMs: number
  values: (number | null)[]
}

const HEIGHT = 360
// Past this many lines the hover readout only lists the line nearest the cursor;
// every line's value is still in the profile table.
const MAX_READOUT_ROWS = 6
// How faint the other profiles get while one is highlighted from the table.
const DIMMED_ALPHA = 0.12

interface Hover {
  x: number
  y: number
  flip: boolean
  time: number
  pinned: boolean
  hiddenRows: number
  rows: { label: string; color: string; dash: number[]; text: string; nearest: boolean }[]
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

// uPlot keeps the cursor's pin (its "lock") on the cursor object but leaves it out of its types.
const cursorLock = (u: uPlot) => u.cursor as { _lock?: boolean }

// Hovering reports the time under the cursor (null once it leaves) so the page can list every
// line's value; clicking pins that time until the next click, even across rebuilds. `onCursor` must keep one identity
// (a state setter, say), or the chart is rebuilt on every render.
export function ProfileChart({
  lines,
  emptyText,
  highlight,
  onCursor,
}: {
  lines: ChartLine[]
  emptyText: string
  highlight: string | null
  onCursor: (time: number | null) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<uPlot | null>(null)
  // Where the cursor is pinned, if it is. Kept outside the chart, which is rebuilt whenever the
  // lines change (a profile hidden, a trace added), so the new chart can pin the same time.
  const pinRef = useRef<{ time: number; top: number } | null>(null)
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
        onCursor(null)
        return
      }
      const time = u.data[0][idx]
      const pinned = cursorLock(u)._lock === true
      pinRef.current = pinned ? { time, top } : null
      onCursor(time)
      // Listed top to bottom as drawn, so the readout reads in the same order as the lines.
      const points = lines
        .flatMap((l, i) => {
          const value = u.data[i + 1][idx]
          return value == null ? [] : [{ line: l, value, y: u.valToPos(value, l.axis) }]
        })
        .sort((a, b) => a.y - b.y)
      const nearest = points.reduce<(typeof points)[number] | undefined>(
        (a, b) => (!a || Math.abs(b.y - top) < Math.abs(a.y - top) ? b : a),
        undefined,
      )
      const shown = points.length > MAX_READOUT_ROWS && nearest ? [nearest] : points
      const over = u.over.getBoundingClientRect()
      const outer = box.getBoundingClientRect()
      setHover({
        x: over.left - outer.left + left,
        y: over.top - outer.top + top,
        flip: left > over.width / 2,
        time,
        pinned,
        hiddenRows: points.length - shown.length,
        rows: shown.map((p) => ({
          label: p.line.label,
          color: p.line.color,
          dash: p.line.dash,
          text: formatValue(p.value, p.line.axis),
          nearest: p === nearest && shown.length > 1,
        })),
      })
    }

    // Re-pin the previous chart's time once this one has drawn and its scales are set. Locking
    // first means the cursor update records the pin rather than clearing it.
    const pin = pinRef.current
    const restorePin = (u: uPlot) => {
      if (!pin) return
      cursorLock(u)._lock = true
      u.setCursor({ left: u.valToPos(pin.time, 'x'), top: pin.top })
    }

    const chart = new uPlot(
      {
        width: box.clientWidth,
        height: HEIGHT,
        legend: { show: false },
        cursor: { drag: { x: false, y: false }, focus: { prox: 24 }, lock: true },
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
        hooks: { setCursor: [showCursor], ready: [restorePin] },
      },
      alignLines(lines),
      box,
    )
    chartRef.current = chart

    const resize = new ResizeObserver(() => chart.setSize({ width: box.clientWidth, height: HEIGHT }))
    resize.observe(box)

    return () => {
      resize.disconnect()
      chart.destroy()
      chartRef.current = null
      setHover(null)
      onCursor(null)
    }
  }, [lines, onCursor])

  // Highlighting a profile from the table fades every other profile's lines.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    lines.forEach((l, i) => {
      chart.series[i + 1].alpha = highlight === null || l.group === highlight ? 1 : DIMMED_ALPHA
    })
    chart.redraw(false)
  }, [lines, highlight])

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
          <div className="chart-readout-time">
            {hover.time.toFixed(2)} s{hover.pinned ? ' · pinned' : ''}
          </div>
          {hover.rows.map((row) => (
            <div
              key={row.label}
              className={`chart-readout-row${row.nearest ? ' nearest' : ''}`}
            >
              <LineSwatch color={row.color} dash={row.dash} />
              <span className="chart-readout-label">{row.label}</span>
              {row.text}
            </div>
          ))}
          {hover.hiddenRows > 0 && (
            <div className="chart-readout-more">+{hover.hiddenRows} more in the table</div>
          )}
          <div className="chart-readout-hint">
            {hover.pinned ? 'Click to unpin' : 'Click to pin'}
          </div>
        </div>
      )}
    </div>
  )
}
