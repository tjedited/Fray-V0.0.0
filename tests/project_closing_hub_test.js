import assert from 'node:assert/strict';
import test from 'node:test';
import { projectClosingHub } from '../Electron/renderer/project_closing_hub.ts';

test('closing snapshots replace state in revision order and survive a stalled close', () => {
  projectClosingHub.reset();
  const project = { id: 'id-1', name: 'Project', path: '/Project' };
  projectClosingHub.update(1n, [project]);
  project.name = 'changed locally';
  projectClosingHub.update(0n, []);
  assert.deepEqual(projectClosingHub.snapshot().projects,
    [{ id: 'id-1', name: 'Project', path: '/Project' }]);
  projectClosingHub.update(2n, []);
  projectClosingHub.update(1n, [project]);
  assert.deepEqual(projectClosingHub.snapshot().projects, []);
});

test('reconnecting resets the Engine-local revision', () => {
  projectClosingHub.reset();
  projectClosingHub.update(10n, []);
  projectClosingHub.reset();
  projectClosingHub.update(0n, [{ id: 'id-2', name: 'Other', path: '/Other' }]);
  assert.equal(projectClosingHub.snapshot().projects[0].name, 'Other');
});
