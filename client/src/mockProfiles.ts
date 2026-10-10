// Placeholder pumps and recorded dispenses until the database supplies real ones.

export type TraceName =
  | 'dispensePressure'
  | 'dispensePosition'
  | 'fillPressure'
  | 'fillPosition'

export interface Pump {
  serial: string
  name: string
  chemical: string
}

// One recorded dispense. Every trace is sampled at the same rate over the same window.
export interface Profile {
  dispenseId: number
  pumpSerial: string
  recordedAt: string
  sampleMs: number
  traces: Record<TraceName, number[]>
}

export const PUMPS: Pump[] = [
  { serial: 'ML07805', name: 'TRK30 2-1 R2.NEG', chemical: 'Negative Resist' },
  { serial: 'ML07811', name: 'TRK30 2-2 R2.NEG', chemical: 'Negative Resist' },
  { serial: 'ML08142', name: 'TRK31 1-1 BARC', chemical: 'BARC' },
  { serial: 'ML08157', name: 'TRK31 1-3 DEV', chemical: 'Developer' },
]

export const CHEMICALS = [...new Set(PUMPS.map((p) => p.chemical))]

const SAMPLE_MS = 20
const DURATION_MS = 3000
const DISPENSES_PER_PUMP = 3
const FIRST_ID = 73171
const FIRST_RECORDED = Date.parse('2026-10-09T08:00:00Z')

// Seeded random numbers, so the mock traces look the same on every reload.
function seededRandom(seed: number) {
  let s = seed * 7919 + 17
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}

// Smooth 0 → 1 transition between two times (in seconds).
function ramp(t: number, start: number, end: number) {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)))
  return x * x * (3 - 2 * x)
}

const round = (v: number) => Math.round(v * 100) / 100

// Rough shape of one pump cycle: dispense (pressure up, piston forward), then refill under vacuum.
// Pressures are in psi (negative = vacuum); positions are percent of full stroke.
function mockTraces(seed: number): Record<TraceName, number[]> {
  const rand = seededRandom(seed)
  const peak = 12 + rand() * 6
  const stroke = 80 + rand() * 20
  const vacuum = 3 + rand() * 3
  const refill = 80 + rand() * 20
  const noise = () => (rand() - 0.5) * 0.4

  const traces: Record<TraceName, number[]> = {
    dispensePressure: [],
    dispensePosition: [],
    fillPressure: [],
    fillPosition: [],
  }
  for (let ms = 0; ms <= DURATION_MS; ms += SAMPLE_MS) {
    const t = ms / 1000
    traces.dispensePressure.push(round(peak * (ramp(t, 0.3, 0.5) - ramp(t, 2.0, 2.3)) + noise()))
    traces.dispensePosition.push(round(stroke * ramp(t, 0.4, 2.1)))
    traces.fillPressure.push(round(-vacuum * (ramp(t, 2.3, 2.4) - ramp(t, 2.8, 2.95)) + noise()))
    traces.fillPosition.push(round(refill * ramp(t, 2.35, 2.85)))
  }
  return traces
}

// Dispense IDs count up across all pumps, round by round, like a shared recorder would assign them.
export const PROFILES: Profile[] = Array.from({ length: DISPENSES_PER_PUMP }, (_, cycle) =>
  PUMPS.map((pump, p) => {
    const n = cycle * PUMPS.length + p
    return {
      dispenseId: FIRST_ID + n,
      pumpSerial: pump.serial,
      recordedAt: new Date(FIRST_RECORDED + n * 17 * 60_000).toISOString(),
      sampleMs: SAMPLE_MS,
      traces: mockTraces(n + 1),
    }
  }),
).flat()

export const findPump = (serial: string) => PUMPS.find((p) => p.serial === serial)
export const findProfile = (dispenseId: number) =>
  PROFILES.find((p) => p.dispenseId === dispenseId)

export function latestProfile(serial: string): Profile {
  return PROFILES.filter((p) => p.pumpSerial === serial).reduce((a, b) =>
    b.dispenseId > a.dispenseId ? b : a,
  )
}
