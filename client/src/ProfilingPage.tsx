import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react'
import { getDispenses, type Dispense, type ReferenceVersion } from './api'
import { ChoiceMenu } from './ChoiceMenu'
import { DispenseHistory } from './DispenseHistory'
import { ProfileChart, LineSwatch, type ChartLine } from './ProfileChart'
import { initialProfilingState, profilingReducer, sourceDispenseId, type ReferenceSlot } from './profilingState'
import { traceKey, useReferenceTraces, useSelectedTraces } from './profileQueries'
import { readingAt, toProfile, type FullTrace, type Profile, type Pump, type TraceName } from './profiles'
import { formatValue, type ChartAxis } from './chartAxes'
import { queryClient } from './queryClient'

const TRACE_OPTIONS: { value: TraceName; label: string; axis: ChartAxis; dash: number[] }[] = [
  { value: 'dispensePressure', label: 'Dispense Pressure', axis: 'pressure', dash: [] },
  { value: 'dispensePosition', label: 'Dispense Position', axis: 'position', dash: [8, 4] },
  { value: 'fillPressure', label: 'Fill Pressure', axis: 'pressure', dash: [2, 3] },
  { value: 'fillPosition', label: 'Fill Position', axis: 'position', dash: [8, 3, 2, 3] },
]
const COLORS = ['#2f5f9e', '#d1603d', '#3f8f5a', '#b33a6b', '#7a5ab8', '#a07a1c', '#2a8c99', '#8c4a2f', '#c23b3b', '#76862a']
const colorFor = (letter: string) => COLORS[(letter === 'Base' ? 0 : [...letter].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)) % COLORS.length]
type TraceState = { loading: boolean; errors: string[]; missing: boolean; pointCount: number }

