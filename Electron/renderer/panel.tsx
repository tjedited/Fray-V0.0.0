/**
 * Renders a workspace panel, its header controls, and front and back content.
 * @module
 */
import React, { createContext, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { NativeIconButton as IconButton } from './native_icon_button';
import { NativeText } from './native_text';
import { panelVariantHub } from './component_variant_hub';
import * as log from './log_functions';
import MenuIcon from '@mui/icons-material/Menu';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import CodeIcon from '@mui/icons-material/Code';
import WysiwygIcon from '@mui/icons-material/Wysiwyg';
import { gsap } from 'gsap';

const dotPositions = [
  { x: 9, y: 6 }, { x: 15, y: 6 },
  { x: 9, y: 12 }, { x: 15, y: 12 },
  { x: 9, y: 18 }, { x: 15, y: 18 },
];

/** Slots and visibility state for content contributed to the active panel header. */
export const PanelHeaderContext = createContext<{
  header: HTMLDivElement | null;
  controls: HTMLDivElement | null;
  active: boolean;
  expanded: boolean;
  /** Whether this particular panel is fullscreen. */
  fullscreen: boolean;
  setControlCount: React.Dispatch<React.SetStateAction<number>>;
  setHeaderOpen: React.Dispatch<React.SetStateAction<boolean>>;
} | null>(null);

/** Reports a panel content minimum without changing the saved workspace constraints. */
export const PanelMinimumHeightContext = createContext<((minimum: number | null) => void) | null>(null);

/**
 * Renders a flippable workspace panel with persistent front and back content.
 * Panels need independently editable surfaces without losing their controls or layout behavior.
 * This section acts as a two-sided frame, managing interaction and applying a shared appearance.
 * See {@link panelVariantHub} for its saved variants.
 * @param title Panel title and accessible label.
 * @param variant Registered panel appearance; defaults to Fray Panel Default.
 * @param showTitle Whether to show the title; defaults to true.
 * @param showIcons Whether to show the control icons; the drag handle remains.
 * @param showMenu Whether the panel menu control is shown.
 * @param canFlip Whether to allow flipping to the back side.
 * @param canFullscreen Whether to show the fullscreen control; false when the panel already fills the workspace.
 * @param fullscreen Whether the panel is currently fullscreen.
 * @param onToggleFullscreen Called when the fullscreen control is clicked.
 * @param front Initially visible panel content.
 * @param back Content shown after flipping.
 * @param flipLabels Optional accessible labels for switching to each side.
 * @param flipIcons Optional icons for switching to each side.
 * @param onHandlePointerDown Starts a handle gesture.
 * @param onHandlePointerMove Updates a handle gesture.
 * @param onHandlePointerUp Finishes a handle gesture.
 * @param onHandlePointerCancel Handles cancellation of a handle gesture.
 * @param onHandleLostPointerCapture Handles lost handle pointer capture.
 * @returns The panel and its controls.
 */
export default function Panel({ title, variant = 'fray-panel-default', showTitle = true, showIcons = true, showMenu = true, canFlip = true, canFullscreen = true, fullscreen = false, onToggleFullscreen, front, back, flipLabels, flipIcons, onHandlePointerDown, onHandlePointerMove, onHandlePointerUp,
  onHandlePointerCancel, onHandleLostPointerCapture }: {
  /** Panel title and accessible label. */
  title: string;
  /** Registered built-in or custom panel appearance. */
  variant?: 'fray-panel-default' | (string & {});
  /** Whether to show the title; defaults to true. */
  showTitle?: boolean;
  /** Whether to show menu, fullscreen and flip icons; the drag handle stays. */
  showIcons?: boolean;
  /** Whether to show the panel menu control. */
  showMenu?: boolean;
  /** Whether the panel can flip to its back side. */
  canFlip?: boolean;
  /** Whether to show the fullscreen control; false when the panel already fills the workspace. */
  canFullscreen?: boolean;
  /** Whether the panel is fullscreen. */
  fullscreen?: boolean;
  /** Called when the fullscreen control is clicked. */
  onToggleFullscreen?: () => void;
  /** Initially visible content. */
  front?: React.ReactNode;
  /** Content revealed by flipping. */
  back?: React.ReactNode;
  /** Accessible labels for switching to each side, overriding the plug-in defaults. */
  flipLabels?: { front: string; back: string };
  /** Icons for switching to each side, overriding the plug-in defaults. */
  flipIcons?: { front: React.ReactNode; back: React.ReactNode };
  /** Handles pointer down on the drag handle. */
  onHandlePointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  /** Handles pointer movement on the drag handle. */
  onHandlePointerMove: (event: React.PointerEvent<HTMLButtonElement>) => void;
  /** Handles pointer release on the drag handle. */
  onHandlePointerUp: (event: React.PointerEvent<HTMLButtonElement>) => void;
  /** Handles cancellation of the handle pointer. */
  onHandlePointerCancel: (event: React.PointerEvent<HTMLButtonElement>) => void;
  /** Handles loss of handle pointer capture. */
  onHandleLostPointerCapture: (event: React.PointerEvent<HTMLButtonElement>) => void;
}): React.JSX.Element {
  const variantSnapshot = useSyncExternalStore(panelVariantHub.subscribe, panelVariantHub.current);
  const foundVariant = variantSnapshot.variants.find((candidate) => candidate.id === variant);
  useEffect(() => {
    if (variantSnapshot.ready && !foundVariant) log.electronError(`Unknown panel variant: ${variant}. Using Fray Panel Default.`);
  }, [foundVariant, variantSnapshot.ready, variant]);
  const resolvedVariant = foundVariant?.id ?? 'fray-panel-default';
  const customizedVariant = resolvedVariant.startsWith('custom-');
  const [panelHovered, setPanelHovered] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [side, setSide] = useState<'plugin' | 'editor'>('plugin');
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [controlsSlot, setControlsSlot] = useState<HTMLDivElement | null>(null);
  const [headerControlCount, setHeaderControlCount] = useState(0);
  const [headerOpen, setHeaderOpen] = useState(false);
  const pressedPointer = useRef<number | null>(null);
  const circleRef = useRef<SVGSVGElement>(null);
  const flashRef = useRef<SVGRectElement>(null);
  const dotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const codeRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const fullscreenRef = useRef<HTMLButtonElement>(null);
  const flip = useRef<gsap.core.Timeline | null>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const animation = useRef<gsap.core.Timeline | null>(null);
  const dotsAnimation = useRef<gsap.core.Timeline | null>(null);
  const expanded = hovered || focused || headerOpen;
  const dotsOpen = useRef(false);
  dotsOpen.current = expanded && !fullscreen;
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const maskId = `panel-dots-${id}`;
  const gradientId = `panel-sheen-${id}`;

  useLayoutEffect(() => {
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25;
    const timeline = gsap.timeline({ paused: true, defaults: { duration, ease: 'power2.out' } });
    gsap.set(circleRef.current, { autoAlpha: panelHovered || expanded ? 1 : 0 });
    const extraControls = Array.from(controlsSlot?.querySelectorAll<HTMLButtonElement>('.panel-extra-control') ?? []).reverse();
    const icons = (showMenu
      ? [codeRef.current, ...extraControls, canFullscreen ? fullscreenRef.current : null, menuRef.current]
      : [canFullscreen ? fullscreenRef.current : null, codeRef.current, ...extraControls]).filter(Boolean);
    if (icons.length) gsap.set(icons, { autoAlpha: 0 });
    // The indicator only becomes the drag icon when dragging is possible, which it is not in fullscreen.
    const dots = gsap.timeline({ paused: true, defaults: { duration, ease: 'power2.out' } });
    // The tweens record their start values on first render, so the dots must be at rest when they are built.
    gsap.set(dotRefs.current.filter(Boolean), { attr: { cx: 12, cy: 12, r: 6 } });
    dotPositions.forEach(({ x, y }, index) => {
      dots.to(dotRefs.current[index], { attr: { cx: x, cy: y, r: 2 } }, 0);
    });
    // A rebuilt timeline must start from the current state.
    if (dotsOpen.current) dots.progress(1);
    dotsAnimation.current = dots;
    // The icons sit in order next to the handle, so hiding the flip icon closes its gap.
    icons.forEach((icon, index) => {
      timeline.to(icon, { x: -28 * (index + 1), autoAlpha: 1 }, 0);
    });
    if (headerSlot && showIcons) {
      gsap.set(headerSlot, { right: 40 });
      timeline.to(headerSlot, { right: 12 + 28 * (1 + (canFullscreen ? 1 : 0) + headerControlCount + (canFlip ? 1 : 0) + (showMenu ? 1 : 0)) }, 0);
    }
    animation.current = timeline;
    return () => {
      animation.current = null;
      dotsAnimation.current = null;
      timeline.kill();
      dots.kill();
    };
  }, [canFlip, canFullscreen, controlsSlot, headerControlCount, headerSlot, showIcons, showMenu]);

  // A panel that can no longer flip shows its front side, even if a flip was in progress.
  useEffect(() => {
    if (!canFlip) {
      flip.current?.kill();
      if (sectionRef.current) gsap.set(sectionRef.current, { rotationY: 0, scale: 1 });
      setSide('plugin');
    }
  }, [canFlip]);

  useEffect(() => {
    if (expanded) animation.current?.play();
    else animation.current?.reverse();
  }, [expanded, canFlip, canFullscreen, controlsSlot, headerControlCount, headerSlot, showIcons, showMenu]);

  useEffect(() => {
    if (expanded && !fullscreen) dotsAnimation.current?.play();
    else dotsAnimation.current?.reverse();
  }, [expanded, fullscreen]);

  useEffect(() => {
    const tween = gsap.to(circleRef.current, {
      autoAlpha: panelHovered || expanded ? 1 : 0,
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25,
      ease: 'power2.out',
      overwrite: 'auto',
    });
    return () => { tween.kill(); };
  }, [panelHovered, expanded]);

  useEffect(() => {
    const tween = gsap.to(flashRef.current, {
      opacity: pressed ? 1 : 0,
      fill: pressed ? '#fff' : '#000',
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : pressed ? 0.1 : 0.25,
      ease: 'power2.out',
      overwrite: 'auto',
    });
    return () => { tween.kill(); };
  }, [pressed]);

  /**
   * Swaps panel sides with a cut flip animation, or immediately for reduced motion; refreshes hover after animation. Normally rotates to 60 degrees and scales to 70%, cuts to 300 degrees, then returns to full size; fullscreen uses a gentler turn.
   * @param point Click position in client pixels used to recheck hover.
   */
  const flipPanel = (point: { x: number; y: number }): void => {
    const section = sectionRef.current;
    if (!section) return;
    /**
     * Switches between the front plug-in and back editor sides.
     */
    const toggle = (): void => setSide((current) => current === 'plugin' ? 'editor' : 'plugin');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      toggle();
      return;
    }
    if (flip.current?.isActive()) return;
    gsap.set(section, { rotationY: 0, scale: 1, transformPerspective: 1200 });
    // Fullscreen uses a gentler flip: 0 to 45 degrees, then 315 to 360, shrinking to 65%.
    const turn = fullscreen ? 30 : 60;
    const shrink = fullscreen ? 0.55 : 0.7;
    // The sides swap at the cut, where the panel is not visible mid-turn.
    flip.current = gsap.timeline({ onComplete: () => {
      gsap.set(section, { rotationY: 0, scale: 1 });
      // The panel moved under a still pointer, so no leave event arrived; check where the pointer is now.
      const { x, y } = lastPointer.current ?? point;
      const element = document.elementFromPoint(x, y);
      setPanelHovered(!!element && !!section.contains(element));
      setHovered((!!element && !!controlsRef.current?.contains(element)) || overControls(x, y));
    } })
      .to(section, { rotationY: turn, scale: shrink, duration: 0.4, ease: 'power2.in' })
      .call(toggle)
      .set(section, { rotationY: 360 - turn })
      .to(section, { rotationY: 360, scale: 1, duration: 0.4, ease: 'power2.out' });
  };

  useEffect(() => () => { flip.current?.kill(); }, []);

  // The flip animation lasts under a second, so remember where the pointer went in the meantime.
  useEffect(() => {
    /**
     * Records the latest pointer position.
     * @param event Window pointer-move event.
     */
    const track = (event: PointerEvent): void => { lastPointer.current = { x: event.clientX, y: event.clientY }; };
    window.addEventListener('pointermove', track);
    return () => window.removeEventListener('pointermove', track);
  }, []);
  const controlsRef = useRef<HTMLDivElement>(null);

  /**
   * Connects the panel controls to both hover handling and header portals.
   * @param element Mounted controls container, or null on unmount.
   */
  const setControlsRef = useCallback((element: HTMLDivElement | null): void => {
    controlsRef.current = element;
    setControlsSlot(element);
  }, []);

  /**
   * Tells whether a point is over the control row, including the gaps between icons.
   * @param x Pointer client x coordinate in pixels.
   * @param y Pointer client y coordinate in pixels.
   * @returns True when the point is inside the span of the control buttons.
   */
  const overControls = (x: number, y: number): boolean => {
    const controls = controlsRef.current;
    if (!controls) return false;
    const rects = Array.from(controls.querySelectorAll('button')).map((button) => button.getBoundingClientRect())
      .filter((rect) => rect.width > 0);
    if (rects.length === 0) return false;
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    const { top, bottom } = rects[0];
    return x >= left && x <= right && y >= top && y <= bottom;
  };

  // Pointer capture can swallow the leave events, so hover is also verified on movement.
  useEffect(() => {
    if (!panelHovered && !hovered) return;
    /**
     * Rechecks hover under an uncaptured pointer when no button is pressed.
     * @param event Window pointer-move event.
     */
    const verify = (event: PointerEvent): void => {
      if (event.buttons !== 0) return;
      const element = document.elementFromPoint(event.clientX, event.clientY);
      setPanelHovered(!!element && !!sectionRef.current?.contains(element));
      setHovered((!!element && !!controlsRef.current?.contains(element)) || overControls(event.clientX, event.clientY));
    };
    window.addEventListener('pointermove', verify);
    return () => window.removeEventListener('pointermove', verify);
  }, [panelHovered, hovered]);

  useEffect(() => {
    /**
     * Clears the active pressed pointer on window blur.
     */
    const clearPress = () => {
      pressedPointer.current = null;
      setPressed(false);
    };
    window.addEventListener('blur', clearPress);
    return () => window.removeEventListener('blur', clearPress);
  }, []);

  /**
   * Rechecks handle and panel hover after a captured drag settles using a 350 ms timer.
   * @param event Handle event with the last client position.
   */
  const syncHover = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const { clientX, clientY } = event;
    const section = event.currentTarget.closest('.panel');
    const controls = event.currentTarget.closest('.panel-controls');
    /**
     * Updates panel and control hover from the captured drag’s last pointer position.
     */
    const check = (): void => {
      const element = document.elementFromPoint(clientX, clientY);
      setPanelHovered(!!element && !!section?.contains(element));
      setHovered(!!element && !!controls?.contains(element));
    };
    const element = document.elementFromPoint(clientX, clientY);
    if (!element || !controls?.contains(element)) setHovered(false);
    window.setTimeout(check, 350);
  };

  /**
   * Rechecks hover 450 ms after a moving panel settles.
   * @param x Pointer client x coordinate in pixels.
   * @param y Pointer client y coordinate in pixels.
   */
  const recheckHover = (x: number, y: number): void => {
    window.setTimeout(() => {
      const element = document.elementFromPoint(x, y);
      setPanelHovered(!!element && !!sectionRef.current?.contains(element));
      setHovered(!!element && !!controlsRef.current?.contains(element));
    }, 450);
  };

  /**
   * Clears the pressed state for the matching pointer.
   * @param event Pointer release, cancel or lost-capture event.
   */
  const releasePress = (event: React.PointerEvent): void => {
    if (event.pointerId !== pressedPointer.current) return;
    pressedPointer.current = null;
    setPressed(false);
  };

  return (
    <section
      ref={sectionRef}
      className="panel fray-native-panel"
      data-fray-variant={resolvedVariant}
      data-fray-custom={customizedVariant ? '' : undefined}
      aria-label={title}
      onPointerEnter={() => setPanelHovered(true)}
      onPointerLeave={() => setPanelHovered(false)}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || pressedPointer.current !== null ||
            (event.target instanceof Element && event.target.closest('.panel-controls, .panel-header-slot'))) return;
        pressedPointer.current = event.pointerId;
        if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId);
        setPressed(true);
      }}
      onPointerUp={releasePress}
      onPointerCancel={releasePress}
      onLostPointerCapture={releasePress}
    >
      <div ref={setHeaderSlot} className="panel-header-slot" />
      {showTitle && <NativeText as="div" variant="fray-text-panel-title" className="panel-title">{title}</NativeText>}
      {/* Both sides stay mounted so a hidden app keeps its state. */}
      <PanelHeaderContext.Provider value={{ header: headerSlot, controls: controlsSlot, active: side === 'plugin',
        expanded, fullscreen, setControlCount: setHeaderControlCount, setHeaderOpen }}>
        <div className="panel-side" data-side="plugin" hidden={side !== 'plugin'}>{front}</div>
      </PanelHeaderContext.Provider>
      <PanelHeaderContext.Provider value={{ header: headerSlot, controls: controlsSlot, active: side === 'editor',
        expanded, fullscreen, setControlCount: setHeaderControlCount, setHeaderOpen }}>
        <div className="panel-side" data-side="editor" hidden={side !== 'editor'}>{back}</div>
      </PanelHeaderContext.Provider>
      <div
        ref={setControlsRef}
        className={showIcons ? 'panel-controls' : 'panel-controls panel-controls-bare'}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={(event) => setHovered(overControls(event.clientX, event.clientY))}
        onFocus={(event) => setFocused(event.target.matches(':focus-visible'))}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
      >
        {showMenu && (
          <IconButton
            variant="fray-icon-button-panel"
            ref={menuRef}
            className="panel-control"
            aria-label="Panel menu (preview)"
            aria-disabled="true"
            aria-hidden={!expanded}
            tabIndex={expanded ? 0 : -1}
          >
            <MenuIcon />
          </IconButton>
        )}
        {canFullscreen && (
          <IconButton
            variant="fray-icon-button-panel"
            ref={fullscreenRef}
            className="panel-control"
            aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-hidden={!expanded}
            tabIndex={expanded ? 0 : -1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              onToggleFullscreen?.();
              recheckHover(event.clientX, event.clientY);
            }}
          >
            {fullscreen ? <FullscreenExitIcon /> : <FullscreenIcon />}
          </IconButton>
        )}
        {canFlip && (
          <IconButton
            variant="fray-icon-button-panel"
            ref={codeRef}
            className="panel-control"
            aria-label={side === 'plugin' ? (flipLabels?.back ?? 'Show editor') : (flipLabels?.front ?? 'Show plug-in')}
            aria-hidden={!expanded}
            tabIndex={expanded ? 0 : -1}
            // Keep a mouse click from leaving focus on the button, which would hold the controls open.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => flipPanel({ x: event.clientX, y: event.clientY })}
          >
            {side === 'plugin' ? (flipIcons?.back ?? <CodeIcon />) : (flipIcons?.front ?? <WysiwygIcon />)}
          </IconButton>
        )}
        <IconButton
          variant="fray-icon-button-panel"
          className="panel-control panel-handle"
          aria-label={`Drag ${title}`}
          aria-expanded={expanded}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onMouseDown={(event) => event.preventDefault()}
          onPointerUp={(event) => { onHandlePointerUp(event); syncHover(event); }}
          onPointerCancel={(event) => { onHandlePointerCancel(event); syncHover(event); }}
          onLostPointerCapture={(event) => { onHandleLostPointerCapture(event); syncHover(event); }}
        >
          <svg ref={circleRef} className="panel-handle-icon panel-circle" viewBox="0 0 24 24" aria-hidden="true">
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="currentColor" />
                <stop offset="0.6" stopColor="currentColor" stopOpacity="0.7" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0.45" />
              </linearGradient>
              {/* One masked fill prevents the overlapping dots from accumulating opacity. */}
              <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
                {dotPositions.map((_, index) => (
                  <circle key={index} ref={(element) => { dotRefs.current[index] = element; }}
                    cx="12" cy="12" r="6" fill="white" />
                ))}
              </mask>
            </defs>
            <g mask={`url(#${maskId})`}>
              <rect width="24" height="24" fill={`url(#${gradientId})`} />
              <rect ref={flashRef} className="panel-circle-flash" width="24" height="24" />
            </g>
          </svg>
        </IconButton>
      </div>
    </section>
  );
}
