import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { getDispenses, type DispenseIdentity } from './api'
import type { Pump } from './profiles'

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
      <div className="connect-cell connect-bottom" />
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
