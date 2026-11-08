import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getAllSamples, getDispenses, getTraces, type DispenseSummary } from './api'
import { SUMMARY_HEADER, TRACE_HEADER, exportFileName, localInput, summaryRow, toCsv, toRange, traceRows, type Cell } from './exportData'
import { CHANNELS, TRACE_LABELS, type Pump, type TraceName } from './profiles'

type Content = 'summaries' | 'traces'
// Raw samples are heavy, so a trace export takes only the newest dispenses in the range.
const TRACE_LIMIT = 50
const DAY_MS = 24 * 60 * 60 * 1000
const show = (value: string | number | null) => value ?? '—'

// The inputs stop at seconds and `to` is exclusive, so a range's `to` lands on the second after its end.
// Date buttons run up to now.
const PRESETS: { label: string; start: (end: number) => number }[] = [
  { label: 'Today', start: (end) => new Date(end).setHours(0, 0, 0, 0) },
  { label: 'Last 7 days', start: (end) => end - 7 * DAY_MS },
  { label: 'Last 2 weeks', start: (end) => end - 14 * DAY_MS },
  { label: 'Last month', start: (end) => { const date = new Date(end); return date.setMonth(date.getMonth() - 1) } },
]
const presetRange = (preset: (typeof PRESETS)[number]) => {
  const end = Date.now() + 1000
  return { from: localInput(preset.start(end)), to: localInput(end) }
}
// Before any button is pressed: the week up to the pump's latest dispense, so there is data to see.
const defaultRange = (pump?: Pump) => {
  const end = pump?.latest ? Date.parse(pump.latest.triggeredAt) + 1000 : Date.now()
  return { from: localInput(end - 7 * DAY_MS), to: localInput(end) }
}
// These look up where the Nth newest dispense falls, then cover from it to the newest.
const COUNT_PRESETS = [50, 100]

