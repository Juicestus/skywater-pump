import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addReferenceVersion, createReference, getReferences, getReferenceVersions, type ReferenceProfile, type ReferenceVersion } from './api'
import type { Profile } from './profiles'
import { sourceCaption } from './referenceData'
import { queryClient } from './queryClient'

function VersionPicker({ reference, isListed, onPick }: {
  reference: ReferenceProfile; isListed: (id: number) => boolean; onPick: (version: ReferenceVersion) => void
}) {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const cursor = cursors[cursors.length - 1]
  const versions = useQuery({
    queryKey: ['reference-versions', reference.id, cursor],
    queryFn: ({ signal }) => getReferenceVersions(reference.id, { limit: 10, cursor }, signal),
  })
  return <div className="reference-versions" aria-label={`Versions of ${reference.name}`}>
    {versions.isPending && <p role="status">Loading…</p>}
    {versions.error && <p role="alert">{versions.error.message} <button type="button" onClick={() => void versions.refetch()}>Retry</button></p>}
    <ul className="history-list">{versions.data?.items.map((version) => <li key={version.id}>
      <button type="button" disabled={isListed(version.source.dispenseId)} onClick={() => onPick(version)}>
        Add v{version.versionNumber} · {sourceCaption(version.source)}{version.notes ? ` · ${version.notes}` : ''}
      </button>
    </li>)}</ul>
    <div className="choice-pagination">
      <button type="button" disabled={cursors.length === 1 || versions.isFetching} onClick={() => setCursors((current) => current.slice(0, -1))}>Newer</button>
      <button type="button" disabled={!versions.data?.nextCursor || versions.isFetching}
        onClick={() => setCursors((current) => [...current, versions.data!.nextCursor!])}>Older</button>
    </div>
  </div>
}

export function SavedReferences({ chemical, isListed, onPick, onVersion, onClose }: {
  chemical: string; isListed: (id: number) => boolean
  onPick: (reference: ReferenceProfile, version: ReferenceVersion) => void
  onVersion: (reference: ReferenceProfile) => void; onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [chemicalDraft, setChemicalDraft] = useState(chemical)
  const [filter, setFilter] = useState({ q: '', chemical })
  const [expanded, setExpanded] = useState<number | null>(null)
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const cursor = cursors[cursors.length - 1]
  const references = useQuery({
    queryKey: ['references', filter, cursor],
    queryFn: ({ signal }) => getReferences({ ...filter, limit: 25, cursor }, signal),
  })
  return <section className="reference-library" aria-label="Saved references">
    <div className="history-heading"><h2>Saved references</h2><button type="button" onClick={onClose}>Close</button></div>
    <form className="history-search" onSubmit={(event) => {
      event.preventDefault(); setFilter({ q: query.trim(), chemical: chemicalDraft.trim() }); setCursors([undefined])
    }}>
      <label>Search<input type="search" aria-label="Search references" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} /></label>
      <label>Chemical<input value={chemicalDraft} maxLength={200} placeholder="All" onChange={(event) => setChemicalDraft(event.target.value)} /></label>
      <button type="submit">Search</button>
      <button type="button" onClick={() => { setChemicalDraft(''); setFilter({ q: query.trim(), chemical: '' }); setCursors([undefined]) }}>All chemicals</button>
    </form>
    {references.isPending && <p role="status">Loading…</p>}
    {references.error && <p role="alert">{references.error.message} <button type="button" onClick={() => void references.refetch()}>Retry</button></p>}
    {references.data?.items.length === 0 && <p>No matching references.</p>}
    <ul className="saved-reference-list">{references.data?.items.map((reference) => <li key={reference.id}>
      <div className="saved-reference-choice"><span>{reference.name} · {reference.chemical} · v{reference.latestVersion.versionNumber}
        <small>{sourceCaption(reference.latestVersion.source)}</small></span>
        <button type="button" disabled={isListed(reference.latestVersion.source.dispenseId)} onClick={() => onPick(reference, reference.latestVersion)}>Add</button>
        <button type="button" aria-expanded={expanded === reference.id} onClick={() => setExpanded(expanded === reference.id ? null : reference.id)}>Versions</button>
        <button type="button" onClick={() => onVersion(reference)}>New version</button>
      </div>
      {expanded === reference.id && <VersionPicker reference={reference} isListed={isListed} onPick={(version) => onPick(reference, version)} />}
    </li>)}</ul>
    <div className="choice-pagination">
      <button type="button" disabled={cursors.length === 1 || references.isFetching} onClick={() => setCursors((current) => current.slice(0, -1))}>Previous</button>
      <button type="button" disabled={!references.data?.nextCursor || references.isFetching}
        onClick={() => setCursors((current) => [...current, references.data!.nextCursor!])}>Next</button>
    </div>
  </section>
}

export interface ReferenceEdit { profile: Profile; reference?: ReferenceProfile }

export function ReferenceEditor({ edit, profiles, onSaved, onClose }: {
  edit: ReferenceEdit; profiles: Profile[]
  onSaved: (reference: ReferenceProfile, version: ReferenceVersion) => void; onClose: () => void
}) {
  const [name, setName] = useState('')
  const [chemical, setChemical] = useState(edit.profile.pump.chemical)
  const [notes, setNotes] = useState('')
  const [sourceId, setSourceId] = useState(String(edit.profile.dispenseId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const sources = [...new Map([...profiles, edit.profile].map((profile) => [profile.dispenseId, profile])).values()]
  return <section className="reference-editor" aria-label={edit.reference ? 'New reference version' : 'Save reference'}>
    <div className="history-heading"><h2>{edit.reference ? `${edit.reference.name} · New version` : 'Save reference'}</h2>
      <button type="button" disabled={busy} onClick={onClose}>Cancel</button></div>
    <form onSubmit={async (event) => {
      event.preventDefault(); setError(''); setBusy(true)
      const controller = new AbortController(); request.current = controller
      try {
        const input = { dispenseId: Number(sourceId), notes }
        const reference = edit.reference ?? await createReference({ ...input, name, chemical }, controller.signal)
        const version = edit.reference ? await addReferenceVersion(reference.id, input, controller.signal) : reference.latestVersion
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['references'] }),
          queryClient.invalidateQueries({ queryKey: ['reference-versions', reference.id] }),
        ])
        onSaved({ ...reference, latestVersion: version }, version)
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not save reference')
      } finally { if (!controller.signal.aborted) setBusy(false) }
    }}>
      <fieldset disabled={busy}>
        {!edit.reference && <>
          <label>Name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label>Chemical<input required maxLength={200} value={chemical} onChange={(event) => setChemical(event.target.value)} /></label>
        </>}
        <label>Dispense<select value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
          {sources.map((profile) => <option key={profile.dispenseId} value={profile.dispenseId}>
            {profile.pump.serial} · Cycle {profile.cycleNumber} · {new Date(profile.recordedAt).toLocaleString()}
          </option>)}
        </select></label>
        <label>Notes<input maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
        <button type="submit">{busy ? 'Saving…' : 'Save'}</button>
      </fieldset>
      {error && <p className="trace-error" role="alert">{error}</p>}
    </form>
  </section>
}
