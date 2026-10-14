import assert from 'node:assert/strict';
import test from 'node:test';
import { compareDecimals, secondsToMilliseconds, subtractDecimals, validateNativeTrace } from '../src/db/trace-format.js';

test('trace timing keeps exact decimal precision and negative pre-trigger offsets', () => {
  assert.equal(secondsToMilliseconds('-1.995'), '-1995');
  assert.equal(secondsToMilliseconds('.0005'), '0.5');
  assert.equal(secondsToMilliseconds('1e-3'), '1');
  assert.equal(secondsToMilliseconds('2.000'), '2000');
  assert.equal(secondsToMilliseconds('-0.000'), '0');
  assert.equal(subtractDecimals('1.000000000000000002', '1.000000000000000001'), '0.000000000000000001');
  assert.equal(compareDecimals('1.000000000000000002', '1.000000000000000001'), 1);
  assert.equal(compareDecimals('1e-3', '0.0010'), 0);
});

test('native trace validation accepts both clocks, missing values, and integer codes', () => {
  const base = { dispenseId: 1, channelKey: 'custom_pressure', unit: 'psi', valueKind: 'measurement' as const, values: ['1.23456789123456789', null] };
  validateNativeTrace({ ...base, startOffsetMs: '-2000', sampleIntervalMs: '5' });
  validateNativeTrace({ ...base, offsetsMs: ['0.000000000000000001', '0.000000000000000002'] });
  validateNativeTrace({ ...base, valueKind: 'code', values: ['-1', '2.0'], offsetsMs: ['0', '1'] });
  for (const sampleIntervalMs of ['0', '-1', 'NaN', 'Infinity', '1e1001']) {
    assert.throws(() => validateNativeTrace({ ...base, startOffsetMs: '0', sampleIntervalMs }));
  }
  assert.throws(() => validateNativeTrace({ ...base, values: [], startOffsetMs: '0', sampleIntervalMs: '1' }), /sample count/);
  assert.throws(() => validateNativeTrace({ ...base, offsetsMs: ['0'] }), /match sample count/);
  assert.throws(() => validateNativeTrace({ ...base, offsetsMs: ['1', '1'] }), /strictly increasing/);
  assert.throws(() => validateNativeTrace({ ...base, values: ['NaN', null], offsetsMs: ['0', '1'] }), /decimal/);
  assert.throws(() => validateNativeTrace({ ...base, valueKind: 'code', values: ['0.5', '1'], offsetsMs: ['0', '1'] }), /integers/);
  assert.throws(() => validateNativeTrace({ ...base, valueKind: 'bitfield', values: ['-1', '1'], offsetsMs: ['0', '1'] }), /non-negative/);
});
