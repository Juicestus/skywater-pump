// User-study dataset, served by ?demo=2. Every task in docs/user-evaluation has a fixed answer
// here (STUDY_ANSWERS), and test/study-mock.test.ts checks the data still produces it.
// Serials and names are made up: the protocol shows participants no SkyWater data.
import type { MockData, MockDispense, MockPump, MockTraces } from './mockApi'

export interface StudyPump extends MockPump {
  firstCycle: number
  recipe: number
  // Multipliers on the template curve: dispense pressure, fill pressure, piston stroke.
  dispensePressure: number
  fillPressure: number
  stroke: number
}

export const STUDY_PUMPS: StudyPump[] = [
  { serial: 'ML07805', name: 'TRK30 2-1 R2.NEG', chemical: 'Negative Resist', toolName: 'TRK30', coaterName: '2-1', nozzleName: 'R2',
    firstCycle: 73112, recipe: 3, dispensePressure: 1.3, fillPressure: 1.0, stroke: 1.0 },
  { serial: 'ML07811', name: 'TRK30 2-2 R2.NEG', chemical: 'Negative Resist', toolName: 'TRK30', coaterName: '2-2', nozzleName: 'R2',
    firstCycle: 72958, recipe: 3, dispensePressure: 1.0, fillPressure: 1.0, stroke: 1.0 },
  { serial: 'ML07850', name: 'TRK30 1-1 R4.NEG', chemical: 'Negative Resist', toolName: 'TRK30', coaterName: '1-1', nozzleName: 'R4',
    firstCycle: 70431, recipe: 4, dispensePressure: 1.15, fillPressure: 0.95, stroke: 0.9 },
  { serial: 'ML08142', name: 'TRK31 1-1 BARC', chemical: 'BARC', toolName: 'TRK31', coaterName: '1-1', nozzleName: 'R1',
    firstCycle: 41006, recipe: 5, dispensePressure: 0.9, fillPressure: 1.1, stroke: 1.0 },
  { serial: 'ML08157', name: 'TRK31 1-3 DEV', chemical: 'Developer', toolName: 'TRK31', coaterName: '1-3', nozzleName: 'D1',
    firstCycle: 18790, recipe: 8, dispensePressure: 0.8, fillPressure: 0.9, stroke: 1.1 },
  { serial: 'ML08175', name: 'TRK31 2-3 THN', chemical: 'Thinner', toolName: 'TRK31', coaterName: '2-3', nozzleName: 'T1',
    firstCycle: 22514, recipe: 9, dispensePressure: 0.75, fillPressure: 0.85, stroke: 1.05 },
  { serial: 'ML08206', name: 'TRK32 2-1 R1.PI', chemical: 'Polyimide', toolName: 'TRK32', coaterName: '2-1', nozzleName: 'R1',
    firstCycle: 9327, recipe: 12, dispensePressure: 1.2, fillPressure: 1.25, stroke: 0.95 },
  { serial: 'ML08419', name: 'TRK32 1-2 TARC', chemical: 'Topcoat', toolName: 'TRK32', coaterName: '1-2', nozzleName: 'R3',
    firstCycle: 30672, recipe: 7, dispensePressure: 0.95, fillPressure: 1.05, stroke: 0.9 },
]

export const DISPENSES_PER_PUMP = 60
// Each pump dispenses every 20 minutes; pumps are staggered. Newest data lands on the session day.
// Change NEWEST if the sessions move to another day, then update the answer key times.
const NEWEST = Date.parse('2026-11-18T15:10:00Z') // 9:10 AM Central
const INTERVAL_MS = 20 * 60_000
const STAGGER_MS = 3 * 60_000 + 17_000
const SAMPLE_MS = 20
const DURATION_MS = 9000

// Which dispense each task is about, counted from the newest (0 = most recent).
export const STUDY_ANSWERS = {
  task1: { serial: 'ML08157', chemical: 'Developer' },
  task2: { serial: 'ML08206', confirmationPct: '96' },
  task3: { serial: 'ML08142', newestIndex: 5 },
  task4: { higher: 'ML07805', lower: 'ML07811', chemical: 'Negative Resist' },
  task5: { serial: 'ML08419', newestIndex: 35 },
  task6: { serial: 'ML08419', count: 50 },
  confirm: { serial: 'ML08206' },
} as const

