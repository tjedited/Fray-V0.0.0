const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    insertPanel, removePanel, movePanel, movePanelToDivider, movePanelToEdge,
    rebaseViewport, resizeSplit, entryStartRects, movedPanel, squeezeToward, sameArrangement, measureLayout, parseLayout, insertPanelAtEdge, layoutPanelIds,
} = require('../Electron/renderer/layout_model.ts');
const {
    newProjectState, recordRevision, applyRestored, revisionsToSend,
} = require('../Electron/renderer/project_state.ts');
const {
    newApplicationWorkspaceState, recordApplicationWorkspace, reconcileApplicationWorkspace, restoreApplicationWorkspace,
} = require('../Electron/renderer/application_workspace_state.ts');
const {
    beginStyleWorkbenchRecovery, completeStyleWorkbenchRecovery, newStyleWorkbenchState, recordStyleWorkbench,
    reconcileStyleWorkbench, restoreStyleWorkbench, styleWorkbenchDelayedError, initialStyleWorkbenchDrafts,
} = require('../Electron/renderer/style_workbench_state.ts');

const panel = (id, constraints = {}) => ({
    kind: 'panel', id, panelType: 'example',
    minWidth: 100, minHeight: 50, maxWidth: null, maxHeight: null,
    ...constraints,
});
const empty = () => ({ version: 1, root: null });
const placement = (targetId, side, splitId) => ({ targetId, side, splitId });

test('workbench reconciles out-of-order results without overwriting newer drafts', () => {
    const state = newStyleWorkbenchState('default columns');
    assert.throws(() => recordStyleWorkbench(state, 'other', 'draft'), /synchronizing/);
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: '', drafts: '', error: '' });
    const first = recordStyleWorkbench(state, 'two columns', 'first draft');
    const second = recordStyleWorkbench(state, 'two columns', 'newer draft');
    reconcileStyleWorkbench(state, { epoch: 1, edit: second.edit, columns: 'two columns', drafts: 'newer draft', error: '' });
    reconcileStyleWorkbench(state, { epoch: 1, edit: first.edit, columns: 'two columns', drafts: 'first draft', error: '' });
    assert.equal(state.columns, 'two columns');
    assert.equal(state.drafts, 'newer draft');
    assert.equal(state.pending.length, 0);
    const version = state.version;
    assert.equal(restoreStyleWorkbench(state, 1, version, 'one column'), true);
    assert.equal(state.drafts, 'newer draft');
    assert.equal(restoreStyleWorkbench(state, 1, version, 'stale'), false);
});

test('workbench keeps unfinished drafts on failures and database switches', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: 'saved columns', drafts: 'saved drafts', error: '' });
    const edit = recordStyleWorkbench(state, 'local columns', 'unfinished drafts');
    reconcileStyleWorkbench(state, { epoch: 1, edit: edit.edit, columns: 'saved columns', drafts: 'saved drafts', error: 'Rejected.' });
    assert.equal(state.columns, 'local columns');
    assert.equal(state.drafts, 'unfinished drafts');
    assert.match(state.error, /not been discarded/);
    reconcileStyleWorkbench(state, { epoch: 2, edit: 0, columns: 'other database', drafts: '', error: '' });
    assert.equal(state.columns, 'local columns');
    assert.equal(state.drafts, 'unfinished drafts');
    assert.equal(state.epoch, 0);
    assert.throws(() => recordStyleWorkbench(state, 'overwrite', 'discarded'), /Rejected/);
});

test('workbench reconnect rejects late replies and stale history without dropping local edits', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 4, edit: 0, columns: 'saved', drafts: '', error: '' });
    const version = state.version;
    const edit = recordStyleWorkbench(state, 'saved', 'draft');
    assert.equal(restoreStyleWorkbench(state, 4, version, 'undo'), false);
    reconcileStyleWorkbench(state, { epoch: 0, edit: 0, columns: '', drafts: '', error: '' });
    reconcileStyleWorkbench(state, { epoch: 4, edit: edit.edit, columns: 'saved', drafts: 'draft', error: '' });
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: 'restored', drafts: '', error: '' });
    assert.equal(state.columns, 'saved');
    assert.equal(state.drafts, 'draft');
    assert.equal(state.epoch, 0);
    assert.match(state.error, /interrupted/);
});

test('workbench history races preserve drafts and block edits based on an obsolete history head', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: 'saved', drafts: '', error: '' });
    const version = state.version;
    recordStyleWorkbench(state, 'saved', 'new draft');
    assert.equal(restoreStyleWorkbench(state, 1, version, 'restored'), false);
    assert.equal(state.columns, 'saved');
    assert.equal(state.drafts, 'new draft');
    assert.match(state.error, /not been discarded/);
    assert.throws(() => recordStyleWorkbench(state, 'other', 'new draft'), /not been discarded/);

    const otherDatabase = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(otherDatabase, { epoch: 2, edit: 0, columns: 'other', drafts: '', error: '' });
    assert.equal(restoreStyleWorkbench(otherDatabase, 1, version, 'restored'), false);
    assert.equal(otherDatabase.error, '');
    assert.equal(otherDatabase.columns, 'other');
});

test('workbench clears a delay only when all outstanding edits are confirmed', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: 'saved', drafts: '', error: '' });
    const first = recordStyleWorkbench(state, 'saved', 'first draft');
    const second = recordStyleWorkbench(state, 'saved', 'second draft');
    state.error = styleWorkbenchDelayedError;
    reconcileStyleWorkbench(state, { epoch: 1, edit: first.edit, columns: 'saved', drafts: 'first draft', error: '' });
    assert.equal(state.error, styleWorkbenchDelayedError);
    reconcileStyleWorkbench(state, { epoch: 1, edit: second.edit, columns: 'saved', drafts: 'second draft', error: '' });
    assert.equal(state.error, '');
    assert.equal(state.drafts, 'second draft');

    const failed = recordStyleWorkbench(state, 'saved', 'third draft');
    state.error = styleWorkbenchDelayedError;
    reconcileStyleWorkbench(state, { epoch: 1, edit: failed.edit, columns: 'saved', drafts: 'second draft', error: 'Rejected.' });
    assert.match(state.error, /Rejected/);
});

test('workbench recovery rebases retained documents only on the matching snapshot', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: 'saved', drafts: '', error: '' });
    const failed = recordStyleWorkbench(state, 'local columns', 'local draft');
    reconcileStyleWorkbench(state, { epoch: 1, edit: failed.edit, columns: 'saved', drafts: '', error: 'Rejected.' });
    const id = beginStyleWorkbenchRecovery(state);
    assert.throws(() => beginStyleWorkbenchRecovery(state), /already in progress/);
    assert.equal(completeStyleWorkbenchRecovery(state,
        { epoch: 1, edit: 0, snapshotId: id + 1, columns: 'stale', drafts: '', error: '' }).matched, false);
    const recovered = completeStyleWorkbenchRecovery(state,
        { epoch: 1, edit: 0, snapshotId: id, columns: 'new saved', drafts: 'new saved draft', error: '' });
    assert.deepEqual(recovered.edit, { before: 'new saved', columns: 'local columns',
        draftsBefore: 'new saved draft', drafts: 'local draft', epoch: 1, edit: failed.edit + 1 });
    assert.equal(state.columns, 'local columns');
    assert.equal(state.drafts, 'local draft');
    assert.equal(state.error, '');
    assert.equal(state.pending.length, 1);
    reconcileStyleWorkbench(state, { epoch: 1, edit: failed.edit, columns: 'saved', drafts: '', error: '' });
    assert.equal(state.pending.length, 1);
    reconcileStyleWorkbench(state, { epoch: 1, edit: recovered.edit.edit, columns: 'local columns',
        drafts: 'local draft', error: '' });
    assert.equal(state.pending.length, 0);
});

