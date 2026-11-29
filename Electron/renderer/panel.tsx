import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import IconButton from '@mui/material/IconButton';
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

export default function Panel({ title, showTitle = true, showIcons = true, canFlip = true, fullscreen = false, onToggleFullscreen, plugin, editor, onHandlePointerDown, onHandlePointerMove, onHandlePointerUp,
  onHandlePointerCancel, onHandleLostPointerCapture }: {
  title: string;
  // Plug-ins can turn off the title and the menu, fullscreen and flip icons; the drag handle always stays.
  showTitle?: boolean;
  showIcons?: boolean;
  // Whether the panel can flip to its editor side; the flip icon is hidden when it can't.
  canFlip?: boolean;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  // The two sides of the panel: the user's plug-in app, and the IDE on the back.
  plugin?: React.ReactNode;
  editor?: React.ReactNode;
  onHandlePointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onHandlePointerMove: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onHandlePointerUp: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onHandlePointerCancel: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onHandleLostPointerCapture: (event: React.PointerEvent<HTMLButtonElement>) => void;
}): React.JSX.Element {
  const [panelHovered, setPanelHovered] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [side, setSide] = useState<'plugin' | 'editor'>('plugin');
  const pressedPointer = useRef<number | null>(null);
  const circleRef = useRef<SVGSVGElement>(null);
  const flashRef = useRef<SVGRectElement>(null);
  const dotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const codeRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const fullscreenRef = useRef<HTMLButtonElement>(null);
  const flip = useRef<gsap.core.Timeline | null>(null);
  const animation = useRef<gsap.core.Timeline | null>(null);
  const dotsAnimation = useRef<gsap.core.Timeline | null>(null);
  const expanded = hovered || focused;
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const maskId = `panel-dots-${id}`;
  const gradientId = `panel-sheen-${id}`;

  useLayoutEffect(() => {
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25;
    const timeline = gsap.timeline({ paused: true, defaults: { duration, ease: 'power2.out' } });
    gsap.set(circleRef.current, { autoAlpha: 0 });
    gsap.set([codeRef.current, fullscreenRef.current, menuRef.current].filter(Boolean), { autoAlpha: 0 });
    // The indicator only becomes the drag icon when dragging is possible, which it is not in fullscreen.
    const dots = gsap.timeline({ paused: true, defaults: { duration, ease: 'power2.out' } });
    dotPositions.forEach(({ x, y }, index) => {
      dots.to(dotRefs.current[index], { attr: { cx: x, cy: y, r: 2 } }, 0);
    });
    dotsAnimation.current = dots;
    // The icons sit in order next to the handle, so hiding the flip icon closes its gap.
    [codeRef.current, fullscreenRef.current, menuRef.current].filter(Boolean).forEach((icon, index) => {
      timeline.to(icon, { x: -28 * (index + 1), autoAlpha: 1 }, 0);
    });
    animation.current = timeline;
    return () => {
      animation.current = null;
      dotsAnimation.current = null;
      timeline.kill();
      dots.kill();
    };
  }, [canFlip]);

  // A panel that can no longer flip shows its plug-in side.
  useEffect(() => {
    if (!canFlip) setSide('plugin');
  }, [canFlip]);

  useEffect(() => {
    if (expanded) animation.current?.play();
    else animation.current?.reverse();
  }, [expanded]);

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

  const sectionRef = useRef<HTMLElement>(null);

  // The flip is cut in the middle: it eases from 0 to 60 degrees, then snaps to 300 and eases on to 360. It shrinks to 70% by the cut and scales back up.
  const flipPanel = (point: { x: number; y: number }): void => {
    const section = sectionRef.current;
    if (!section) return;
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
      const element = document.elementFromPoint(point.x, point.y);
      setPanelHovered(!!element && !!section.contains(element));
      setHovered(!!element && !!controlsRef.current?.contains(element));
    } })
      .to(section, { rotationY: turn, scale: shrink, duration: 0.4, ease: 'power2.in' })
      .call(toggle)
      .set(section, { rotationY: 360 - turn })
      .to(section, { rotationY: 360, scale: 1, duration: 0.4, ease: 'power2.out' });
  };

  useEffect(() => () => { flip.current?.kill(); }, []);
  const controlsRef = useRef<HTMLDivElement>(null);

  // Pointer capture can swallow the leave events, so hover is also verified on movement.
  useEffect(() => {
    if (!panelHovered && !hovered) return;
    const verify = (event: PointerEvent): void => {
      if (event.buttons !== 0) return;
      const element = document.elementFromPoint(event.clientX, event.clientY);
      setPanelHovered(!!element && !!sectionRef.current?.contains(element));
      setHovered(!!element && !!controlsRef.current?.contains(element));
    };
    window.addEventListener('pointermove', verify);
    return () => window.removeEventListener('pointermove', verify);
  }, [panelHovered, hovered]);

  useEffect(() => {
    const clearPress = () => {
      pressedPointer.current = null;
      setPressed(false);
    };
    window.addEventListener('blur', clearPress);
    return () => window.removeEventListener('blur', clearPress);
  }, []);

  // Captured drags can end without the browser reporting that the pointer left the panel.
  // The panel may still be snapping into place, so the panel hover is re-checked after it settles.
  const syncHover = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const { clientX, clientY } = event;
    const section = event.currentTarget.closest('.panel');
    const controls = event.currentTarget.closest('.panel-controls');
    const check = (): void => {
      const element = document.elementFromPoint(clientX, clientY);
      setPanelHovered(!!element && !!section?.contains(element));
      setHovered(!!element && !!controls?.contains(element));
    };
    const element = document.elementFromPoint(clientX, clientY);
    if (!element || !controls?.contains(element)) setHovered(false);
    window.setTimeout(check, 350);
  };

  // The panel moves under a still pointer, so no leave event arrives; look again once it has settled.
  const recheckHover = (x: number, y: number): void => {
    window.setTimeout(() => {
      const element = document.elementFromPoint(x, y);
      setPanelHovered(!!element && !!sectionRef.current?.contains(element));
      setHovered(!!element && !!controlsRef.current?.contains(element));
    }, 450);
  };

  const releasePress = (event: React.PointerEvent): void => {
    if (event.pointerId !== pressedPointer.current) return;
    pressedPointer.current = null;
    setPressed(false);
  };

  return (
    <section
      ref={sectionRef}
      className="panel"
      aria-label={title}
      onPointerEnter={() => setPanelHovered(true)}
      onPointerLeave={() => setPanelHovered(false)}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || pressedPointer.current !== null ||
            (event.target instanceof Element && event.target.closest('.panel-controls'))) return;
        pressedPointer.current = event.pointerId;
        if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId);
        setPressed(true);
      }}
      onPointerUp={releasePress}
      onPointerCancel={releasePress}
      onLostPointerCapture={releasePress}
    >
      {showTitle && <div className="panel-title">{title}</div>}
      {/* Both sides stay mounted so a hidden app keeps its state. */}
      <div className="panel-side" data-side="plugin" hidden={side !== 'plugin'}>{plugin}</div>
      <div className="panel-side" data-side="editor" hidden={side !== 'editor'}>{editor}</div>
      <div
        ref={controlsRef}
        className={showIcons ? 'panel-controls' : 'panel-controls panel-controls-bare'}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
      >
        <IconButton
          ref={menuRef}
          className="panel-control"
          aria-label="Panel menu (preview)"
          aria-disabled="true"
          aria-hidden={!expanded}
          tabIndex={expanded ? 0 : -1}
          disableRipple
        >
          <MenuIcon />
        </IconButton>
        <IconButton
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
          disableRipple
        >
          {fullscreen ? <FullscreenExitIcon /> : <FullscreenIcon />}
        </IconButton>
        {canFlip && (
          <IconButton
            ref={codeRef}
            className="panel-control"
            aria-label={side === 'plugin' ? 'Show editor' : 'Show plug-in'}
            aria-hidden={!expanded}
            tabIndex={expanded ? 0 : -1}
            // Keep a mouse click from leaving focus on the button, which would hold the controls open.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => flipPanel({ x: event.clientX, y: event.clientY })}
            disableRipple
          >
            {side === 'plugin' ? <CodeIcon /> : <WysiwygIcon />}
          </IconButton>
        )}
        <IconButton
          className="panel-control panel-handle"
          aria-label={`Drag ${title}`}
          aria-expanded={expanded}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onMouseDown={(event) => event.preventDefault()}
          onPointerUp={(event) => { onHandlePointerUp(event); syncHover(event); }}
          onPointerCancel={(event) => { onHandlePointerCancel(event); syncHover(event); }}
          onLostPointerCapture={(event) => { onHandleLostPointerCapture(event); syncHover(event); }}
          disableRipple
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
