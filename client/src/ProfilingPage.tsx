import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react'
import type { Dispense, ReferenceVersion } from './api'
import { ChoiceMenu } from './ChoiceMenu'
import { DispenseHistory } from './DispenseHistory'
import { ProfileChart, LineSwatch, type ChartLine } from './ProfileChart'
import { initialProfilingState, profilingReducer, sourceDispenseId, type ReferenceSlot } from './profilingState'
import { traceKey, useReferenceTraces, useSelectedTraces } from './profileQueries'
import { readingAt, toProfile, type FullTrace, type Pump, type TraceName } from './profiles'
import { formatNumber, formatUnit, type ChartAxis } from './chartAxes'
import { queryClient } from './queryClient'

// `column` is the shorter name used in the profile table's header.
const TRACE_OPTIONS: { value: TraceName; label: string; column: string; axis: ChartAxis; dash: number[] }[] = [
  { value: 'dispensePressure', label: 'Dispense Pressure', column: 'Disp. Press.', axis: 'pressure', dash: [] },
  { value: 'dispensePosition', label: 'Dispense Position', column: 'Disp. Pos.', axis: 'position', dash: [8, 4] },
  { value: 'fillPressure', label: 'Fill Pressure', column: 'Fill Press.', axis: 'pressure', dash: [2, 3] },
  { value: 'fillPosition', label: 'Fill Position', column: 'Fill Pos.', axis: 'position', dash: [8, 3, 2, 3] },
]
const COLORS = ['#2f5f9e', '#d1603d', '#3f8f5a', '#b33a6b', '#7a5ab8', '#a07a1c', '#2a8c99', '#8c4a2f', '#c23b3b', '#76862a']
const colorFor = (letter: string) => COLORS[(letter === 'Base' ? 0 : [...letter].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)) % COLORS.length]
type TraceState = { loading: boolean; errors: string[]; missing: boolean; pointCount: number }

function PlusIcon() {
  return <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
}

function HourglassIcon() {
  return <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true" fill="none">
    <path d="M3.5 1.5h9M3.5 14.5h9M4.5 1.5v2.5L7 8l-2.5 4v2.5M11.5 1.5v2.5L9 8l2.5 4v2.5"
      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M6 13.5h4L8 11z" fill="currentColor" />
  </svg>
}

function TrashIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
    <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.75 9.5h6.5L12 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

function EyeIcon({ open }: { open: boolean }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
    <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.75" />
    {!open && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />}
  </svg>
}

function ProfileRow({ slot, record, status, readings, onToggle, onRemove, onCycle, onHover, onRetry }: {
  slot: ReferenceSlot; record?: Dispense; status?: TraceState; readings: { value: string; unit: string; off: boolean }[]
  onToggle: () => void; onRemove: () => void; onCycle: () => void
  onHover: (hovered: boolean) => void; onRetry: () => void
}) {
  const base = slot.letter === 'Base'
  const selected = slot.selection
  const source = selected.kind === 'saved' ? selected.version.source : null
  const profile = selected.kind === 'dispense' ? selected.profile : null
  const facts = source ?? record
  const serial = source?.pumpSerial ?? profile!.pump.serial
  const recordedAt = source?.triggeredAt ?? profile!.recordedAt
  return <tr className={slot.hidden ? 'profile-hidden' : undefined}
    style={{ '--series': colorFor(slot.letter) } as CSSProperties}
    onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
    <td><div className="profile-actions">
      <button type="button" className="profile-remove" aria-label={base ? 'Clear base dispense' : `Remove reference ${slot.letter}`}
        title={base ? 'Clear base dispense' : 'Remove reference'} onClick={onRemove}><TrashIcon /></button>
      {base ? <span aria-hidden="true" /> : <button type="button" className="profile-visibility" aria-label={`Show reference ${slot.letter}`}
        aria-pressed={!slot.hidden} title={slot.hidden ? 'Show on chart' : 'Hide from chart'} onClick={onToggle}><EyeIcon open={!slot.hidden} /></button>}
    </div></td>
    <th scope="row" className="profile-letter">{slot.letter}</th>
    <td className="profile-name">{selected.kind === 'saved' ? `${selected.reference.name} · v${selected.version.versionNumber}` : profile!.pump.name}
      <small className="profile-recorded">{serial}</small>
    </td>
    <td title={`Stored dispense #${sourceDispenseId(selected)}`}>{profile
      ? <button type="button" className="profile-cycle" title="Choose another cycle" onClick={onCycle}>{profile.cycleNumber}</button>
      : source!.cycleNumber}
      <span className="profile-load-state" aria-live="polite">
        {slot.hidden ? 'Hidden' : status?.loading ? 'Loading…' : status?.missing ? 'No selected channels' : status?.pointCount ? `${status.pointCount.toLocaleString()} pts` : ''}
      </span>
      <small className="profile-recorded">{new Date(recordedAt).toLocaleString()}</small>
      {!!status?.errors.length && <span className="profile-trace-errors" role="alert">
        {status.errors.map((error) => <span className="trace-error" key={error}>{error}</span>)}
        <button type="button" onClick={onRetry}>Retry</button>
      </span>}
    </td>
    {readings.map((reading, index) => <td className={`profile-reading${reading.off ? ' trace-off' : ''}`} key={index}>{reading.value}
      {reading.unit && <small className="profile-unit">{reading.unit}</small>}</td>)}
    <td className="pump-dc" title="Pressure comparison reported by the pump against its original reference">
      {facts ? facts.pressureMatchPct === null ? '—' : `${facts.pressureMatchPct}%` : '…'}
    </td>
    <td title={facts ? `Original pump reference; recipe ${facts.recipeNumber ?? 'not recorded'}. Original reference trace is not linked.` : undefined}>
      {facts?.referenceCycleNumber ?? '—'}
    </td>
  </tr>
}