test('workbench recovery keeps drafts across snapshot errors, switches, and disconnects', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 3, edit: 0, columns: 'saved', drafts: '', error: '' });
    const version = state.version;
    recordStyleWorkbench(state, 'saved', 'local draft');
    restoreStyleWorkbench(state, 3, version, 'restored');
    let id = beginStyleWorkbenchRecovery(state);
    completeStyleWorkbenchRecovery(state, { epoch: 3, edit: 0, snapshotId: id, columns: '', drafts: '', error: 'Unavailable.' });
    assert.match(state.error, /Unavailable/);
    assert.equal(state.drafts, 'local draft');
    id = beginStyleWorkbenchRecovery(state);
    completeStyleWorkbenchRecovery(state, { epoch: 4, edit: 0, snapshotId: id, columns: 'other', drafts: '', error: '' });
    assert.equal(state.epoch, 0);
    assert.equal(state.drafts, 'local draft');
    id = beginStyleWorkbenchRecovery(state);
    reconcileStyleWorkbench(state, { epoch: 5, edit: 0, columns: 'new database', drafts: '', error: '' });
    assert.equal(state.recovery, 0);
    assert.equal(completeStyleWorkbenchRecovery(state,
        { epoch: 4, edit: 0, snapshotId: id, columns: 'old', drafts: '', error: '' }).matched, false);
    assert.equal(state.drafts, 'local draft');
    id = beginStyleWorkbenchRecovery(state);
    reconcileStyleWorkbench(state, { epoch: 0, edit: 0, columns: '', drafts: '', error: '' });
    assert.equal(state.recovery, 0);
    assert.equal(completeStyleWorkbenchRecovery(state,
        { epoch: 4, edit: 0, snapshotId: id, columns: 'old', drafts: '', error: '' }).matched, false);
    id = beginStyleWorkbenchRecovery(state);
    const retried = completeStyleWorkbenchRecovery(state,
        { epoch: 4, edit: 0, snapshotId: id, columns: 'other', drafts: '', error: '' });
    assert.equal(retried.edit.before, 'other');
    assert.equal(retried.edit.drafts, 'local draft');
});

test('workbench recovery persists an empty scratchpad without dropping the saved baseline', () => {
    const state = newStyleWorkbenchState('default columns');
    reconcileStyleWorkbench(state, { epoch: 1, edit: 0, columns: 'saved', drafts: '', error: '' });
    state.error = 'Interrupted.';
    const id = beginStyleWorkbenchRecovery(state);
    const recovered = completeStyleWorkbenchRecovery(state,
        { epoch: 1, edit: 0, snapshotId: id, columns: 'saved', drafts: '', error: '' });
    assert.equal(recovered.edit.draftsBefore, '');
    assert.equal(recovered.edit.drafts, initialStyleWorkbenchDrafts);
});

test('projectless workspace reconciles startup edits and database switches without replaying stale edits', () => {
    const state = newApplicationWorkspaceState('default');
    assert.equal(recordApplicationWorkspace(state, 'first'), null);
    assert.equal(recordApplicationWorkspace(state, 'second'), null);
    const startup = reconcileApplicationWorkspace(state, { epoch: 1, edit: 0, layout: '', error: '' });
    assert.deepEqual(startup.send.map(({ before, layout, epoch }) => [before, layout, epoch]),
        [['default', 'first', 1], ['first', 'second', 1]]);
    reconcileApplicationWorkspace(state, { epoch: 1, edit: 1, layout: 'first', error: '' });
    assert.equal(state.layout, 'second');
    reconcileApplicationWorkspace(state, { epoch: 1, edit: 2, layout: 'second', error: '' });
    const edit = recordApplicationWorkspace(state, 'pending');
    assert.equal(edit.epoch, 1);
    const switched = reconcileApplicationWorkspace(state, { epoch: 2, edit: 0, layout: 'other database', error: '' });
    assert.equal(switched.layout, 'other database');
    assert.match(switched.error, /database changed/i);
    reconcileApplicationWorkspace(state, { epoch: 1, edit: edit.edit, layout: 'pending', error: '' });
    assert.equal(state.layout, 'other database');
    const restored = reconcileApplicationWorkspace(state, { epoch: 3, edit: 0, layout: 'second', error: '' });
    assert.equal(restored.layout, 'second');
});

test('projectless workspace rejects stale history and restores authoritative state after a failed edit', () => {
    const state = newApplicationWorkspaceState('default');
    recordApplicationWorkspace(state, 'local');
    const conflict = reconcileApplicationWorkspace(state, { epoch: 4, edit: 0, layout: 'saved', error: '' });
    assert.equal(conflict.layout, 'saved');
    assert.match(conflict.error, /not saved/);
    const version = state.version;
    const edit = recordApplicationWorkspace(state, 'new');
    assert.equal(restoreApplicationWorkspace(state, 4, version, 'old history'), false);
    const rejected = reconcileApplicationWorkspace(state, { epoch: 4, edit: edit.edit, layout: 'saved', error: 'Rejected.' });
    assert.equal(rejected.layout, 'saved');
    assert.equal(rejected.error, 'Rejected.');
    assert.equal(restoreApplicationWorkspace(state, 3, state.version, 'old database'), false);
    assert.equal(restoreApplicationWorkspace(state, 4, state.version, 'undo'), true);
    assert.equal(state.layout, 'undo');
});

test('workspace failures reconcile the newest result even when replies arrive out of order', () => {
    const state = newApplicationWorkspaceState('default');
    reconcileApplicationWorkspace(state, { epoch: 1, edit: 0, layout: '', error: '' });
    const first = recordApplicationWorkspace(state, 'one');
    const second = recordApplicationWorkspace(state, 'two');
    reconcileApplicationWorkspace(state, { epoch: 1, edit: second.edit, layout: 'default', error: 'Second failed.' });
    const final = reconcileApplicationWorkspace(state, { epoch: 1, edit: first.edit, layout: 'default', error: 'First failed.' });
    assert.equal(final.layout, 'default');
    assert.equal(state.layout, 'default');
});

