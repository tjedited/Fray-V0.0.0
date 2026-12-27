/**
 * Shares the panel's status-to-drag morph with other draggable controls.
 * The masked fill keeps overlapping circles from accumulating opacity during the animation.
 * See {@link NativeDragHandleIcon}.
 * @module
 */
import React from 'react';
import { gsap } from 'gsap';

const dotPositions = [
  { x: 9, y: 6 }, { x: 15, y: 6 },
  { x: 9, y: 12 }, { x: 15, y: 12 },
  { x: 9, y: 18 }, { x: 15, y: 18 },
];

/**
 * Morphs one status circle into the same six-dot grip used by workspace panels.
 * A reversible GSAP timeline maintains a continuous transition when the pointer changes direction.
 * The circles move together like a single dot separating into a panel handle.
 * @param props Expanded state, optional panel flash, and SVG presentation.
 * @returns A masked, gradient-filled drag indicator.
 */
export const NativeDragHandleIcon = React.forwardRef<SVGSVGElement, React.SVGProps<SVGSVGElement> & {
  expanded: boolean;
  flashRef?: React.Ref<SVGRectElement>;
}>(function NativeDragHandleIcon({ expanded, flashRef, ...props }, ref) {
  const dots = React.useRef<Array<SVGCircleElement | null>>([]);
  const animation = React.useRef<gsap.core.Timeline | null>(null);
  const initialExpanded = React.useRef(expanded);
  const reducedMotion = React.useRef(false);
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const maskId = `drag-handle-dots-${id}`;
  const gradientId = `drag-handle-sheen-${id}`;

  React.useLayoutEffect(() => {
    reducedMotion.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timeline = gsap.timeline({ paused: true, defaults: { duration: 0.25, ease: 'power2.out' } });
    gsap.set(dots.current.filter(Boolean), { attr: { cx: 12, cy: 12, r: 6 } });
    dotPositions.forEach(({ x, y }, index) => {
      timeline.to(dots.current[index], { attr: { cx: x, cy: y, r: 2 } }, 0);
    });
    if (initialExpanded.current) timeline.progress(1);
    animation.current = timeline;
    return () => {
      animation.current = null;
      timeline.kill();
    };
  }, []);

  React.useLayoutEffect(() => {
    if (reducedMotion.current) animation.current?.pause().progress(expanded ? 1 : 0);
    else if (expanded) animation.current?.play();
    else animation.current?.reverse();
  }, [expanded]);

  return <svg {...props} ref={ref} viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="currentColor" />
        <stop offset="0.6" stopColor="currentColor" stopOpacity="0.7" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0.45" />
      </linearGradient>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        {dotPositions.map((_, index) =>
          <circle key={index} ref={(element) => { dots.current[index] = element; }}
            cx="12" cy="12" r="6" fill="white" />)}
      </mask>
    </defs>
    <g mask={`url(#${maskId})`}>
      <rect width="24" height="24" fill={`url(#${gradientId})`} />
      {flashRef && <rect ref={flashRef} className="panel-circle-flash" width="24" height="24" />}
    </g>
  </svg>;
});
