/**
 * Displays a Console command or notification entry with its metadata and status.
 * @module
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import CodeIcon from '@mui/icons-material/Code';
import ErrorIcon from '@mui/icons-material/Error';
import WarningIcon from '@mui/icons-material/Warning';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import InfoIcon from '@mui/icons-material/Info';
import { processName } from './console_filter';
import { configureConsoleTextMeasurement, consoleColumns, consoleEntryColumns, type ConsoleColumnMode } from './console_columns';
import { NativeText } from './native_text';
import { NativeContainer } from './native_container';
import { NativeStatusIcon } from './native_status_icon';
import { NativeStatusIconMenu } from './native_status_icon_menu';
import { NativeProcessIndicator } from './native_process_indicator';
import { textVariantHub } from './component_variant_hub';

/** Presentation data for a command whose lifecycle will be supplied by the messaging system. */
export interface ConsoleCommandEntryProps {
  /** Entry uid, exposed so the Console can scroll to and animate this entry. */
  uid: string;
  /** Command's human-readable name. */
  name: string;
  /** Description of the command and its context. */
  description: string;
  /** Already formatted arrival or send time. */
  time: string;
  /** ProcessKind of the process that sent the command or emitted the line. */
  sender: number;
  /** Observed message status; receipt must not be inferred from sending. Complete is for entries with nothing left to deliver. */
  status: 'pending' | 'received' | 'complete';
  /** Observed and expected receipts for a multicast command. */
  receiptProgress?: { received: number; total: number };
  /** Set for a notification entry, which shows its severity icon and no delivery status. */
  notification?: 'info' | 'success' | 'warning' | 'error';
  /** Whether the user has selected this entry. */
  selected?: boolean;
  /** Baseline column mode shared by Console entries. */
  columnMode: ConsoleColumnMode;
  /** Width reserved for the shared metadata columns. */
  metadataWidth: number;
  /** Width of the shared process indicator. */
  sourceWidth: number;
  /** Width of the widest timestamp in the Console. */
  timeWidth: number;
}

const NOTIFICATION_ICONS = { info: InfoIcon, success: CheckBoxIcon, warning: WarningIcon, error: ErrorIcon };
const STATUS_LABELS = { pending: 'Pending', received: 'Received', complete: 'Complete' };
const NOTIFICATION_LABELS = { info: 'Info', success: 'Success', warning: 'Warning', error: 'Error' };
/** Minimum gap in CSS pixels before moving metadata snaps away from the message. */
const SNAP_MARGIN = 24;
let titleCanvas: HTMLCanvasElement | undefined;

/**
 * Renders a Console entry: its type, message, sending process, time and status dot.
 * @param props Entry text, sender, time, and observed lifecycle status.
 * @returns A command or notification entry; this component does not track or infer delivery.
 */