test('workspace reconnect discards unconfirmed edits and ignores their late replies', () => {
    const state = newApplicationWorkspaceState('default');
    reconcileApplicationWorkspace(state, { epoch: 5, edit: 0, layout: 'saved', error: '' });
    const edit = recordApplicationWorkspace(state, 'unconfirmed');
    const version = state.version;
    const reset = reconcileApplicationWorkspace(state, { epoch: 0, edit: 0, layout: '', error: '' });
    assert.match(reset.error, /interrupted/);
    assert.equal(restoreApplicationWorkspace(state, 5, version, 'old history'), false);
    reconcileApplicationWorkspace(state, { epoch: 5, edit: edit.edit, layout: 'unconfirmed', error: '' });
    assert.equal(state.epoch, 0);
    const restored = reconcileApplicationWorkspace(state, { epoch: 1, edit: 0, layout: 'saved', error: '' });
    assert.equal(restored.layout, 'saved');
    assert.equal(state.layout, 'saved');
});

test('workspace late edit replies cannot initialize a new subscriber from a cached acknowledgement', () => {
    const state = newApplicationWorkspaceState('default');
    const ignored = reconcileApplicationWorkspace(state, { epoch: 3, edit: 7, layout: 'old', error: '' });
    assert.equal(ignored.layout, null);
    assert.equal(state.epoch, 0);
    const snapshot = reconcileApplicationWorkspace(state, { epoch: 3, edit: 0, layout: 'current', error: '' });
    assert.equal(snapshot.layout, 'current');
});

function nestedLayout() {
    let layout = insertPanel(empty(), panel('a', { minWidth: 120, minHeight: 60 }), null);
    layout = insertPanel(layout, panel('b', { minWidth: 80, maxWidth: 180 }), placement('a', 'right', 'horizontal'));
    return insertPanel(layout, panel('c', { minWidth: 90, minHeight: 80, maxWidth: 180 }),
        placement('b', 'bottom', 'vertical'));
}

test('insertion, movement, and removal preserve panel identities and collapse empty splits', () => {
    const original = nestedLayout();
    const before = JSON.stringify(original);
    const moved = movePanel(original, 'b', placement('a', 'top', 'new-split'));
    assert.equal(JSON.stringify(original), before);
    assert.deepEqual(measureLayout(moved, 600, 300, 10).panels.map((item) => item.id), ['b', 'a', 'c']);
    assert.equal(moved.root.id, 'horizontal');
    assert.throws(() => movePanel(original, 'a', placement('c', 'left', 'new-split')), /constraints/);
    assert.throws(() => movePanel(original, 'a', placement('missing', 'left', 'unused')), /not found/);
    assert.throws(() => movePanel(original, 'a', placement('a', 'left', 'unused')), /itself/);
    assert.throws(() => insertPanel(original, panel('a'), placement('b', 'left', 'unused')), /Duplicate/);
    assert.throws(() => insertPanel(original, panel('d'), placement('b', 'left', 'horizontal')), /Duplicate/);
    assert.throws(() => insertPanel(original, panel('d'), placement('b', 'center', 'unused')), /side/);
    assert.equal(JSON.stringify(original), before);

    let remaining = removePanel(original, 'b');
    remaining = removePanel(remaining, 'c');
    assert.equal(remaining.root.id, 'a');
    remaining = removePanel(remaining, 'a');
    assert.equal(remaining.root, null);
    assert.throws(() => removePanel(remaining, 'missing'), /not found/);
});

test('divider placement inserts across both groups and preserves their split', () => {
    const layout = {
        version: 1, root: {
            kind: 'split', id: 'outside', direction: 'vertical', ratio: 0.7,
            first: { kind: 'split', id: 'divider', direction: 'horizontal', ratio: 0.5,
                first: { kind: 'split', id: 'left-group', direction: 'vertical', ratio: 0.5,
                    first: panel('a'), second: panel('b') },
                second: { kind: 'split', id: 'right-group', direction: 'vertical', ratio: 0.5,
                    first: panel('c'), second: panel('d') } },
            second: panel('source'),
        },
    };
    const before = JSON.stringify(layout);
    const moved = movePanelToDivider(layout, 'source', 'divider', 'inserted');
    assert.equal(JSON.stringify(layout), before);
    assert.equal(moved.root.id, 'divider');
    assert.equal(moved.root.first.id, 'left-group');
    assert.equal(moved.root.second.first.id, 'source');
    assert.equal(moved.root.second.second.id, 'right-group');
    const rects = Object.fromEntries(measureLayout(moved, 1000, 600, 8).panels.map((rect) => [rect.id, rect]));
    assert.equal(rects.source.height, 600);
    assert.ok(rects.a.x < rects.source.x && rects.source.x < rects.c.x);
    assert.throws(() => movePanelToDivider(layout, 'a', 'left-group', 'new'), /Both sides/);
    assert.throws(() => movePanelToDivider(layout, 'source', 'missing', 'new'), /not found/);
    assert.throws(() => movePanelToDivider(layout, 'source', 'divider', 'left-group'), /Duplicate/);
    const incompatible = structuredClone(layout);
    incompatible.root.second.maxHeight = 90;
    assert.throws(() => movePanelToDivider(incompatible, 'source', 'divider', 'new'), /constraints/);
});

test('edge placement wraps the remaining layout on all four sides', () => {
    const layout = {
        version: 1, root: { kind: 'split', id: 'outer', direction: 'horizontal', ratio: 0.5,
            first: panel('source'), second: { kind: 'split', id: 'group', direction: 'vertical', ratio: 0.5,
                first: panel('a'), second: panel('b') } },
    };
    for (const side of ['left', 'right', 'top', 'bottom']) {
        const moved = movePanelToEdge(layout, 'source', side, `new-${side}`);
        const before = side === 'left' || side === 'top';
        assert.equal(moved.root.direction, side === 'left' || side === 'right' ? 'horizontal' : 'vertical');
        assert.equal((before ? moved.root.first : moved.root.second).id, 'source');
        assert.equal((before ? moved.root.second : moved.root.first).id, 'group');
        const geometry = measureLayout(moved, 800, 600, 8);
        const source = geometry.panels.find((rect) => rect.id === 'source');
        assert.equal(side === 'left' || side === 'right' ? source.height : source.width,
            side === 'left' || side === 'right' ? geometry.height : geometry.width);
    }
    assert.throws(() => movePanelToEdge(layout, 'source', 'center', 'new'), /side/);
    assert.throws(() => movePanelToEdge({ version: 1, root: panel('source') }, 'source', 'left', 'new'),
        /another panel/);
});

test('nested dimensions honor minimum sizes and grow beyond a small viewport for scrolling', () => {
    const layout = nestedLayout();
    const geometry = measureLayout(layout, 100, 40, 10);
    assert.equal(geometry.width, 220);
    assert.equal(geometry.height, 140);
    assert.deepEqual(geometry.panels, [
        { id: 'a', x: 0, y: 0, width: 120, height: 140 },
        { id: 'b', x: 130, y: 0, width: 90, height: 50 },
        { id: 'c', x: 130, y: 60, width: 90, height: 80 },
    ]);
    assert.deepEqual(measureLayout(empty(), 100, 40, 10),
        { width: 100, height: 40, panels: [], splits: [] });
});

