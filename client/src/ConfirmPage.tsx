import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { getDispenses, type DispenseSummary } from './api'
import type { Pump } from './profiles'
import './ConfirmPage.css'

// The pump's Dispense Confirmation metrics, in the order the Entegris Confirm tab lists them.
// `score` rows test the cycle's own % match; every other row tests |cycle − reference|.
interface Metric {
  stage: string
  name: string
  unit: string
  pinned?: true
  score?: true
}

const METRICS: Metric[] = [
  { stage: 'Ready', name: 'Ready Pressure', unit: 'psi', pinned: true },
  { stage: 'Ready', name: 'Ready Correction Volume', unit: 'mL', pinned: true },
  { stage: 'Dispense', name: 'Pressure Profile Compare', unit: '%', pinned: true, score: true },
  { stage: 'Dispense', name: 'Flow Profile Compare', unit: '%', score: true },
  { stage: 'Dispense', name: 'Max Pressure', unit: 'psi' },
  { stage: 'Dispense', name: 'Average Pressure', unit: 'psi' },
  { stage: 'Dispense', name: 'Cutoff Pressure', unit: 'psi' },
  { stage: 'Dispense', name: 'Average Motor Rate', unit: 'mL/s' },
  { stage: 'Dispense', name: 'Total Motor Volume', unit: 'mL' },
  { stage: 'Dispense', name: 'Air Detect Volume', unit: 'mL' },
  { stage: 'Dispense', name: 'Total Flow Volume', unit: 'mL' },
  { stage: 'Filtration', name: 'Average ΔPressure', unit: 'psi' },
  { stage: 'Filtration', name: 'Maximum Upstream Pressure', unit: 'psi' },
  { stage: 'Vent', name: 'Total Time', unit: 's' },
  { stage: 'Fill', name: 'Minimum Fill Pressure', unit: 'psi' },
  { stage: 'Fill', name: 'Average Motor Rate', unit: 'mL/s' },
  { stage: 'Fill', name: 'Total Time', unit: 's' },
  { stage: 'Cycle', name: 'Total Time', unit: 's' },
  { stage: 'Dispense', name: 'Max Pressure Time', unit: 'ms' },
]

const metricKey = (metric: Metric) => `${metric.stage} – ${metric.name}`
const DEFAULT_PINS = METRICS.filter((m) => m.pinned).map(metricKey)
const COLUMNS = ['Metric', 'Cycle', 'Reference', 'Test value', 'Result', 'Warning limit', 'Error limit', 'Mode']

// Pins are a per-browser convenience; storage can be missing or blocked, so fall back to the defaults.
const PINS_STORAGE = 'confirm-pinned-metrics'
function loadPins(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PINS_STORAGE) ?? 'null')
    if (Array.isArray(saved)) return saved.filter((key): key is string => METRICS.some((m) => metricKey(m) === key))
  } catch { /* use the defaults */ }
  return DEFAULT_PINS
}
function savePins(pins: string[]) {
  try { localStorage.setItem(PINS_STORAGE, JSON.stringify(pins)) } catch { /* pins last for this visit only */ }
}
// How many recent dispenses the picker offers.
const HISTORY = 20

const show = (value: string | number | null | undefined) => value ?? '—'

function MetricRows({ title, metrics, pinned, onTogglePin, emptyText }: {
  title: string
  metrics: Metric[]
  pinned: boolean
  onTogglePin: (key: string) => void
  emptyText: string
}) {
  return (
    <>
      <tr className="profile-group-head"><td colSpan={COLUMNS.length}>
        <span className="profile-group-name">{title}</span>
      </td></tr>
      {metrics.length === 0 && <tr><td colSpan={COLUMNS.length} className="confirm-empty">{emptyText}</td></tr>}
      {metrics.map((metric) => (
        <tr key={metricKey(metric)}>
          <th scope="row" className="confirm-metric">
            <button type="button" className={`confirm-pin${pinned ? ' pinned' : ''}`} aria-pressed={pinned}
              aria-label={`${pinned ? 'Unpin' : 'Pin'} ${metricKey(metric)}`} title={pinned ? 'Unpin' : 'Pin to top'}
              onClick={() => onTogglePin(metricKey(metric))}>{pinned ? '★' : '☆'}</button>
            {metricKey(metric)} <small>({metric.unit})</small>
          </th>
          {/* Per-metric values, limits and modes aren't recorded yet. */}
          <td>—</td><td>—</td><td>—</td>
          <td><span className="confirm-result unknown">—</span></td>
          <td>—</td><td>—</td><td>—</td>
        </tr>
      ))}
    </>
  )
}

