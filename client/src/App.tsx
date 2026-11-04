import { useEffect, useState, type ReactElement } from 'react'
import './App.css'
import type { Pump } from './profiles'
import { toPump } from './profiles'
import { DEMO_MODE, getPump, getDispenses} from './api'
import { ChoiceMenu } from './ChoiceMenu'
import { ProfilingPage } from './ProfilingPage'
import { ExportDataPage } from './ExportDataPage'
import { useQuery } from '@tanstack/react-query'

const NAV_ITEMS = ['Status', 'Profiling', 'Confirm', 'Export Data'] as const
type Page = (typeof NAV_ITEMS)[number]

// unsure if we're going to finish this portion.
/*
const QUICK_ACTIONS = [
  'Open to Vent',
  'Open to Dispense',
  'Close All',
  'Record Realtime',
  '(1) Dispense',
] as const
*/

function PumpPicker({ pump, onPick }: { pump?: Pump; onPick: (pump: Pump) => void }) {
  return (
    <section className="pump-side">
      <span className="pump-side-label">Pump</span>
      <ChoiceMenu label="Choose pump" kind="pump" sidebar disabled={false}
        icon={<span>{pump ? `${pump.serial} · ${pump.name}` : 'Search pumps…'}</span>}
        onPick={(choice) => { if (choice.pump) onPick(choice.pump) }} />
    </section>
  )
}

function DispensePanel({pump}:{pump?: Pump}) {
  const result = useQuery({
    queryKey: ['latestDispense', pump?.id],
    queryFn: ({signal}) => getDispenses(pump!.id, {limit: 1}, signal),
    enabled: !!pump,
    refetchInterval: 5_000,
  })
  const latest = result.data?.items[0]
  return (
    <section className="panel connect-main">
      <div className="connect-cell connect-top">
        <h2>Last Dispense Info</h2>
        <dl className="dispense-info">
          <dt>Cycle</dt> <dd>{latest?.cycleNumber ?? '-'}</dd>
          <dt>Reference Cycle</dt> <dd>{latest?.referenceCycleNumber ?? '-'}</dd>
          <dt>Time</dt> <dd>{latest ? new Date(latest.triggeredAt).toLocaleString() : '-'}</dd>
          <dt>Recipe</dt> <dd>{latest?.recipeNumber ?? '-'}</dd>
          <dt>Avg. Pressure (psi)</dt> <dd>{latest?.avgDispensePressurePsi ?? '-'}</dd>
          <dt>Volume (mL)</dt> <dd>{latest?.dispensedMotorVolumeMl ?? '-'}</dd>
          <dt>Duration (s)</dt> <dd>{latest?.cycleDurationS ?? '-'}</dd>
          <dt>Pressure Match (%)</dt> <dd>{latest?.pressureMatchPct ?? '-'}</dd>
          <dt>Flow Match (%)</dt> <dd>{latest?.flowMatchPct ?? '-'}</dd>
        </dl>
      </div>
      <div className="connect-cell connect-bottom" />
    </section>
  )
}

function StatusPage() {
  return (
    <div className="connect-page">
      <h1>Status</h1>
      <div className="connect-panels">
        <DispensePanel />
      </div>
    </div>
  )
}

function ConfirmPage() {
  return <h1>Confirm</h1>
}

const PAGES: Record<Page, (props: { pump?: Pump }) => ReactElement> = {
  Status: StatusPage,
  Profiling: ProfilingPage,
  Confirm: ConfirmPage,
  'Export Data': ExportDataPage,
}

function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  // const [page, setPage] = useState<Page>('Status')
  const[page, setPage] =
  useState<Page>(() => {
    const p = new
    URLSearchParams(location.search).get('page')
    return NAV_ITEMS.includes(p as Page) ? (p as Page) : 'Status'
  })
  const [pump, setPump] = useState<Pump | undefined>()
  const [initialPumpId] = useState(() => Number(new URLSearchParams(location.search).get('pump')))

  //write the URL when state changes
  useEffect(() => {
    const params = new
    URLSearchParams(location.search)
    params.set('page', page)
    if (pump) params.set('pump', String(pump.id))
    else params.delete('pump') 
    history.replaceState(null, '', `?${params}`)
  }, [page, pump])
  // Restore the pump from the URL on load
  useEffect(() => {
    if (!initialPumpId) return
    const controller = new AbortController()

    async function restore() {
      const [p, dispenses] = await Promise.all([
        getPump(initialPumpId, controller.signal),
        getDispenses(initialPumpId, { limit: 1 }, controller.signal),
      ])
      const latest = dispenses.items[0] ?? null
      setPump(toPump({ ...p, latestDispense: latest }))
    }

    restore().catch(() => {})
    return () => controller.abort()
  }, [initialPumpId])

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
          {/* A fresh object, so picking the pump that's already chosen still counts as a pick (e.g. to restore a cleared base) */}
          <PumpPicker pump={pump} onPick={(picked) => setPump({ ...picked })} />
        </nav>

        <main className="dashboard-main">
          {DEMO_MODE && (
            <p className="data-notice" role="status">
              Demo mode · Showing sample data. <a href="?">Use database</a>
            </p>
          )}
          <PageContent pump={pump} />
        </main>
      </div>
  )
}

export default App