test('resizing clamps to both sides of nested constraints and keeps proportions on window resize', () => {
    const layout = nestedLayout();
    const wide = resizeSplit(layout, 'horizontal', 599, 600, 300, 10);
    assert.deepEqual(measureLayout(wide, 600, 300, 10).panels.map((item) => item.width), [500, 90, 90]);
    const narrow = resizeSplit(layout, 'horizontal', 1, 600, 300, 10);
    assert.deepEqual(measureLayout(narrow, 600, 300, 10).panels.map((item) => item.width), [410, 180, 180]);
    const vertical = resizeSplit(layout, 'vertical', 100, 400, 300, 10);
    assert.deepEqual(measureLayout(vertical, 400, 300, 10).panels.map((item) => item.height), [300, 100, 190]);
    const resized = measureLayout(vertical, 400, 590, 10);
    assert.ok(Math.abs(resized.panels[1].height - 200) < 1e-9);
    assert.throws(() => resizeSplit(layout, 'missing', 100, 400, 300, 10), /not found/);
    assert.throws(() => measureLayout(layout, -1, 300, 10), /Viewport width/);
    assert.throws(() => resizeSplit(layout, 'horizontal', NaN, 400, 300, 10), /Requested split size/);
});

test('window resizing releases panels from minimum and maximum sizes on both axes', () => {
    for (const direction of ['horizontal', 'vertical']) {
        const horizontal = direction === 'horizontal';
        const constraint = horizontal ? { minWidth: 100 } : { minHeight: 100 };
        const maximum = horizontal ? { maxWidth: 180 } : { maxHeight: 180 };
        const viewport = (length) => horizontal ? { width: length, height: 300 } : { width: 300, height: length };
        const size = (layout, length) => {
            const dimensions = viewport(length);
            const rect = measureLayout(layout, dimensions.width, dimensions.height, 8).panels[0];
            return horizontal ? rect.width : rect.height;
        };
        const makeLayout = (limits) => ({
            version: 1,
            root: {
                kind: 'split', id: 'outer', direction, ratio: 0.5,
                first: { kind: 'split', id: 'inner', direction, ratio: 0.5,
                    first: panel('a', limits), second: panel('b', constraint) },
                second: panel('c', constraint),
            },
        });
        let minLayout = makeLayout(constraint);
        const initial = viewport(600);
        minLayout = resizeSplit(minLayout, 'inner', 0, initial.width, initial.height, 8);
        minLayout = rebaseViewport(minLayout, initial, viewport(900), 8);
        assert.ok(size(minLayout, 900) > 100);
        minLayout = rebaseViewport(minLayout, viewport(900), viewport(400), 8);
        assert.ok(Math.abs(size(minLayout, 400) - 100) < 1e-9);
        minLayout = rebaseViewport(minLayout, viewport(400), viewport(500), 8);
        assert.ok(size(minLayout, 500) > 100);

        let maxLayout = makeLayout({ ...constraint, ...maximum });
        assert.ok(size(maxLayout, 600) < 180);
        maxLayout = rebaseViewport(maxLayout, initial, viewport(900), 8);
        assert.ok(Math.abs(size(maxLayout, 900) - 180) < 1e-9);
        const before = measureLayout(maxLayout, viewport(900).width, viewport(900).height, 8);
        maxLayout = rebaseViewport(maxLayout, viewport(900), viewport(800), 8);
        assert.deepEqual(measureLayout(maxLayout, viewport(900).width, viewport(900).height, 8), before);
        assert.ok(size(maxLayout, 800) < 180);
    }
});

test('rebasing a viewport preserves proportions on the unchanged axis', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'vertical', ratio: 0.5,
            first: { kind: 'split', id: 'inner', direction: 'horizontal', ratio: 0.9,
                first: panel('a'), second: panel('b') },
            second: panel('c'),
        },
    };
    const rebased = rebaseViewport(layout, { width: 500, height: 600 }, { width: 500, height: 800 }, 8);
    assert.equal(rebased.root.first.ratio, 0.9);
});

test('resizing a divider can borrow space beyond a neighbor at its minimum', () => {
    let layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'horizontal', ratio: 0.5,
            first: { kind: 'split', id: 'inner', direction: 'horizontal', ratio: 0.5,
                first: panel('a', { minWidth: 200 }), second: panel('b', { minWidth: 200 }) },
            second: panel('c', { minWidth: 200 }),
        },
    };
    layout = resizeSplit(layout, 'outer', 0, 1000, 300, 8);
    assert.deepEqual(measureLayout(layout, 1000, 300, 8).panels.map((item) => item.width), [200, 200, 584]);
    layout = resizeSplit(layout, 'inner', 300, 1000, 300, 8);
    assert.deepEqual(measureLayout(layout, 1000, 300, 8).panels.map((item) => item.width), [300, 200, 484]);
    layout = resizeSplit(layout, 'inner', 900, 1000, 300, 8);
    assert.deepEqual(measureLayout(layout, 1000, 300, 8).panels.map((item) => item.width), [584, 200, 200]);
});

test('a panel outside the dragged split leaves its minimum as the stack expands', () => {
    for (const direction of ['horizontal', 'vertical']) {
        const horizontal = direction === 'horizontal';
        const minimum = horizontal ? { minWidth: 120 } : { minHeight: 120 };
        let layout = {
            version: 1,
            root: {
                kind: 'split', id: 'outer', direction, ratio: 0.5,
                first: panel('b', minimum), second: panel('c', minimum),
            },
        };
        layout = insertPanel(layout, panel('a', minimum),
            placement('b', horizontal ? 'left' : 'top', 'inner'));
        const dimensions = horizontal ? [800, 300] : [300, 800];
        const size = (item) => horizontal ? item.width : item.height;
        layout = resizeSplit(layout, 'outer', 1000, ...dimensions, 8);
        const before = measureLayout(layout, ...dimensions, 8).panels.map(size);
        assert.ok(Math.abs(before[2] - 120) < 1e-9);
        layout = resizeSplit(layout, 'inner', before[0] - 60, ...dimensions, 8);
        const after = measureLayout(layout, ...dimensions, 8).panels.map(size);
        assert.ok(Math.abs(after[0] - before[0] + 60) < 1e-9);
        assert.ok(after[1] > before[1]);
        assert.ok(after[2] > before[2]);
        assert.ok(Math.abs(after.reduce((sum, value) => sum + value, 0) - 784) < 1e-9);
    }
});

test('aligned panels share resizing on both sides and respect maximums', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'vertical', ratio: 0.5,
            first: { kind: 'split', id: 'inner', direction: 'vertical', ratio: 0.5,
                first: panel('a', { minHeight: 100 }),
                second: panel('b', { minHeight: 100, maxHeight: 155 }) },
            second: panel('c', { minHeight: 100, maxHeight: 350 }),
        },
    };
    const before = measureLayout(layout, 300, 600, 8).panels.map((item) => item.height);
    const enlarged = resizeSplit(layout, 'inner', before[0] - 30, 300, 600, 8);
    const after = measureLayout(enlarged, 300, 600, 8).panels.map((item) => item.height);
    assert.ok(after[1] > before[1] && after[2] > before[2]);
    const saturated = resizeSplit(enlarged, 'inner', 0, 300, 600, 8);
    const sizes = measureLayout(saturated, 300, 600, 8).panels.map((item) => item.height);
    assert.ok(Math.abs(sizes[0] - 100) < 1e-9);
    assert.ok(Math.abs(sizes[1] - 155) < 1e-9);
    assert.ok(Math.abs(sizes[2] - 329) < 1e-9);
    assert.ok(Math.abs(sizes.reduce((sum, value) => sum + value, 0) - 584) < 1e-9);
});

