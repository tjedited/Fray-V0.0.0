import assert from 'node:assert/strict';
import test from 'node:test';
import { consoleColumns, consoleEntryColumns } from '../Electron/renderer/console_columns.ts';

test('collapses the timestamp but retains the process indicator at narrow widths', () => {
  assert.deepEqual(consoleColumns(446, 24, 94, 16), { mode: 'both', reserve: 150 });
  assert.deepEqual(consoleColumns(445, 24, 94, 16), { mode: 'source', reserve: 40 });
  assert.deepEqual(consoleColumns(100, 24, 94, 16), { mode: 'source', reserve: 40 });
});

test('uses measured column widths when choosing the shared layout', () => {
  assert.deepEqual(consoleColumns(468, 60, 80, 16), { mode: 'both', reserve: 172 });
  assert.deepEqual(consoleColumns(460, 100, 80, 16), { mode: 'source', reserve: 116 });
});

test('keeps room for the measured title, including long titles', () => {
  assert.equal(consoleColumns(545, 80, 94, 16, 340).mode, 'source');
  assert.equal(consoleColumns(1200, 80, 94, 16, 1000).mode, 'source');
  assert.equal(consoleColumns(1222, 80, 94, 16, 1000).mode, 'both');
  assert.equal(consoleColumns(600, 80, 94, 16, 100).mode, 'both');
});

test('a long title can collapse only its own metadata before it wraps', () => {
  const shared = consoleColumns(700, 80, 94, 16, 420);
  const long = consoleColumns(700, 80, 94, 16, 500);
  const short = consoleColumns(700, 80, 94, 16, 100);
  assert.equal(consoleEntryColumns(shared, long).mode, 'source');
  assert.equal(consoleEntryColumns(shared, short).mode, 'both');
  assert.equal(consoleEntryColumns({ mode: 'source', reserve: 96 }, short).mode, 'source');
});
