import React from 'react';
import { consolePanelType } from './panel_types';

// What a panel type shows. The front is the side a panel opens on; the back is the side its flip icon reveals.
export interface PanelKind {
  title: (id: string) => string;
  front?: React.ReactNode;
  back?: React.ReactNode;
}

function ConsoleActivity(): React.JSX.Element {
  return <div className="console-side" data-console-side="activity" />;
}

function ConsoleTerminal(): React.JSX.Element {
  return <div className="console-side" data-console-side="terminal" />;
}

const kinds: Record<string, PanelKind> = {
  [consolePanelType]: { title: () => 'Console', front: <ConsoleActivity />, back: <ConsoleTerminal /> },
};

// Panels of a type nobody has registered yet, such as the placeholders, show only their id.
export function panelKindOf(panelType: string | undefined): PanelKind {
  return (panelType && kinds[panelType]) || { title: (id) => id };
}