test('a nested divider shares changes with aligned panels on both sides', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'horizontal', ratio: 0.25,
            first: panel('a'),
            second: { kind: 'split', id: 'next', direction: 'horizontal', ratio: 0.66,
                first: { kind: 'split', id: 'inner', direction: 'horizontal', ratio: 0.5,
                    first: panel('b'), second: panel('c') },
                second: panel('d') },
        },
    };
    const before = measureLayout(layout, 1000, 300, 8).panels;
    const resized = resizeSplit(layout, 'inner', before[1].width + 50, 1000, 300, 8);
    const after = measureLayout(resized, 1000, 300, 8).panels;
    assert.ok(after[0].width > before[0].width && after[1].width > before[1].width);
    assert.ok(after[2].width < before[2].width && after[3].width < before[3].width);
    assert.ok(Math.abs(after[1].x + after[1].width - before[1].x - before[1].width - 50) < 1e-9);
});

test('adjacent-only resizing changes the closest segments on both sides of a divider', () => {
    for (const direction of ['horizontal', 'vertical']) {
        const horizontal = direction === 'horizontal';
        const dimensions = horizontal ? [1000, 400] : [400, 1000];
        const limit = horizontal ? { minWidth: 100, maxWidth: 270 } : { minHeight: 100, maxHeight: 270 };
        const layout = {
            version: 1, root: {
                kind: 'split', id: 'target', direction, ratio: 0.5,
                first: { kind: 'split', id: 'left', direction, ratio: 0.5,
                    first: panel('a'), second: panel('b', limit) },
                second: { kind: 'split', id: 'right', direction, ratio: 0.5,
                    first: panel('c'), second: panel('d') },
            },
        };
        const size = (rect) => horizontal ? rect.width : rect.height;
        const sizes = (value) => measureLayout(value, ...dimensions, 8).panels.map(size);
        const before = sizes(layout);
        const target = measureLayout(layout, ...dimensions, 8).splits.find((rect) => rect.id === 'left');
        const firstSize = size(target);
        const changed = sizes(resizeSplit(layout, 'target', firstSize + 10, ...dimensions, 8, true));
        assert.ok(Math.abs(changed[0] - before[0]) < 1e-9);
        assert.ok(Math.abs(changed[1] - before[1] - 10) < 1e-9);
        assert.ok(Math.abs(changed[2] - before[2] + 10) < 1e-9);
        assert.ok(Math.abs(changed[3] - before[3]) < 1e-9);

        const maxed = sizes(resizeSplit(layout, 'target', firstSize + 1000, ...dimensions, 8, true));
        assert.ok(Math.abs(maxed[1] - 270) < 1e-9);
        assert.ok(Math.abs(maxed[0] - before[0]) < 1e-9 && Math.abs(maxed[3] - before[3]) < 1e-9);
        const mined = sizes(resizeSplit(layout, 'target', firstSize - 1000, ...dimensions, 8, true));
        assert.ok(Math.abs(mined[1] - 100) < 1e-9);
        assert.ok(Math.abs(mined[0] - before[0]) < 1e-9 && Math.abs(mined[3] - before[3]) < 1e-9);
    }
});

test('adjacent-only resizing leaves aligned ancestors and perpendicular groups unchanged elsewhere', () => {
    const layout = {
        version: 1, root: {
            kind: 'split', id: 'outer', direction: 'horizontal', ratio: 0.3,
            first: panel('a'),
            second: { kind: 'split', id: 'target', direction: 'horizontal', ratio: 0.5,
                first: panel('b'), second: { kind: 'split', id: 'column', direction: 'vertical', ratio: 0.5,
                    first: panel('c'), second: panel('d') } },
        },
    };
    const before = measureLayout(layout, 1000, 500, 8).panels;
    const resized = resizeSplit(layout, 'target', before[1].width + 40, 1000, 500, 8, true);
    const after = measureLayout(resized, 1000, 500, 8).panels;
    assert.ok(Math.abs(after[0].width - before[0].width) < 1e-9);
    assert.ok(Math.abs(after[1].width - before[1].width - 40) < 1e-9);
    assert.ok(Math.abs(after[2].width - before[2].width + 40) < 1e-9);
    assert.ok(Math.abs(after[3].width - before[3].width + 40) < 1e-9);
    assert.equal(after[2].height, before[2].height);
    assert.equal(after[3].height, before[3].height);
});

test('a panel outside the dragged split leaves its maximum after a viewport resize', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'vertical', ratio: 0.7,
            first: { kind: 'split', id: 'inner', direction: 'vertical', ratio: 0.5,
                first: panel('a', { minHeight: 100 }), second: panel('b', { minHeight: 100 }) },
            second: panel('c', { minHeight: 100, maxHeight: 200 }),
        },
    };
    const initial = measureLayout(layout, 300, 600, 8).panels.map((item) => item.height);
    const before = measureLayout(layout, 300, 1000, 8).panels.map((item) => item.height);
    assert.ok(initial[2] < 200);
    assert.equal(before[2], 200);
    const resized = resizeSplit(layout, 'inner', before[0] + 30, 300, 1000, 8);
    const after = measureLayout(resized, 300, 1000, 8).panels.map((item) => item.height);
    assert.ok(after[1] < before[1] && after[2] < before[2]);
});

test('overdrag can resize aligned panels beyond the start of the nested split', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'vertical', ratio: 0.5,
            first: panel('a', { minHeight: 120 }),
            second: { kind: 'split', id: 'inner', direction: 'vertical', ratio: 0.5,
                first: panel('b', { minHeight: 120 }), second: panel('c', { minHeight: 120 }) },
        },
    };
    const resized = resizeSplit(layout, 'inner', -1000, 300, 800, 8);
    assert.deepEqual(measureLayout(resized, 300, 800, 8).panels.map((item) => item.height),
        [120, 120, 544]);
});

test('a nested panel leaves its minimum immediately when its group gains space', () => {
    for (const direction of ['horizontal', 'vertical']) {
        const horizontal = direction === 'horizontal';
        const layout = {
            version: 1,
            root: {
                kind: 'split', id: 'outer', direction, ratio: 0.5,
                first: panel('a', { minWidth: 100, minHeight: 100 }),
                second: { kind: 'split', id: 'inner', direction, ratio: 0.9,
                    first: panel('b', { minWidth: 100, minHeight: 100 }),
                    second: panel('c', { minWidth: 100, minHeight: 100 }) },
            },
        };
        const dimensions = horizontal ? [600, 300] : [300, 600];
        const size = (item) => horizontal ? item.width : item.height;
        const before = measureLayout(layout, ...dimensions, 8).panels.map(size);
        assert.deepEqual(before, [296, 188, 100]);
        const next = resizeSplit(layout, 'outer', 266, ...dimensions, 8);
        const after = measureLayout(next, ...dimensions, 8).panels.map(size);
        assert.equal(after[0], 266);
        assert.ok(after[1] > before[1]);
        assert.ok(after[2] > before[2]);
        assert.ok(Math.abs(after.reduce((sum, value) => sum + value, 0) - 584) < 1e-9);
    }
});