// Seeded random numbers, so every laptop and every reload shows the same data.
function seededRandom(seed: number) {
  let s = (seed * 7919 + 17) % 2147483647
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}
const jitter = (rand: () => number, spread: number) => 1 + (rand() - 0.5) * 2 * spread

// One cycle shaped like a real 5 ms capture, resampled: [seconds, dispense psi, fill psi,
// dispense position mL, fill position mL]. Dispense runs ~0.3–1.9 s, filtration to ~6.2 s,
// then vent and refill. Values between keyframes are interpolated linearly.
const KEYFRAMES: [number, number, number, number, number][] = [
  [0.0, 2.00, 3.59, 2.677, 2.000], [0.3, 2.00, 3.59, 2.677, 2.000], [0.4, 4.26, 3.61, 2.724, 2.028],
  [0.5, 1.96, 6.38, 2.775, 2.048], [0.6, 2.18, 1.04, 2.826, 2.074], [0.7, 2.24, 3.27, 2.876, 2.117],
  [0.8, 2.27, 5.41, 2.927, 2.141], [0.9, 2.23, 6.29, 2.978, 2.152], [1.1, 2.28, 6.90, 3.079, 2.162],
  [1.3, 2.24, 7.13, 3.180, 2.166], [1.9, 2.27, 7.24, 3.484, 2.170], [2.0, 1.20, 7.21, 3.488, 2.170],
  [2.3, 1.27, 7.19, 3.488, 2.171], [2.4, 2.85, 2.95, 3.488, 2.198], [2.5, 4.67, 4.72, 3.475, 2.241],
  [2.6, 4.24, 4.30, 3.431, 2.271], [2.7, 4.05, 4.12, 3.399, 2.301], [4.7, 4.03, 4.53, 2.790, 2.901],
  [4.8, 4.17, 4.66, 2.758, 2.931], [4.9, 4.56, 5.08, 2.717, 2.962], [5.0, 4.73, 5.27, 2.669, 2.991],
  [5.1, 4.22, 4.82, 2.629, 3.021], [5.2, 4.06, 4.67, 2.597, 3.051], [6.2, 3.98, 4.77, 2.299, 3.348],
  [6.3, 5.66, 6.41, 2.300, 3.348], [6.4, 6.75, 7.64, 2.300, 3.348], [6.5, 6.62, 1.47, 2.300, 3.348],
  [6.6, 7.65, 0.55, 2.341, 3.348], [6.7, 11.14, -0.08, 2.419, 3.348], [6.8, 13.98, 1.16, 2.501, 3.348],
  [6.9, 0.95, -0.10, 2.552, 3.301], [7.0, 0.32, -0.15, 2.601, 3.251], [7.1, 0.55, 0.00, 2.652, 3.201],
  [7.3, -0.05, -0.36, 2.700, 3.101], [7.4, 1.15, -0.18, 2.700, 3.051], [7.5, 2.95, -0.24, 2.683, 3.004],
  [7.6, 1.26, -0.87, 2.690, 2.859], [7.7, 2.54, -1.70, 2.690, 2.604], [7.8, 1.59, -1.79, 2.688, 2.304],
  [7.9, 2.26, -1.88, 2.690, 2.004], [8.0, 1.85, 2.29, 2.688, 2.000], [8.1, 1.90, 4.80, 2.688, 2.000],
  [8.3, 1.99, 4.14, 2.689, 2.000], [8.6, 2.07, 3.84, 2.689, 2.000], [9.0, 2.05, 3.69, 2.689, 2.000],
]
const DISPENSE_HOME = 2.677
const FILL_HOME = 2.0
// Template stroke (mL), used for the motor volume summary.
const TEMPLATE_STROKE = 3.488 - DISPENSE_HOME

function interpolate(t: number, column: 1 | 2 | 3 | 4) {
  let i = 1
  while (i < KEYFRAMES.length - 1 && KEYFRAMES[i][0] < t) i++
  const [t0, t1] = [KEYFRAMES[i - 1][0], KEYFRAMES[i][0]]
  const x = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)))
  return KEYFRAMES[i - 1][column] + (KEYFRAMES[i][column] - KEYFRAMES[i - 1][column]) * x
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places

interface Shape { dispensePressure: number; fillPressure: number; stroke: number }

