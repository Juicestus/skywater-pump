import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getDispenses } from './api'
import { toProfile, type Profile, type Pump } from './profiles'
import { queryClient } from './queryClient'

// A bubble under its button, fixed to the viewport so a scrolling table can't clip it. Presses outside, Escape,
// focus leaving, and any scroll or resize that would move the button out from under it all close it.
// `reset` clears the bubble's own fields; it runs as the bubble opens, so each opening starts fresh.
function useBubble(reset: () => void = () => {}) {
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const open = anchor !== null
  const close = () => setAnchor(null)
  useEffect(() => {
    if (!open) return
    const close = () => setAnchor(null)
    const outside = (event: Event) => {
      if (!(event.target instanceof Node && ref.current?.contains(event.target))) close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('scroll', outside, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', close)
    }
  }, [open])
  return {
    open, close,
    style: anchor ? { position: 'fixed', top: anchor.top, left: anchor.left } as const : undefined,
    toggle: (event: MouseEvent<HTMLButtonElement>) => {
      event.currentTarget.focus()
      if (open) { close(); return }
      const rect = event.currentTarget.getBoundingClientRect()
      reset()
      setAnchor({ top: rect.bottom + 4, left: rect.left })
    },
    container: {
      ref, className: 'add-menu',
      onBlur: (event: React.FocusEvent) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close() },
      onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Escape') close() },
    },
  }
}

// Condensed dispense history in a bubble.
export function DispensePicker({ pump, isListed, onPick, icon, text }: {
  pump: Pump
  isListed: (id: number) => boolean
  onPick: (profile: Profile) => void
  icon: ReactNode
  text: string
}) {
  const [cycle, setCycle] = useState('')
  const [searchCycle, setSearchCycle] = useState<number | undefined>()
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const bubble = useBubble(() => { setCycle(''); setSearchCycle(undefined); setCursors([undefined]) })
  const { open, close } = bubble
  const cursor = cursors[cursors.length - 1]
  useEffect(() => {
    const timer = setTimeout(() => { setSearchCycle(cycle === '' ? undefined : Number(cycle)); setCursors([undefined]) }, 200)
    return () => clearTimeout(timer)
  }, [cycle])
  const history = useQuery({
    queryKey: ['history', pump.id, cursor, searchCycle, 10],
    queryFn: ({ signal }) => getDispenses(pump.id, { limit: 10, cursor, cycleNumber: searchCycle }, signal),
    enabled: open,
  })
  const busy = history.isFetching || (cycle === '' ? undefined : Number(cycle)) !== searchCycle

  return (
    <div {...bubble.container}>
      <button type="button" className="text-button" aria-haspopup="menu" aria-expanded={open}
        aria-label={`${text} from ${pump.serial}`} onClick={bubble.toggle}>
        {icon}{text}
      </button>
      {open && (
        <div className="add-menu-pop dispense-picker-pop" style={bubble.style}>
          <input type="number" className="add-menu-search" placeholder="Cycle number…" min={0} step={1}
            aria-label={`Search cycles of ${pump.serial}`} autoFocus value={cycle}
            onChange={(event) => setCycle(event.target.value)} />
          <ul className="add-menu-list" role="menu">
            {busy && !history.data && <li role="none" className="add-menu-empty">Loading…</li>}
            {history.error && <li role="none" className="add-menu-empty">
              Could not load dispenses.
              <button type="button" onClick={() => void history.refetch()}>Retry</button>
            </li>}
            {!busy && !history.error && history.data?.items.length === 0 && <li role="none" className="add-menu-empty">No matches</li>}
            {history.data?.items.map((dispense) => {
              const listed = isListed(dispense.id)
              return <li key={dispense.id} role="none">
                <button type="button" role="menuitem" disabled={listed} title={`Stored dispense #${dispense.id}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => { close(); onPick(toProfile(dispense, pump)) }}>
                  {dispense.cycleNumber} · {new Date(dispense.triggeredAt).toLocaleString()}{listed ? ' · Selected' : ''}
                </button>
              </li>
            })}
          </ul>
          <div className="choice-pagination">
            <button type="button" disabled={cursors.length === 1 || busy}
              onClick={() => setCursors((current) => current.slice(0, -1))}>‹ Newer 10</button>
            {/* Goes back to the server for this page, ignoring the cache, so dispenses recorded since it loaded
                show up; every other cached page of this pump's history is marked stale too. */}
            <button type="button" disabled={busy}
              onClick={() => void queryClient.invalidateQueries({ queryKey: ['history', pump.id] })}>
              {history.isFetching ? 'Refreshing…' : 'Refresh'}</button>
            <button type="button" disabled={!history.data?.nextCursor || busy}
              onClick={() => setCursors((current) => [...current, history.data!.nextCursor!])}>Older 10 ›</button>
          </div>
        </div>
      )}
    </div>
  )
}

// Adds the pump's newest dispenses in one go; the count is picked from a row of buttons in a bubble, or typed in.
export function AddLastMenu({ pump, icon, onAdd }: { pump: Pump; icon: ReactNode; onAdd: (count: number) => void }) {
  const [typed, setTyped] = useState('')
  const bubble = useBubble(() => setTyped(''))
  const count = Number(typed)
  const valid = typed !== '' && Number.isSafeInteger(count) && count > 0
  const add = (count: number) => { bubble.close(); onAdd(count) }
  return (
    <div {...bubble.container}>
      <button type="button" className="text-button" aria-haspopup="menu" aria-expanded={bubble.open}
        aria-label={`Add last dispenses from ${pump.serial}`} onClick={bubble.toggle}>
        {icon}Add Last...
      </button>
      {bubble.open && <div className="add-menu-pop last-n-pop" style={bubble.style}>
        <div role="menu" aria-label="Number of dispenses">
          {[1, 5, 10].map((count) => <button key={count} type="button" role="menuitem"
            onMouseDown={(event) => event.preventDefault()} onClick={() => add(count)}>{count}</button>)}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); if (valid) add(count) }}>
          <input type="number" min={1} step={1} placeholder="Other" value={typed}
            aria-label={`Number of dispenses to add from ${pump.serial}`} onChange={(event) => setTyped(event.target.value)} />
          <button type="submit" disabled={!valid}>Add</button>
        </form>
      </div>}
    </div>
  )
}
