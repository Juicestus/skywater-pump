// Thin wrappers around the server's read API. Shapes match the JSON it returns;
// converting them for the UI happens elsewhere.

// Same-origin by default; set VITE_API_URL to call a server elsewhere.
const API_URL = import.meta.env.VITE_API_URL ?? '/api'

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
}

// One row of a pump's dispense history. `id` is global; `cycleNumber` is the pump's own counter.
export interface DispenseSummary {
  id: number
  pumpId: number
  cycleNumber: number
  triggeredAt: Timestamp
  recipeNumber: number | null
  referenceCycleNumber: number | null
  pressureMatchPct: Decimal | null
  flowMatchPct: Decimal | null
  dispensedMotorVolumeMl: Decimal | null
  avgDispensePressurePsi: Decimal | null
  cycleDurationS: Decimal | null
}

export type TraceValueKind = 'measurement' | 'code' | 'bitfield'

export interface Trace {
  id: number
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

async function get<T>(path: string, query: Query = {}, signal?: AbortSignal): Promise<T> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value))
  }
  const search = params.size ? `?${params}` : ''
  const res = await fetch(`${API_URL}${path}${search}`, { signal })
  if (!res.ok) {
    // The server explains failures as { message }.
    const body = await res.json().catch(() => undefined)
    throw new ApiError(res.status, body?.message ?? `${res.status} ${res.statusText}`)
  }
  return res.json()
}

export const getPumps = (query: { limit?: number; cursor?: string } = {}, signal?: AbortSignal) =>
  get<Page<Pump>>('/pumps', query, signal)

export const getPump = (pumpId: number, signal?: AbortSignal) =>
  get<Pump>(`/pumps/${pumpId}`, {}, signal)

// Newest first. `from` is inclusive and `to` exclusive.
export const getDispenses = (
  pumpId: number,
  query: { limit?: number; cursor?: string; from?: Timestamp; to?: Timestamp } = {},
  signal?: AbortSignal,
) => get<Page<DispenseSummary>>(`/pumps/${pumpId}/dispenses`, query, signal)

export const getDispense = (dispenseId: number, signal?: AbortSignal) =>
  get<Dispense>(`/dispenses/${dispenseId}`, {}, signal)

export const getTraces = (dispenseId: number, signal?: AbortSignal) =>
  get<{ items: Trace[] }>(`/dispenses/${dispenseId}/traces`, {}, signal)

export const getSamples = (
  dispenseId: number,
  traceId: number,
  query: { startIndex?: number; limit?: number } = {},
  signal?: AbortSignal,
) => get<SamplePage>(`/dispenses/${dispenseId}/traces/${traceId}/samples`, query, signal)

// Largest pages the server allows.
const MAX_LIST_LIMIT = 200
const MAX_SAMPLE_LIMIT = 4096

// Follows cursors until the list ends.
async function collect<T>(
  fetchPage: (cursor: string | undefined) => Promise<Page<T>>,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | undefined
  do {
    const page = await fetchPage(cursor)
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return items
}

export const getAllPumps = (signal?: AbortSignal) =>
  collect((cursor) => getPumps({ limit: MAX_LIST_LIMIT, cursor }, signal))

export const getAllDispenses = (
  pumpId: number,
  range: { from?: Timestamp; to?: Timestamp } = {},
  signal?: AbortSignal,
) => collect((cursor) => getDispenses(pumpId, { ...range, limit: MAX_LIST_LIMIT, cursor }, signal))

// Every sample of one trace, in order.
export async function getAllSamples(dispenseId: number, traceId: number, signal?: AbortSignal) {
  const offsetsMs: Decimal[] = []
  const values: (Decimal | null)[] = []
  let startIndex: number | null = 0
  while (startIndex !== null) {
    const page = await getSamples(dispenseId, traceId, { startIndex, limit: MAX_SAMPLE_LIMIT }, signal)
    offsetsMs.push(...page.offsetsMs)
    values.push(...page.values)
    startIndex = page.nextStartIndex
  }
  return { offsetsMs, values }
}
