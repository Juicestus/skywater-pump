import { BadRequest } from './validation.js';

export function metadataArray(key: string, value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 10000) throw new BadRequest(`${key} must be an array of at most 10000 entries`);
  if (key === 'blankTraces') {
    if (value.some((item) => !Number.isInteger(item) || item < 0 || item > 9) || new Set(value).size !== value.length) {
      throw new BadRequest('blankTraces must contain unique channel indexes from 0 to 9');
    }
  } else {
    for (const item of value) {
      const object = item !== null && typeof item === 'object' && !Array.isArray(item);
      if (!(object || (key === 'problems' && typeof item === 'string'))) throw new BadRequest(`Invalid ${key} entry`);
    }
    // JSONB has no undefined/non-finite values; bound diagnostic size before persistence.
    const encoded = JSON.stringify(value, (_key, item) => {
      if (typeof item === 'number' && !Number.isFinite(item)) throw new BadRequest(`Invalid ${key} number`);
      return item;
    });
    if (encoded.length > 1_000_000) throw new BadRequest(`${key} is too large`);
  }
  return value;
}

export const nonNegativeMetadata = new Set([
  'sampleCount', 'startOfCycleSample', 'dispenseEndSample', 'filtrationEndSample', 'fillEndSample', 'endOfCycleSample',
  'profileType', 'encoding', 'slotId', 'newestCycleAtCollection', 'cyclesBehind', 'retries', 'failedChunks', 'decoderVersion',
]);
