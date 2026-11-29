import assert from 'node:assert/strict';
import test from 'node:test';
import { logHub } from '../Electron/renderer/log_hub.ts';

const line = (arrivedUs, text = 'x') => ({ arrivedUs: BigInt(arrivedUs), process: 1, level: 'INF', thread: 0, project: '', text });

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
