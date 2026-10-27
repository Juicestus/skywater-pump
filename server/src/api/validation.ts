export class BadRequest extends Error {}

export function positiveId(value: unknown, name: string): number {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new BadRequest(`${name} must be a positive integer`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new BadRequest(`${name} is too large`);
  return number;
}

export function pagination(query: Record<string, unknown>) {
  const limit = query.limit === undefined ? 50 : positiveId(query.limit, 'limit');
  if (limit > 200) throw new BadRequest('limit must be at most 200');
  const cursor = query.cursor === undefined ? undefined : positiveId(query.cursor, 'cursor');
  return { limit, cursor };
}

export function timestamp(value: unknown, name: string): Date | undefined {
  if (value === undefined) return undefined;
  // Require a timezone and millisecond precision or less; never infer local time.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new BadRequest(`${name} must be an ISO timestamp with a timezone`);
  }
  const date = new Date(value);
  const calendar = value.slice(0, 10);
  const calendarDate = new Date(`${calendar}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(calendarDate.getTime())
    || calendarDate.toISOString().slice(0, 10) !== calendar
    || Number(value.slice(11, 13)) > 23) {
    throw new BadRequest(`${name} must be a valid timestamp`);
  }
  return date;
}

export function timeRange(query: Record<string, unknown>) {
  const from = timestamp(query.from, 'from');
  const to = timestamp(query.to, 'to');
  if (from && to && from >= to) throw new BadRequest('from must be earlier than to');
  return { from, to };
}

export function allowedQuery(query: Record<string, unknown>, allowed: string[]) {
  for (const key of Object.keys(query)) {
    if (!allowed.includes(key)) throw new BadRequest(`Unknown query parameter: ${key}`);
  }
}

export function queryText(value: unknown, name: string, maxLength = 200): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new BadRequest(`${name} must be text of at most ${maxLength} characters`);
  }
  return value.trim() || undefined;
}

export function queryBoolean(value: unknown, name: string): boolean {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new BadRequest(`${name} must be true or false`);
}

export function cycleNumber(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new BadRequest('cycleNumber must be a non-negative safe integer');
  }
  return Number(value);
}

export function traceWindow(query: Record<string, unknown>) {
  let startIndex = 0;
  if (query.startIndex !== undefined) {
    if (query.startIndex === '0') startIndex = 0;
    else startIndex = positiveId(query.startIndex, 'startIndex');
  }
  const limit = query.limit === undefined ? 1000 : positiveId(query.limit, 'limit');
  if (limit > 4096) throw new BadRequest('limit must be at most 4096');
  return { startIndex, limit };
}

export function page<T extends { id: number }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? String(items[items.length - 1].id) : null };
}
