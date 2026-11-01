import { Fragment, useMemo, useReducer, useState, type CSSProperties } from 'react'
import { getDispenses, type Dispense, type DispenseSummary, type ReferenceVersion } from './api'
import { ChoiceMenu } from './ChoiceMenu'
import { DispenseHistory } from './DispenseHistory'
import { AddLastMenu, DispensePicker } from './DispensePicker'
import { ProfileChart, LineSwatch, type ChartLine } from './ProfileChart'
import { BASE_KEY, initialProfilingState, profileLetter, profilingReducer, sourceDispenseId, type ReferenceSlot } from './profilingState'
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
const colorFor = (color: number) => COLORS[color % COLORS.length]
type ProfileSlot = ReferenceSlot & { letter: string }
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

// Points down when the group is open, right when it is collapsed (rotated in CSS).
function ChevronIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
    <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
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
  slot: ProfileSlot; record?: Dispense; status?: TraceState; readings: { value: string; unit: string; off: boolean }[]
  onToggle: () => void; onRemove: () => void
  onHover: (hovered: boolean) => void; onRetry: () => void
}) {
  const base = slot.letter === 'Base'
  const selected = slot.selection
  const source = selected.kind === 'saved' ? selected.version.source : null
  const profile = selected.kind === 'dispense' ? selected.profile : null
  const facts = source ?? record
  const recordedAt = source?.triggeredAt ?? profile!.recordedAt
  return <tr className={slot.hidden ? 'profile-hidden' : undefined}
    style={{ '--series': colorFor(slot.color) } as CSSProperties}
    onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
    <td><div className="profile-actions">
      {/* The base can be hidden but not removed; another base is chosen from the sidebar. */}
      {base ? <span aria-hidden="true" /> : <button type="button" className="profile-remove" aria-label={`Remove reference ${slot.letter}`}
        title="Remove reference" onClick={onRemove}><TrashIcon /></button>}
      <button type="button" className="profile-visibility" aria-label={base ? 'Show base dispense' : `Show reference ${slot.letter}`}
        aria-pressed={!slot.hidden} title={slot.hidden ? 'Show on chart' : 'Hide from chart'} onClick={onToggle}><EyeIcon open={!slot.hidden} /></button>
    </div></td>
    <th scope="row" className="profile-letter">{slot.letter}</th>
    <td>
      <span className="profile-cycle">{profile ? profile.cycleNumber : source!.cycleNumber}</span>
      <span className="profile-load-state" aria-live="polite">
        {slot.hidden ? 'Hidden' : status?.loading ? 'Loading…' : status?.missing ? 'No selected channels' : status?.pointCount ? `${status.pointCount.toLocaleString()} data pts` : ''}
      </span>
      <small className="profile-recorded">{new Date(recordedAt).toLocaleString()}</small>
      {!!status?.errors.length && <span className="profile-trace-errors" role="alert">
        {status.errors.map((error) => <span className="trace-error" key={error}>{error}</span>)}
        <button type="button" onClick={onRetry}>Retry</button>
      </span>}
    </td>
    <td className="profile-dispense-id">{sourceDispenseId(selected)}</td>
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
  // Groups whose rows are folded away in the table. Their lines stay on the chart.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const toggleCollapsed = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
    setHovered(null)
  }
  // Row whose cycle is being changed with the full dispense history. Nothing opens it right now (the Cycle column
  // used to); kept in case it comes back.
  const [cycleSlot, setCycleSlot] = useState<{ key: number; pump: Pump } | null>(null)
  const [error, setError] = useState('')

  // The sidebar pump sets the base to its latest dispense, on mount and whenever a pump is picked there.
  const [sidebarPump, setSidebarPump] = useState<Pump | undefined>()
  if (pump && pump !== sidebarPump) {
    setSidebarPump(pump); setCycleSlot(null)
    if (pump.latest) { dispatch({ type: 'base', profile: toProfile(pump.latest, pump) }); setError('') }
    else setError('No dispenses recorded for this pump.')
  }

  // Rows from the same pump sit together, base's pump first, each group under a heading row naming the pump, with its
  // add-dispense buttons. A saved reference is a group of its own, its heading naming the reference.
  // Letters follow that order, so the list always reads A, B, C… whatever was removed.
  const groups = useMemo(() => {
    if (!state.base) return []
    const byKey = new Map<string, { key: string; pump?: Pump; slots: ReferenceSlot[] }>()
    for (const slot of [{ key: BASE_KEY, color: 0, selection: { kind: 'dispense', profile: state.base }, hidden: state.baseHidden } satisfies ReferenceSlot, ...state.references]) {
      const pump = slot.selection.kind === 'dispense' ? slot.selection.profile.pump : undefined
      const key = pump ? `pump-${pump.id}` : `saved-${slot.key}`
      const group = byKey.get(key) ?? byKey.set(key, { key, pump, slots: [] }).get(key)!
      group.slots.push(slot)
    }
    let index = 0
    return [...byKey.values()].map((group) => ({ ...group, slots: group.slots.map((slot): ProfileSlot =>
      ({ ...slot, letter: slot.key === BASE_KEY ? 'Base' : profileLetter(index++) })) }))
  }, [state])
  const rows = useMemo(() => groups.flatMap((group) => group.slots), [groups])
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
      return trace ? [{ label: `${row.letter} ${option.label}`, group: row.letter, color: colorFor(row.color),
        dash: option.dash, width: row.letter === 'Base' ? 2 : 1.5, axis: option.axis, unit: trace.unit,
        times: trace.times, values: trace.readings }] : []
    })
  }), [rows, traces, native.loaded, saved.loaded])

  const isListed = (id: number) => state.base?.dispenseId === id || state.references.some((slot) => sourceDispenseId(slot.selection) === id)
  // Adds the pump's newest `count` dispenses that aren't already in the list, paging back through its history as needed.
  const addNewest = async (picked: Pump, count = 1) => {
    setCycleSlot(null)
    try {
      const found: DispenseSummary[] = []
      let cursor: string | undefined
      do {
        const page = await getDispenses(picked.id, { limit: Math.min(200, count + 25), cursor })
        found.push(...page.items.filter((item) => !isListed(item.id)).slice(0, count - found.length))
        cursor = page.nextCursor ?? undefined
      } while (cursor && found.length < count)
      if (found.length === 0) { setError(`No more dispenses to add for ${picked.serial}.`); return }
      for (const dispense of found) dispatch({ type: 'add', selection: { kind: 'dispense', profile: toProfile(dispense, picked) } })
      setError('')
    } catch (cause) {
      setError(`Could not load dispenses for ${picked.serial}: ${cause instanceof Error ? cause.message : cause}`)
    }
  }
  const removeSlots = (keys: number[]) => {
    dispatch({ type: 'remove', keys })
    if (cycleSlot && keys.includes(cycleSlot.key)) setCycleSlot(null)
    setHovered(null)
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
    <div className="profiling-title">
      <h1>Profiling</h1>
      <p className="base-indicator"><span>Base dispense</span>
        <strong style={{ color: colorFor(0) }}>{state.base ? `${state.base.pump.serial} · ${state.base.pump.name}` : 'None'}</strong>
        <small>Choose from sidebar</small>
      </p>
    </div>
    {error && <p className="profiles-errors" role="alert">{error}</p>}
    {state.base && <>
      {cycleSlot && <DispenseHistory key={`cycle-${cycleSlot.key}`} pump={cycleSlot.pump} full={false} isListed={isListed} actionLabel="Use"
        onAdd={(profile) => {
          if (cycleSlot.key === BASE_KEY) dispatch({ type: 'base', profile })
          else dispatch({ type: 'replace', key: cycleSlot.key, profile })
          setCycleSlot(null)
        }}
        onClose={() => setCycleSlot(null)} />}
      <section className="profiles">
        <div className="profile-list"><div className="profile-table-wrap"><table className="profile-table">
          <thead><tr><th scope="col"><span className="visually-hidden">Remove / show</span></th>
            <th scope="col"><span className="visually-hidden">Profile</span></th>
            <th scope="col">Cycle</th>
            <th scope="col" title="Stored dispense number, unique across all pumps">Dispense #</th>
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
          <tbody>{groups.map((group) => {
            const first = group.slots[0].selection
            // The base stays when its group is cleared; Show/Hide All covers it too.
            const removable = group.slots.flatMap((slot) => slot.key === BASE_KEY ? [] : [slot.key])
            const allHidden = group.slots.every((slot) => slot.hidden)
            const open = !collapsed.has(group.key)
            return <Fragment key={group.key}>
            <tr className={`profile-group-head${open ? '' : ' collapsed'}`}>
              {/* One cell from the left edge, so the name sits right after the chevron however wide the first column gets */}
              <td colSpan={TRACE_OPTIONS.length + 5}>
                <div className="profile-add-actions">
                  <button type="button" className="profile-collapse" aria-expanded={open}
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${group.pump?.serial ?? 'saved reference'} rows`}
                    title={open ? 'Collapse' : 'Expand'} onClick={() => toggleCollapsed(group.key)}><ChevronIcon /></button>
                  {group.pump ? <>
                    <span className="profile-group-name">{group.pump.name}<small>{group.pump.serial}</small></span>
                    <DispensePicker pump={group.pump} isListed={isListed} icon={<PlusIcon />} text="Add Dispense"
                      onPick={(profile) => dispatch({ type: 'add', selection: { kind: 'dispense', profile } })} />
                    <AddLastMenu pump={group.pump} icon={<HourglassIcon />} onAdd={(count) => void addNewest(group.pump!, count)} />
                  </> : first.kind === 'saved' && <span className="profile-group-name">
                    {first.reference.name} · v{first.version.versionNumber}<small>{first.version.source.pumpSerial}</small>
                  </span>}
                  <button type="button" className="text-button" disabled={removable.length === 0}
                    title={removable.length < group.slots.length ? 'Remove all but the base' : 'Remove all'}
                    onClick={() => removeSlots(removable)}><TrashIcon />Delete All</button>
                  <button type="button" className="text-button"
                    onClick={() => dispatch({ type: 'setHidden', keys: group.slots.map((slot) => slot.key), hidden: !allHidden })}>
                    <EyeIcon open={allHidden} />{allHidden ? 'Show All' : 'Hide All'}</button>
                </div>
              </td><td />
            </tr>
            {open && group.slots.map((slot) => <ProfileRow key={slot.key} slot={slot}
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
              onRemove={() => removeSlots([slot.key])}
              onHover={(value) => setHovered((current) => value ? slot.letter : current === slot.letter ? null : current)} onRetry={() => retry(slot)} />)}
          </Fragment>
          })}</tbody>
        </table></div>
          {/* Last row of the list, outside the scroller so its dropdown isn't clipped */}
          <div className="profile-add-row">
            <ChoiceMenu label="Add reference profile" icon={<PlusIcon />} text="Add References" kind="pump" disabled={false}
              onPick={(choice) => { if (choice.pump) void addNewest(choice.pump) }} />
          </div>
        </div>
        <ProfileChart lines={lines} emptyText={traces.length === 0 ? 'Trace Not Selected' :
          [...Object.values(native.states), ...Object.values(saved.states)].some((status) => status.loading) ? 'Loading profiles…' : 'No trace data'}
          highlight={rows.some((row) => row.letter === hovered && !row.hidden) ? hovered : null} onCursor={setCursorTime} />
      </section>
    </>}
    {/* Keep the empty chart frame up so a cleared page isn't blank */}
    {!state.base && <section className="profiles">
      <ProfileChart lines={[]} emptyText="Base Not Selected" emptyHint="Choose from sidebar" highlight={null} onCursor={setCursorTime} />
    </section>}
  </div>
}
