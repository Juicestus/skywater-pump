import { useMemo } from 'react'
import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { getAllReferenceSamples, getAllSamples, getDispense, type Dispense, type ReferenceVersion } from './api'
import { CHANNELS, TRACE_LABELS, fullTrace, type FullTrace, type Profile, type TraceName } from './profiles'

const detailResults = (results: UseQueryResult<Dispense>[]) => results.map((result) => ({
  data: result.data, loading: result.isPending, error: result.error?.message,
}))
const sampleResults = (results: UseQueryResult<FullTrace>[]) => results.map((result) => ({
  data: result.data, loading: result.isPending, error: result.error?.message,
}))
export const traceKey = (id: number, name: TraceName) => `${id}:${name}`
// The direct bridge writer can replace a repaired capture at the same URI.
// Saved reference versions below remain immutable and need no polling.
const SOURCE_REFRESH_MS = 60_000

export function useSelectedTraces(profiles: Profile[], channels: TraceName[], sampleIds?: Set<number>) {
  const details = useQueries({
    queries: profiles.map((profile) => ({
      queryKey: ['dispense', profile.dispenseId],
      queryFn: ({ signal }: { signal: AbortSignal }) => getDispense(profile.dispenseId, signal),
      staleTime: SOURCE_REFRESH_MS,
      refetchInterval: SOURCE_REFRESH_MS,
    })),
    combine: detailResults,
  })
  const requests = useMemo(() => profiles.flatMap((profile, index) => (!sampleIds || sampleIds.has(profile.dispenseId)) ? channels.flatMap((name) => {
    const trace = details[index].data?.traces.find((item) => item.channelKey === CHANNELS[name])
    return trace ? [{ profile, trace, name }] : []
  }) : []), [profiles, channels, details, sampleIds])
  const samples = useQueries({
    queries: requests.map(({ profile, trace, name }) => ({
      queryKey: ['trace', profile.dispenseId, name],
      queryFn: async ({ signal }: { signal: AbortSignal }) => fullTrace(await getAllSamples(profile.dispenseId, trace.channelKey, signal), trace.unit),
      staleTime: SOURCE_REFRESH_MS,
      refetchInterval: SOURCE_REFRESH_MS,
    })),
    combine: sampleResults,
  })
  return useMemo(() => {
    const loaded: Record<string, FullTrace> = {}
    const records: Record<number, Dispense> = {}
    const states: Record<number, { loading: boolean; errors: string[]; missing: boolean; pointCount: number }> = {}
    profiles.forEach((profile, index) => {
      const detail = details[index]
      if (detail.data) records[profile.dispenseId] = detail.data
      states[profile.dispenseId] = {
        loading: channels.length > 0 && detail.loading,
        errors: detail.error ? [detail.error] : [],
        missing: channels.length > 0 && !!detail.data && !requests.some((request) => request.profile.dispenseId === profile.dispenseId),
        pointCount: 0,
      }
    })
    requests.forEach(({ profile, name }, index) => {
      const sample = samples[index]
      const state = states[profile.dispenseId]
      state.loading ||= sample.loading
      if (sample.error) state.errors.push(`${TRACE_LABELS[name]}: ${sample.error}`)
      if (sample.data) {
        loaded[traceKey(profile.dispenseId, name)] = sample.data
        state.pointCount += sample.data.values.length
      }
    })
    return { loaded, states, records }
  }, [profiles, channels, details, requests, samples])
}

export function useReferenceTraces(versions: ReferenceVersion[], channels: TraceName[]) {
  const requests = useMemo(() => versions.flatMap((version) => channels.flatMap((name) => {
    const trace = version.channels.find((channel) => channel.channelKey === CHANNELS[name])
    return trace ? [{ name, trace, version }] : []
  })), [versions, channels])
  const results = useQueries({
    queries: requests.map(({ trace, version }) => ({
      queryKey: ['reference-trace', version.id, trace.channelKey],
      queryFn: async ({ signal }: { signal: AbortSignal }) => fullTrace(
        await getAllReferenceSamples(version.referenceId, version.id, trace.channelKey, signal), trace.unit),
      staleTime: Infinity,
    })),
    combine: sampleResults,
  })
  return useMemo(() => {
    const loaded: Record<string, FullTrace> = {}
    const states: Record<number, { loading: boolean; errors: string[]; missing: boolean; pointCount: number }> = {}
    versions.forEach((version) => {
      states[version.id] = { loading: false, errors: [], pointCount: 0,
        missing: channels.length > 0 && !requests.some((request) => request.version.id === version.id) }
    })
    requests.forEach(({ name, version }, index) => {
      const result = results[index]
      const state = states[version.id]
      if (result.data) {
        loaded[traceKey(version.id, name)] = result.data
        state.pointCount += result.data.values.length
      }
      if (result.error) state.errors.push(`${TRACE_LABELS[name]}: ${result.error}`)
      state.loading ||= result.loading
    })
    return { loaded, states }
  }, [requests, results, versions, channels.length])
}
