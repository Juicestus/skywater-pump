import type { Pump, Dispense } from '../db/schema.js';

export function publicPump(pump: Pump) {
  const { connectionDetails: _connection, problems: _diagnostics, ...result } = pump;
  return result;
}
export function publicDispense(dispense: Dispense) {
  const { traceObjectUri: _raw, rawBundleSha256: _hash, problems: _diagnostics, repairs: _repairs, ...result } = dispense;
  return result;
}
