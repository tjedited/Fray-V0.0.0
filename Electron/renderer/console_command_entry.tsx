import React from 'react';
import CodeIcon from '@mui/icons-material/Code';

/** Presentation data for a command whose lifecycle will be supplied by the messaging system. */
export interface ConsoleCommandEntryProps {
  /** Command's human-readable name. */
  name: string;
  /** Description of the command and its context. */
  description: string;
  /** Already formatted arrival or send time. */
  time: string;
  /** Destination process kind from the message routing prefix. */
  destination: number;
  /** Observed message status; receipt must not be inferred from sending. */
  status: 'pending' | 'received';
}

/**
 * Renders a command bubble with a visual and accessible lifecycle indicator.
 * @param props Command text, destination, time, and observed lifecycle status.
 * @returns A command entry; this component does not track or infer delivery.
 */
export function ConsoleCommandEntry({ name, description, time, destination, status }: ConsoleCommandEntryProps): React.JSX.Element {
  return (
    <article className="console-command" data-destination={destination}>
      <CodeIcon className="console-command-icon" />
      <div className="console-command-body">
        <strong>{name}</strong>
        <div>{description}</div>
      </div>
      <div className="console-command-meta">
        <span className="console-command-status" data-status={status} role="img"
          aria-label={status === 'received' ? 'Received' : 'Pending'} />
        <time>{time}</time>
      </div>
    </article>
  );
}
