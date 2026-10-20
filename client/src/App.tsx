import {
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
  ProfileDataContext,
  loadProfileData,
  useProfileData,
  type ProfileData,
  type Profile,
  type Pump,
  type TraceName,
} from './profiles'
import { formatValue, type ChartAxis } from './chartAxes'
import { LineSwatch, ProfileChart } from './ProfileChart'

const NAV_ITEMS = ['Status', 'Profiling', 'Confirm', 'Export Data'] as const
type Page = (typeof NAV_ITEMS)[number]

// A pump as a menu or dropdown choice; searchable by serial or name.
const pumpItem = (p: Pump) => ({ value: p.serial, label: `${p.serial} · ${p.name}` })
const QUICK_ACTIONS = [
  'Open to Vent',
  'Open to Dispense',
  'Close All',
  'Record Realtime',
  '(1) Dispense',
] as const

// Text box with an attached dropdown list; typing filters the list, the arrow shows all of it.
function Combobox({
  id,
  options,
  placeholder,
}: {
  id: string
  options: string[]
  placeholder?: string
}) {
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
        placeholder={placeholder}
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

// Lives in the sidebar so the chosen pump stays visible (and keeps its value) on every page.
// The bridge program talks to the pumps; this only picks among pumps already in the database.
function PumpPicker() {
  const { pumps } = useProfileData()
  return (
    <section className="pump-side">
      <label htmlFor="sidebar-pump">Pump</label>
      <Combobox id="sidebar-pump" options={pumps.map((p) => pumpItem(p).label)} placeholder="Search pumps…" />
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

// Each trace keeps its own dash so several can share the chart; color still tells profiles apart.
const TRACE_OPTIONS: { value: TraceName; label: string; axis: ChartAxis; dash: number[] }[] = [
  { value: 'dispensePressure', label: 'Dispense Pressure', axis: 'pressure', dash: [] },
  { value: 'dispensePosition', label: 'Dispense Position', axis: 'position', dash: [8, 4] },
  { value: 'fillPressure', label: 'Fill Pressure', axis: 'pressure', dash: [2, 3] },
  { value: 'fillPosition', label: 'Fill Position', axis: 'position', dash: [8, 3, 2, 3] },
]

// A trace's reading at a time on the chart, if the profile was recording then.
function readingAt(profile: Profile | undefined, trace: TraceName, time: number) {
  return profile?.traces[trace][Math.round((time * 1000) / profile.sampleMs)] ?? undefined
}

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

// Open eye while the profile is plotted; crossed out while it's hidden.
function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none">
      <path
        d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.75" />
      {!open && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />}
    </svg>
  )
}

// Shown under the preceding button while it's hovered or keyboard-focused (see .tooltip).
function Tooltip({ text }: { text: string }) {
  return (
    <span className="tooltip" aria-hidden="true">
      {text}
    </span>
  )
}

// Small flat button that opens a searchable list of choices underneath it. Anything passed as
// children sits above the search box, for settings that apply to whichever choice is picked.
function AddMenu({
  label,
  icon,
  items,
  disabled,
  onPick,
  children,
}: {
  label: string
  icon: ReactNode
  items: { value: string; label: string }[]
  disabled: boolean
  onPick: (value: string) => void
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const shown = items.filter((i) => i.label.toLowerCase().includes(query.trim().toLowerCase()))

  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const pick = (value: string) => {
    close()
    onPick(value)
  }

  return (
    <div
      className="add-menu"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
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
          if (open) close()
          else setOpen(true)
        }}
      >
        {icon}
      </button>
      <Tooltip text={label} />
      {open && (
        <div className="add-menu-pop">
          {children}
          <input
            type="search"
            className="add-menu-search"
            placeholder="Search…"
            aria-label={`Search: ${label}`}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // Enter takes the top match
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown.length > 0) {
                e.preventDefault()
                pick(shown[0].value)
              }
            }}
          />
          <ul className="add-menu-list" role="menu">
            {shown.length === 0 && (
              <li role="none" className="add-menu-empty">
                No matches
              </li>
            )}
            {shown.map((item) => (
              <li key={item.value} role="none">
                <button
                  type="button"
                  role="menuitem"
                  // mousedown + preventDefault keeps focus put so blur doesn't close the menu first
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(item.value)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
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
  readings,
  onToggle,
  onRemove,
  onHover,
}: {
  slot: Slot
  error: string
  isListed: (pumpSerial: string, dispenseId: number) => boolean
  readings: string[]
  onError: (message: string) => void
  onChange: (dispenseId: number) => void
  onToggle: () => void
  onRemove: () => void
  onHover: (hovered: boolean) => void
}) {
  const [draft, setDraft] = useState(String(slot.dispenseId))
  const { findPump, findProfile, latestProfile } = useProfileData()
  const pump = findPump(slot.pumpSerial)

  // Only dispenses recorded by this row's pump, and not already in another row, are accepted.
  // Dispense IDs repeat across pumps, so "already in the list" means same pump and same ID.
  const commit = () => {
    const text = draft.trim()
    const match = text ? findProfile(slot.pumpSerial, Number(text)) : undefined
    if (!match) {
      onError(text ? `No dispense ${text} for this pump` : 'Enter a dispense ID')
    } else if (match.dispenseId !== slot.dispenseId && isListed(slot.pumpSerial, match.dispenseId)) {
      onError(`Dispense ${match.dispenseId} of this pump is already in the list`)
      setDraft(String(slot.dispenseId))
    } else {
      onError('')
      if (match.dispenseId !== slot.dispenseId) onChange(match.dispenseId)
    }
  }

  return (
    <tr
      className={slot.hidden ? 'profile-hidden' : undefined}
      style={slot.hidden ? undefined : ({ '--series': seriesColor(slot.letter) } as CSSProperties)}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <th scope="row" className="profile-letter">
        {slot.letter}
      </th>
      <td>
        <button
          type="button"
          className="profile-visibility"
          aria-pressed={!slot.hidden}
          aria-label={`Show profile ${slot.letter}`}
          title={slot.hidden ? 'Show on chart' : 'Hide from chart'}
          onClick={onToggle}
        >
          <EyeIcon open={!slot.hidden} />
        </button>
      </td>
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
      {readings.map((reading, i) => (
        <td key={i} className="profile-reading">
          {reading}
        </td>
      ))}
      <td>{latestProfile(slot.pumpSerial)?.dispenseId}</td>
      <td>{slot.pumpSerial}</td>
      <td className="profile-name">{pump?.name}</td>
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

const DEFAULT_COMPARE_COUNT = 5

function ProfilingPage() {
  const { pumps, profiles, chemicals, findProfile, latestProfile } = useProfileData()
  const allPumpItems = pumps.map(pumpItem)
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
  const [traces, setTraces] = useState<TraceName[]>(['dispensePressure'])
  const shownTraces = TRACE_OPTIONS.filter((o) => traces.includes(o.value))
  // Time under the chart's cursor (or pinned there), in seconds; the table lists every
  // profile's reading at it, so nobody has to hover precisely over one of many lines.
  const [cursorTime, setCursorTime] = useState<number | null>(null)
  // Letter of the row under the mouse; its lines stay bright on the chart while others fade.
  const [hoveredLetter, setHoveredLetter] = useState<string | null>(null)
  // Kept as typed so the box can be cleared mid-edit; anything unusable falls back to the default.
  const [compareDraft, setCompareDraft] = useState(String(DEFAULT_COMPARE_COUNT))
  const typedCount = Math.floor(Number(compareDraft))
  const compareCount =
    typedCount >= 1 ? Math.min(typedCount, MAX_PROFILES) : DEFAULT_COMPARE_COUNT
  const nextKey = useRef(0)
  const full = slots.length >= MAX_PROFILES
  const isListed = (pumpSerial: string, dispenseId: number) =>
    slots.some((s) => s.pumpSerial === pumpSerial && s.dispenseId === dispenseId)

  // The newest of a pump's dispenses not already in the list, if any are left.
  const nextFreeProfile = (serial: string) =>
    profiles.filter((p) => p.pumpSerial === serial && !isListed(serial, p.dispenseId)).reduce<
      Profile | undefined
    >((a, b) => (!a || b.dispenseId > a.dispenseId ? b : a), undefined)

  const pumpItems = allPumpItems.filter((p) => nextFreeProfile(p.value))

  const toggleTrace = (name: TraceName) =>
    setTraces(
      TRACE_OPTIONS.map((o) => o.value).filter((v) =>
        v === name ? !traces.includes(v) : traces.includes(v),
      ),
    )

  const chartLines = useMemo(
    () =>
      slots.flatMap((slot) => {
        const profile = findProfile(slot.pumpSerial, slot.dispenseId)
        if (slot.hidden || !profile) return []
        // A dispense may lack a channel; it just has no line for that trace.
        return TRACE_OPTIONS.filter((o) => traces.includes(o.value) && profile.traces[o.value].length).map(
          (o) => ({
            label: `${slot.letter} ${o.label}`,
            group: slot.letter,
            color: seriesColor(slot.letter),
            dash: o.dash,
            axis: o.axis,
            sampleMs: profile.sampleMs,
            values: profile.traces[o.value],
          }),
        )
      }),
    [slots, traces, findProfile],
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
    const wanted = pumps
      .filter((p) => p.chemical === chemical)
      .map((p) => latestProfile(p.serial))
      .filter((p): p is Profile => p !== undefined && !isListed(p.pumpSerial, p.dispenseId))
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

  // A pump's newest dispenses, newest first, skipping ones already on screen.
  const addLatest = (serial: string) => {
    const latest = profiles.filter((p) => p.pumpSerial === serial)
      .sort((a, b) => b.dispenseId - a.dispenseId)
      .slice(0, compareCount)
    const wanted = latest.filter((p) => !isListed(serial, p.dispenseId))
    const notes =
      latest.length < compareCount ? [`${serial} has only ${latest.length} dispenses recorded.`] : []
    if (wanted.length === 0) {
      notes.push(`Its last ${latest.length} are already shown.`)
    } else {
      const count = addProfiles(wanted)
      if (count < wanted.length) {
        notes.push(`Only room for ${count} of ${wanted.length} (limit ${MAX_PROFILES}).`)
      }
    }
    setNotice(notes.join(' '))
  }

  const updateSlot = (key: number, dispenseId: number) =>
    setSlots(slots.map((s) => (s.key === key ? { ...s, dispenseId } : s)))

  const toggleSlot = (key: number) =>
    setSlots(slots.map((s) => (s.key === key ? { ...s, hidden: !s.hidden } : s)))

  const removeSlot = (key: number) => {
    setNotice('')
    setRowError(key, '')
    // The row goes away under the mouse without a mouseleave
    setHoveredLetter(null)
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
            items={chemicals.map((c) => ({ value: c, label: c }))}
            disabled={full}
            onPick={addChemical}
          />
          <AddMenu
            label={`Compare last ${compareCount} profiles of a pump…`}
            icon={<HourglassIcon count={compareCount} />}
            items={allPumpItems}
            disabled={full}
            onPick={addLatest}
          >
            <label className="add-menu-count">
              Compare last
              <input
                type="number"
                min={1}
                max={MAX_PROFILES}
                value={compareDraft}
                onChange={(e) => setCompareDraft(e.target.value)}
                onBlur={() => setCompareDraft(String(compareCount))}
              />
              profiles of:
            </label>
          </AddMenu>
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
                  <th scope="col">
                    <span className="visually-hidden">Profile</span>
                  </th>
                  <th scope="col">Show</th>
                  <th scope="col">Dispense ID</th>
                  {shownTraces.map((o) => (
                    <th key={o.value} scope="col" className="profile-reading">
                      {o.label}
                    </th>
                  ))}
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
                    readings={shownTraces.map((o) => {
                      const value =
                        cursorTime === null
                          ? undefined
                          : readingAt(findProfile(slot.pumpSerial, slot.dispenseId), o.value, cursorTime)
                      return value === undefined ? '—' : formatValue(value, o.axis)
                    })}
                    onHover={(hovered) =>
                      setHoveredLetter((current) =>
                        hovered ? slot.letter : current === slot.letter ? null : current,
                      )
                    }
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
        <fieldset className="trace-picker" aria-label="Traces to plot">
          {TRACE_OPTIONS.map((option) => (
            <label key={option.value}>
              <input
                type="checkbox"
                checked={traces.includes(option.value)}
                onChange={() => toggleTrace(option.value)}
              />
              {option.label}
              <LineSwatch color="currentColor" dash={option.dash} />
            </label>
          ))}
        </fieldset>
        <ProfileChart
          lines={chartLines}
          emptyText={traces.length === 0 ? 'Trace Not Selected' : 'Profile Not Selected'}
          highlight={slots.some((s) => s.letter === hoveredLetter && !s.hidden) ? hoveredLetter : null}
          onCursor={setCursorTime}
        />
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
  const [data, setData] = useState<ProfileData | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    loadProfileData(controller.signal).then(setData, () => {
      // Only a cancelled load rejects; the next mount loads again.
    })
    return () => controller.abort()
  }, [])

  if (!data) {
    return <p className="data-notice">Loading pumps…</p>
  }

  return (
    <ProfileDataContext.Provider value={data}>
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
          <PumpPicker />
        </nav>

        <main className="dashboard-main">
          {data.source === 'mock' && (
            <p className="data-notice" role="status">
              Showing mock data: the server could not be loaded ({data.fallbackReason}).
            </p>
          )}
          <PageContent />
        </main>
      </div>
    </ProfileDataContext.Provider>
  )
}

export default App
