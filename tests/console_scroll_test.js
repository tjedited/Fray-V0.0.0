import assert from 'node:assert/strict';
import test from 'node:test';
import { consoleScroll } from '../Electron/renderer/console_scroll.ts';

test('a scroll request waits for the Console and is replaced by a newer one', () => {
  let changes = 0;
  const stop = consoleScroll.subscribe(() => { changes += 1; });
  consoleScroll.toNotification({ type: 'info', title: 'Hello' });
  const first = consoleScroll.snapshot();
  assert.equal(first.kind, 'notification');
  assert.equal(first.flash, true);
  consoleScroll.toBottom();
  const second = consoleScroll.snapshot();
  assert.equal(second.kind, 'bottom');
  consoleScroll.finish(first);
  assert.equal(consoleScroll.snapshot(), second, 'finishing an older request must not drop a newer one');
  consoleScroll.finish(second);
  assert.equal(consoleScroll.snapshot(), null);
  assert.equal(changes, 3);
  stop();
});
