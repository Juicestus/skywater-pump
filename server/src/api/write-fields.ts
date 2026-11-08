import { metadataArray, nonNegativeMetadata } from './metadata-validation.js';
import { getTableColumns, type InferInsertModel } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { decimalParts } from '../db/trace-format.js';
import { validateTraceDocument } from '../storage/trace-objects.js';
import { BadRequest, timestamp } from './validation.js';

export function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequest('Expected a JSON object');
  }
  return value as Record<string, unknown>;
}

// Use the existing schema so every measurement/reference field is writable.
// IDs come from the URL/database; creation timestamps remain server-managed.
export function writeFields<T extends PgTable>(table: T, value: unknown, partial = false): InferInsertModel<T> {
  const body = objectBody(value);
  const columns = getTableColumns(table);
  const blocked = new Set(['id', 'pumpId', 'createdAt', 'recordedAt', 'rawBundleSha256', 'ingestedAt']);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(columns, key) || blocked.has(key)) throw new BadRequest(`Unknown or managed field: ${key}`);
    const column = columns[key];
    if (value === null) {
      if (column.notNull) throw new BadRequest(`${key} is required`);
      result[key] = null;
    } else if (column.dataType === 'json') {
      result[key] = metadataArray(key, value);
    } else if (column.dataType === 'date') {
      result[key] = timestamp(value, key);
    } else if (column.columnType === 'PgNumeric') {
      if (typeof value !== 'string' && typeof value !== 'number') throw new BadRequest(`${key} must be a decimal`);
      try { decimalParts(String(value)); }
      catch { throw new BadRequest(`${key} must be a finite decimal`); }
      result[key] = String(value);
    } else if (column.dataType === 'number') {
      if (!Number.isSafeInteger(value)) throw new BadRequest(`${key} must be an integer`);
      if (nonNegativeMetadata.has(key) && Number(value) < 0) throw new BadRequest(`${key} must be non-negative`);
      if (column.columnType === 'PgInteger' && (Number(value) < -2147483648 || Number(value) > 2147483647)) throw new BadRequest(`${key} is out of range`);
      result[key] = value;
    } else {
      if (typeof value !== column.dataType) throw new BadRequest(`${key} must be a ${column.dataType}`);
      result[key] = value;
    }
  }
  if (!partial) {
    for (const [key, column] of Object.entries(columns)) {
      if (!blocked.has(key) && column.notNull && !column.hasDefault && result[key] === undefined) {
        throw new BadRequest(`${key} is required`);
      }
    }
  }
  // Foreign keys excluded above are supplied by each route after parsing.
  return result as InferInsertModel<T>;
}

export function traceChannels(value: unknown) {
  const document = { version: 1, channels: value };
  try { validateTraceDocument(document); }
  catch (error) { throw new BadRequest(error instanceof Error ? error.message : 'Invalid traces'); }
  return document.channels;
}
