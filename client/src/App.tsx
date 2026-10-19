import {
  Fragment,
  useEffect,
  useRef,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import './App.css'
import {
  CHEMICALS,
  PROFILES,
  PUMPS,
  findProfile,
  findPump,
  latestProfile,
  type Profile,
  type TraceName,
} from './mockProfiles'
import { ProfileChart } from './ProfileChart'

const NAV_ITEMS = ['Status', 'Profiling', 'Confirm', 'Export Data'] as const
type Page = (typeof NAV_ITEMS)[number]

const CONNECT_FIELDS = ['Server', 'Port', 'COM', 'Address'] as const
// Placeholder options until the database populates these.
const DUMMY_OPTIONS: Record<(typeof CONNECT_FIELDS)[number], string[]> = {
  Server: ['Falcon', 'Badger', 'Juniper', 'Nimbus'],
  Port: ['Harbor', 'Lighthouse', 'Pier', 'Dockside'],
  COM: ['Pebble', 'Marble', 'Cobble', 'Flint'],
  Address: ['Maple', 'Willow', 'Cedar', 'Aspen'],
}
const QUICK_ACTIONS = [
  'Open to Vent',
  'Open to Dispense',
  'Close All',
  'Record Realtime',
  '(1) Dispense',
] as const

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

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'failed'

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  disconnected: 'Not Connected',
  connecting: 'Connecting',
  connected: 'Connected',
  failed: 'CONNECTION FAILED!',
}

// Wifi arcs with a slash through them; sized to the surrounding text.
function WifiOffIcon() {
  return (
    <svg
      className="status-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 8.8a15 15 0 0 1 20 0" />
      <path d="M5 12.6a10 10 0 0 1 14 0" />
      <path d="M8.5 16.4a5 5 0 0 1 7 0" />
      <path d="M12 20h.01" />
      <path d="M3 3l18 18" />
    </svg>
  )
}

// Cycles . → .. → ... while mounted; the unused dots stay in place (hidden) so the text doesn't shift.
function AnimatedEllipsis() {
  const [dots, setDots] = useState(1)

  useEffect(() => {
    const timer = setInterval(() => setDots((d) => (d % 3) + 1), 333)
    return () => clearInterval(timer)
  }, [])

  return (
    <span aria-hidden="true">
      {'.'.repeat(dots)}
      <span className="ellipsis-pad">{'.'.repeat(3 - dots)}</span>
    </span>
  )
}