function studyTraces(shape: Shape, seed: number): MockTraces {
  const rand = seededRandom(seed)
  const traces: MockTraces = { dispensePressure: [], dispensePosition: [], fillPressure: [], fillPosition: [] }
  for (let ms = 0; ms <= DURATION_MS; ms += SAMPLE_MS) {
    const t = ms / 1000
    const noise = (size: number) => (rand() - 0.5) * 2 * size
    traces.dispensePressure.push(round(interpolate(t, 1) * shape.dispensePressure + noise(0.03), 2))
    traces.fillPressure.push(round(interpolate(t, 2) * shape.fillPressure + noise(0.03), 2))
    traces.dispensePosition.push(round(DISPENSE_HOME + (interpolate(t, 3) - DISPENSE_HOME) * shape.stroke + noise(0.001), 3))
    traces.fillPosition.push(round(FILL_HOME + (interpolate(t, 4) - FILL_HOME) * shape.stroke + noise(0.001), 3))
  }
  return traces
}

interface StudyDispense extends MockDispense { shape: Shape; seed: number }

function buildDispenses(): StudyDispense[] {
  const dispenses: StudyDispense[] = []
  STUDY_PUMPS.forEach((pump, p) => {
    for (let n = 0; n < DISPENSES_PER_PUMP; n++) {
      const fromNewest = DISPENSES_PER_PUMP - 1 - n
      const seed = (p + 1) * 1000 + n
      const rand = seededRandom(seed + 500_000)
      // Small dispense-to-dispense variation, so normal dispenses overlay closely.
      const normal: Shape = {
        dispensePressure: pump.dispensePressure * jitter(rand, 0.015),
        fillPressure: pump.fillPressure * jitter(rand, 0.015),
        stroke: pump.stroke * jitter(rand, 0.005),
      }
      // Task 3: one dispense with a clearly higher fill pressure and a much shorter stroke.
      // Its summary values come from the normal shape on purpose, so the answer has to come from the curves.
      const shape = pump.serial === STUDY_ANSWERS.task3.serial && fromNewest === STUDY_ANSWERS.task3.newestIndex
        ? { ...normal, fillPressure: normal.fillPressure * 1.4, stroke: normal.stroke * 0.6 }
        : normal
      const at = NEWEST - p * STAGGER_MS - fromNewest * INTERVAL_MS + Math.floor(rand() * 40) * 1000
      const pressureMatch = 97 + rand() * 3
      const flowMatch = 97 + rand() * 3
      const motor = TEMPLATE_STROKE * normal.stroke
      dispenses.push({
        pumpSerial: pump.serial,
        cycleNumber: pump.firstCycle + n,
        recordedAt: new Date(at).toISOString().replace('.000Z', 'Z'),
        sampleMs: SAMPLE_MS,
        shape, seed,
        summary: {
          recipeNumber: pump.recipe,
          referenceCycleNumber: pump.firstCycle,
          pressureMatchPct: pressureMatch.toFixed(1),
          flowMatchPct: flowMatch.toFixed(1),
          dispensedMotorVolumeMl: motor.toFixed(3),
          dispenseVolumeMeasuredMl: (motor * jitter(rand, 0.004)).toFixed(3),
          avgDispensePressurePsi: (2.25 * normal.dispensePressure).toFixed(2),
          cycleDurationS: (7.72 * jitter(rand, 0.003)).toFixed(2),
          confirmationPct: String(Math.round(Math.min(pressureMatch, flowMatch))),
        },
      })
    }
  })
  // Task 2: the newest dispense of this pump has a confirmation % no other newest dispense has.
  const task2 = dispenses.filter((d) => d.pumpSerial === STUDY_ANSWERS.task2.serial).at(-1)!
  task2.summary = { ...task2.summary, pressureMatchPct: '96.4', flowMatchPct: '98.9', confirmationPct: STUDY_ANSWERS.task2.confirmationPct }
  return dispenses
}

const DISPENSES = buildDispenses()

export const STUDY_DATA: MockData = {
  pumps: STUDY_PUMPS,
  dispenses: DISPENSES,
  traces: (index) => studyTraces(DISPENSES[index].shape, DISPENSES[index].seed),
  units: { dispensePressure: 'psi', fillPressure: 'psi', dispensePosition: 'mL', fillPosition: 'mL' },
}

// Dispenses of one pump, newest first. Used by the tests and the answer key.
export const studyDispenses = (serial: string) =>
  DISPENSES.map((dispense, index) => ({ ...dispense, id: index + 1 }))
    .filter((dispense) => dispense.pumpSerial === serial).reverse()
