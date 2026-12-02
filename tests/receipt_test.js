const assert = require('node:assert/strict');
const path = require('node:path');
const receiptModule = process.env.FRAY_TEST_ELECTRON_MAIN
    ? path.join(path.dirname(process.env.FRAY_TEST_ELECTRON_MAIN), 'shared/receipt')
    : '../Electron/shared/receipt.ts';
const { isTracked, isUnstamped, needsEngine, receiptDue } = require(receiptModule);

const ids = { commandCategory: 0, untracked: [10, 11], engineKind: 1, broadcastKind: 4 };
const uid = 'ab'.repeat(16);
const prefix = (fields) => ({ category: 0, operationId: 1, senderKind: 2, destinationKind: 3, destinationId: 0, uid, ...fields });
const header = (flags = 0, targetProject) => ({ flags, targetProject });

assert.equal(isTracked(prefix(), 0, false, ids), true);
assert.equal(isTracked(prefix(), 1, false, ids), true);
assert.equal(isTracked(prefix(), 2, false, ids), true);
assert.equal(isTracked(prefix(), 3, false, ids), false);
assert.equal(isTracked(prefix({ operationId: 10 }), 0, false, ids), false);
assert.equal(isTracked(prefix({ category: 1 }), 0, false, ids), false);
assert.equal(isTracked(prefix(), 0, true, ids), false);
assert.equal(isUnstamped(prefix({ uid: '0'.repeat(32) })), true);
assert.equal(isUnstamped(prefix()), false);

assert.deepEqual(receiptDue(prefix(), header(2, 'P'), 3, false, ids), { uid, flags: 2, targetProject: 'P', sender: 2, destination: 3, operation: 1 });
assert.equal(receiptDue(prefix(), header(), 4, false, ids), null, 'broadcasts and other processes are not confirmed');
assert.equal(receiptDue(prefix({ uid: '0'.repeat(32) }), header(), 3, false, ids), null, 'unstamped messages are not confirmed');
assert.equal(receiptDue(prefix(), header(3), 3, false, ids), null, 'silent messages are not confirmed');

const bare = { uid: '0'.repeat(32) };
assert.equal(needsEngine(prefix(bare), 0, false, ids), true);
assert.equal(needsEngine(prefix({ ...bare, senderKind: 3 }), 0, false, ids), true, 'a process sending to itself still goes through the Engine');
assert.equal(needsEngine(prefix(bare), 3, false, ids), false, 'silent messages are not redirected');
assert.equal(needsEngine(prefix(bare), 0, true, ids), false, 'control traffic is not redirected');
assert.equal(needsEngine(prefix({ ...bare, destinationKind: 1 }), 0, false, ids), false);
assert.equal(needsEngine(prefix({ ...bare, destinationKind: 4 }), 0, false, ids), false);
assert.equal(needsEngine(prefix(), 0, false, ids), false, 'stamped messages are not redirected');
console.log('receipt ok');