function download(csv: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  // Freed after the click has handed the file to the browser
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function ExportDataPage({ pump }: { pump?: Pump }) {
  const [from, setFrom] = useState(() => defaultRange(pump).from)
  const [to, setTo] = useState(() => defaultRange(pump).to)
  // The quick-range button behind the current inputs, lit until either input is edited by hand.
  const [preset, setPreset] = useState<string | null>(null)
  const [counting, setCounting] = useState<number | null>(null)
  // Picking a pump in the sidebar (even the same one again) moves the range to its latest data.
  const [rangePump, setRangePump] = useState(pump)
  if (pump !== rangePump) {
    const next = defaultRange(pump)
    setRangePump(pump); setFrom(next.from); setTo(next.to); setPreset(null)
  }
  const [content, setContent] = useState<Content>('summaries')
  const [channels, setChannels] = useState<TraceName[]>(['dispensePressure'])
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  const range = toRange(from, to)
  const preview = useQuery({
    queryKey: ['export-preview', pump?.id, range?.from, range?.to],
    queryFn: ({ signal }) => getDispenses(pump!.id, { limit: 10, ...range }, signal),
    enabled: !!pump && !!range,
  })

  if (!pump) return <div className="export-page">
    <h1>Export Data</h1>
    <div className="profile-chart"><p className="chart-empty">Pump Not Selected<small>Choose from sidebar</small></p></div>
  </div>

  const pickCount = async (count: number) => {
    setCounting(count)
    try {
      const { items } = await getDispenses(pump.id, { limit: count })
      if (items.length === 0) { setError('No dispenses recorded for this pump.'); return }
      setFrom(localInput(Date.parse(items[items.length - 1].triggeredAt)))
      setTo(localInput(Date.parse(items[0].triggeredAt) + 1000))
      setPreset(`Last ${count} dispenses`); setError('')
    } catch (cause) {
      setError(`Could not find the last ${count} dispenses: ${cause instanceof Error ? cause.message : cause}`)
    } finally {
      setCounting(null)
    }
  }

  const runExport = async () => {
    if (!range) return
    const controller = new AbortController()
    running.current = controller
    const { signal } = controller
    setError('')
    try {
      const dispenses: DispenseSummary[] = []
      let cursor: string | undefined
      do {
        setProgress(`Listing dispenses… ${dispenses.length}`)
        const page = await getDispenses(pump.id, { ...range, limit: 200, cursor }, signal)
        dispenses.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor && (content === 'summaries' || dispenses.length < TRACE_LIMIT))
      if (dispenses.length === 0) { setError('No dispenses in this range.'); return }

      let csv: string
      if (content === 'summaries') csv = toCsv(SUMMARY_HEADER, dispenses.map(summaryRow))
      else {
        const chosen = dispenses.slice(0, TRACE_LIMIT)
        const rows: Cell[][] = []
        for (const [index, dispense] of chosen.entries()) {
          setProgress(`Fetching traces ${index + 1} / ${chosen.length}…`)
          const { items } = await getTraces(dispense.id, signal)
          const traces = channels.flatMap((name) => items.filter((trace) => trace.channelKey === CHANNELS[name]))
          const samples = await Promise.all(traces.map((trace) => getAllSamples(dispense.id, trace.channelKey, signal)))
          traces.forEach((trace, at) => rows.push(...traceRows(dispense, trace, samples[at])))
        }
        csv = toCsv(TRACE_HEADER, rows)
      }
      download(csv, exportFileName(pump.serial, content, from, to))
    } catch (cause) {
      if (!signal.aborted) setError(`Export failed: ${cause instanceof Error ? cause.message : cause}`)
    } finally {
      if (running.current === controller) { running.current = null; setProgress(null) }
    }
  }

  return <div className="export-page">
    <h1>Export Data</h1>
    <p className="export-pump">{pump.serial} · {pump.name}<small>Choose pump from sidebar</small></p>

    {/* Only the Download CSV button exports; Enter in a field does nothing */}
    <form className="export-form" onSubmit={(event) => event.preventDefault()}>
      <fieldset>
        <legend>Content</legend>
        <label><input type="radio" name="content" checked={content === 'summaries'} onChange={() => setContent('summaries')} />
          Dispense summaries</label>
        <label><input type="radio" name="content" checked={content === 'traces'} onChange={() => setContent('traces')} />
          Trace data <small>(newest {TRACE_LIMIT} dispenses)</small></label>
      </fieldset>
      <fieldset>
        <legend>Range</legend>
        <label>From <input type="datetime-local" step={1} value={from}
          onChange={(event) => { setFrom(event.target.value); setPreset(null) }} /></label>
        <label>To <input type="datetime-local" step={1} value={to}
          onChange={(event) => { setTo(event.target.value); setPreset(null) }} /></label>
        {!range && <span className="export-invalid" role="alert">From must be before To</span>}
        <div className="export-presets">
          {PRESETS.map((option) => <button type="button" key={option.label} aria-pressed={preset === option.label}
            onClick={() => { const next = presetRange(option); setFrom(next.from); setTo(next.to); setPreset(option.label) }}>
            {option.label}</button>)}
          {COUNT_PRESETS.map((count) => <button type="button" key={count} aria-pressed={preset === `Last ${count} dispenses`}
            disabled={counting !== null} onClick={() => void pickCount(count)}>
            {counting === count ? 'Finding…' : `Last ${count} dispenses`}</button>)}
        </div>
      </fieldset>
      {content === 'traces' && <fieldset>
        <legend>Channels</legend>
        {(Object.keys(CHANNELS) as TraceName[]).map((name) => <label key={name}>
          <input type="checkbox" checked={channels.includes(name)}
            onChange={() => setChannels((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name])} />
          {TRACE_LABELS[name]}
        </label>)}
      </fieldset>}
      <div className="export-actions">
        <button type="button" disabled={!range || progress !== null || (content === 'traces' && channels.length === 0)}
          onClick={() => void runExport()}>
          Download CSV</button>
        {progress && <>
          <span role="status">{progress}</span>
          <button type="button" onClick={() => running.current?.abort()}>Cancel</button>
        </>}
      </div>
      {error && <p className="profiles-errors" role="alert">{error}</p>}
    </form>

    <section className="export-preview">
      <h2>Preview</h2>
      {preview.isPending && range && <p role="status">Loading…</p>}
      {preview.error && <p role="alert">Could not load dispenses: {preview.error.message}
        <button type="button" onClick={() => void preview.refetch()}>Retry</button></p>}
      {preview.data && preview.data.items.length === 0 && <p>No dispenses in this range.</p>}
      {preview.data && preview.data.items.length > 0 && <>
        <div className="profile-table-wrap"><table className="profile-table">
          <thead><tr><th scope="col">Cycle</th><th scope="col">Time</th><th scope="col">Recipe</th>
            <th scope="col">Pump DC</th><th scope="col">Motor volume (mL)</th><th scope="col">Measured volume (mL)</th>
            <th scope="col">Confirmation (%)</th><th scope="col">Avg press. (psi)</th></tr></thead>
          <tbody>{preview.data.items.map((dispense) => <tr key={dispense.id}>
            <td>{dispense.cycleNumber}</td><td>{new Date(dispense.triggeredAt).toLocaleString()}</td>
            <td>{show(dispense.recipeNumber)}</td>
            <td>{dispense.pressureMatchPct === null ? '—' : `${dispense.pressureMatchPct}%`}</td>
            <td>{show(dispense.dispensedMotorVolumeMl)}</td><td>{show(dispense.dispenseVolumeMeasuredMl)}</td>
            <td>{show(dispense.confirmationPct)}</td><td>{show(dispense.avgDispensePressurePsi)}</td>
          </tr>)}</tbody>
        </table></div>
        <small className="export-preview-note">{preview.data.nextCursor ? 'Newest 10 shown; more in range.' : 'All dispenses in range shown.'}</small>
      </>}
    </section>
  </div>
}