test('after a viewport resize, a nested panel leaves its maximum when its group shrinks', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'vertical', ratio: 0.5,
            first: panel('a', { minHeight: 100 }),
            second: { kind: 'split', id: 'inner', direction: 'vertical', ratio: 0.2,
                first: panel('b', { minHeight: 100 }),
                second: panel('c', { minHeight: 100, maxHeight: 200 }) },
        },
    };
    const initial = measureLayout(layout, 300, 600, 8).panels.map((item) => item.height);
    assert.ok(initial[2] < 200);
    const before = measureLayout(layout, 300, 1000, 8).panels.map((item) => item.height);
    assert.deepEqual(before, [496, 288, 200]);
    const next = resizeSplit(layout, 'outer', 526, 300, 1000, 8);
    const after = measureLayout(next, 300, 1000, 8).panels.map((item) => item.height);
    assert.equal(after[0], 526);
    assert.ok(after[1] < before[1]);
    assert.ok(after[2] < before[2]);
});

test('space can be borrowed to the left or above without exceeding panel maximums', () => {
    for (const direction of ['horizontal', 'vertical']) {
        const horizontal = direction === 'horizontal';
        const min = horizontal ? { minWidth: 100 } : { minHeight: 100 };
        const max = horizontal ? { maxWidth: 150 } : { maxHeight: 150 };
        let layout = {
            version: 1,
            root: {
                kind: 'split', id: 'outer', direction, ratio: 0.5,
                first: panel('a', min),
                second: { kind: 'split', id: 'inner', direction, ratio: 0.5,
                    first: panel('b', min), second: panel('c', { ...min, ...max }) },
            },
        };
        const dimensions = horizontal ? [500, 300] : [300, 500];
        const size = (item) => horizontal ? item.width : item.height;
        layout = resizeSplit(layout, 'outer', 500, ...dimensions, 10);
        assert.deepEqual(measureLayout(layout, ...dimensions, 10).panels.map(size), [280, 100, 100]);
        layout = resizeSplit(layout, 'inner', 0, ...dimensions, 10);
        assert.deepEqual(measureLayout(layout, ...dimensions, 10).panels.map(size), [230, 100, 150]);
    }
});

test('resizing does not borrow across an orthogonal split', () => {
    const layout = {
        version: 1,
        root: {
            kind: 'split', id: 'outer', direction: 'horizontal', ratio: 0.5,
            first: { kind: 'split', id: 'column', direction: 'vertical', ratio: 0.5,
                first: { kind: 'split', id: 'inner', direction: 'horizontal', ratio: 0.5,
                    first: panel('a', { minWidth: 200 }), second: panel('b', { minWidth: 200 }) },
                second: panel('c', { minWidth: 200 }) },
            second: panel('d', { minWidth: 200 }),
        },
    };
    const constrained = resizeSplit(layout, 'outer', 0, 1000, 400, 8);
    const resized = resizeSplit(constrained, 'inner', 300, 1000, 400, 8);
    assert.deepEqual(measureLayout(resized, 1000, 400, 8).panels.map((item) => item.width),
        [200, 200, 408, 584]);
});

test('layout validation rejects invalid trees without discarding unknown panel types', () => {
    const layout = insertPanel(empty(), panel('custom', { panelType: 'unavailable-plugin' }), null);
    assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(layout))), layout);
    assert.throws(() => parseLayout({ ...layout, version: 2 }), /version/);
    assert.throws(() => parseLayout({ ...layout, futureField: true }), /unknown field/);
    assert.throws(() => parseLayout({ version: 1, root: panel('x', { minWidth: NaN }) }), /minimum width/);
    assert.throws(() => parseLayout({ version: 1, root: panel('x', { maxWidth: 1 }) }), /constraints/);
    assert.throws(() => parseLayout({ version: 1, root: {
        kind: 'split', id: 's', direction: 'horizontal', ratio: 0.5,
        first: panel('x'), second: panel('x'),
    } }), /Duplicate/);
    assert.throws(() => parseLayout({ version: 1, root: {
        kind: 'split', id: 's', direction: 'horizontal', ratio: 1.1,
        first: panel('x'), second: panel('y'),
    } }), /ratio/);
    assert.throws(() => parseLayout({ version: 1, root: {
        kind: 'split', id: 's', direction: 'horizontal', ratio: 0.5,
        first: panel('x', { minHeight: 100 }), second: panel('y', { maxHeight: 75 }),
    } }), /constraints/);
    const cycle = { kind: 'split', id: 's', direction: 'horizontal', ratio: 0.5, second: panel('x') };
    cycle.first = cycle;
    assert.throws(() => parseLayout({ version: 1, root: cycle }), /cyclic/);
});

test('zero-sized panels and splits are valid, but a zero-space split cannot be resized', () => {
    const zero = { minWidth: 0, minHeight: 0, maxWidth: 0, maxHeight: 0 };
    let layout = insertPanel(empty(), panel('a', zero), null);
    layout = insertPanel(layout, panel('b', zero), placement('a', 'right', 's'));
    assert.equal(measureLayout(layout, 0, 0, 0).width, 0);
    assert.throws(() => resizeSplit(layout, 's', 0, 0, 0, 0), /no space/);
    const flexible = { minWidth: 0, minHeight: 0 };
    let expandable = insertPanel(empty(), panel('a', flexible), null);
    expandable = insertPanel(expandable, panel('b', flexible), placement('a', 'right', 's'));
    expandable = resizeSplit(expandable, 's', 0, 100, 100, 0);
    assert.deepEqual(measureLayout(expandable, 100, 100, 0).panels.map((item) => item.width), [0, 100]);
});

test('a new panel is added at the left edge and the layout survives JSON serialization', () => {
    let layout = insertPanelAtEdge(empty(), panel('a'), 'left', 'unused');
    assert.deepEqual(layoutPanelIds(layout), ['a']);
    layout = insertPanelAtEdge(layout, panel('b'), 'left', 's1');
    layout = insertPanelAtEdge(layout, panel('c'), 'left', 's2');
    assert.deepEqual(layoutPanelIds(layout), ['c', 'b', 'a']);
    assert.equal(layout.root.direction, 'horizontal');
    assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(layout))), layout);
    assert.deepEqual(layoutPanelIds(removePanel(layout, 'b')), ['c', 'a']);
    assert.throws(() => insertPanelAtEdge(layout, panel('c'), 'left', 's3'), /Duplicate/);
});

