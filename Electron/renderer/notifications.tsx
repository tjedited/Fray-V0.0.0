/**
 * Provides and renders queued user notifications with severity and dismissal behavior.
 * @module
 */
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NativeIconButton as IconButton } from './native_icon_button';
import { NativeContainer } from './native_container';
import { NativeText } from './native_text';
import { NativeLink } from './native_link';
import { NativeStatusIcon } from './native_status_icon';
import { NativeStatusIconMenu } from './native_status_icon_menu';
import ErrorIcon from '@mui/icons-material/Error';
import WarningIcon from '@mui/icons-material/Warning';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import InfoIcon from '@mui/icons-material/Info';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CloseIcon from '@mui/icons-material/Close';
import { reportNotification, revealConsole } from './notification_bridge';
import { consoleScroll } from './console_scroll';
import { gsap } from 'gsap';

/** Severity and default icon category for a notification. */
export type NotificationType = 'info' | 'success' | 'warning' | 'error';

/** Content and behavior supplied when creating a notification. */
export interface NotificationOptions {
  /** Severity, which also chooses the default icon and accessibility role. */
  type: NotificationType;
  /** Nonempty notification title. */
  title: string;
  /** Optional detail text; clickable when onDescriptionClick is supplied. */
  description?: string;
  /** Runs when the description link is clicked. */
  onDescriptionClick?: () => void;
  /** Optional custom icon; null hides it, and undefined uses the severity default. */
  icon?: React.ReactNode;
  /** Auto-dismiss delay in milliseconds; undefined defaults to 4000, null disables the timer. */
  timeoutMs?: number | null;
  /** True when the Engine already recorded this notification, so the renderer must not report it again. */
  engineReported?: boolean;
}

/** Queued notification with an assigned id and normalized timeout. */
interface Notification extends NotificationOptions {
  /** Provider-assigned notification identifier. */
  id: number;
  /** Normalized auto-dismiss delay in milliseconds, or null for no timeout. */
  timeoutMs: number | null;
}

/** Visible and queued notifications and the currently hovered card. */
interface NotificationState {
  /** Notifications currently shown, in insertion order. */
  visible: Notification[];
  /** Notifications waiting for a visible slot. */
  pending: Notification[];
  /** Hovered notification identifier, or null. */
  hoveredId: number | null;
}

const maximumVisible = 5;
const animationDuration = 0.3;
const defaultIcons: Record<NotificationType, React.JSX.Element> = {
  info: <InfoIcon />,
  success: <CheckBoxIcon />,
  warning: <WarningIcon />,
  error: <ErrorIcon />,
};
const NotificationContext = createContext<((options: NotificationOptions) => void) | null>(null);

/**
 * Checks the user’s reduced-motion preference.
 * @returns Whether reduced motion is requested.
 */
function reduceMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Moves queued notifications into free visible slots unless a notification is hovered.
 * @param state Current visible, pending and hover state.
 * @returns The updated state.
 */
function fillVisible(state: NotificationState): NotificationState {
  if (state.hoveredId !== null) return state;
  const count = Math.max(0, maximumVisible - state.visible.length);
  return {
    ...state,
    visible: [...state.visible, ...state.pending.slice(0, count)],
    pending: state.pending.slice(count),
  };
}

/**
 * Renders a notification with animated controls, clipboard copying and an auto-dismiss timer that restarts after hover.
 * @param notification Notification to display.
 * @param hovered Whether this card is held by hover.
 * @param onHover Reports the hovered notification id or null.
 * @param onDismiss Removes the notification after its exit animation.
 * @returns A notification card.
 */