// Lives in the sidebar so the connection settings stay visible (and keep their values) on every page.
function ConnectFields() {
  const [status, setStatus] = useState<ConnectionStatus>('disconnected')

  return (
    <section className="connect-side" aria-labelledby="connect-title">
      <h2 id="connect-title" className={`connect-status ${status}`} aria-live="polite">
        {STATUS_LABELS[status]}
        {status === 'connecting' && <AnimatedEllipsis />}
        {status === 'failed' && <WifiOffIcon />}
      </h2>
      {/* Real options will come from the database later */}
      {CONNECT_FIELDS.map((field) => (
        <Fragment key={field}>
          <label htmlFor={`connect-${field}`}>{field}</label>
          <Combobox id={`connect-${field}`} options={DUMMY_OPTIONS[field]} />
        </Fragment>
      ))}
      {/* Only drives the status heading for now; no real connection yet */}
      <button
        type="button"
        className="connect-button"
        onClick={() =>
          setStatus(status === 'disconnected' || status === 'failed' ? 'connecting' : 'disconnected')
        }
      >
        {status === 'disconnected' ? 'Connect!' : status === 'failed' ? 'Retry Connection' : 'Disconnect'}
      </button>
      {/* Testing aids: show the outcomes until a real connection exists */}
      <button
        type="button"
        className="flat-button mock-button"
        onClick={() => setStatus(status === 'connected' ? 'disconnected' : 'connected')}
      >
        {status === 'connected' ? 'Mock connect success off' : 'Mock connect success on'}
      </button>
      <button
        type="button"
        className="flat-button mock-button"
        onClick={() => setStatus(status === 'failed' ? 'disconnected' : 'failed')}
      >
        {status === 'failed' ? 'Mock failure off' : 'Mock failure on'}
      </button>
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

const MAX_PROFILES = 100

// Spreadsheet-style labels: A…Z, then AA, AB, …
function slotLabel(index: number) {
  let label = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label
  }
  return label
}

const SLOT_LETTERS = Array.from({ length: MAX_PROFILES }, (_, i) => slotLabel(i))

const PRESSURE_AXIS = { yLabel: 'Pressure (psi)', unit: 'psi' }
const POSITION_AXIS = { yLabel: 'Position (% of stroke)', unit: '%' }

const TRACE_OPTIONS: { value: TraceName; label: string; yLabel: string; unit: string }[] = [
  { value: 'dispensePressure', label: 'Dispense Pressure', ...PRESSURE_AXIS },
  { value: 'dispensePosition', label: 'Dispense Position', ...POSITION_AXIS },
  { value: 'fillPressure', label: 'Fill Pressure', ...PRESSURE_AXIS },
  { value: 'fillPosition', label: 'Fill Position', ...POSITION_AXIS },
]

// Line colors repeat every ten letters; each letter keeps its color for as long as it's on screen.
// No grays here: gray is reserved for hidden profiles.
const SERIES_COLORS = [
  '#2f5f9e',
  '#d1603d',
  '#3f8f5a',
  '#b33a6b',
  '#7a5ab8',
  '#a07a1c',
  '#2a8c99',
  '#8c4a2f',
  '#c23b3b',
  '#76862a',
]
const seriesColor = (letter: string) =>
  SERIES_COLORS[SLOT_LETTERS.indexOf(letter) % SERIES_COLORS.length]

// A row in the Profiling page's table: which pump it follows and which of its dispenses is loaded.
interface Slot {
  key: number
  letter: string
  pumpSerial: string
  dispenseId: number
  hidden: boolean
}

function PlusIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function PlusFilterIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true" fill="none">
      <path d="M5 1.5v7M1.5 5h7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M8 9h7l-2.75 3v2.5l-1.5-1V12z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// Hourglass with a count badge over its lower right, for "compare last N".
function HourglassIcon({ count }: { count: number }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none">
      <path
        d="M3 2.5h13M3 21.5h13M4.5 2.5V6L9 12l-4.5 6v3.5M14.5 2.5V6L10 12l4.5 6v3.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M6.5 20.5h6l-3-3.5z" fill="currentColor" />
      <text x="24" y="23.5" textAnchor="end" className="hourglass-count">
        {count}
      </text>
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
      <path
        d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.75 9.5h6.5L12 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// Small flat button that opens a list of choices underneath it.
// Shown under the preceding button while it's hovered or keyboard-focused (see .tooltip).
function Tooltip({ text }: { text: string }) {
  return (
    <span className="tooltip" aria-hidden="true">
      {text}
    </span>
  )
}

function IconButton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="tooltip-anchor">
      <button type="button" className="icon-button" aria-label={label}>
        {children}
      </button>
      <Tooltip text={label} />
    </span>
  )
}

