import assert from 'node:assert/strict';
import test from 'node:test';
import { logHub } from '../Electron/renderer/log_hub.ts';
import { LOG_SOURCE_TYPE_APPLICATION, LOG_SOURCE_TYPE_PROJECT, LOG_SOURCE_TYPE_PLUGIN } from '../Electron/renderer/log_hub.ts';

const source = (type, id = '') => ({ type, id });
const appSource = source(LOG_SOURCE_TYPE_APPLICATION);
const projectSource = (id) => source(LOG_SOURCE_TYPE_PROJECT, id);
const line = (arrivedUs, text = 'x') => ({
  uid: BigInt(arrivedUs).toString(16).padStart(32, '0'), arrivedUs: BigInt(arrivedUs),
  process: 1, level: 'INF', thread: 0, source: appSource, text,
});

test('the hub asks for the newest chunk, then for chunks before the oldest line it holds', () => {
  logHub.reset();
  const requests = [];
  logHub.setSender((request) => requests.push(request));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].beforeUs, 0n);

  // Live lines may arrive before the page does; the page's lines are merged in order without duplicates.
  logHub.add(line(30));
  logHub.addPage(requests[0].requestId, [line(10), line(20), line(30)], false);
  assert.deepEqual(logHub.snapshot().lines.map((l) => l.arrivedUs), [10n, 20n, 30n]);

  logHub.requestOlder();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].beforeUs, 10n);
});

test('only one page request is outstanding, and answers to other requests are ignored', () => {
  logHub.reset();
  const requests = [];
  logHub.setSender((request) => requests.push(request));
  logHub.requestOlder();
  assert.equal(requests.length, 1);
  logHub.addPage(999, [line(5)], true);
  assert.equal(logHub.snapshot().lines.length, 0);
  logHub.addPage(requests[0].requestId, [line(5)], true);
  assert.equal(logHub.snapshot().exhausted, true);
  logHub.requestOlder();
  assert.equal(requests.length, 1);
});

test('deduplicates live and historical entries by UID, not by arrival time', () => {
  logHub.reset();
  const requests = [];
  logHub.setSender((request) => requests.push(request));
  const first = line(10);
  const second = { ...line(20), arrivedUs: 10n };
  logHub.add(first);
  logHub.addPage(requests[0].requestId, [{ ...first, arrivedUs: 11n }, second, second], true);
  assert.deepEqual(logHub.snapshot().lines.map((value) => value.uid), [first.uid, second.uid]);
});

test('lines logged while a source opened are relabeled whenever the Engine resolves it', () => {
  logHub.reset();
  const opening = (us, id) => ({ ...line(us), source: projectSource(id) });
  const openingSource = projectSource('opening:7');
  const stableSource = projectSource('abc');
  logHub.add(opening(1, 'opening:7'));
  logHub.resolveSource(openingSource, stableSource);
  assert.deepEqual(logHub.snapshot().lines[0].source, stableSource);
  // A line that arrives after the answer is relabeled too, and an unrelated tag is left alone.
  logHub.add(opening(2, 'opening:7'));
  logHub.add(opening(3, 'opening:8'));
  assert.deepEqual(logHub.snapshot().lines.map((l) => l.source.id), ['abc', 'abc', 'opening:8']);
});

test('opening a source backfills and interleaves its history without skipping global pages', () => {
  logHub.reset();
  const requests = [];
  logHub.setSender((request) => requests.push(request));
  logHub.addPage(requests[0].requestId, [line(10, 'app oldest'), line(30, 'app newest')], true);
  logHub.resolveSource(projectSource('opening:1'), projectSource('p1'));
  assert.equal(logHub.snapshot().exhausted, false);
  assert.deepEqual({ ...requests[1], requestId: 0 }, {
    requestId: 0, beforeUs: 0n, limit: 200, source: projectSource('p1'),
  });
  const sourceLine = (us) => ({ ...line(us, `source ${us}`), source: projectSource('p1') });
  logHub.addPage(requests[1].requestId, [sourceLine(20), sourceLine(25)], false);
  assert.equal(requests[2].beforeUs, 20n);
  logHub.addPage(requests[2].requestId, [sourceLine(5), sourceLine(15)], false);
  assert.deepEqual(logHub.snapshot().lines.map((l) => l.arrivedUs), [5n, 10n, 15n, 20n, 25n, 30n]);

  logHub.requestOlder();
  assert.equal(requests[3].beforeUs, 10n);
  assert.equal(requests[3].source, undefined);
  logHub.addPage(requests[3].requestId, [line(4, 'app older'), sourceLine(5), line(8, 'app gap')], true);
  assert.deepEqual(logHub.snapshot().lines.map((l) => l.arrivedUs), [4n, 5n, 8n, 10n, 15n, 20n, 25n, 30n]);
});

test('opening a project invalidates an in-flight global page and ignores stale responses', () => {
  logHub.reset();
  const requests = [];
  logHub.setSender((request) => requests.push(request));
  logHub.resolveSource(projectSource('opening:1'), projectSource('p1'));
  assert.deepEqual(requests[1].source, projectSource('p1'));
  assert.equal(requests[2].beforeUs, 0n);
  logHub.addPage(requests[0].requestId, [line(1)], true);
  assert.equal(logHub.snapshot().lines.length, 0);
  logHub.addPage(requests[1].requestId, [{ ...line(2), source: projectSource('p1') }], true);
  logHub.addPage(requests[2].requestId, [line(1)], true);
  assert.deepEqual(logHub.snapshot().lines.map((l) => l.arrivedUs), [1n, 2n]);
});

test('closing a source drops its lines and ignores late ones until it opens again', () => {
  logHub.reset();
  const requests = [];
  logHub.setSender((request) => requests.push(request));
  logHub.add({ ...line(1), source: projectSource('p1') });
  logHub.add(line(2));
  logHub.removeSource(projectSource('p1'));
  assert.deepEqual(logHub.snapshot().lines.map((l) => l.arrivedUs), [2n]);
  logHub.add({ ...line(3), source: projectSource('p1') });
  assert.equal(logHub.snapshot().lines.length, 1);
  logHub.resolveSource(projectSource('opening:2'), projectSource('p1'));
  logHub.add({ ...line(4), source: projectSource('p1') });
  assert.equal(logHub.snapshot().lines.length, 2);
});

test('source categories keep equal ids isolated', () => {
  logHub.reset();
  const project = projectSource('same');
  const plugin = source(LOG_SOURCE_TYPE_PLUGIN, 'same');
  logHub.add({ ...line(1), source: project });
  logHub.add({ ...line(2), source: plugin });
  logHub.removeSource(project);
  assert.deepEqual(logHub.snapshot().lines.map((item) => item.source), [plugin]);
});
