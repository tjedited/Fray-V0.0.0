import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import IconButton from '@mui/material/IconButton';
import TuneIcon from '@mui/icons-material/Tune';
import CloseIcon from '@mui/icons-material/Close';
import { gsap } from 'gsap';

const dotPositions = [
  { x: 9, y: 6 }, { x: 15, y: 6 },
  { x: 9, y: 12 }, { x: 15, y: 12 },
  { x: 9, y: 18 }, { x: 15, y: 18 },
];

export default function Panel({ title, onHandlePointerDown, onHandlePointerMove, onHandlePointerUp,
  onHandlePointerCancel, onHandleLostPointerCapture }: {
  title: string;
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
  const pressedPointer = useRef<number | null>(null);
  const circleRef = useRef<SVGSVGElement>(null);
  const flashRef = useRef<SVGRectElement>(null);
  const dotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const tuneRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const animation = useRef<gsap.core.Timeline | null>(null);
  const expanded = hovered || focused;
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const maskId = `panel-dots-${id}`;
  const gradientId = `panel-sheen-${id}`;

  useLayoutEffect(() => {
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25;
    const timeline = gsap.timeline({ paused: true, defaults: { duration, ease: 'power2.out' } });
    gsap.set(circleRef.current, { autoAlpha: 0 });
    gsap.set([tuneRef.current, closeRef.current], { autoAlpha: 0 });
    dotPositions.forEach(({ x, y }, index) => {
      timeline.to(dotRefs.current[index], { attr: { cx: x, cy: y, r: 2 } }, 0);
    });
    timeline
      .to(tuneRef.current, { x: -28, autoAlpha: 1 }, 0)
      .to(closeRef.current, { x: -56, autoAlpha: 1 }, 0);
    animation.current = timeline;
    return () => {
      animation.current = null;
      timeline.kill();
    };
  }, []);

  useEffect(() => {
    if (expanded) animation.current?.play();
    else animation.current?.reverse();
  }, [expanded]);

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
      <div className="panel-title">{title}</div>
      <div
        ref={controlsRef}
        className="panel-controls"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
      >
        <IconButton
          ref={closeRef}
          className="panel-control"
          aria-label="Close panel (preview)"
          aria-disabled="true"
          aria-hidden={!expanded}
          tabIndex={expanded ? 0 : -1}
          disableRipple
        >
          <CloseIcon />
        </IconButton>
        <IconButton
          ref={tuneRef}
          className="panel-control"
          aria-label="Panel settings (preview)"
          aria-disabled="true"
          aria-hidden={!expanded}
          tabIndex={expanded ? 0 : -1}
          disableRipple
        >
          <TuneIcon />
        </IconButton>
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
