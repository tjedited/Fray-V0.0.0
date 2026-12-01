import assert from 'node:assert/strict';
import test from 'node:test';
import { rangeBetween, clickSelection } from '../Electron/renderer/console_selection.ts';

const ids = ['a', 'b', 'c', 'd', 'e'];
const none = { shift: false, toggle: false };

test('a range is inclusive and works in either direction', () => {
  assert.deepEqual([...rangeBetween(ids, 'b', 'd')], ['b', 'c', 'd']);
  assert.deepEqual([...rangeBetween(ids, 'd', 'b')], ['b', 'c', 'd']);
  assert.deepEqual([...rangeBetween(ids, 'zz', 'c')], ['c']);
  assert.equal(rangeBetween(ids, 'a', 'zz').size, 0);
});

test('plain click selects one entry and anchors it', () => {
  const result = clickSelection(ids, new Set(['a', 'b']), 'a', 'c', none);
  assert.deepEqual([...result.selected], ['c']);
  assert.equal(result.anchor, 'c');
});

test('toggle click adds and removes entries', () => {
  const added = clickSelection(ids, new Set(['a']), 'a', 'c', { shift: false, toggle: true });
  assert.deepEqual([...added.selected].sort(), ['a', 'c']);
  const removed = clickSelection(ids, added.selected, added.anchor, 'a', { shift: false, toggle: true });
  assert.deepEqual([...removed.selected], ['c']);
});

test('shift click extends from the anchor without moving it', () => {
  const result = clickSelection(ids, new Set(['b']), 'b', 'e', { shift: true, toggle: false });
  assert.deepEqual([...result.selected], ['b', 'c', 'd', 'e']);
  assert.equal(result.anchor, 'b');
  assert.deepEqual([...clickSelection(ids, new Set(), undefined, 'c', { shift: true, toggle: false }).selected], ['c']);
});
