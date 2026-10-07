export type TraceValueKind = 'measurement' | 'code' | 'bitfield';

// Exact arithmetic for timing conversion/validation; measurements remain decimal strings.
export function decimalParts(value: string): { coefficient: bigint; scale: number } {
  if (typeof value !== 'string' || value.length > 128) throw new Error('Expected a finite decimal string');
  const match = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match) throw new Error('Expected a finite decimal string');
  const exponent = Number(match[3] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) throw new Error('Decimal exponent is out of range');
  const [whole, fraction = ''] = match[2].split('.');
  let coefficient = BigInt((whole || '0') + fraction) * (match[1] === '-' ? -1n : 1n);
  let scale = fraction.length - exponent;
  if (scale < 0) { coefficient *= 10n ** BigInt(-scale); scale = 0; }
  return { coefficient, scale };
}

export function compareDecimals(a: string, b: string): number {
  const left = decimalParts(a);
  const right = decimalParts(b);
  const scale = Math.max(left.scale, right.scale);
  const difference = left.coefficient * 10n ** BigInt(scale - left.scale)
    - right.coefficient * 10n ** BigInt(scale - right.scale);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function formatDecimal(coefficient: bigint, scale: number): string {
  if (scale === 0) return String(coefficient);
  const digits = String(coefficient < 0n ? -coefficient : coefficient).padStart(scale + 1, '0');
  const result = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`.replace(/\.?0+$/, '');
  return `${coefficient < 0n ? '-' : ''}${result}`;
}

export function sampleOffset(start: string, interval: string, index: number): string {
  const left = decimalParts(start);
  const right = decimalParts(interval);
  const scale = Math.max(left.scale, right.scale);
  return formatDecimal(left.coefficient * 10n ** BigInt(scale - left.scale)
    + right.coefficient * BigInt(index) * 10n ** BigInt(scale - right.scale), scale);
}

export function secondsToMilliseconds(value: string): string {
  const { coefficient, scale } = decimalParts(value);
  return formatDecimal(coefficient * 1000n, scale);
}

export function subtractDecimals(a: string, b: string): string {
  const left = decimalParts(a);
  const right = decimalParts(b);
  const scale = Math.max(left.scale, right.scale);
  return formatDecimal(left.coefficient * 10n ** BigInt(scale - left.scale)
    - right.coefficient * 10n ** BigInt(scale - right.scale), scale);
}

export type NativeTraceSeries = {
  channelKey: string;
  unit: string | null;
  valueKind: TraceValueKind;
  values: Array<string | null>;
} & (
  | { startOffsetMs: string; sampleIntervalMs: string; offsetsMs?: never }
  | { offsetsMs: string[]; startOffsetMs?: never; sampleIntervalMs?: never }
);

export type NativeTraceInput = NativeTraceSeries & { dispenseId: number };

export function validateNativeTrace(input: NativeTraceInput) {
  if (!Number.isSafeInteger(input.dispenseId) || input.dispenseId <= 0) throw new Error('Invalid dispense ID');
  if (typeof input.channelKey !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(input.channelKey)) throw new Error('Invalid channel key');
  if (!['measurement', 'code', 'bitfield'].includes(input.valueKind)) throw new Error('Invalid trace value kind');
  if (input.unit !== null && (typeof input.unit !== 'string' || !input.unit.trim() || input.unit.length > 32)) throw new Error('Invalid trace unit');
  if (!Array.isArray(input.values) || !input.values.length || input.values.length > 2147483647) throw new Error('Invalid sample count');
  for (const value of input.values) {
    if (value === null) continue; // Missing measurements retain their position on the time axis.
    const { coefficient, scale } = decimalParts(value);
    if (input.valueKind !== 'measurement' && coefficient % 10n ** BigInt(scale) !== 0n) {
      throw new Error('Codes and bitfields must be integers');
    }
    if (input.valueKind === 'bitfield' && coefficient < 0n) throw new Error('Bitfields must be non-negative');
  }
  if (input.offsetsMs !== undefined) {
    if (!Array.isArray(input.offsetsMs)) throw new Error('Offsets must be an array');
    if (input.offsetsMs.length !== input.values.length) throw new Error('Offsets must match sample count');
    for (let i = 0; i < input.offsetsMs.length; i++) {
      decimalParts(input.offsetsMs[i]);
      if (i > 0 && compareDecimals(input.offsetsMs[i], input.offsetsMs[i - 1]) <= 0) {
        throw new Error('Sample offsets must be strictly increasing');
      }
    }
  } else {
    decimalParts(input.startOffsetMs);
    if (compareDecimals(input.sampleIntervalMs, '0') <= 0) throw new Error('Sample interval must be positive');
  }
}
