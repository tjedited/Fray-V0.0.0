import assert from 'node:assert/strict';
import test from 'node:test';
import { clipboardValues, pasteAssignments } from '../Electron/renderer/style_clipboard.ts';

const color = (name) => ({ name, accepts: (value) => value.startsWith('#') });
const number = (name) => ({ name, accepts: (value) => /^\d+px$/.test(value) });

test('a single target takes the first value it accepts', () => {
  assert.deepEqual(pasteAssignments([color('a')], ['#111', '#222', '#333']), [{ name: 'a', value: '#111' }]);
  assert.deepEqual(pasteAssignments([color('a')], ['4px', '#222']), [{ name: 'a', value: '#222' }]);
});

test('several targets take values by position and skip what they cannot accept', () => {
  assert.deepEqual(pasteAssignments([color('a'), color('b'), color('c')], ['#111', '#222', '4px']),
    [{ name: 'a', value: '#111' }, { name: 'b', value: '#222' }]);
  assert.deepEqual(pasteAssignments([color('a'), number('b')], ['#111']), [{ name: 'a', value: '#111' }]);
});

test('clipboard text becomes one value per non-empty line', () => {
  assert.deepEqual(clipboardValues(' #111\r\n\n4px \n'), ['#111', '4px']);
});
