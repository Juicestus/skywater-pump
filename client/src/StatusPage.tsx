import { useQuery } from '@tanstack/react-query'
import { getDispenses } from './api'
import { useMemo } from 'react'
import { toProfile, TRACE_OPTIONS, type Pump, type TraceName} from './profiles'
import { useSelectedTraces } from './profileQueries'

// unsure if we're going to finish this portion.
/*
const QUICK_ACTIONS = [
  'Open to Vent',
  'Open to Dispense',
  'Close All',
  'Record Realtime',
  '(1) Dispense',
] as const
*/

// const CHANNELS_TO_SHOW: TraceName[] = ['dispensePressure', 'dispensePosition', 'fillPressure', 'fillPosition']
const CHANNELS_TO_SHOW = TRACE_OPTIONS.map((o) => o.value);

function DispensePanel({pump}:{pump?: Pump}) {
  const result = useQuery({
    queryKey: ['latestDispense', pump?.id],
    queryFn: ({signal}) => getDispenses(pump!.id, {limit: 1}, signal),
    enabled: !!pump,
    refetchInterval: 5_000,
  })

  const latest = result.data?.items[0]

  const profiles = useMemo(
    () => (latest && pump ? [toProfile(latest, pump)] : []),
    [latest?.id, pump]
  )
  
  const traces = useSelectedTraces(profiles, CHANNELS_TO_SHOW)

  const triggered = latest ? new Date(latest.triggeredAt) : undefined

  return (
    <section className="panel connect-main">
      <div className="connect-cell connect-top">
        <h2>Last Dispense Info</h2>
        <dl className="dispense-info">
          <dt>Cycle</dt> <dd>{latest?.cycleNumber ?? '-'}</dd>
          <dt>Reference Cycle</dt> <dd>{latest?.referenceCycleNumber ?? '-'}</dd>
          <dt>Date</dt> <dd>{triggered?.toLocaleDateString() ?? '-'}</dd>
          <dt>Time</dt> <dd>{triggered?.toLocaleTimeString() ?? '-'}</dd>
          <dt>Recipe</dt> <dd>{latest?.recipeNumber ?? '-'}</dd>
          <dt>Avg. Pressure (psi)</dt> <dd>{latest?.avgDispensePressurePsi ?? '-'}</dd>
          <dt>Volume (mL)</dt> <dd>{latest?.dispensedMotorVolumeMl ?? '-'}</dd>
          <dt>Duration (s)</dt> <dd>{latest?.cycleDurationS ?? '-'}</dd>
          <dt>Pressure Match (%)</dt> <dd>{latest?.pressureMatchPct ?? '-'}</dd>
          <dt>Flow Match (%)</dt> <dd>{latest?.flowMatchPct ?? '-'}</dd>
        </dl>
      </div>
      <div className="connect-cell connect-bottom" />
    </section>
  )

}

export function StatusPage({ pump }: {pump?: Pump}) {
  return (
    <div className="connect-page">
      <h1>Status</h1>
      <div className="connect-panels">
        <DispensePanel pump={pump}/>
      </div>
    </div>
  )
}
