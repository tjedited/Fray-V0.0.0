import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { matchesConsoleLine, processName } from '../Electron/renderer/console_filter.ts';

const line = {
  uid: '00112233445566778899aabbccddeeff',
  arrivedUs: 1795979535656000n,
  process: 3,
  level: 'WRN',
  thread: 7,
  source: { type: 1, id: 'project-123' },
  text: 'Connection closed',
};

test('searches stored fields and readable process names without regard to case', () => {
  for (const search of ['connection', 'FRAY MAIN', 'wrn', 'project-123', '7', '1795979535656000']) {
    assert.equal(matchesConsoleLine(line, search, new Set(), new Set()), true, search);
  }
  assert.equal(matchesConsoleLine(line, 'missing', new Set(), new Set()), false);
  assert.equal(processName(99), 'Process 99');
});

test('combines source and severity selections with text search', () => {
  assert.equal(matchesConsoleLine(line, 'closed', new Set([3]), new Set(['WRN'])), true);
  assert.equal(matchesConsoleLine(line, 'closed', new Set([1]), new Set(['WRN'])), false);
  assert.equal(matchesConsoleLine(line, 'closed', new Set([3]), new Set(['ERR'])), false);
  assert.equal(matchesConsoleLine(line, 'missing', new Set([3]), new Set(['WRN'])), false);
});
