import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import './App.css'
import {
  CHEMICALS,
  PUMPS,
  findProfile,
  findPump,
  latestProfile,
  type Profile,
} from './mockProfiles'

const NAV_ITEMS = ['Connect', 'Status', 'Profiling', 'Confirm', 'Export Data'] as const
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

function ConnectPage() {
  return (
    <div className="connect-page">
      <h1>Connect</h1>
      <div className="connect-panels">
        <section className="panel connect-side">
          {/* Real options will come from the database later */}
          {CONNECT_FIELDS.map((field) => (
            <Fragment key={field}>
              <label htmlFor={`connect-${field}`}>{field}</label>
              <Combobox id={`connect-${field}`} options={DUMMY_OPTIONS[field]} />
            </Fragment>
          ))}
        </section>
        <DispensePanel />
      </div>
    </div>
  )
}

// Shared by Connect (beside the side panel) and Status (full width).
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

const MAX_PROFILES = 6
const SLOT_LETTERS = 'ABCDEFGHIJ'.slice(0, MAX_PROFILES).split('')

// A card on the Profiling page: which pump it follows and which of its dispenses is loaded.
interface Slot {
  key: number
  letter: string
  pumpSerial: string
  dispenseId: number
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function PlusFilterIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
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
        className="flat-button"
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
        {label}
      </button>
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

function ProfileCard({
  slot,
  onChange,
  onRemove,
}: {
  slot: Slot
  onChange: (dispenseId: number) => void
  onRemove: () => void
}) {
  const [draft, setDraft] = useState(String(slot.dispenseId))
  const [error, setError] = useState('')
  const pump = findPump(slot.pumpSerial)
  const inputId = `profile-${slot.key}-dispense`
  const errorId = `${inputId}-error`

  // Only dispenses recorded by this card's pump are accepted.
  const commit = () => {
    const text = draft.trim()
    const match = findProfile(Number(text))
    if (text && match?.pumpSerial === slot.pumpSerial) {
      setError('')
      if (match.dispenseId !== slot.dispenseId) onChange(match.dispenseId)
    } else {
      setError(text ? `No dispense ${text} for this pump` : 'Enter a dispense ID')
    }
  }

  return (
    <article className="profile-card">
      <div className="profile-strip">
        <span className="profile-letter">{slot.letter}</span>
        <button
          type="button"
          className="profile-remove"
          aria-label={`Remove profile ${slot.letter}`}
          onClick={onRemove}
        >
          <TrashIcon />
        </button>
      </div>
      <div className="profile-fields">
        <div className="profile-field">
          <label htmlFor={inputId}>Dispense ID</label>
          <input
            id={inputId}
            inputMode="numeric"
            autoComplete="off"
            value={draft}
            aria-invalid={error !== ''}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') {
                setDraft(String(slot.dispenseId))
                setError('')
              }
            }}
          />
        </div>
        <div className="profile-field">
          <span className="profile-label">Latest</span>
          <span className="profile-value">{latestProfile(slot.pumpSerial).dispenseId}</span>
        </div>
        <div className="profile-field">
          <span className="profile-label">Serial</span>
          <span className="profile-value">{slot.pumpSerial}</span>
        </div>
        <div className="profile-field">
          <span className="profile-label">Name</span>
          <span className="profile-value">{pump?.name}</span>
        </div>
        {error && (
          <p className="profile-error" id={errorId}>
            {error}
          </p>
        )}
      </div>
    </article>
  )
}

function ProfilingPage() {
  const [slots, setSlots] = useState<Slot[]>([])
  const [notice, setNotice] = useState('')
  const nextKey = useRef(0)
  const full = slots.length >= MAX_PROFILES

  // New cards take the lowest free letters; anything past the cap is dropped.
  const addProfiles = (profiles: Profile[]) => {
    const free = SLOT_LETTERS.filter((l) => !slots.some((s) => s.letter === l))
    const added = profiles.slice(0, free.length).map((p, i) => ({
      key: nextKey.current++,
      letter: free[i],
      pumpSerial: p.pumpSerial,
      dispenseId: p.dispenseId,
    }))
    setSlots([...slots, ...added].sort((a, b) => a.letter.localeCompare(b.letter)))
    return added.length
  }

  const addPump = (serial: string) => {
    setNotice('')
    addProfiles([latestProfile(serial)])
  }

  // Latest dispense of every pump on this chemical, skipping ones already on screen.
  const addChemical = (chemical: string) => {
    const wanted = PUMPS.filter((p) => p.chemical === chemical)
      .map((p) => latestProfile(p.serial))
      .filter((p) => !slots.some((s) => s.dispenseId === p.dispenseId))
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

  const removeSlot = (key: number) => {
    setNotice('')
    setSlots(slots.filter((s) => s.key !== key))
  }

  return (
    <>
      <h1>Profiling</h1>
      <section className="profiles">
        <div className="profiles-header">
          <h2>Profiles</h2>
          <AddMenu
            label="Add new profile"
            icon={<PlusIcon />}
            items={PUMPS.map((p) => ({ value: p.serial, label: `${p.serial} · ${p.name}` }))}
            disabled={full}
            onPick={addPump}
          />
          <AddMenu
            label="Add all latest profiles with chemical type…"
            icon={<PlusFilterIcon />}
            items={CHEMICALS.map((c) => ({ value: c, label: c }))}
            disabled={full}
            onPick={addChemical}
          />
          <span className="profiles-count">
            {slots.length}/{MAX_PROFILES}
          </span>
        </div>
        {notice && <p className="profiles-notice">{notice}</p>}
        {slots.length === 0 ? (
          <p className="profiles-notice">No profiles yet. Add one above.</p>
        ) : (
          <div className="profile-cards">
            {slots.map((slot) => (
              <ProfileCard
                key={slot.key}
                slot={slot}
                onChange={(id) => updateSlot(slot.key, id)}
                onRemove={() => removeSlot(slot.key)}
              />
            ))}
          </div>
        )}
      </section>
    </>
  )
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