test('project state numbers revisions after the latest, even after an undo', () => {
    const parse = (json) => JSON.parse(json);
    const state = newProjectState('id', 'path');
    for (const n of [1, 2, 3]) recordRevision(state, { version: 1, root: null, n }, JSON.stringify({ version: 1, root: null, n }));
    assert.equal(state.revision, 3);

    const restored = { domain: 'layout:default', fromRevision: 3, changed: true, revision: 2, payload: '{"n":2}' };
    assert.deepEqual(applyRestored(state, restored, parse), { n: 2 });
    assert.equal(state.revision, 2);
    assert.equal(state.latest, 3);
    assert.equal(recordRevision(state, { version: 1, root: null }, '{}'), 4);
    assert.equal(state.revision, 4);
});

test('a stale or empty history answer leaves the project alone', () => {
    const parse = (json) => JSON.parse(json);
    const state = newProjectState('id', 'path');
    recordRevision(state, { version: 1, root: null }, '{}');
    state.pending = true;
    const answer = { domain: 'layout:default', fromRevision: 1, changed: true, revision: 1, payload: '{"x":1}' };
    assert.equal(applyRestored(state, { ...answer, fromRevision: 9 }, parse), null);
    assert.equal(state.pending, false);
    assert.equal(applyRestored(state, { ...answer, changed: false }, parse), null);
    assert.equal(applyRestored(state, { ...answer, domain: 'plugin:a' }, parse), null);
    assert.equal(state.saved.get(1), '{}');
});

test('only the revisions the Engine asked for are resent, oldest first', () => {
    const state = newProjectState('id', 'path');
    for (let n = 1; n <= 6; n += 1) recordRevision(state, { version: 1, root: null }, `{"n":${n}}`);
    const request = { domain: 'layout:default', afterRevision: 2, throughRevision: 5 };
    assert.deepEqual(revisionsToSend(state, request).map(([revision]) => revision), [3, 4, 5]);
    assert.deepEqual(revisionsToSend(state, { ...request, domain: 'plugin:a' }), []);
});

test('an entering panel starts at 90% of its slot along the split and its sibling stretches', () => {
    const layout = { version: 1, root: { kind: 'split', id: 's', direction: 'horizontal', ratio: 0.5,
        first: panel('A'), second: panel('B') } };
    const geometry = measureLayout(layout, 1000, 400, 10);
    const [a, b] = ['A', 'B'].map((id) => geometry.panels.find((rect) => rect.id === id));
    let starts = entryStartRects(layout, geometry, 'A', 0.9);
    assert.equal(starts.get('A').x, a.x);
    assert.ok(Math.abs(starts.get('A').width - a.width * 0.9) < 1e-9);
    assert.equal(starts.get('A').height, a.height);
    assert.ok(Math.abs(starts.get('B').x - (starts.get('A').x + starts.get('A').width + 10)) < 1e-9);
    assert.ok(Math.abs(starts.get('B').x + starts.get('B').width - (b.x + b.width)) < 1e-9);

    starts = entryStartRects(layout, geometry, 'B', 0.9);
    assert.ok(Math.abs(starts.get('B').x + starts.get('B').width - (b.x + b.width)) < 1e-9);
    assert.ok(Math.abs(starts.get('A').x + starts.get('A').width + 10 - starts.get('B').x) < 1e-9);
    assert.equal(starts.get('A').x, a.x);

    assert.equal(entryStartRects(layout, geometry, 'missing', 0.9).size, 0);
});

test('moving a panel to where it already is gives the same arrangement', () => {
    const layout = { version: 1, root: { kind: 'split', id: 's', direction: 'horizontal', ratio: 0.5,
        first: panel('A'), second: panel('B') } };
    const again = movePanel(layout, 'B', { targetId: 'A', side: 'right', splitId: 'preview-split-9' });
    assert.equal(sameArrangement(again, layout), true);
    const flipped = movePanel(layout, 'B', { targetId: 'A', side: 'left', splitId: 'preview-split-10' });
    assert.equal(sameArrangement(flipped, layout), false);
});

test('movedPanel finds the panel a drag moved and ignores resizes', () => {
    const row = (id, first, second, ratio = 0.5) => ({ kind: 'split', id, direction: 'horizontal', ratio, first, second });
    const before = { version: 1, root: row('s2', row('s1', panel('A'), panel('B')), panel('C')) };
    const after = movePanel(before, 'C', { targetId: 'A', side: 'left', splitId: 's9' });
    assert.equal(movedPanel(before, after), 'C');
    const resized = { version: 1, root: row('s2', row('s1', panel('A'), panel('B'), 0.3), panel('C'), 0.7) };
    assert.equal(movedPanel(before, resized), null);
});

test('regrouping a row of three is the same arrangement', () => {
    const row = (id, first, second) => ({ kind: 'split', id, direction: 'horizontal', ratio: 0.5, first, second });
    const left = { version: 1, root: row('s2', row('s1', panel('A'), panel('B')), panel('C')) };
    const right = { version: 1, root: row('s4', panel('A'), row('s3', panel('B'), panel('C'))) };
    assert.equal(sameArrangement(left, right), true);
    assert.equal(sameArrangement(left, { version: 1, root: row('s5', panel('B'), row('s6', panel('A'), panel('C'))) }), false);
});

test('squeezeToward grows a panel and its row without leaving gaps', () => {
    const col = (id, first, second) => ({ kind: 'split', id, direction: 'vertical', ratio: 0.5, first, second });
    const row = (id, first, second) => ({ kind: 'split', id, direction: 'horizontal', ratio: 0.5, first, second });
    const layout = { version: 1, root: col('s0', row('s2', row('s1', panel('A'), panel('B')), panel('C')), panel('D')) };
    const squeezed = squeezeToward(layout, 'B', 0.5);
    const rects = (l) => new Map(measureLayout(l, 1000, 600, 10).panels.map((r) => [r.id, r]));
    const before = rects(layout);
    const after = rects(squeezed);
    assert.ok(after.get('B').width > before.get('B').width && after.get('B').height > before.get('B').height);
    assert.ok(after.get('A').width < before.get('A').width && after.get('C').width < before.get('C').width);
    // The top row still spans the same height as the middle panel, and the bottom panel sits directly below it.
    assert.equal(after.get('A').height, after.get('B').height);
    assert.equal(after.get('C').height, after.get('B').height);
    assert.equal(after.get('D').y, after.get('B').y + after.get('B').height + 10);
    assert.equal(squeezeToward(layout, 'missing', 0.5).root.ratio, 0.5);
});

const {
    emptyWorkspace, defaultPanel, defaultWorkspace, parseWorkspace, seedCanvas, enterCanvas, leaveCanvas, moveCanvasPanel, resizeCanvasPanel,
    raiseCanvasPanel, addCanvasPanel, removeCanvasPanel, canvasPaintOrder, sameCanvas,
} = require('../Electron/renderer/workspace_model.ts');

function workspaceWithFixed() {
    return { ...emptyWorkspace(), fixed: nestedLayout() };
}

