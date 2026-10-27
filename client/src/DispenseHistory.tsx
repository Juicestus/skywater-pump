import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getDispenses } from './api'
import { toProfile, type Profile, type Pump } from './profiles'

export function DispenseHistory({ pump, isListed, full, onAdd, onClose, actionLabel = 'Add' }: {
  pump: Pump
  isListed: (id: number) => boolean
  full: boolean
  onAdd: (profile: Profile) => void
  onClose: () => void
  actionLabel?: string
}) {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const [cycle, setCycle] = useState('')
  const [searchCycle, setSearchCycle] = useState<number | undefined>()
  const cursor = cursors[cursors.length - 1]
  const history = useQuery({
    queryKey: ['history', pump.id, cursor, searchCycle],
    queryFn: ({ signal }) => getDispenses(pump.id, { limit: 25, cursor, cycleNumber: searchCycle }, signal),
  })
  return (
    <section className="dispense-history" aria-label={`Dispense history for ${pump.serial}`}>
      <div className="history-heading">
        <h2>{pump.serial} · Recent dispenses</h2>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <form className="history-search" onSubmit={(event) => {
        event.preventDefault()
        setSearchCycle(cycle === '' ? undefined : Number(cycle))
        setCursors([undefined])
      }}>
        <label>Cycle number <input type="number" min={0} step={1} value={cycle}
          onChange={(event) => setCycle(event.target.value)} /></label>
        <button type="submit">Search</button>
        <button type="button" onClick={() => {
          setCycle(''); setSearchCycle(undefined); setCursors([undefined])
          if (searchCycle === undefined && cursors.length === 1) void history.refetch()
        }}>Latest</button>
      </form>
      {history.isPending && <p role="status">Loading dispense summaries…</p>}
      {history.error && <p role="alert">Could not load history: {history.error.message} <button type="button" onClick={() => void history.refetch()}>Retry</button></p>}
      {history.data && <>
        <ul className="history-list">
          {history.data.items.map((dispense) => <li key={dispense.id}>
            <button type="button" disabled={full || isListed(dispense.id)} title={`Stored dispense #${dispense.id}`}
              onClick={() => onAdd(toProfile(dispense, pump))}>
              {actionLabel} · Cycle {dispense.cycleNumber} · {new Date(dispense.triggeredAt).toLocaleString()}
              {isListed(dispense.id) ? ' · Selected' : ''}
            </button>
          </li>)}
        </ul>
        {history.data.items.length === 0 && <p>No matching dispenses.</p>}
        <div className="choice-pagination">
          <button type="button" disabled={cursors.length === 1 || history.isFetching}
            onClick={() => setCursors((current) => current.slice(0, -1))}>Newer</button>
          <button type="button" disabled={!history.data.nextCursor || history.isFetching}
            onClick={() => setCursors((current) => [...current, history.data!.nextCursor!])}>Older</button>
          <button type="button" disabled={history.isFetching} onClick={() => void history.refetch()}>Refresh</button>
        </div>
      </>}
    </section>
  )
}