function AddMenu({
  label,
  icon,
  items,
  disabled,
  onPick,
}: {
  label: string
  icon: ReactNode
  items: { value: string; label: string }[]
  disabled: boolean
  onPick: (value: string) => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <div
      className="add-menu"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
    >
      <button
        type="button"
        className="icon-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={(e) => {
          // Safari doesn't focus clicked buttons; without focus, clicking away wouldn't close the menu
          e.currentTarget.focus()
          setOpen((o) => !o)
        }}
      >
        {icon}
      </button>
      <Tooltip text={label} />
      {open && (
        <ul className="add-menu-list" role="menu">
          {items.map((item) => (
            <li key={item.value} role="none">
              <button
                type="button"
                role="menuitem"
                // mousedown + preventDefault keeps focus put so blur doesn't close the menu first
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setOpen(false)
                  onPick(item.value)
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const profileErrorId = (key: number) => `profile-${key}-error`

function ProfileRow({
  slot,
  error,
  isListed,
  onError,
  onChange,
  onToggle,
  onRemove,
}: {
  slot: Slot
  error: string
  isListed: (dispenseId: number) => boolean
  onError: (message: string) => void
  onChange: (dispenseId: number) => void
  onToggle: () => void
  onRemove: () => void
}) {
  const [draft, setDraft] = useState(String(slot.dispenseId))
  const pump = findPump(slot.pumpSerial)

  // Only dispenses recorded by this row's pump, and not already in another row, are accepted.
  const commit = () => {
    const text = draft.trim()
    const match = findProfile(Number(text))
    if (match && match.dispenseId !== slot.dispenseId && isListed(match.dispenseId)) {
      onError(`Dispense ${match.dispenseId} is already in the list`)
      setDraft(String(slot.dispenseId))
    } else if (text && match?.pumpSerial === slot.pumpSerial) {
      onError('')
      if (match.dispenseId !== slot.dispenseId) onChange(match.dispenseId)
    } else {
      onError(text ? `No dispense ${text} for this pump` : 'Enter a dispense ID')
    }
  }

  return (
    <tr
      className={slot.hidden ? 'profile-hidden' : undefined}
      style={slot.hidden ? undefined : ({ '--series': seriesColor(slot.letter) } as CSSProperties)}
    >
      <th scope="row" className="profile-letter">
        <button
          type="button"
          aria-pressed={!slot.hidden}
          aria-label={`Show profile ${slot.letter}`}
          onClick={onToggle}
        >
          {slot.letter}
        </button>
      </th>
      <td>
        <div className="profile-id">
          <input
            inputMode="numeric"
            autoComplete="off"
            aria-label={`Dispense ID for profile ${slot.letter}`}
            value={draft}
            aria-invalid={error !== ''}
            aria-describedby={error ? profileErrorId(slot.key) : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') {
                setDraft(String(slot.dispenseId))
                onError('')
              }
            }}
          />
        </div>
      </td>
      <td>{latestProfile(slot.pumpSerial).dispenseId}</td>
      <td>{slot.pumpSerial}</td>
      <td>{pump?.name}</td>
      <td>
        <button
          type="button"
          className="profile-remove"
          aria-label={`Remove profile ${slot.letter}`}
          onClick={onRemove}
        >
          <TrashIcon />
        </button>
      </td>
    </tr>
  )
}

function ProfilingPage() {
  const [slots, setSlots] = useState<Slot[]>([])
  const [notice, setNotice] = useState('')
  // Dispense ID errors by row key, listed under the title rather than in the rows
  const [errors, setErrors] = useState<Record<number, string>>({})
  const setRowError = (key: number, message: string) =>
    setErrors((prev) => {
      const next = { ...prev }
      if (message) next[key] = message
      else delete next[key]
      return next
    })
  const [trace, setTrace] = useState<TraceName>('dispensePressure')
  const nextKey = useRef(0)
  const full = slots.length >= MAX_PROFILES
  const traceOption = TRACE_OPTIONS.find((o) => o.value === trace)!
  const isListed = (dispenseId: number) => slots.some((s) => s.dispenseId === dispenseId)

  // The newest of a pump's dispenses not already in the list, if any are left.
  const nextFreeProfile = (serial: string) =>
    PROFILES.filter((p) => p.pumpSerial === serial && !isListed(p.dispenseId)).reduce<
      Profile | undefined
    >((a, b) => (!a || b.dispenseId > a.dispenseId ? b : a), undefined)

  const pumpItems = PUMPS.filter((p) => nextFreeProfile(p.serial)).map((p) => ({
    value: p.serial,
    label: `${p.serial} · ${p.name}`,
  }))

  const chartLines = useMemo(
    () =>
      slots.flatMap((slot) => {
        if (slot.hidden) return []
        const profile = findProfile(slot.dispenseId)
        return profile
          ? [
              {
                label: slot.letter,
                color: seriesColor(slot.letter),
                sampleMs: profile.sampleMs,
                values: profile.traces[trace],
              },
            ]
          : []
      }),
    [slots, trace],
  )

  // New rows take the lowest free letters; anything past the cap is dropped.
  const addProfiles = (profiles: Profile[]) => {
    const free = SLOT_LETTERS.filter((l) => !slots.some((s) => s.letter === l))
    const added = profiles.slice(0, free.length).map((p, i) => ({
      key: nextKey.current++,
      letter: free[i],
      pumpSerial: p.pumpSerial,
      dispenseId: p.dispenseId,
      hidden: false,
    }))
    setSlots(
      [...slots, ...added].sort(
        (a, b) => SLOT_LETTERS.indexOf(a.letter) - SLOT_LETTERS.indexOf(b.letter),
      ),
    )
    return added.length
  }

  const addPump = (serial: string) => {
    setNotice('')
    const profile = nextFreeProfile(serial)
    if (profile) addProfiles([profile])
  }

  // Latest dispense of every pump on this chemical, skipping ones already on screen.
  const addChemical = (chemical: string) => {
    const wanted = PUMPS.filter((p) => p.chemical === chemical)
      .map((p) => latestProfile(p.serial))
      .filter((p) => !isListed(p.dispenseId))
    if (wanted.length === 0) {
      setNotice(`All latest ${chemical} profiles are already shown.`)
      return
    }
    const count = addProfiles(wanted)
    setNotice(
      count < wanted.length
        ? `Only room for ${count} of ${wanted.length} ${chemical} profiles (limit ${MAX_PROFILES}).`
        : '',
    )
  }

  const updateSlot = (key: number, dispenseId: number) =>
    setSlots(slots.map((s) => (s.key === key ? { ...s, dispenseId } : s)))

  const toggleSlot = (key: number) =>
    setSlots(slots.map((s) => (s.key === key ? { ...s, hidden: !s.hidden } : s)))

  const removeSlot = (key: number) => {
    setNotice('')
    setRowError(key, '')
    setSlots(slots.filter((s) => s.key !== key))
  }

  return (
    <div className="profiling-page">
      <div className="profiling-title">
        <h1>Profiling</h1>
        <div className="profiling-actions">
          <AddMenu
            label="Add new profile"
            icon={<PlusIcon />}
            items={pumpItems}
            disabled={full || pumpItems.length === 0}
            onPick={addPump}
          />
          <AddMenu
            label="Add all latest profiles with chemical type…"
            icon={<PlusFilterIcon />}
            items={CHEMICALS.map((c) => ({ value: c, label: c }))}
            disabled={full}
            onPick={addChemical}
          />
          <IconButton label="Compare last 5 profiles">
            <HourglassIcon count={5} />
          </IconButton>
          <IconButton label="Compare last 10 profiles">
            <HourglassIcon count={10} />
          </IconButton>
        </div>
        <span className="profiles-count">
          {slots.length}/{MAX_PROFILES}
        </span>
      </div>
      {slots.some((s) => errors[s.key]) && (
        <ul className="profiles-errors" role="alert">
          {slots.map(
            (s) =>
              errors[s.key] && (
                <li key={s.key} id={profileErrorId(s.key)}>
                  {s.letter}: {errors[s.key]}
                </li>
              ),
          )}
        </ul>
      )}
      <section className="profiles">
        {notice && <p className="profiles-notice">{notice}</p>}
        {slots.length === 0 ? (
          <p className="profiles-notice">No profiles yet. Add one above.</p>
        ) : (
          <div className="profile-table-wrap">
            <table className="profile-table">
              <thead>
                <tr>
                  <th scope="col">Show/Hide</th>
                  <th scope="col">Dispense ID</th>
                  <th scope="col">Latest</th>
                  <th scope="col">Serial</th>
                  <th scope="col">Name</th>
                  <th scope="col">
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {slots.map((slot) => (
                  <ProfileRow
                    key={slot.key}
                    slot={slot}
                    error={errors[slot.key] ?? ''}
                    isListed={isListed}
                    onError={(message) => setRowError(slot.key, message)}
                    onChange={(id) => updateSlot(slot.key, id)}
                    onToggle={() => toggleSlot(slot.key)}
                    onRemove={() => removeSlot(slot.key)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <fieldset className="trace-picker" aria-label="Trace to plot">
          {TRACE_OPTIONS.map((option) => (
            <label key={option.value}>
              <input
                type="radio"
                name="trace"
                value={option.value}
                checked={trace === option.value}
                onChange={() => setTrace(option.value)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        <ProfileChart lines={chartLines} yLabel={traceOption.yLabel} unit={traceOption.unit} />
      </section>
    </div>
  )
}

function ConfirmPage() {
  return <h1>Confirm</h1>
}

function ExportDataPage() {
  return <h1>Export Data</h1>
}

const PAGES: Record<Page, () => ReactElement> = {
  Status: StatusPage,
  Profiling: ProfilingPage,
  Confirm: ConfirmPage,
  'Export Data': ExportDataPage,
}

function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [page, setPage] = useState<Page>('Status')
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
        <ConnectFields />
      </nav>

      <main className="dashboard-main">
        <PageContent />
      </main>
    </div>
  )
}

export default App
