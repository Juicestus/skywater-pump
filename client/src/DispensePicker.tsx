import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getDispenses } from './api'
import { toProfile, type Profile, type Pump } from './profiles'

// Condensed dispense history in a bubble. The bubble is fixed to the viewport so a scrolling table can't clip it.
export function DispensePicker({ pump, isListed, onPick, icon, text }: {
  pump: Pump
  isListed: (id: number) => boolean
  onPick: (profile: Profile) => void
  icon: ReactNode
  text: string
}) {
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null)
  const [cycle, setCycle] = useState('')
  const [searchCycle, setSearchCycle] = useState<number | undefined>()
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const menuRef = useRef<HTMLDivElement>(null)
  const open = anchor !== null
  const cursor = cursors[cursors.length - 1]
  const close = () => { setAnchor(null); setCycle(''); setSearchCycle(undefined); setCursors([undefined]) }
  // Presses outside, and any scroll or resize that would move the button out from under the bubble, close it.
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) close()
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
    <div ref={menuRef} className="add-menu"
      onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close() }}
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
      <button type="button" className="text-button" aria-haspopup="menu" aria-expanded={open}
        aria-label={`${text} from ${pump.serial}`}
        onClick={(event) => {
          event.currentTarget.focus()
          if (open) { close(); return }
          const rect = event.currentTarget.getBoundingClientRect()
          setAnchor({ top: rect.bottom + 4, left: rect.left })
        }}>
        {icon}{text}
      </button>
      {anchor && (
        <div className="add-menu-pop dispense-picker-pop" style={{ position: 'fixed', top: anchor.top, left: anchor.left }}>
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
            <button type="button" disabled={!history.data?.nextCursor || busy}
              onClick={() => setCursors((current) => [...current, history.data!.nextCursor!])}>Older 10 ›</button>
          </div>
        </div>
      )}
    </div>
  )
}
