import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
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

const CONNECT_FIELDS = ['Server', 'Port', 'COM', 'Address'] as const
// Placeholder options until the database populates these.
const DUMMY_OPTIONS: Record<(typeof CONNECT_FIELDS)[number], string[]> = {
  Server: ['Falcon', 'Badger', 'Juniper', 'Nimbus'],
  Port: ['Harbor', 'Lighthouse', 'Pier', 'Dockside'],
  COM: ['Pebble', 'Marble', 'Cobble', 'Flint'],
  Address: ['Maple', 'Willow', 'Cedar', 'Aspen'],
}
const SIDE_MIN = 250
const MAIN_MIN = 250

// Text box with an attached dropdown list; typing filters the list, the arrow shows all of it.
function Combobox({ id, options }: { id: string; options: string[] }) {
  const listRef = useRef<HTMLUListElement>(null)
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [active, setActive] = useState(-1)

  const query = value.trim().toLowerCase()
  const shown = filtering ? options.filter((o) => o.toLowerCase().includes(query)) : options
  const listId = `${id}-list`

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const show = (filter: boolean) => {
    setFiltering(filter)
    setActive(-1)
    setOpen(true)
  }
  const choose = (option: string) => {
    setValue(option)
    setOpen(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return show(false)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => Math.max(0, Math.min(shown.length - 1, i + step)))
    } else if (e.key === 'Enter' && open && shown[active] !== undefined) {
      e.preventDefault()
      choose(shown[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div
      className={`combobox${open ? ' open' : ''}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <input
        id={id}
        role="combobox"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
        value={value}
        onChange={(e) => {
          setValue(e.target.value)
          show(true)
        }}
        onClick={() => (open ? setOpen(false) : show(false))}
        onKeyDown={onKeyDown}
      />
      <span className="combobox-arrow" aria-hidden="true" />
      {open && (
        <ul className="combobox-list" id={listId} role="listbox" ref={listRef}>
          {shown.length === 0 && <li className="combobox-empty">No matches</li>}
          {shown.map((option, i) => (
            <li
              key={option}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={option === value}
              className={i === active ? 'active' : undefined}
              onMouseEnter={() => setActive(i)}
              // mousedown + preventDefault keeps focus in the input so blur doesn't close first
              onMouseDown={(e) => {
                e.preventDefault()
                choose(option)
              }}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ConnectPage() {
  const panelsRef = useRef<HTMLDivElement>(null)
  const [sideWidth, setSideWidth] = useState(300)

  // Drag the gutter to resize the side panel; pointer capture keeps the drag alive off the gutter.
  const onGutterDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onGutterMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !panelsRef.current) return
    const rect = panelsRef.current.getBoundingClientRect()
    const max = rect.width - MAIN_MIN
    setSideWidth(Math.max(SIDE_MIN, Math.min(max, e.clientX - rect.left)))
  }

  return (
    <div className="connect-page">
      <h1>Connect</h1>
      <div className="connect-panels" ref={panelsRef}>
        <section className="panel connect-side" style={{ width: sideWidth }}>
          {/* Real options will come from the database later */}
          {CONNECT_FIELDS.map((field) => (
            <Fragment key={field}>
              <label htmlFor={`connect-${field}`}>{field}</label>
              <Combobox id={`connect-${field}`} options={DUMMY_OPTIONS[field]} />
            </Fragment>
          ))}
        </section>
        <div
          className="connect-gutter"
          onPointerDown={onGutterDown}
          onPointerMove={onGutterMove}
        />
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