function DispenseHeader({ pump, dispense }: { pump: Pump; dispense: DispenseSummary | null }) {
  const at = dispense ? new Date(dispense.triggeredAt) : undefined
  return (
    <dl className="confirm-header">
      <div><dt>Pump</dt><dd>{pump.serial} · {pump.name}</dd></div>
      <div><dt>Cycle</dt><dd>{show(dispense?.cycleNumber)}</dd></div>
      <div><dt>Recipe</dt><dd>{show(dispense?.recipeNumber)}</dd></div>
      <div><dt>Reference cycle</dt><dd>{show(dispense?.referenceCycleNumber)}</dd></div>
      <div><dt>Time</dt><dd>{at ? at.toLocaleString() : '—'}</dd></div>
    </dl>
  )
}

export function ConfirmPage({ pump }: { pump?: Pump }) {
  // No choice follows the newest dispense as it arrives. A choice is tied to its pump,
  // so switching pumps in the sidebar goes back to following the latest.
  const [chosen, setChosen] = useState<{ pumpId: number; dispenseId: number } | null>(null)
  const chosenId = chosen && chosen.pumpId === pump?.id ? chosen.dispenseId : null
  const setChosenId = (id: number | null) => setChosen(id === null || !pump ? null : { pumpId: pump.id, dispenseId: id })
  const result = useQuery({
    queryKey: ['confirmDispenses', pump?.id],
    queryFn: ({ signal }) => getDispenses(pump!.id, { limit: HISTORY }, signal),
    enabled: !!pump,
    refetchInterval: 5_000,
  })
  const items = result.data?.items ?? []
  const dispense = (chosenId === null ? items[0] : items.find((item) => item.id === chosenId)) ?? null
  const pct = dispense?.confirmationPct ?? null

  const [pins, setPins] = useState(loadPins)
  const togglePin = (key: string) => setPins((current) => {
    const next = current.includes(key) ? current.filter((pin) => pin !== key) : [...current, key]
    savePins(next)
    return next
  })
  // Both groups keep the pump's own metric order.
  const pinnedMetrics = METRICS.filter((m) => pins.includes(metricKey(m)))
  const otherMetrics = METRICS.filter((m) => !pins.includes(metricKey(m)))

  return (
    <div className="confirm-page">
      <h1>Confirm</h1>
      {!pump ? <p role="status" className="data-notice">Choose a pump from the sidebar.</p> : <>
        <section className="panel confirm-top">
          <div className="confirm-pick">
            <label htmlFor="confirm-dispense">Dispense</label>
            <select id="confirm-dispense" value={chosenId ?? 'latest'} disabled={items.length === 0}
              onChange={(event) => setChosenId(event.target.value === 'latest' ? null : Number(event.target.value))}>
              <option value="latest">Latest{items[0] ? ` (cycle ${items[0].cycleNumber})` : ''}</option>
              {items.map((item) => <option key={item.id} value={item.id}>
                Cycle {item.cycleNumber} · {new Date(item.triggeredAt).toLocaleString()}
              </option>)}
            </select>
          </div>
          <div className="confirm-status" role="status">
            <span>Overall confirmation</span>
            <strong>{pct === null ? '—' : `${pct}%`}</strong>
            {/* <small>Pass / warning / error needs per-metric limits, which aren't recorded yet.</small> */}
          </div>
        </section>

        {result.isPending && <p role="status" className="data-notice">Loading dispenses…</p>}
        {result.error && <p role="alert" className="data-notice">Could not load dispenses: {result.error.message}{' '}
          <button type="button" onClick={() => void result.refetch()}>Retry</button></p>}
        {result.isSuccess && items.length === 0 && <p role="status" className="data-notice">No dispenses recorded for this pump.</p>}
        {chosenId !== null && result.isSuccess && !dispense && <p role="status" className="data-notice">
          That dispense is no longer among the latest {HISTORY}.{' '}
          <button type="button" onClick={() => setChosenId(null)}>Show latest</button></p>}

        <section className="panel">
          <DispenseHeader pump={pump} dispense={dispense} />
        </section>

        <section className="panel">
          {/* <p className="confirm-note">
            The bridge doesn't read per-metric confirmation values, limits or modes from the pump yet,
            so the rows below are the metrics the pump reports, without values.
          </p> */}
          <div className="profile-table-wrap">
            <table className="profile-table confirm-table">
              <thead><tr>{COLUMNS.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
              <tbody>
                <MetricRows title="Pinned" metrics={pinnedMetrics} pinned onTogglePin={togglePin}
                  emptyText="No pinned metrics. Use ☆ on a row to pin it here." />
                <MetricRows title="Other metrics" metrics={otherMetrics} pinned={false} onTogglePin={togglePin}
                  emptyText="Every metric is pinned." />
              </tbody>
            </table>
          </div>
        </section>
      </>}
    </div>
  )
}