test('a new workspace opens the Style Editor and carries it into canvas mode without changing saved layouts', () => {
    const workspace = defaultWorkspace();
    assert.deepEqual(layoutPanelIds(workspace.fixed), ['Style Editor']);
    assert.equal(workspace.fixed.root.panelType, 'style-editor');
    const canvas = enterCanvas(workspace, 600, 300, 10);
    assert.equal(canvas.canvas.panels.length, 1);
    assert.equal(canvas.canvas.panels[0].panelType, 'style-editor');
    const savedEmpty = parseWorkspace(JSON.parse(JSON.stringify(emptyWorkspace())));
    assert.deepEqual(layoutPanelIds(savedEmpty.fixed), []);
    const savedConsole = parseWorkspace({ ...emptyWorkspace(), fixed: { version: 1, root: defaultPanel('Panel 1') } });
    assert.equal(savedConsole.fixed.root.panelType, 'console');
});

test('the canvas is seeded from the fixed layout once and then keeps its own panels', () => {
    const entered = enterCanvas(workspaceWithFixed(), 600, 300, 10);
    const fixedRects = measureLayout(entered.fixed, 600, 300, 10).panels;
    assert.equal(entered.mode, 'canvas');
    assert.deepEqual(entered.canvas.panels.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })),
        fixedRects.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })));
    assert.deepEqual(entered.canvas.panels.map((item) => item.z), [0, 1, 2]);

    const edited = { ...entered, canvas: removeCanvasPanel(moveCanvasPanel(entered.canvas, 'a', 900, -40), 'c') };
    const left = leaveCanvas(edited);
    assert.equal(left.mode, 'fixed');
    assert.deepEqual(left.fixed, entered.fixed);
    const again = enterCanvas({ ...left, fixed: removePanel(left.fixed, 'b') }, 600, 300, 10);
    assert.deepEqual(again.canvas, edited.canvas);
    assert.equal(again.canvas.panels.some((item) => item.id === 'c'), false);
});

test('canvas panels move freely, resize within their limits, and keep the opposite edge fixed', () => {
    const canvas = seedCanvas(nestedLayout(), 600, 300, 10);
    const before = JSON.stringify(canvas);
    const moved = moveCanvasPanel(canvas, 'a', 5000, -5000);
    assert.equal(JSON.stringify(canvas), before);
    const a = moved.panels.find((item) => item.id === 'a');
    assert.deepEqual([a.x, a.y], [5000, -5000]);

    const b = canvas.panels.find((item) => item.id === 'b');
    const grown = resizeCanvasPanel(canvas, 'b', 'se', 1000, 1000).panels.find((item) => item.id === 'b');
    assert.equal(grown.width, 180);
    assert.deepEqual([grown.x, grown.y, grown.height], [b.x, b.y, b.height + 1000]);
    const shrunk = resizeCanvasPanel(canvas, 'b', 'nw', 1000, 1000).panels.find((item) => item.id === 'b');
    assert.deepEqual([shrunk.width, shrunk.height], [80, 50]);
    assert.deepEqual([shrunk.x + shrunk.width, shrunk.y + shrunk.height], [b.x + b.width, b.y + b.height]);
    assert.throws(() => moveCanvasPanel(canvas, 'missing', 0, 0), /not found/);
    assert.throws(() => moveCanvasPanel(canvas, 'a', NaN, 0), /finite/);
});

test('transient content minimums constrain fixed and canvas resizing without changing saved limits', () => {
    const layout = {
        version: 1,
        root: { kind: 'split', id: 'vertical', direction: 'vertical', ratio: 0.5,
            first: panel('a'), second: panel('b') },
    };
    const original = JSON.stringify(layout);
    const limits = new Map([['a', 180]]);
    const resized = resizeSplit(layout, 'vertical', 10, 500, 400, 8, false, limits);
    const geometry = measureLayout(resized, 500, 400, 8, limits);
    assert.equal(geometry.panels.find((item) => item.id === 'a').height, 180);
    assert.equal(resized.root.first.minHeight, layout.root.first.minHeight);
    assert.equal(JSON.stringify(layout), original);
    assert.equal(measureLayout(resized, 500, 400, 8).panels.find((item) => item.id === 'a').height, 180);
    const canvas = seedCanvas(layout, 500, 400, 8);
    const before = canvas.panels.find((item) => item.id === 'a');
    const smaller = resizeCanvasPanel(canvas, 'a', 'n', 0, 1000, 180).panels.find((item) => item.id === 'a');
    assert.equal(smaller.height, 180);
    assert.equal(smaller.y + smaller.height, before.y + before.height);
    assert.equal(smaller.minHeight, before.minHeight);
    const temporarilyRelaxed = resizeCanvasPanel(canvas, 'a', 's', 0, -20, 0, 300).panels.find((item) => item.id === 'a');
    assert.equal(temporarilyRelaxed.height, 280);
    const constrained = { ...layout, root: { ...layout.root, first: { ...layout.root.first, maxHeight: 100 } } };
    assert.throws(() => measureLayout(constrained, 500, 400, 8, limits), /incompatible content height/);
});

test('raising puts a panel in front without changing the arrangement', () => {
    const canvas = seedCanvas(nestedLayout(), 600, 300, 10);
    const raised = raiseCanvasPanel(canvas, 'a');
    assert.deepEqual(canvasPaintOrder(raised).map((item) => item.id), ['b', 'c', 'a']);
    assert.deepEqual(raised.panels.map((item) => item.z).sort(), [0, 1, 2]);
    assert.equal(sameCanvas(canvas, raised), false);
    assert.equal(sameCanvas(raised, raiseCanvasPanel(raised, 'a')), true);
    const added = addCanvasPanel(raised, panel('d', { maxWidth: 150 }), 10, 20);
    assert.equal(canvasPaintOrder(added).at(-1).id, 'd');
    assert.throws(() => addCanvasPanel(added, panel('d'), 0, 0), /Duplicate/);
});

test('workspace documents round-trip and reject unknown, mismatched, or oversized data', () => {
    const entered = enterCanvas(workspaceWithFixed(), 600, 300, 10);
    assert.deepEqual(parseWorkspace(JSON.parse(JSON.stringify(entered))), entered);
    assert.deepEqual(parseWorkspace(emptyWorkspace()), emptyWorkspace());
    assert.throws(() => parseWorkspace({ version: 1, root: null }), /unknown field|Unsupported/);
    assert.throws(() => parseWorkspace({ ...entered, canvas: null }), /requires a canvas/);
    assert.throws(() => parseWorkspace({ ...entered, mode: 'free' }), /mode/);
    const tooWide = JSON.parse(JSON.stringify(entered));
    tooWide.canvas.panels.find((item) => item.id === 'b').width = 500;
    assert.throws(() => parseWorkspace(tooWide), /size limits/);
    const duplicated = JSON.parse(JSON.stringify(entered));
    duplicated.canvas.panels[1].id = 'a';
    assert.throws(() => parseWorkspace(duplicated), /Duplicate/);
});

test('a workspace may hold only one console panel', () => {
    const consolePanel = (id) => panel(id, { panelType: 'console' });
    const layout = insertPanel(insertPanel(empty(), consolePanel('a'), null), panel('b'), placement('a', 'right', 'split'));
    assert.deepEqual(parseLayout(layout), layout);
    assert.throws(() => insertPanel(layout, consolePanel('c'), placement('b', 'bottom', 'split-2')), /only one "console" panel/);
});
