import assert from 'node:assert/strict';
import test from 'node:test';
import { constrainScrubbingNumber, normalizeScrubbingText, parseScrubbingText } from '../Electron/renderer/scrubbing_value.ts';

const plain = { units: [''], min: 0, max: 1, step: 0.01 };
const opacity = { units: ['%', ''], min: 0, max: 100, step: 1, decimals: 2, plainScale: 100 };
const percent = { units: ['%'], min: 0, max: 100, step: 1 };
const either = { units: ['px', ''], step: 1 };

test('plain-only fields cut off units', () => {
  assert.deepEqual(parseScrubbingText('0.5px', plain), { number: 0.5, unit: '' });
  assert.equal(parseScrubbingText('0.5px', { ...plain, strictUnits: true }), null);
  assert.deepEqual(parseScrubbingText('0.5', { ...plain, strictUnits: true }), { number: 0.5, unit: '' });
});

test('fields with units reject other units and default a missing one', () => {
  assert.equal(parseScrubbingText('10px', percent), null);
  assert.deepEqual(parseScrubbingText('10', percent), { number: 10, unit: '%' });
  assert.equal(parseScrubbingText('abc', plain), null);
  assert.deepEqual(parseScrubbingText('10px', either), { number: 10, unit: 'px' });
});

test('angle values accept and display degrees', () => {
  const angle = { units: ['°'], step: 1 };
  assert.deepEqual(parseScrubbingText('45°', angle), { number: 45, unit: '°' });
  assert.deepEqual(parseScrubbingText('45', angle), { number: 45, unit: '°' });
  assert.equal(normalizeScrubbingText('45', angle), '45°');
  assert.equal(parseScrubbingText('45px', angle), null);
});

test('values are clamped and rounded to the step', () => {
  assert.equal(constrainScrubbingNumber(0.1 + 0.2, plain), 0.3);
  assert.equal(parseScrubbingText('5', plain).number, 1);
});

test('typed plain values keep their number while stored ones are scaled', () => {
  assert.deepEqual(parseScrubbingText('40', opacity), { number: 40, unit: '%' });
  assert.deepEqual(parseScrubbingText('0.4', opacity), { number: 0.4, unit: '%' });
  assert.equal(normalizeScrubbingText('0.4', opacity), '40%');
  assert.deepEqual(parseScrubbingText('25%', opacity), { number: 25, unit: '%' });
  assert.equal(parseScrubbingText('0.4px', opacity), null);
});