export function ProfilingPage({ pump }: { pump?: Pump }) {
  const [state, dispatch] = useReducer(profilingReducer, initialProfilingState)
  const [traces, setTraces] = useState<TraceName[]>(['dispensePressure'])
  const [cursorTime, setCursorTime] = useState<number | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [history, setHistory] = useState<Pump | null>(null)
  // Row whose cycle is being changed from the Cycle column; only dispense rows have a pump to pick from.
  const [cycleSlot, setCycleSlot] = useState<{ key: number; pump: Pump } | null>(null)
  const [lastOpen, setLastOpen] = useState(false)
  const lastMenuRef = useRef<HTMLDivElement>(null)
  // Any press outside the Add Last menu closes its bubble.
  useEffect(() => {
    if (!lastOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!lastMenuRef.current?.contains(event.target as Node)) setLastOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [lastOpen])
  const [error, setError] = useState('')

  // The sidebar pump sets the base to its latest dispense, on mount and whenever a pump is picked there.
  const [sidebarPump, setSidebarPump] = useState<Pump | undefined>()
  if (pump && pump !== sidebarPump) {
    setSidebarPump(pump); setHistory(null); setCycleSlot(null)
    if (pump.latest) { dispatch({ type: 'base', profile: toProfile(pump.latest, pump) }); setError('') }
    else setError('No dispenses recorded for this pump.')
  }

  const rows = useMemo<ReferenceSlot[]>(() => state.base ? [
    { key: -1, letter: 'Base', selection: { kind: 'dispense', profile: state.base }, hidden: false }, ...state.references,
  ] : [], [state])
  const profiles = useMemo(() => rows.flatMap((row) => row.selection.kind === 'dispense' ? [row.selection.profile] : []), [rows])
  const sampleIds = useMemo(() => new Set(rows.flatMap((row) => row.selection.kind === 'dispense' && !row.hidden ? [row.selection.profile.dispenseId] : [])), [rows])
  const versions = useMemo<ReferenceVersion[]>(() => rows.flatMap((row) => row.selection.kind === 'saved' && !row.hidden ? [row.selection.version] : []), [rows])
  const native = useSelectedTraces(profiles, traces, sampleIds)
  const saved = useReferenceTraces(versions, traces)
  const toggleTrace = (value: TraceName) => setTraces((current) =>
    TRACE_OPTIONS.map((item) => item.value).filter((name) => name === value ? !current.includes(name) : current.includes(name)))
  const lines = useMemo<ChartLine[]>(() => rows.flatMap((row) => {
    if (row.hidden) return []
    return TRACE_OPTIONS.filter((option) => traces.includes(option.value)).flatMap((option) => {
      const trace = row.selection.kind === 'dispense' ? native.loaded[traceKey(row.selection.profile.dispenseId, option.value)] :
        saved.loaded[traceKey(row.selection.version.id, option.value)]
      return trace ? [{ label: `${row.letter} ${option.label}`, group: row.letter, color: colorFor(row.letter),
        dash: option.dash, width: row.letter === 'Base' ? 2 : 1.5, axis: option.axis, unit: trace.unit,
        times: trace.times, values: trace.readings }] : []
    })
  }), [rows, traces, native.loaded, saved.loaded])

  const isListed = (id: number) => state.base?.dispenseId === id || state.references.some((slot) => sourceDispenseId(slot.selection) === id)
  const retry = (slot: ReferenceSlot) => {
    const selected = slot.selection
    void queryClient.refetchQueries({ predicate: (query) => query.state.status === 'error' && (
      selected.kind === 'dispense' ? ['dispense', 'trace'].includes(String(query.queryKey[0])) && query.queryKey[1] === selected.profile.dispenseId :
        query.queryKey[0] === 'reference-trace' && query.queryKey[1] === selected.version.id) })
  }
  const loadedTrace = (slot: ReferenceSlot, name: TraceName): FullTrace | undefined => slot.selection.kind === 'dispense'
    ? native.loaded[traceKey(slot.selection.profile.dispenseId, name)] : saved.loaded[traceKey(slot.selection.version.id, name)]

  return <div className="profiling-page">
    <div className="profiling-title">
      <h1>Profiling</h1>
      <p className="base-indicator"><span>Base dispense</span>
        <strong style={{ color: colorFor('Base') }}>{state.base ? `${state.base.pump.serial} · ${state.base.pump.name}` : 'None'}</strong>
        <small>Choose from sidebar</small>
      </p>
    </div>
    {error && <p className="profiles-errors" role="alert">{error}</p>}
    {state.base && <>
      <div className="references-toolbar">
        <ChoiceMenu label="Add reference profile" icon={<PlusIcon />} text="Add References" kind="pump" disabled={false}
          onPick={(choice) => { if (choice.pump) { setHistory(choice.pump); setCycleSlot(null) } }} />
        <div ref={lastMenuRef} className="add-menu"
          onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setLastOpen(false) }}
          onKeyDown={(event) => { if (event.key === 'Escape') setLastOpen(false) }}>
          <button type="button" className="text-button" aria-haspopup="menu" aria-expanded={lastOpen}
            onClick={(event) => { event.currentTarget.focus(); setLastOpen((open) => !open) }}>
            <HourglassIcon />Add Last...
          </button>
          {lastOpen && <div className="add-menu-pop last-n-pop" role="menu">
            {[1, 5, 10, 50, 100].map((n) => <button key={n} type="button" role="menuitem"
              onMouseDown={(event) => event.preventDefault()} onClick={() => setLastOpen(false)}>{n}</button>)}
          </div>}
        </div>
      </div>
      {history && <DispenseHistory key={history.id} pump={history} full={false} isListed={isListed} actionLabel="Add reference"
        onAdd={(profile) => { dispatch({ type: 'add', selection: { kind: 'dispense', profile } }); setHistory(null) }}
        onClose={() => setHistory(null)} />}
      {cycleSlot && <DispenseHistory key={`cycle-${cycleSlot.key}`} pump={cycleSlot.pump} full={false} isListed={isListed} actionLabel="Use"
        onAdd={(profile) => {
          if (cycleSlot.key === -1) dispatch({ type: 'base', profile })
          else dispatch({ type: 'replace', key: cycleSlot.key, profile })
          setCycleSlot(null)
        }}
        onClose={() => setCycleSlot(null)} />}
      <section className="profiles">
        <div className="profile-table-wrap"><table className="profile-table">
          <thead><tr><th scope="col"><span className="visually-hidden">Remove / show</span></th>
            <th scope="col"><span className="visually-hidden">Profile</span></th>
            <th scope="col">Pump / Reference</th><th scope="col">Cycle</th>
            {TRACE_OPTIONS.map((option) => {
              const on = traces.includes(option.value)
              // Each trace column's header doubles as the checkbox that plots it.
              return <th scope="col" className={`profile-reading trace-toggle${on ? '' : ' trace-off'}`} key={option.value} title={option.label}>
                <label><input type="checkbox" checked={on} aria-label={`Plot ${option.label}`} onChange={() => toggleTrace(option.value)} />
                  {option.column}<LineSwatch color="currentColor" dash={option.dash} /></label>
              </th>
            })}
            <th scope="col" title="Comparison reported by the pump against its original reference">Pump DC</th>
            <th scope="col">Pump ref.</th>
          </tr></thead>
          <tbody>{rows.map((slot) => <ProfileRow key={slot.key} slot={slot}
            record={slot.selection.kind === 'dispense' ? native.records[slot.selection.profile.dispenseId] : undefined}
            status={slot.selection.kind === 'dispense' ? native.states[slot.selection.profile.dispenseId] : saved.states[slot.selection.version.id]}
            readings={TRACE_OPTIONS.map((option) => {
              const off = !traces.includes(option.value)
              const trace = off ? undefined : loadedTrace(slot, option.value)
              const value = cursorTime === null ? undefined : readingAt(trace, cursorTime)
              return value === undefined ? { value: '—', unit: '', off }
                : { value: formatNumber(value, option.axis), unit: formatUnit(trace!.unit), off }
            })}
            onToggle={() => dispatch({ type: 'toggle', key: slot.key })}
            onCycle={() => {
              if (slot.selection.kind !== 'dispense') return
              setCycleSlot({ key: slot.key, pump: slot.selection.profile.pump }); setHistory(null)
            }}
            onRemove={() => {
              if (slot.letter === 'Base') { dispatch({ type: 'clear' }); setHistory(null) }
              else dispatch({ type: 'remove', key: slot.key })
              if (cycleSlot?.key === slot.key || slot.letter === 'Base') setCycleSlot(null)
              setHovered(null)
            }}
            onHover={(value) => setHovered((current) => value ? slot.letter : current === slot.letter ? null : current)} onRetry={() => retry(slot)} />)}</tbody>
        </table></div>
        <ProfileChart lines={lines} emptyText={traces.length === 0 ? 'Trace Not Selected' :
          [...Object.values(native.states), ...Object.values(saved.states)].some((status) => status.loading) ? 'Loading profiles…' : 'No trace data'}
          highlight={rows.some((row) => row.letter === hovered && !row.hidden) ? hovered : null} onCursor={setCursorTime} />
      </section>
    </>}
  </div>
}
