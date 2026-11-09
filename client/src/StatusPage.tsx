import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { getDispenses, type DispenseIdentity } from './api'
import { toProfile, TRACE_OPTIONS, type Pump } from './profiles'
import { traceKey, useSelectedTraces } from './profileQueries'
import { ProfileChart, type ChartLine } from './ProfileChart'

const CHANNELS_TO_SHOW = TRACE_OPTIONS.map((o) => o.value)
// One dispense is shown, so each channel gets its own color (first entries of the Profiling palette).
const CHANNEL_COLORS = ['#2f5f9e', '#d1603d', '#3f8f5a', '#b33a6b']

type StatusProps = {
  pump?: Pump
  onLatestDispense?: (pumpId: number, latest: DispenseIdentity | null) => void
}

function DispensePanel({ pump, onLatestDispense }: StatusProps) {
  const result = useQuery({
    queryKey: ['latestDispense', pump?.id],
    queryFn: ({signal}) => getDispenses(pump!.id, {limit: 1}, signal),
    enabled: !!pump,
    refetchInterval: 5_000,
  })

  const latest = result.data?.items[0] ?? null
  useEffect(() => {
    if (pump && result.isSuccess) onLatestDispense?.(pump.id, latest)
  }, [pump, latest, result.isSuccess, onLatestDispense])

  const triggered = latest ? new Date(latest.triggeredAt) : undefined

  // React Query keeps `latest` the same object while the polled data is unchanged,
  // so the 5 s poll only rebuilds the chart when the dispense actually changes.
  const profiles = useMemo(() => (latest && pump ? [toProfile(latest, pump)] : []), [latest, pump])
  const traces = useSelectedTraces(profiles, CHANNELS_TO_SHOW)
  const traceState = latest ? traces.states[latest.id] : undefined

  const lines = useMemo<ChartLine[]>(() => {
    const profile = profiles[0]
    if (!profile) return []
    return TRACE_OPTIONS.flatMap((option, index) => {
      const trace = traces.loaded[traceKey(profile.dispenseId, option.value)]
      return trace ? [{ label: option.label, group: 'Latest', color: CHANNEL_COLORS[index % CHANNEL_COLORS.length],
        dash: option.dash, axis: option.axis, unit: trace.unit, times: trace.times, values: trace.readings }] : []
    })
  }, [profiles, traces.loaded])

  // ProfileChart needs a stable onCursor; the time itself isn't used here.
  const [, setCursorTime] = useState<number | null>(null)

  const emptyText = !pump ? 'Choose a pump from the sidebar'
    : !latest ? 'No dispense yet'
    : traceState?.loading ? 'Loading traces…'
    : traceState?.missing ? 'No traces recorded'
    : 'No trace data'

  return (
    <section className="panel connect-main">
      <div className="connect-cell connect-top">
        <h2>Last Dispense Info</h2>
        {!pump && <p role="status">Choose a pump from the sidebar.</p>}
        {pump && result.isPending && <p role="status">Loading latest dispense…</p>}
        {result.error && <p role="alert">Could not refresh the latest dispense: {result.error.message}
          <button type="button" onClick={() => void result.refetch()}>Retry</button></p>}
        {pump && result.isSuccess && !latest && <p role="status">No dispenses recorded for this pump.</p>}
        <dl className="dispense-info">
          <dt>Cycle</dt> <dd>{latest?.cycleNumber ?? '-'}</dd>
          <dt>Reference Cycle</dt> <dd>{latest?.referenceCycleNumber ?? '-'}</dd>
          <dt>Date</dt> <dd>{triggered?.toLocaleDateString() ?? '-'}</dd>
          <dt>Time</dt> <dd>{triggered?.toLocaleTimeString() ?? '-'}</dd>
          <dt>Recipe</dt> <dd>{latest?.recipeNumber ?? '-'}</dd>
          <dt>Avg. Pressure (psi)</dt> <dd>{latest?.avgDispensePressurePsi ?? '-'}</dd>
          <dt>Motor Volume (mL)</dt> <dd>{latest?.dispensedMotorVolumeMl ?? '-'}</dd>
          <dt>Measured Volume (mL)</dt> <dd>{latest?.dispenseVolumeMeasuredMl ?? '-'}</dd>
          <dt>Duration (s)</dt> <dd>{latest?.cycleDurationS ?? '-'}</dd>
          <dt>Pressure Match (%)</dt> <dd>{latest?.pressureMatchPct ?? '-'}</dd>
          <dt>Flow Match (%)</dt> <dd>{latest?.flowMatchPct ?? '-'}</dd>
          <dt>Confirmation (%)</dt> <dd>{latest?.confirmationPct ?? '-'}</dd>
        </dl>
      </div>
      <div className="connect-cell connect-bottom">
        <h2>Last Dispense Profile</h2>
        {traceState?.errors.map((error) => <p role="alert" key={error}>Could not load trace: {error}</p>)}
        <ProfileChart lines={lines} emptyText={emptyText} highlight={null} onCursor={setCursorTime} />
      </div>
    </section>
  )

}

export function StatusPage({ pump, onLatestDispense }: StatusProps) {
  return (
    <div className="connect-page">
      <h1>Status</h1>
      <div className="connect-panels">
        <DispensePanel pump={pump} onLatestDispense={onLatestDispense}/>
      </div>
    </div>
  )
}
