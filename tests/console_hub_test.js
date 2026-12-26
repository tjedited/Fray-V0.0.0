import assert from 'node:assert/strict';
import test from 'node:test';
import { consoleHub } from '../Electron/renderer/console_hub.ts';
import { LOG_SOURCE_TYPE_APPLICATION, LOG_SOURCE_TYPE_PROJECT } from '../Electron/renderer/log_hub.ts';

const entry = (revision, status, timestampUs = 1000) => ({
  uid: 'a'.repeat(32), timestampUs, sender: 4, destination: 1,
  source: { type: LOG_SOURCE_TYPE_APPLICATION, id: '' }, title: 'COMMAND_TEST', detail: '',
  status, revision: BigInt(revision),
});

test('an update brightens the entry and a late add cannot undo it', () => {
  consoleHub.reset();
  consoleHub.apply(entry(1, 'pending'));
  consoleHub.apply(entry(2, 'received'));
  consoleHub.apply(entry(1, 'pending'));
  assert.deepEqual(consoleHub.snapshot().entries.map((e) => e.status), ['received']);
});

test('an update for an entry whose add was dropped adds it as received', () => {
  consoleHub.reset();
  consoleHub.apply(entry(2, 'received'));
  assert.equal(consoleHub.snapshot().entries.length, 1);
  assert.equal(consoleHub.snapshot().entries[0].status, 'received');
});

test('entries are ordered by timestamp', () => {
  consoleHub.reset();
  consoleHub.apply({ ...entry(1, 'pending', 2500), uid: 'b'.repeat(32) });
  consoleHub.apply({ ...entry(1, 'pending', 2100), uid: 'c'.repeat(32) });
  assert.deepEqual(consoleHub.snapshot().entries.map((e) => e.timestampUs), [2100, 2500]);
});

test('history rebuilds commands, marks them received by a receipt on any page, and yields to live entries', () => {
  consoleHub.reset();
  consoleHub.seedReceipt('a'.repeat(32));
  consoleHub.seed(entry(0, 'pending'));
  consoleHub.seed({ ...entry(0, 'pending'), uid: 'b'.repeat(32) });
  consoleHub.seedReceipt('b'.repeat(32));
  assert.deepEqual(consoleHub.snapshot().entries.map((e) => e.status), ['received', 'received']);
  consoleHub.apply({ ...entry(1, 'pending'), uid: 'b'.repeat(32) });
  consoleHub.seed({ ...entry(0, 'received'), uid: 'b'.repeat(32) });
  assert.equal(consoleHub.snapshot().entries.find((e) => e.uid === 'b'.repeat(32)).revision, 1n);
  consoleHub.seedReceipt('b'.repeat(32));
  assert.equal(consoleHub.snapshot().entries.find((e) => e.uid === 'b'.repeat(32)).status, 'pending');
});

test('closing a source drops its entries and ignores late ones until it opens again', () => {
  consoleHub.reset();
  const source = (id) => ({ type: LOG_SOURCE_TYPE_PROJECT, id });
  const entry = (uid, sourceIdentity) => ({
    uid, timestampUs: 1, sender: 1, destination: 2, source: sourceIdentity,
    title: 't', detail: '', status: 'pending', revision: 1n,
  });
  consoleHub.apply(entry('a', source('p1')));
  consoleHub.apply(entry('b', { type: LOG_SOURCE_TYPE_APPLICATION, id: '' }));
  consoleHub.removeSource(source('p1'));
  assert.deepEqual(consoleHub.snapshot().entries.map((e) => e.uid), ['b']);
  consoleHub.apply(entry('c', source('p1')));
  assert.equal(consoleHub.snapshot().entries.length, 1);
  consoleHub.resolveSource(source('opening:2'), source('p1'));
  consoleHub.apply(entry('d', source('p1')));
  assert.equal(consoleHub.snapshot().entries.length, 2);
});