function PlusIcon() {
  return <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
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

function ProfileRow({ slot, record, status, readings, onToggle, onRemove, onHover, onRetry }: {
  slot: ReferenceSlot; record?: Dispense; status?: TraceState; readings: string[]
  onToggle: () => void; onRemove: () => void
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
    <th scope="row" className="profile-letter">{slot.letter}</th>
    <td>{!base && <button type="button" className="profile-visibility" aria-label={`Show reference ${slot.letter}`}
      aria-pressed={!slot.hidden} title={slot.hidden ? 'Show on chart' : 'Hide from chart'} onClick={onToggle}><EyeIcon open={!slot.hidden} /></button>}</td>
    <td className="profile-name">{selected.kind === 'saved' ? `${selected.reference.name} · v${selected.version.versionNumber}` : profile!.pump.name}
      <small className="profile-recorded">{serial} · {new Date(recordedAt).toLocaleString()}</small>
    </td>
    <td title={`Stored dispense #${sourceDispenseId(selected)}`}>{source?.cycleNumber ?? profile!.cycleNumber}</td>
    {readings.map((reading, index) => <td className="profile-reading" key={index}>{reading}</td>)}
    <td className="pump-dc" title="Pressure comparison reported by the pump against its original reference">
      {facts ? facts.pressureMatchPct === null ? '—' : `${facts.pressureMatchPct}%` : '…'}
    </td>
    <td title={facts ? `Original pump reference; recipe ${facts.recipeNumber ?? 'not recorded'}. Original reference trace is not linked.` : undefined}>
      {facts?.referenceCycleNumber ?? '—'}
    </td>
    <td className="profile-load-state" aria-live="polite">
      {slot.hidden ? 'Hidden' : status?.loading ? 'Loading…' : status?.missing ? 'No selected channels' : status?.pointCount ? `${status.pointCount.toLocaleString()} points` : ''}
      {status?.errors.map((error) => <span className="trace-error" key={error}>{error}</span>)}
      {!!status?.errors.length && <button type="button" onClick={onRetry}>Retry</button>}
    </td>
    <td><button type="button" className="profile-remove" aria-label={base ? 'Clear base dispense' : `Remove reference ${slot.letter}`}
      title={base ? 'Clear base dispense' : 'Remove reference'} onClick={onRemove}><TrashIcon /></button></td>
  </tr>
}

export function ProfilingPage() {
  const [state, dispatch] = useReducer(profilingReducer, initialProfilingState)
  const [traces, setTraces] = useState<TraceName[]>(['dispensePressure'])
  const [cursorTime, setCursorTime] = useState<number | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [history, setHistory] = useState<{ pump: Pump; purpose: 'base' | 'reference' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latestRequest = useRef<AbortController | null>(null)
  useEffect(() => () => latestRequest.current?.abort(), [])

  const rows = useMemo<ReferenceSlot[]>(() => state.base ? [
    { key: -1, letter: 'Base', selection: { kind: 'dispense', profile: state.base }, hidden: false }, ...state.references,
  ] : [], [state])
  const profiles = useMemo(() => rows.flatMap((row) => row.selection.kind === 'dispense' ? [row.selection.profile] : []), [rows])
  const sampleIds = useMemo(() => new Set(rows.flatMap((row) => row.selection.kind === 'dispense' && !row.hidden ? [row.selection.profile.dispenseId] : [])), [rows])
  const versions = useMemo<ReferenceVersion[]>(() => rows.flatMap((row) => row.selection.kind === 'saved' && !row.hidden ? [row.selection.version] : []), [rows])
  const native = useSelectedTraces(profiles, traces, sampleIds)
  const saved = useReferenceTraces(versions, traces)
  const shownTraces = TRACE_OPTIONS.filter((option) => traces.includes(option.value))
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
  const chooseBase = (profile: Profile) => {
    latestRequest.current?.abort(); setBusy(false)
    dispatch({ type: 'base', profile }); setHistory(null); setError('')
  }
  const latest = async (pump: Pump, cached = false) => {
    latestRequest.current?.abort()
    if (cached && pump.latest) { setBusy(false); chooseBase(toProfile(pump.latest, pump)); return }
    const controller = new AbortController(); latestRequest.current = controller
    setBusy(true); setError('')
    try {
      const page = await getDispenses(pump.id, { limit: 1 }, controller.signal)
      controller.signal.throwIfAborted()
      if (page.items[0]) chooseBase(toProfile(page.items[0], pump))
      else setError('No dispenses recorded for this pump.')
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not load latest dispense')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  const retry = (slot: ReferenceSlot) => {
    const selected = slot.selection
    void queryClient.refetchQueries({ predicate: (query) => query.state.status === 'error' && (
      selected.kind === 'dispense' ? ['dispense', 'trace'].includes(String(query.queryKey[0])) && query.queryKey[1] === selected.profile.dispenseId :
        query.queryKey[0] === 'reference-trace' && query.queryKey[1] === selected.version.id) })
  }
  const loadedTrace = (slot: ReferenceSlot, name: TraceName): FullTrace | undefined => slot.selection.kind === 'dispense'
    ? native.loaded[traceKey(slot.selection.profile.dispenseId, name)] : saved.loaded[traceKey(slot.selection.version.id, name)]

  return <div className="profiling-page">
    <div className="profiling-title"><h1>Profiling</h1></div>
    <div className="base-picker">
      <span>Base dispense</span>
      <ChoiceMenu text label="Choose base pump" icon={<span>{state.base ? `${state.base.pump.serial} · ${state.base.pump.name}` : 'Choose pump…'}</span>}
        kind="pump" disabled={busy} onPick={(choice) => { if (choice.pump) void latest(choice.pump, true) }} />
      {state.base && <>
        <button type="button" disabled={busy} onClick={() => void latest(state.base!.pump)}>Latest</button>
        <button type="button" disabled={busy} aria-expanded={history?.purpose === 'base'}
          onClick={() => setHistory(history?.purpose === 'base' ? null : { pump: state.base!.pump, purpose: 'base' })}>Browse</button>
      </>}
    </div>
    {busy && <p className="profiles-notice" role="status">Loading latest dispense…</p>}
    {error && <p className="profiles-errors" role="alert">{error}</p>}
    {state.base && <>
      <div className="references-toolbar">
        <span>References</span>
        <ChoiceMenu label="Add reference profile" icon={<PlusIcon />} kind="pump" disabled={false}
          onPick={(choice) => { if (choice.pump) setHistory({ pump: choice.pump, purpose: 'reference' }) }} />
      </div>
      {history && <DispenseHistory key={`${history.pump.id}-${history.purpose}`} pump={history.pump} full={false}
        isListed={history.purpose === 'base' ? (id) => state.base!.dispenseId === id : isListed}
        actionLabel={history.purpose === 'base' ? 'Use as base' : 'Add reference'}
        onAdd={(profile) => {
          if (history.purpose === 'base') chooseBase(profile)
          else { dispatch({ type: 'add', selection: { kind: 'dispense', profile } }); setHistory(null) }
        }} onClose={() => setHistory(null)} />}
      <section className="profiles">
        <div className="profile-table-wrap"><table className="profile-table">
          <thead><tr><th scope="col"><span className="visually-hidden">Profile</span></th><th scope="col">Show</th>
            <th scope="col">Pump / Reference</th><th scope="col">Cycle</th>
            {shownTraces.map((option) => <th scope="col" className="profile-reading" key={option.value}>{option.label}</th>)}
            <th scope="col" title="Comparison reported by the pump against its original reference">Pump DC</th>
            <th scope="col">Pump ref.</th><th scope="col">Samples</th>
            <th scope="col"><span className="visually-hidden">Remove</span></th>
          </tr></thead>
          <tbody>{rows.map((slot) => <ProfileRow key={slot.key} slot={slot}
            record={slot.selection.kind === 'dispense' ? native.records[slot.selection.profile.dispenseId] : undefined}
            status={slot.selection.kind === 'dispense' ? native.states[slot.selection.profile.dispenseId] : saved.states[slot.selection.version.id]}
            readings={shownTraces.map((option) => {
              const trace = loadedTrace(slot, option.value)
              const value = cursorTime === null ? undefined : readingAt(trace, cursorTime)
              return value === undefined ? '—' : formatValue(value, option.axis, trace!.unit)
            })}
            onToggle={() => dispatch({ type: 'toggle', key: slot.key })}
            onRemove={() => {
              if (slot.letter === 'Base') { latestRequest.current?.abort(); setBusy(false); dispatch({ type: 'clear' }); setHistory(null) }
              else dispatch({ type: 'remove', key: slot.key })
              setHovered(null)
            }}
            onHover={(value) => setHovered((current) => value ? slot.letter : current === slot.letter ? null : current)} onRetry={() => retry(slot)} />)}</tbody>
        </table></div>
        <fieldset className="trace-picker" aria-label="Traces to plot">{TRACE_OPTIONS.map((option) => <label key={option.value}>
          <input type="checkbox" checked={traces.includes(option.value)} onChange={() => setTraces((current) =>
            TRACE_OPTIONS.map((item) => item.value).filter((name) => name === option.value ? !current.includes(name) : current.includes(name)))} />
          {option.label}<LineSwatch color="currentColor" dash={option.dash} />
        </label>)}</fieldset>
        <ProfileChart lines={lines} emptyText={traces.length === 0 ? 'Trace Not Selected' :
          [...Object.values(native.states), ...Object.values(saved.states)].some((status) => status.loading) ? 'Loading profiles…' : 'No trace data'}
          highlight={rows.some((row) => row.letter === hovered && !row.hidden) ? hovered : null} onCursor={setCursorTime} />
      </section>
    </>}
  </div>
}
