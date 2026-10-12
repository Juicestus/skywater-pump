import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
} from 'react'
import './App.css'

const PUMPS = ['Pump 1', 'Pump 2', 'Pump 3']
const FIGURES = ['foo', 'bar', 'bubba'] as const
type Figure = (typeof FIGURES)[number]
const NAV_ITEMS = ['Connect', 'Status', 'Profiling', 'Confirm', 'Export Data'] as const
type Page = (typeof NAV_ITEMS)[number]
const HOURS = 24

// Made-up readings: a seeded random walk, so each pump/figure looks the same on every reload.
function mockSeries(seed: number): number[] {
  let s = seed * 7919 + 17
  const rand = () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
  let v = 30 + rand() * 40
  return Array.from({ length: HOURS }, () => {
    v = Math.min(95, Math.max(5, v + (rand() - 0.5) * 14))
    return Math.round(v * 10) / 10
  })
}

const MOCK_DATA = PUMPS.map(
  (_, p) =>
    Object.fromEntries(
      FIGURES.map((f, i) => [f, mockSeries(p * FIGURES.length + i + 1)]),
    ) as Record<Figure, number[]>,
)

const CHART_HEIGHT = 200
const PAD = { top: 12, right: 44, bottom: 28, left: 36 }
const Y_TICKS = [0, 25, 50, 75, 100]
const X_TICKS = [0, 6, 12, 18, 23]

function LineChart({ data, label }: { data: number[]; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  // Measure the container so the SVG draws at real pixel size (text stays readable when narrow).
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const last = data.length - 1
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (i * plotW) / last
  const y = (v: number) => PAD.top + (1 - v / 100) * plotH
  const line = data.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')
  const area = `${line}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const left = e.currentTarget.getBoundingClientRect().left
    const i = Math.round(((e.clientX - left - PAD.left) / plotW) * last)
    setHover(Math.min(last, Math.max(0, i)))
  }

  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={CHART_HEIGHT}
          role="img"
          aria-label={label}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(null)}
        >
          {Y_TICKS.map((t) => (
            <g key={t}>
              <line
                className="chart-grid"
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(t)}
                y2={y(t)}
              />
              <text
                className="chart-axis"
                x={PAD.left - 8}
                y={y(t)}
                textAnchor="end"
                dominantBaseline="middle"
              >
                {t}
              </text>
            </g>
          ))}
          {X_TICKS.map((i) => (
            <text
              key={i}
              className="chart-axis"
              x={x(i)}
              y={CHART_HEIGHT - 8}
              textAnchor="middle"
            >
              {`${i}:00`}
            </text>
          ))}
          <path className="chart-area" d={area} />
          <path className="chart-line" d={line} />
          {hover === null ? (
            <>
              <circle className="chart-dot" cx={x(last)} cy={y(data[last])} r={4} />
              <text
                className="chart-end-label"
                x={x(last) + 10}
                y={y(data[last])}
                dominantBaseline="middle"
              >
                {data[last]}
              </text>
            </>
          ) : (
            <>
              <line
                className="chart-crosshair"
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={PAD.top + plotH}
              />
              <circle className="chart-dot" cx={x(hover)} cy={y(data[hover])} r={4} />
            </>
          )}
        </svg>
      )}
      {hover !== null && (
        <div
          className="chart-tooltip"
          style={{ left: x(hover), top: y(data[hover]) }}
        >
          {hover}:00 · <strong>{data[hover]}</strong>
        </div>
      )}
    </div>
  )
}

function PumpCard({
  name,
  data,
}: {
  name: string
  data: Record<Figure, number[]>
}) {
  const [figure, setFigure] = useState<Figure>('foo')

  return (
    <article className="chart-card">
      <h2>{name}</h2>
      <p className="chart-subtitle">{figure} · last 24 hours (mock data)</p>
      <LineChart data={data[figure]} label={`${name}, ${figure}, last 24 hours`} />
      <div className="figure-buttons">
        {FIGURES.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={f === figure}
            onClick={() => setFigure(f)}
          >
            {f}
          </button>
        ))}
      </div>
    </article>
  )
}

function ConnectPage() {
  return (
    <div className="connect-page">
      <h1>Connect</h1>
      <div className="connect-panels">
        <section className="panel connect-side" />
        <section className="panel connect-main" />
      </div>
    </div>
  )
}

function StatusPage() {
  return (
    <>
      <h1>Status</h1>
      <div className="charts">
        {PUMPS.map((name, i) => (
          <PumpCard key={name} name={name} data={MOCK_DATA[i]} />
        ))}
      </div>
    </>
  )
}

function ProfilingPage() {
  return <h1>Profiling</h1>
}

function ConfirmPage() {
  return <h1>Confirm</h1>
}

function ExportDataPage() {
  return <h1>Export Data</h1>
}

const PAGES: Record<Page, () => ReactElement> = {
  Connect: ConnectPage,
  Status: StatusPage,
  Profiling: ProfilingPage,
  Confirm: ConfirmPage,
  'Export Data': ExportDataPage,
}

function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [page, setPage] = useState<Page>('Connect')
  const PageContent = PAGES[page]

  return (
    <div className="dashboard">
      <header className="topbar">
        <button
          type="button"
          className="menu-button"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M3 5h14M3 10h14M3 15h14"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <span className="topbar-title">Pump Management Portal for Skywater</span>
      </header>

      {menuOpen && (
        <div className="backdrop" onClick={() => setMenuOpen(false)} />
      )}

      <nav className={`sidebar${menuOpen ? ' open' : ''}`}>
        <div className="sidebar-title">Pump Management Portal for Skywater</div>
        {NAV_ITEMS.map((item) => (
          <button
            key={item}
            type="button"
            className={`sidebar-link${item === page ? ' active' : ''}`}
            aria-current={item === page ? 'page' : undefined}
            onClick={() => {
              setPage(item)
              setMenuOpen(false)
            }}
          >
            {item}
          </button>
        ))}
      </nav>

      <main className="dashboard-main">
        <PageContent />
      </main>
    </div>
  )
}

export default App