function NotificationCard({ notification, hovered, onHover, onDismiss }: {
  /** Notification to display. */
  notification: Notification;
  /** Whether hover is holding this notification. */
  hovered: boolean;
  /** Reports the hovered notification id or null. */
  onHover: (id: number | null) => void;
  /** Removes this notification after its exit animation. */
  onDismiss: (id: number) => void;
}): React.JSX.Element {
  const [timerCycle, setTimerCycle] = useState(0);
  const [exiting, setExiting] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const circleRef = useRef<HTMLSpanElement>(null);
  const closeRef = useRef<HTMLSpanElement>(null);
  const controlsAnimation = useRef<gsap.core.Timeline | null>(null);
  const [controlsHovered, setControlsHovered] = useState(false);
  const [controlsFocused, setControlsFocused] = useState(false);
  const expanded = controlsHovered || controlsFocused;
  const icon = notification.icon === undefined ? defaultIcons[notification.type] : notification.icon;

  /**
   * Copies the title and optional description to the clipboard and displays a failure if copying fails.
   * @returns A promise that resolves after the copy attempt.
   */
  const copyNotification = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(
        notification.description ? `${notification.title}\n${notification.description}` : notification.title,
      );
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  };

  useLayoutEffect(() => {
    if (!exiting || !cardRef.current) return;
    if (reduceMotion()) {
      onDismiss(notification.id);
      return;
    }
    const tween = gsap.to(cardRef.current, {
      opacity: 0,
      duration: animationDuration,
      ease: 'power2.inOut',
      overwrite: 'auto',
      onComplete: () => onDismiss(notification.id),
    });
    return () => { tween.kill(); };
  }, [exiting, notification.id, onDismiss]);

  // Hovering holds the notification, so the bar refills while it fades out to show the timeout will start over.
  useLayoutEffect(() => {
    const track = trackRef.current;
    const bar = barRef.current;
    if (!track || !bar) return;
    if (!hovered) {
      gsap.set(track, { opacity: 1 });
      return;
    }
    const transform = getComputedStyle(bar).transform;
    const filled = transform === 'none' ? 1 : new DOMMatrixReadOnly(transform).a;
    bar.style.animation = 'none';
    const duration = reduceMotion() ? 0 : animationDuration;
    gsap.set(bar, { scaleX: filled });
    const tweens = [
      gsap.to(bar, { scaleX: 1, duration, ease: 'power2.out' }),
      gsap.to(track, { opacity: 0, duration, ease: 'power2.out' }),
    ];
    return () => { tweens.forEach((tween) => tween.kill()); };
  }, [hovered]);

  // The static circle becomes the close icon and the copy icon unfurls from it, as on panels.
  useLayoutEffect(() => {
    const timeline = gsap.timeline({
      paused: true,
      defaults: { duration: reduceMotion() ? 0 : 0.25, ease: 'power2.out' },
    });
    gsap.set(copyRef.current, { autoAlpha: 0 });
    gsap.set(closeRef.current, { autoAlpha: 0, scale: 0.4 });
    timeline
      .to(copyRef.current, { x: -28, autoAlpha: 1 }, 0)
      .to(circleRef.current, { autoAlpha: 0, scale: 0.4 }, 0)
      .to(closeRef.current, { autoAlpha: 1, scale: 1 }, 0);
    controlsAnimation.current = timeline;
    return () => {
      controlsAnimation.current = null;
      timeline.kill();
    };
  }, []);

  useEffect(() => {
    if (expanded) controlsAnimation.current?.play();
    else controlsAnimation.current?.reverse();
  }, [expanded]);

  useEffect(() => {
    const timeoutMs = notification.timeoutMs;
    if (hovered || exiting || timeoutMs === null) return;
    const start = performance.now();
    let timer: number;
    /**
     * Expires the card when its timeout elapses, otherwise schedules the next timer tick.
     */
    const tick = () => {
      const remaining = timeoutMs - (performance.now() - start);
      if (remaining <= 0) setExiting(true);
      else timer = window.setTimeout(tick, Math.min(remaining, 2147483647));
    };
    timer = window.setTimeout(tick, Math.min(timeoutMs, 2147483647));
    return () => window.clearTimeout(timer);
  }, [hovered, exiting, notification.timeoutMs, timerCycle]);

  return (
    <NativeContainer
      ref={cardRef}
      className="notification"
      variant="fray-container-notification"
      data-notification-id={notification.id}
      data-notification-type={notification.type}
      onMouseEnter={() => { if (!exiting) onHover(notification.id); }}
      onMouseLeave={(event) => {
        const next = event.relatedTarget instanceof Element
          ? event.relatedTarget.closest<HTMLElement>('[data-notification-id]')
          : null;
        const nextId = next?.dataset.notificationId;
        onHover(nextId === undefined ? null : Number(nextId));
        setTimerCycle((cycle) => cycle + 1);
      }}
    >
      <div className="notification-content" role={notification.type === 'error' || notification.type === 'warning' ? 'alert' : 'status'}>
        {icon != null && <span className="notification-icon" aria-hidden="true">{icon}</span>}
        <div className="notification-text">
          <NativeText as="div" variant="fray-text-notification-title" className="notification-title">{notification.title}</NativeText>
          {notification.description && (
            <NativeText as="div" variant="fray-text-notification-description" className="notification-description">
              {notification.onDescriptionClick ? (
                <NativeLink as="button" variant="fray-link-notification-description" className="notification-link" onClick={notification.onDescriptionClick}>
                  {notification.description}
                </NativeLink>
              ) : notification.description}
            </NativeText>
          )}
          <NativeLink as="button" variant="fray-link-notification-console" className="notification-show-console" onClick={() => {
            revealConsole();
            consoleScroll.toNotification({ type: notification.type, title: notification.title, description: notification.description });
            setExiting(true);
          }}>
            Show in Console
          </NativeLink>
          {copyFailed && <NativeText as="div" variant="fray-text-notification-copy-error" className="notification-copy-error" role="alert">Could not copy notification.</NativeText>}
        </div>
      </div>
      <div
        className="notification-actions"
        onPointerEnter={() => setControlsHovered(true)}
        onPointerLeave={() => setControlsHovered(false)}
        onFocus={() => setControlsFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setControlsFocused(false);
        }}
      >
        <NativeStatusIconMenu variant="fray-status-icon-menu-notification" presentation="beside" activation="external"
          icon={<IconButton
            variant="fray-icon-button-notification"
            className="notification-control"
            aria-label={`Dismiss ${notification.title}`}
            disabled={exiting}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setExiting(true)}
          >
            <NativeStatusIcon ref={circleRef} className="notification-circle" variant="fray-status-icon-notification" aria-hidden="true" />
            <span ref={closeRef} className="notification-close" aria-hidden="true"><CloseIcon /></span>
          </IconButton>}>
        <IconButton
          variant="fray-icon-button-notification"
          ref={copyRef}
          className="notification-control"
          aria-label={`Copy ${notification.title}`}
          aria-hidden={!expanded}
          tabIndex={expanded ? 0 : -1}
          disabled={exiting}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { void copyNotification(); }}
        >
          <ContentCopyIcon />
        </IconButton>
        </NativeStatusIconMenu>
      </div>
      {notification.timeoutMs !== null && (
        <div ref={trackRef} className="notification-progress-track" aria-hidden="true">
          <div
            ref={barRef}
            key={timerCycle}
            className="notification-progress"
            style={{
              animationDuration: `${notification.timeoutMs}ms`,
              animationPlayState: hovered ? 'paused' : 'running',
            }}
          />
        </div>
      )}
    </NativeContainer>
  );
}

