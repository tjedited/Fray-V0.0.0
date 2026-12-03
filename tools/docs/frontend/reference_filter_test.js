import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterReferenceEntries, referenceType } from './src/reference_filter.ts';

test('reference types normalize generator labels and preserve pages and test types', () => {
  assert.equal(referenceType('C++ · struct'), 'Struct');
  assert.equal(referenceType('TypeScript · Module'), 'Module');
  assert.equal(referenceType('Protobuf · message'), 'Message');
  assert.equal(referenceType('Test · C++'), 'C++');
  assert.equal(referenceType(undefined), 'Page');
});

test('reference filtering keeps matching entries in order and restores all entries', () => {
  const entries = [
    { kind: 'C++ · struct', title: 'First' },
    { kind: 'C++ · file', title: 'File' },
    { kind: 'C++ · struct', title: 'Second' },
    { title: 'Page' },
  ];
  assert.deepEqual(filterReferenceEntries(entries, 'Struct').map((entry) => entry.title), ['First', 'Second']);
  assert.deepEqual(filterReferenceEntries(entries, 'Page').map((entry) => entry.title), ['Page']);
  assert.deepEqual(filterReferenceEntries(entries, 'All types'), entries);
  assert.deepEqual(filterReferenceEntries(entries, 'Module'), []);
});
