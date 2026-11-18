// Thin wrappers around the server's read API. Shapes match the JSON it returns;
// converting them for the UI happens elsewhere.
import type { ReferenceInput, ReferenceProfile, ReferenceSamplePage, ReferenceVersion } from '../../shared/src/references'
export type { ReferenceInput, ReferenceProfile, ReferenceVersion } from '../../shared/src/references'

// Same-origin by default; set VITE_API_URL to call a server elsewhere.
const API_URL = import.meta.env?.VITE_API_URL ?? '/api'
// ?demo=1 is the general demo data; ?demo=2 is the user-study dataset (see docs/user-evaluation).
const demoParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('demo') : null
export const DEMO_SET: '1' | '2' | null = demoParam === '1' || demoParam === '2' ? demoParam : null
export const DEMO_MODE = DEMO_SET !== null

// Exact decimals arrive as strings so nothing is rounded on the way.
export type Decimal = string
// ISO 8601 with a timezone.
export type Timestamp = string

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface Pump {
  id: number
  serialNumber: string
  pumpName: string | null
  modelName: string | null
  firmwareVersion: string | null
  customerName: string | null
  fabName: string | null
  toolName: string | null
  coaterName: string | null
  nozzleName: string | null
  resistName: string | null
  fluidName: string | null
  createdAt: Timestamp
  latestDispense?: DispenseIdentity | null
}

export interface DispenseIdentity {
  id: number
  pumpId: number
  cycleNumber: number
  triggeredAt: Timestamp
}

// One row of a pump's dispense history. `id` is global; `cycleNumber` is the pump's own counter.
export interface DispenseSummary extends DispenseIdentity {
  recipeNumber: number | null
  referenceCycleNumber: number | null
  pressureMatchPct: Decimal | null
  flowMatchPct: Decimal | null
  dispensedMotorVolumeMl: Decimal | null
  dispenseVolumeMeasuredMl: Decimal | null
  confirmationPct: Decimal | null
  avgDispensePressurePsi: Decimal | null
  cycleDurationS: Decimal | null
}

export type TraceValueKind = 'measurement' | 'code' | 'bitfield'

export interface Trace {
  dispenseId: number
  channelKey: string
  unit: string | null
  valueKind: TraceValueKind
  sampleCount: number
  startOffsetMs: Decimal
  // Null when every sample carries its own offset.
  sampleIntervalMs: Decimal | null
  recordedAt: Timestamp
}

// The full dispense record. Summary and reference (`ref*`) measurements beyond these
// are present too; add them here when the UI needs them.
export interface Dispense extends DispenseSummary {
  jobInfo: string | null
  firmwareVersion: string | null
  sampleIntervalMs: number | null
  recordedAt: Timestamp
  traces: Trace[]
}

export interface SamplePage {
  trace: Trace
  startIndex: number
  offsetsMs: Decimal[]
  // Null where the pump recorded no value.
  values: (Decimal | null)[]
  nextStartIndex: number | null
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Query = Record<string, string | number | undefined>

// Bound simultaneous requests when several profiles are added together. Cancelling a queued
// request removes it before it can download anything.
let activeRequests = 0
const waiting: (() => void)[] = []
async function withRequestSlot<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      const index = waiting.indexOf(start)
      if (index !== -1) waiting.splice(index, 1)
      reject(signal?.reason ?? new DOMException('Cancelled', 'AbortError'))
    }
    const start = () => {
      signal?.removeEventListener('abort', abort)
      activeRequests += 1
      resolve()
    }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    if (activeRequests < 6) start()
    else waiting.push(start)
  })
  try {
    signal?.throwIfAborted()
    return await run()
  } finally {
    activeRequests -= 1
    waiting.shift()?.()
  }
}

async function get<T>(path: string, query: Query = {}, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  // Database IDs are positive; a negative one belongs to the easter egg in espresso.ts.
  if (/\/-\d/.test(path)) {
    const { espressoGet } = await import('./espresso')
    signal?.throwIfAborted()
    return espressoGet(path, query) as T
  }
  if (DEMO_MODE) {
    // Separate literal imports so Vite keeps each dataset in its own chunk.
    const { mockGet } = DEMO_SET === '2' ? await import('./studyMockApi') : await import('./mockApi')
    signal?.throwIfAborted()
    return mockGet(path, query) as T
  }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value))
  }
  const search = params.size ? `?${params}` : ''
  return withRequestSlot(signal, async () => {
    const res = await fetch(`${API_URL}${path}${search}`, { signal })
    if (!res.ok) {
      // The server explains failures as { message }.
      const body = await res.json().catch(() => undefined)
      throw new ApiError(res.status, body?.message ?? `${res.status} ${res.statusText}`)
    }
    return res.json()
  })
}