/**
 * Owns the notification queue and hover state, animates stack changes, and provides notification creation to descendants.
 * @param children Descendants that can use notifications.
 * @returns The provider and notification stack.
 */
export function NotificationProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const nextId = useRef(0);
  const stackRef = useRef<HTMLElement>(null);
  const previousPositions = useRef<Map<string, number> | null>(null);
  const [state, setState] = useState<NotificationState>({ visible: [], pending: [], hoveredId: null });

  /**
   * Records card positions before a stack update for subsequent layout animation.
   */
  const capturePositions = useCallback((): void => {
    const cards = stackRef.current?.querySelectorAll<HTMLElement>('[data-notification-id]');
    previousPositions.current = new Map(
      Array.from(cards ?? [], (card) => [card.dataset.notificationId!, card.getBoundingClientRect().top]),
    );
  }, []);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    const positions = previousPositions.current;
    previousPositions.current = null;
    if (!stack || !positions || reduceMotion()) return;
    const cards = Array.from(stack.querySelectorAll<HTMLElement>('[data-notification-id]'));
    for (const card of cards) {
      gsap.killTweensOf(card, 'y');
      gsap.set(card, { y: 0 });
    }
    for (const card of cards) {
      const previousTop = positions.get(card.dataset.notificationId!);
      if (previousTop === undefined) {
        gsap.fromTo(card, { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: animationDuration, ease: 'power2.inOut' });
      } else {
        const offset = previousTop - card.getBoundingClientRect().top;
        if (offset) gsap.fromTo(card, { y: offset }, { y: 0, duration: animationDuration, ease: 'power2.inOut' });
      }
    }
  }, [state.visible]);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    return () => { if (stack) gsap.killTweensOf(stack.querySelectorAll('[data-notification-id]')); };
  }, []);

  /**
   * Validates and queues a notification, using a four-second default timeout.
   * @param options Notification content and optional timeout.
   */
  const notify = useCallback((options: NotificationOptions): void => {
    const timeoutMs = options.timeoutMs === undefined ? 4000 : options.timeoutMs;
    if (timeoutMs !== null && (!Number.isFinite(timeoutMs) || timeoutMs <= 0))
      throw new RangeError('Notification timeout must be a positive finite number or null.');
    if (!options.title.trim()) throw new Error('Notification title must not be empty.');
    const notification: Notification = { ...options, timeoutMs, id: ++nextId.current };
    if (!options.engineReported)
      reportNotification({ type: options.type, title: options.title, description: options.description });
    capturePositions();
    setState((current) => fillVisible({ ...current, pending: [...current.pending, notification] }));
  }, [capturePositions]);

  /**
   * Updates the hovered card and fills free slots when hover ends.
   * @param hoveredId Hovered notification id, or null.
   */
  const onHover = useCallback((hoveredId: number | null): void => {
    capturePositions();
    setState((current) => fillVisible({ ...current, hoveredId }));
  }, [capturePositions]);

  /**
   * Removes a visible notification and fills free slots when allowed.
   * @param id Notification id to remove.
   */
  const onDismiss = useCallback((id: number): void => {
    capturePositions();
    setState((current) => fillVisible({
      ...current,
      visible: current.visible.filter((notification) => notification.id !== id),
      hoveredId: current.hoveredId === id ? null : current.hoveredId,
    }));
  }, [capturePositions]);

  return (
    <NotificationContext.Provider value={notify}>
      {children}
      <section ref={stackRef} className="notification-stack" aria-label="Notifications">
        {[...state.visible].reverse().map((notification) => (
          <NotificationCard
            key={notification.id}
            notification={notification}
            hovered={state.hoveredId === notification.id}
            onHover={onHover}
            onDismiss={onDismiss}
          />
        ))}
      </section>
    </NotificationContext.Provider>
  );
}

/**
 * Gets the notification creation function from the provider.
 * @returns A function that validates and queues notifications; throws outside the provider.
 */
export function useNotifications(): (options: NotificationOptions) => void {
  const notify = useContext(NotificationContext);
  if (!notify) throw new Error('useNotifications must be used inside NotificationProvider.');
  return notify;
}
