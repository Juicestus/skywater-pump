import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getChemicals, getPumps, type Page } from './api'
import { toPump, type Pump } from './profiles'

export interface Choice {
  value: string
  label: string
  pump?: Pump
}

export function ChoiceMenu({ label, icon, text, kind, disabled, onPick, children, sidebar = false }: {
  label: string
  icon: ReactNode
  text?: string
  kind: 'pump' | 'chemical'
  disabled: boolean
  onPick: (choice: Choice) => void
  children?: ReactNode
  sidebar?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const menuRef = useRef<HTMLDivElement>(null)
  const cursor = cursors[cursors.length - 1]
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setOpen(false); setQuery(''); setCursors([undefined])
      }
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])
  const result = useQuery({
    queryKey: ['choices', kind, search, cursor, sidebar],
    queryFn: async ({ signal }): Promise<Page<Choice>> => {
      if (kind === 'chemical') {
        const page = await getChemicals({ q: search, cursor, limit: 25 }, signal)
        return { ...page, items: page.items.map((value) => ({ value, label: value })) }
      }
      const page = await getPumps({ q: search, cursor, limit: 25, hasDispenses: !sidebar }, signal)
      return { ...page, items: page.items.map((item) => {
        const pump = toPump(item)
        return { value: String(pump.id), label: `${pump.serial} · ${pump.name}`, pump }
      }) }
    },
    enabled: open && search === query.trim(),
  })
  const busy = result.isPending || search !== query.trim()
  const close = () => {
    setOpen(false)
    setQuery('')
    setCursors([undefined])
  }
  const pick = (choice: Choice) => { close(); onPick(choice) }

  return (
    <div ref={menuRef} className={`add-menu${sidebar ? ' sidebar-picker' : ''}`}
      onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close() }}
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
      <button type="button" className={sidebar ? 'pump-picker-button' : text ? 'text-button' : 'icon-button'}
        aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={(event) => { event.currentTarget.focus(); if (open) close(); else setOpen(true) }}>
        {icon}{text}
      </button>
      {!sidebar && !text && <span className="tooltip" aria-hidden="true">{label}</span>}
      {open && (
        <div className="add-menu-pop">
          {children}
          <input type="search" className="add-menu-search" placeholder="Search…" maxLength={200}
            aria-label={`Search: ${label}`} autoFocus value={query}
            onChange={(event) => { setQuery(event.target.value); setCursors([undefined]) }}
            onKeyDown={(event) => {
              // Shh. See espresso.ts.
              if (event.key === 'Enter' && kind === 'pump' && query.trim().toLowerCase() === 'coffee') {
                event.preventDefault()
                void import('./espresso').then(({ espressoPump }) => {
                  const pump = toPump(espressoPump)
                  pick({ value: String(pump.id), label: `${pump.serial} · ${pump.name}`, pump })
                })
                return
              }
              if (event.key === 'Enter' && !busy && result.data?.items[0]) {
                event.preventDefault(); pick(result.data.items[0])
              }
            }} />
          <ul className="add-menu-list" role="menu">
            {busy && <li role="none" className="add-menu-empty">Loading…</li>}
            {result.error && <li role="none" className="add-menu-empty">
              Could not load {kind === 'pump' ? 'pumps' : 'chemicals'}.
              <button type="button" onClick={() => void result.refetch()}>Retry</button>
            </li>}
            {!busy && !result.error && result.data?.items.length === 0 && <li role="none" className="add-menu-empty">No matches</li>}
            {!busy && result.data?.items.map((choice) => (
              <li key={choice.value} role="none">
                <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(choice)}>{choice.label}</button>
              </li>
            ))}
          </ul>
          <div className="choice-pagination">
            <button type="button" disabled={cursors.length === 1 || busy}
              onClick={() => setCursors((current) => current.slice(0, -1))}>Previous</button>
            <button type="button" disabled={!result.data?.nextCursor || busy}
              onClick={() => setCursors((current) => [...current, result.data!.nextCursor!])}>Next</button>
          </div>
        </div>
      )}
    </div>
  )
}