export interface PumpQuery {
  limit?: number
  cursor?: string
  q?: string
  chemical?: string
  hasDispenses?: boolean
}
export const getPumps = (query: PumpQuery = {}, signal?: AbortSignal) =>
  get<Page<Pump>>('/pumps', { ...query, hasDispenses: query.hasDispenses === undefined ? undefined : String(query.hasDispenses) }, signal)

export const getChemicals = (query: { limit?: number; cursor?: string; q?: string } = {}, signal?: AbortSignal) =>
  get<Page<string>>('/chemicals', query, signal)

export const getPump = (pumpId: number, signal?: AbortSignal) =>
  get<Pump>(`/pumps/${pumpId}`, {}, signal)

// Newest first. `from` is inclusive and `to` exclusive.
export const getDispenses = (
  pumpId: number,
  query: { limit?: number; cursor?: string; from?: Timestamp; to?: Timestamp; cycleNumber?: number } = {},
  signal?: AbortSignal,
) => get<Page<DispenseSummary>>(`/pumps/${pumpId}/dispenses`, query, signal)

export const getDispense = (dispenseId: number, signal?: AbortSignal) =>
  get<Dispense>(`/dispenses/${dispenseId}`, {}, signal)

export const getTraces = (dispenseId: number, signal?: AbortSignal) =>
  get<{ items: Trace[] }>(`/dispenses/${dispenseId}/traces`, {}, signal)

export const getSamples = (
  dispenseId: number,
  channelKey: string,
  query: { startIndex?: number; limit?: number } = {},
  signal?: AbortSignal,
) => get<SamplePage>(`/dispenses/${dispenseId}/traces/${encodeURIComponent(channelKey)}/samples`, query, signal)

const MAX_SAMPLE_LIMIT = 4096

// Both source dispenses and saved reference versions must return every original point.
async function collectSamples<T extends { trace: { sampleCount: number }; startIndex: number; offsetsMs: Decimal[];
  values: (Decimal | null)[]; nextStartIndex: number | null }>(load: (start: number) => Promise<T>, matches: (page: T) => boolean) {
  const offsetsMs: Decimal[] = []
  const values: (Decimal | null)[] = []
  let startIndex: number | null = 0
  let sampleCount: number | undefined
  while (startIndex !== null) {
    const page = await load(startIndex)
    sampleCount ??= page.trace.sampleCount
    const end = startIndex + page.values.length
    if (page.startIndex !== startIndex || !matches(page)
      || page.trace.sampleCount !== sampleCount || page.values.length !== page.offsetsMs.length
      || end > sampleCount || (page.nextStartIndex === null ? end !== sampleCount : page.nextStartIndex !== end || end <= startIndex)) {
      throw new Error('Incomplete or inconsistent trace samples; retry this trace')
    }
    offsetsMs.push(...page.offsetsMs)
    values.push(...page.values)
    startIndex = page.nextStartIndex
  }
  return { offsetsMs, values }
}

export const getAllSamples = (dispenseId: number, channelKey: string, signal?: AbortSignal) => collectSamples(
  (startIndex) => getSamples(dispenseId, channelKey, { startIndex, limit: MAX_SAMPLE_LIMIT }, signal),
  (page) => page.trace.channelKey === channelKey && page.trace.dispenseId === dispenseId,
)

export const getReferences = (query: { limit?: number; cursor?: string; q?: string; chemical?: string } = {}, signal?: AbortSignal) =>
  get<Page<ReferenceProfile>>('/reference-profiles', query, signal)

export const getReferenceVersions = (referenceId: number, query: { limit?: number; cursor?: string } = {}, signal?: AbortSignal) =>
  get<Page<ReferenceVersion>>(`/reference-profiles/${referenceId}/versions`, query, signal)

export const getAllReferenceSamples = (referenceId: number, versionId: number, channelKey: string, signal?: AbortSignal) => collectSamples(
  (startIndex) => get<ReferenceSamplePage>(`/reference-profiles/${referenceId}/versions/${versionId}/traces/${encodeURIComponent(channelKey)}/samples`,
    { startIndex, limit: MAX_SAMPLE_LIMIT }, signal),
  (page) => page.versionId === versionId && page.trace.channelKey === channelKey,
)

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  if (DEMO_MODE) throw new ApiError(400, 'Saving references is available in database mode')
  return withRequestSlot(signal, async () => {
    const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
    const result = await response.json().catch(() => undefined)
    if (!response.ok) throw new ApiError(response.status, result?.message ?? `${response.status} ${response.statusText}`)
    return result as T
  })
}

export const createReference = (body: ReferenceInput & { name: string; chemical: string; description?: string }, signal?: AbortSignal) =>
  post<ReferenceProfile>('/reference-profiles', body, signal)

export const addReferenceVersion = (referenceId: number, body: ReferenceInput, signal?: AbortSignal) =>
  post<ReferenceVersion>(`/reference-profiles/${referenceId}/versions`, body, signal)