export function ConsoleCommandEntry({ uid, name, description, time, sender, status, receiptProgress, notification, selected = false,
  columnMode: sharedMode, metadataWidth: sharedWidth, sourceWidth, timeWidth }: ConsoleCommandEntryProps): React.JSX.Element {
  const [individualColumns, setIndividualColumns] = useState<{ mode: ConsoleColumnMode; reserve: number }>();
  const columns = consoleEntryColumns({ mode: sharedMode, reserve: sharedWidth }, individualColumns);
  const columnMode = columns.mode;
  const metadataWidth = columns.reserve;
  const Icon = notification ? NOTIFICATION_ICONS[notification] : CodeIcon;
  // A notification has nothing left to deliver.
  const shown = notification ? 'complete' : status;
  const statusText = receiptProgress ? `${receiptProgress.received}/${receiptProgress.total} received` : STATUS_LABELS[shown];
  const detailRef = useRef<HTMLDivElement>(null);
  const detailContentRef = useRef<HTMLDivElement>(null);
  const detailTween = useRef<gsap.core.Tween | null>(null);
  const detailResize = useRef<ResizeObserver | null>(null);
  const statusLabel = useRef<HTMLSpanElement>(null);
  const statusDot = useRef<HTMLSpanElement>(null);
  const statusHovered = useRef(false);
  const statusVisible = useRef(false);
  const statusTargetWidth = useRef(0);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const statusPointerListener = useRef<((event: PointerEvent) => void) | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLDivElement>(null);
  const maskRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLTimeElement>(null);
  const metadataTween = useRef<gsap.core.Timeline | null>(null);
  const previousMode = useRef<ConsoleColumnMode | undefined>(undefined);
  const statusFits = useRef(false);
  const nearViewport = useRef(false);
  const settleMetadataRef = useRef<() => void>(() => undefined);
  const measureTitleRef = useRef<() => void>(() => undefined);
  const updateMetadataRef = useRef<() => void>(() => undefined);

  /**
   * Completes the current metadata transition without leaving the entry in a different mode.
   * @sideEffects Kills this entry's metadata tweens and sets their final styles.
   */
  settleMetadataRef.current = () => {
    const timeElement = timeRef.current;
    const meta = metaRef.current;
    const clock = clockRef.current;
    if (!timeElement || !meta || !maskRef.current || !sourceRef.current || !clock) return;
    const inset = Number.parseFloat(getComputedStyle(sourceRef.current).getPropertyValue('--entry-inset')) || 0;
    const showTime = columnMode === 'both';
    metadataTween.current?.kill();
    gsap.set(timeElement, { opacity: showTime ? 0.75 : 0, x: showTime ? 0 : inset + 4 });
    gsap.set(maskRef.current, { '--time-fade': showTime ? '0px' : '14px' });
    gsap.set(meta, { '--edge-fade': '0px' });
    gsap.set(sourceRef.current, { right: showTime ? clock.offsetWidth + inset : 0 });
  };

  useLayoutEffect(() => {
    const source = sourceRef.current;
    const clock = clockRef.current;
    const mask = maskRef.current;
    const timeElement = timeRef.current;
    if (!source || !clock || !mask || !timeElement) return;
    const inset = Number.parseFloat(getComputedStyle(source).getPropertyValue('--entry-inset'));
    const showTime = columnMode === 'both';
    const right = showTime ? clock.offsetWidth + inset : 0;
    const position = { right };
    const clockPosition = { x: showTime ? 0 : inset + 4 };
    const clockFade = { '--time-fade': showTime ? '0px' : '14px' };
    if (previousMode.current === undefined || !nearViewport.current) {
      metadataTween.current?.kill();
      gsap.set(source, position);
      gsap.set(timeElement, { ...clockPosition, opacity: showTime ? 0.75 : 0 });
      gsap.set(mask, clockFade);
    } else if (previousMode.current === columnMode) {
      if (showTime && !metadataTween.current?.isActive()) {
        metadataTween.current = gsap.timeline({
          onComplete: () => { gsap.set(source, { right: clock.offsetWidth + inset }); },
        }).to(source, { right, duration: 0.25, ease: 'power2.out' });
      }
    } else {
      metadataTween.current?.kill();
      // Match cut: the source skips across the middle at the cut while the timestamp is hidden for one half and visible for the other.
      const half = showTime ? 0.5 : 0.2;
      const start = Number(gsap.getProperty(source, 'right'));
      const travel = right - start;
      // The source covers its first 60% before skipping to the last 20% at the cut.
      const timeline = gsap.timeline({
        onComplete: () => { if (showTime) gsap.set(source, { right: clock.offsetWidth + inset }); },
      })
        .to(source, { right: start + travel * 0.6, duration: half, ease: 'power2.in' }, 0)
        .set(source, { right: start + travel * 0.8 }, half)
        .to(source, { right, duration: half, ease: 'power2.out' }, half);
      const meta = metaRef.current;
      if (meta) {
        // The sliding name is masked near the status dot while the cut happens.
        if (showTime) {
          timeline.set(meta, { '--edge-fade': '14px' }, 0).to(meta, { '--edge-fade': '0px', duration: half, ease: 'power2.out' }, half);
        } else {
          timeline.to(meta, { '--edge-fade': '14px', duration: half, ease: 'power2.in' }, 0)
            .to(meta, { '--edge-fade': '0px', duration: half, ease: 'power2.out' }, half);
        }
      }
      if (showTime) {
        timeline.set(timeElement, { opacity: 0 }, 0)
          .set(timeElement, { opacity: 0.75 }, half)
          .to(timeElement, { ...clockPosition, duration: half, ease: 'power2.out' }, half)
          .to(mask, { ...clockFade, duration: half, ease: 'power2.out' }, half);
      } else {
        timeline.to(timeElement, { ...clockPosition, duration: half, ease: 'power2.in' }, 0)
          .to(mask, { ...clockFade, duration: half, ease: 'power2.in' }, 0)
          .set(timeElement, { opacity: 0 }, half);
      }
      metadataTween.current = timeline;
    }
    previousMode.current = columnMode;
  }, [columnMode, timeWidth]);

  useLayoutEffect(() => () => {
    metadataTween.current?.kill();
    detailTween.current?.kill();
    detailResize.current?.disconnect();
    if (statusPointerListener.current) window.removeEventListener('pointermove', statusPointerListener.current);
    if (statusLabel.current) gsap.killTweensOf(statusLabel.current);
  }, []);

  useLayoutEffect(() => {
    if (description) return;
    detailTween.current?.kill();
    detailResize.current?.disconnect();
  }, [description]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const meta = metaRef.current;
    const label = statusLabel.current;
    if (!body || !meta || !label) return;
    const title = body.querySelector<HTMLElement>('.console-command-title');
    let titleWidth = 0;
    /** Measures this entry's unwrapped title, independently of other entries. */
    function measureTitle(): void {
      if (!title) return;
      const canvas = titleCanvas ?? (titleCanvas = document.createElement('canvas'));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Cannot measure Console entry title.');
      configureConsoleTextMeasurement(context, title);
      titleWidth = context.measureText(name).width;
    }

    /** Keeps the status label and shifted metadata clear of the message. */
    function updateMetadata(): void {
      if (!body || !meta || !label || !body.clientWidth) return;
      const inset = Number.parseFloat(getComputedStyle(body).getPropertyValue('--entry-inset'));
      const next = consoleColumns(body.clientWidth, sourceWidth, timeWidth, inset,
        titleWidth + Math.max(0, SNAP_MARGIN - inset));
      setIndividualColumns((current) => current?.mode === next.mode && current.reserve === next.reserve ? current : next);
      const bounds = body.getBoundingClientRect();
      if (!body.offsetWidth || !bounds.width) return;
      const scale = bounds.width / body.offsetWidth;
      const metaBounds = meta.getBoundingClientRect();
      const range = document.createRange();
      let textRight = bounds.left;
      for (const child of body.children) {
        // A hidden description still lays out its text, which must not count as message text.
        if (child === detailRef.current && Number(gsap.getProperty(child, 'height')) < 1) continue;
        range.selectNodeContents(child);
        for (const rect of range.getClientRects()) {
          if (rect.top < metaBounds.bottom && rect.bottom > metaBounds.top) {
            textRight = Math.max(textRight, rect.right);
          }
        }
      }
      const source = sourceRef.current;
      const timeElement = timeRef.current;
      const viewport = body.closest('[role="log"]')?.getBoundingClientRect();
      // Entries scrolled out of view cannot be seen to collide, so they never force the shared layout.
      const onScreen = !viewport || (metaBounds.bottom > viewport.top && metaBounds.top < viewport.bottom);
      const animating = onScreen && metadataTween.current?.isActive();
      if (animating && source && source.getBoundingClientRect().left < textRight + SNAP_MARGIN * scale) {
        settleMetadataRef.current();
      } else if (animating && timeElement && Number(gsap.getProperty(timeElement, 'opacity')) > 0
        && timeElement.getBoundingClientRect().left < textRight + SNAP_MARGIN * scale) {
        settleMetadataRef.current();
      }
      const available = Math.max(0, (bounds.right - textRight) / scale);
      const labelWidth = measureStatusLabel(label);
      const statusOffset = labelWidth + 1;
      statusFits.current = available >= metadataWidth + statusOffset + Math.max(0, SNAP_MARGIN - inset);
      if (!statusFits.current && (statusVisible.current || label.getBoundingClientRect().width > 0)) {
        gsap.killTweensOf(label);
        gsap.set(label, { width: 0, opacity: 0 });
        statusVisible.current = false;
        statusTargetWidth.current = 0;
      } else if (statusFits.current && statusHovered.current) {
        setStatusVisibility(true, labelWidth);
      }
      const offset = label.getBoundingClientRect().width / scale;
      meta.style.setProperty('--status-offset', `${offset}px`);
      meta.style.setProperty('--meta-available-width', `${Math.max(metadataWidth, available - offset)}px`);
    }

    measureTitleRef.current = measureTitle;
    updateMetadataRef.current = updateMetadata;
    if (nearViewport.current) {
      measureTitle();
      updateMetadata();
    }
    return () => {
      measureTitleRef.current = () => undefined;
      updateMetadataRef.current = () => undefined;
    };
  }, [name, description, metadataWidth, statusText, sourceWidth, timeWidth]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const label = statusLabel.current;
    const entry = body?.closest('article');
    if (!body || !label || !entry) return;
    const resize = new ResizeObserver(() => updateMetadataRef.current());
    const visibility = new IntersectionObserver(([observed]) => {
      nearViewport.current = observed.isIntersecting;
      if (observed.isIntersecting) {
        measureTitleRef.current();
        updateMetadataRef.current();
        resize.observe(body);
        resize.observe(label);
      } else {
        resize.disconnect();
      }
    }, { root: body.closest('[role="log"]'), rootMargin: '100px 0px' });
    visibility.observe(entry);
    /** Re-measures visible titles after fonts load. */
    function onFontsLoaded(): void {
      if (!nearViewport.current) return;
      measureTitleRef.current();
      updateMetadataRef.current();
    }
    let styleFrame = 0;
    /**
     * Keeps visible metadata measurements in sync with Text edits.
     * React must first apply the variant attributes, so one animation frame queues a fresh measurement.
     * Like recalibrating a ruler, this keeps status and title widths accurate; see {@link onFontsLoaded}.
     */
    function onTextStylesChanged(): void {
      if (!nearViewport.current || styleFrame) return;
      styleFrame = requestAnimationFrame(() => {
        styleFrame = 0;
        onFontsLoaded();
      });
    }
    const unsubscribe = textVariantHub.subscribe(onTextStylesChanged);
    document.fonts.addEventListener('loadingdone', onFontsLoaded);
    return () => {
      visibility.disconnect();
      resize.disconnect();
      unsubscribe();
      cancelAnimationFrame(styleFrame);
      document.fonts.removeEventListener('loadingdone', onFontsLoaded);
      nearViewport.current = false;
    };
  }, []);

  /**
   * Measures the status text and its trailing gap independently of its animated width.
   * @param label Status label element.
   * @returns Natural width in CSS pixels.
   */
  function measureStatusLabel(label: HTMLElement): number {
    const canvas = titleCanvas ?? (titleCanvas = document.createElement('canvas'));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Cannot measure Console status label.');
    configureConsoleTextMeasurement(context, label);
    const gap = Number.parseFloat(getComputedStyle(label, '::after').width);
    if (!Number.isFinite(gap)) throw new Error('Cannot measure Console status label gap.');
    return Math.ceil(context.measureText(label.textContent ?? '').width + gap);
  }

  /**
   * Animates the status label to its requested visibility and current text width.
   * @param open Whether the label should be visible.
   * @param width Optional measured label width.
   * @sideEffects Starts or replaces the label tween.
   */
  function setStatusVisibility(open: boolean, width?: number): void {
    const label = statusLabel.current;
    if (!label) return;
    const target = open ? width ?? measureStatusLabel(label) : 0;
    if (statusVisible.current === open && statusTargetWidth.current === target) return;
    statusVisible.current = open;
    statusTargetWidth.current = target;
    gsap.to(label, { width: target, opacity: open ? 1 : 0, duration: 0.25, ease: 'power2.out', overwrite: true });
  }

  /** Ends the status hover and removes its pointer listener. @sideEffects Folds the label. */
  function endStatusHover(): void {
    statusHovered.current = false;
    if (statusPointerListener.current) window.removeEventListener('pointermove', statusPointerListener.current);
    statusPointerListener.current = null;
    setStatusVisibility(false);
  }

  /**
   * Opens the status label and remembers the pointer while the entry may move underneath it.
   * @param event Pointer entering the status dot.
   * @sideEffects Tracks pointer movement and opens the label when it fits.
   */
  function beginStatusHover(event: React.PointerEvent<HTMLSpanElement>): void {
    statusHovered.current = true;
    lastPointer.current = { x: event.clientX, y: event.clientY };
    if (!statusPointerListener.current) {
      statusPointerListener.current = (move) => {
        const bounds = statusDot.current?.getBoundingClientRect();
        if (!bounds || move.clientX < bounds.left || move.clientX > bounds.right ||
            move.clientY < bounds.top || move.clientY > bounds.bottom) {
          endStatusHover();
        } else {
          lastPointer.current = { x: move.clientX, y: move.clientY };
        }
      };
      window.addEventListener('pointermove', statusPointerListener.current);
    }
    updateMetadataRef.current();
    if (statusFits.current) setStatusVisibility(true);
  }

  /**
   * Closes the status label when the pointer leaves, not when layout moves the dot away from it.
   * @param event Pointer leaving the status dot.
   */
  function leaveStatusHover(event: React.PointerEvent<HTMLSpanElement>): void {
    const underPointer = document.elementFromPoint(event.clientX, event.clientY);
    const entry = statusDot.current?.closest('article');
    if (!lastPointer.current || event.clientX !== lastPointer.current.x || event.clientY !== lastPointer.current.y ||
        !entry || !underPointer || !entry.contains(underPointer))
      endStatusHover();
  }

  /**
   * Reveals or hides the description with a height and opacity transition.
   * @param open True while the pointer is over the entry.
   */
  function revealDetail(open: boolean): void {
    const detail = detailRef.current;
    const content = detailContentRef.current;
    if (!detail || !content) return;
    detailTween.current?.kill();
    detailResize.current?.disconnect();
    if (!open) {
      detailTween.current = gsap.to(detail, { height: 0, opacity: 0, duration: 0.2, ease: 'power2.out', overwrite: true });
      return;
    }
    let target = 0;
    /** Retargets the opening tween from its current height. @param duration Remaining animation time in seconds. */
    function animateOpen(duration: number): void {
      if (!detail || !content) return;
      target = Number.parseFloat(getComputedStyle(content).height);
      if (!Number.isFinite(target)) throw new Error('Cannot measure Console entry description.');
      detailTween.current?.kill();
      detailTween.current = gsap.to(detail, {
        height: target, opacity: 0.75, duration, ease: 'power2.out', overwrite: true,
        onComplete: () => {
          if (Math.abs(Number.parseFloat(getComputedStyle(content).height) - target) > 0.5) {
            animateOpen(0.1);
          } else {
            detailResize.current?.disconnect();
            gsap.set(detail, { height: 'auto' });
          }
        },
      });
    }
    animateOpen(0.25);
    detailResize.current = new ResizeObserver(() => {
      if (!content.getClientRects().length) return;
      if (Math.abs(Number.parseFloat(getComputedStyle(content).height) - target) <= 0.5) return;
      const tween = detailTween.current;
      animateOpen(tween ? Math.max(0.1, tween.duration() - tween.time()) : 0.1);
    });
    detailResize.current.observe(content);
  }
  return (
    <NativeContainer as="article" variant={notification ? `fray-container-${notification}` : 'fray-container-default'}
      onMouseEnter={() => revealDetail(true)} onMouseLeave={() => revealDetail(false)} className={notification ? 'console-command console-notification' : 'console-command'}
      style={{ '--console-meta-width': `${metadataWidth}px` } as React.CSSProperties}
      data-entry-uid={uid} data-selected={selected} data-severity={notification ?? 'command'}>
      <div className="console-command-type" role="img" aria-label={notification ? NOTIFICATION_LABELS[notification] : 'Command'}
        title={notification ? NOTIFICATION_LABELS[notification] : 'Command'}><Icon className="console-command-icon" /></div>
      <div className="console-command-body" ref={bodyRef}>
        <NativeText as="div" className="console-command-title">{name}</NativeText>
        {description && <div className="console-command-detail" ref={detailRef}><NativeText as="div" ref={detailContentRef}>{description}</NativeText></div>}
      </div>
      <div className="console-command-meta" ref={metaRef} data-display={columnMode}>
        <div className="console-command-clock" ref={clockRef}>
          <NativeProcessIndicator className="console-command-source" ref={sourceRef} selectedProcess={sender}
            label={processName(sender)} title={processName(sender)} barClassName="console-command-source-bar" />
          <div className="console-command-time-mask" ref={maskRef}><NativeText as="time" ref={timeRef}>{time}</NativeText></div>
        </div>
      </div>
      <NativeStatusIconMenu className="console-command-state" presentation="beside" activation="external"
        icon={<NativeStatusIcon className="console-command-status" ref={statusDot} data-status={shown} role="img" aria-label={statusText}
          onPointerEnter={beginStatusHover} onPointerLeave={leaveStatusHover} />}>
        <NativeText className="console-command-status-label" ref={statusLabel} aria-hidden="true">{statusText}</NativeText>
      </NativeStatusIconMenu>
    </NativeContainer>
  );
}
