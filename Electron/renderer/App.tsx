/**
 * Renders the application shell and connects its controls to workspace state.
 * @module
 */
import React, { useEffect, useState } from 'react';
import { NativeIconButton as IconButton } from './native_icon_button';
import ViewComfyIcon from '@mui/icons-material/ViewComfy';
import ViewCompactIcon from '@mui/icons-material/ViewCompact';
import Workspace from './workspace';
import { layoutHub } from './layout_hub';
import { workspaceHub, type WorkspaceStatus } from './workspace_hub';

/**
 * Extracts a project name from the last path component without its .fry extension.
 * @param path Project path, with either separator style.
 * @returns The project name.
 */
function projectName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop()!.replace(/\.fry$/i, '');
}

/**
 * Renders the title bar and workspace, subscribing to project and workspace status hubs and requesting mode changes.
 * @returns The application shell.
 */
export default function App(): React.JSX.Element {
  const [active, setActive] = useState<{ id: string; name: string } | null>(null);
  const [status, setStatus] = useState<WorkspaceStatus>({ mode: 'fixed', enabled: false, fullscreen: false });

  useEffect(() => {
    const stopActive = layoutHub.subscribe((project) => setActive(project ? { id: project.id, name: project.name } : null));
    const stopRenamed = layoutHub.subscribeRenamed((id, path) => {
      setActive((current) => current && current.id === id ? { id, name: projectName(path) } : current);
    });
    const stopStatus = workspaceHub.subscribeStatus(setStatus);
    return () => { stopActive(); stopRenamed(); stopStatus(); };
  }, []);

  return (
    <>
      <header className={window.platform === 'darwin' ? 'title-bar title-bar-mac' : 'title-bar'}>
        {active && <span className="title-bar-project">{active.name}</span>}
        <div className="title-bar-modes" role="group" aria-label="Workspace mode">
          <IconButton className={status.fullscreen && status.mode !== 'fixed' ? 'title-bar-mode title-bar-mode-hidden' : 'title-bar-mode'}
            variant="fray-icon-button-title-bar" aria-label="Fixed workspace"
            aria-pressed={status.mode === 'fixed'} disabled={!status.enabled}
            onClick={() => workspaceHub.requestMode('fixed')}>
            <ViewComfyIcon />
          </IconButton>
          <IconButton className={status.fullscreen && status.mode !== 'canvas' ? 'title-bar-mode title-bar-mode-hidden' : 'title-bar-mode'}
            variant="fray-icon-button-title-bar" aria-label="Canvas workspace"
            aria-pressed={status.mode === 'canvas'} disabled={!status.enabled}
            onClick={() => workspaceHub.requestMode('canvas')}>
            <ViewCompactIcon />
          </IconButton>
        </div>
      </header>
      <Workspace />
    </>
  );
}
