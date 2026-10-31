import { useEffect, useState, type ReactElement } from 'react'
import './App.css'
import type { Pump } from './profiles'
import { toPump } from './profiles'
import { DEMO_MODE, getPump, getDispenses} from './api'
import { ChoiceMenu } from './ChoiceMenu'
import { ProfilingPage } from './ProfilingPage'

const NAV_ITEMS = ['Status', 'Profiling', 'Confirm', 'Export Data'] as const
type Page = (typeof NAV_ITEMS)[number]

const QUICK_ACTIONS = [
  'Open to Vent',
  'Open to Dispense',
  'Close All',
  'Record Realtime',
  '(1) Dispense',
] as const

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

function DispensePanel() {
  return (
    <section className="panel connect-main">
      <div className="connect-cell connect-top-left">
        <h2>Last Dispense Info</h2>
      </div>
      <div className="connect-cell connect-top-right">
        <h2>Quick Actions</h2>
        {/* Dummy actions; not wired up yet */}
        <div className="quick-actions">
          {QUICK_ACTIONS.map((action) => (
            <button key={action} type="button">
              {action}
            </button>
          ))}
        </div>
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

function ExportDataPage() {
  return <h1>Export Data</h1>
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
