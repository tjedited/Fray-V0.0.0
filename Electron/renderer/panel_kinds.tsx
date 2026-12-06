/**
 * Maps panel type identifiers to built-in panel presentations and fallback content.
 * @module
 */
import React from 'react';
import DeveloperBoardIcon from '@mui/icons-material/DeveloperBoard';
import TerminalIcon from '@mui/icons-material/Terminal';
import { applicationPreferencesPanelType, consolePanelType, projectPreferencesPanelType, styleEditorPanelType } from './panel_types';
import ConsoleTerminal from './console_terminal';
import ApplicationPreferencesPanel from './application_preferences_panel';
import ProjectPreferencesPanel from './project_preferences_panel';
import { StyleEditorBack, StyleEditorFront } from './style_editor';

/** Presentation of a panel type; the front opens first and the back is revealed by flipping. */
export interface PanelKind {
  /** Produces the displayed title from the panel identifier. */
  title: (id: string) => string;
  /** Initially visible panel content. */
  front?: React.ReactNode;
  /** Content revealed by flipping the panel. */
  back?: React.ReactNode;
  /** Accessible labels for switching to the front and back sides. */
  flipLabels?: { front: string; back: string };
  /** Icons for switching to the front and back sides. */
  flipIcons?: { front: React.ReactNode; back: React.ReactNode };
  /** Whether to show the panel menu control. */
  showMenu?: boolean;
  /** Whether the panel has a back side. */
  canFlip?: boolean;
}

/**
 * Renders the console activity side placeholder.
 * @returns The activity-side container.
 */
function ConsoleActivity(): React.JSX.Element {
  return <div className="console-side" data-console-side="activity" />;
}

const kinds: Record<string, PanelKind> = {
  [consolePanelType]: {
    title: () => 'Console',
    front: <ConsoleTerminal />,
    back: <ConsoleActivity />,
    flipLabels: { front: 'Show terminal', back: 'Show activity monitor' },
    flipIcons: { front: <TerminalIcon />, back: <DeveloperBoardIcon /> },
    showMenu: false,
  },
  [applicationPreferencesPanelType]: {
    title: () => 'Application Preferences',
    front: <ApplicationPreferencesPanel />,
    showMenu: false,
    canFlip: false,
  },
  [projectPreferencesPanelType]: {
    title: () => 'Project Preferences',
    front: <ProjectPreferencesPanel />,
    showMenu: false,
    canFlip: false,
  },
  [styleEditorPanelType]: {
    title: () => 'Style Editor',
    front: <StyleEditorFront />,
    back: <StyleEditorBack />,
    flipLabels: { front: 'Show variant editor', back: 'Show MUI stylesheet' },
    showMenu: false,
  },
};

/**
 * Looks up a registered panel kind; unregistered types use their panel id as title.
 * @param panelType Registered type identifier, or undefined.
 * @returns The matching kind or a placeholder kind.
 */
export function panelKindOf(panelType: string | undefined): PanelKind {
  return (panelType && kinds[panelType]) || { title: (id) => id };
}
