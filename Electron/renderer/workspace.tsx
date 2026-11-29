import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { gsap } from 'gsap';
import Panel from './panel';
import { panelKindOf } from './panel_kinds';
import { consolePanelType } from './panel_types';
import { entryStartRects, movedPanel, squeezeToward, sameArrangement, insertPanelAtEdge, layoutPanelIds, measureLayout, movePanel, movePanelToDivider, movePanelToEdge,
  layoutPanels, rebaseViewport, removePanel, resizeSplit, type Layout, type LayoutGeometry, type LayoutNode, type LayoutRect,
  type LayoutSide, type LayoutSplit } from './layout_model';
import { useNotifications } from './notifications';
import { layoutHub } from './layout_hub';
import { workspaceHub } from './workspace_hub';
import { addCanvasPanel, canvasPaintOrder, emptyWorkspace, enterCanvas, leaveCanvas, moveCanvasPanel, parseWorkspace,
  raiseCanvasPanel, removeCanvasPanel, resizeCanvasPanel, sameCanvas,
  type CanvasLayout, type ResizeHandle, type WorkspaceDocument, type WorkspaceMode } from './workspace_model';
import { applyRestored, newProjectState, recordRevision, revisionsToSend } from './project_state';
import type { ProjectState } from './project_state';

const gap = 8;
const dividerHitSize = 14;
const dividerSnapDistance = 18;
const dividerReleaseDistance = 36;
const edgeSnapDistance = 24;
const panel = (id: string) => ({
  kind: 'panel' as const, id, panelType: id === 'Panel 1' ? consolePanelType : 'preview', minWidth: 200, minHeight: 120,
  maxWidth: null, maxHeight: null,
});
const initialLayout: Layout = {
  version: 1,
  root: {
    kind: 'split', id: 'preview-split-1', direction: 'horizontal', ratio: 0.5,
    first: panel('Panel 1'),
    second: {
      kind: 'split', id: 'preview-split-2', direction: 'vertical', ratio: 0.5,
      first: panel('Panel 2'), second: panel('Panel 3'),
    },
  },
};

const previewProject = 'preview';
const minZoom = 0.1;
const maxZoom = 3;
const canvasGridSize = 32;
const resizeHandles: ResizeHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
// A step the Engine never answers must not block the next one forever.
const historyTimeoutMs = 2000;
// A panel entering the layout starts at this fraction of its slot and grows to fill it.
const entryStartFraction = 0.9;
// Going fullscreen grows the panel part of the way, cuts to at least this fraction of the viewport, and grows to fill it.
const fullscreenGrowFraction = 0.35;
const fullscreenCutFraction = 0.9;
const fullscreenHalfSeconds = 0.375;
// Probes load the workspace with a sample layout instead of waiting for a project.
const previewMode = new URLSearchParams(window.location.search).get('workspace') === 'preview';

function nextSplitNumber(layout: Layout): number {
  const numbers = splits(layout.root).map((split) => /^preview-split-(\d+)$/.exec(split.id))
    .map((match) => match ? Number(match[1]) : 0);
  return Math.max(2, ...numbers) + 1;
}

interface Drag {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  original: Layout;
  moved: boolean;
  overdragged: boolean;
  invalidTarget: string | null;
  dividerLock: { direction: LayoutSplit['direction']; coordinate: number; start: number; end: number;
    panels: LayoutRect[] } | null;
  beforePanelSnap: { layout: Layout; geometry: LayoutGeometry } | null;
  capture: HTMLButtonElement;
}

interface CanvasGesture {
  pointerId: number;
  startX: number;
  startY: number;
  original: CanvasLayout;
  capture: HTMLElement;
  /** Set for a panel drag, which only starts once the pointer has moved a few pixels. */
  panelId: string;
  handle: ResizeHandle | null;
  moved: boolean;
}

interface Pan {
  pointerId: number;
  startX: number;
  startY: number;
  cameraX: number;
  cameraY: number;
}

interface Resize {
  pointerId: number;
  splitId: string;
  firstId: string;
  direction: LayoutSplit['direction'];
  start: number;
  dividerStart: number;
  original: Layout;
  capture: HTMLDivElement;
}

function splits(node: LayoutNode | null): LayoutSplit[] {
  if (!node || node.kind === 'panel') return [];
  return [node, ...splits(node.first), ...splits(node.second)];
}

function containsOtherPanel(node: LayoutNode, sourceId: string): boolean {
  return node.kind === 'panel' ? node.id !== sourceId
    : containsOtherPanel(node.first, sourceId) || containsOtherPanel(node.second, sourceId);
}

// In fullscreen the cursor stops on the last pixel of the screen instead of leaving the window.
function atWindowEdge(event: { clientX: number; clientY: number }): boolean {
  return event.clientX <= 0 || event.clientY <= 0 ||
    event.clientX >= window.innerWidth - 1 || event.clientY >= window.innerHeight - 1;
}

function releaseCapture(element: Element, pointerId: number): void {
  if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
}

export default function Workspace(): React.JSX.Element {
  const [layout, setLayout] = useState(previewMode ? initialLayout : emptyWorkspace().fixed);
  const layoutRef = useRef(layout);
  const [mode, setMode] = useState<WorkspaceMode>('fixed');
  const modeRef = useRef(mode);
  const [canvas, setCanvas] = useState<CanvasLayout | null>(null);
  const boardRef = useRef(canvas);
  const [hasProject, setHasProject] = useState(previewMode);
  const project = useRef<ProjectState | null>(previewMode ? newProjectState(previewProject, previewProject) : null);
  const projects = useRef(new Map<string, ProjectState>(project.current ? [[previewProject, project.current]] : []));
  const toggleRef = useRef<(panel: number) => void>(() => undefined);
  const slideSeconds = 2;
  const fitSeconds = 0.8;
  // A canvas seen for the first time spreads its panels apart and dollies out to this zoom.
  const freshSpread = 1.18;
  const freshZoom = 0.8;
  const camera = useRef({ x: 0, y: 0, zoom: 1 });
  const cameraTween = useRef<gsap.core.Tween | null>(null);
  const spaceDown = useRef(false);
  const pan = useRef<Pan | null>(null);
  const canvasGesture = useRef<CanvasGesture | null>(null);
  const [offscreen, setOffscreen] = useState(false);
  const modeSwitchRef = useRef<(mode: WorkspaceMode) => void>(() => undefined);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const previousViewport = useRef<{ width: number; height: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const panelRefs = useRef(new Map<string, HTMLDivElement>());
  const dividerRefs = useRef(new Map<string, HTMLDivElement>());
  const mounted = useRef(new Set<string>());
  const animateNext = useRef(false);
  const entering = useRef<string | null>(null);
  const fading = useRef<string | null>(null);
  const fullscreenRef = useRef<string | null>(null);
  const settling = useRef(false);
  // True from the start of a mode change until its arrival has finished, which disables the return button.
  const [transitioning, setTransitioning] = useState(false);
  // The canvas camera from before a panel went fullscreen, which it returns to afterwards.
  const cameraBeforeFullscreen = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const [fullscreenId, setFullscreenId] = useState<string | null>(null);
  const fullscreenAnimation = useRef<gsap.core.Timeline | null>(null);
  const nextId = useRef(3);
  const drag = useRef<Drag | null>(null);
  const resize = useRef<Resize | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const notify = useNotifications();
  const geometry = useMemo(() => measureLayout(layout, viewport.width, viewport.height, gap), [layout, viewport]);
  const splitNodes = useMemo(() => splits(layout.root), [layout]);
  const rects = useMemo(() => new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect])),
    [geometry]);
  // Each mode supplies its own panel rects; the panels themselves stay mounted across a mode change.
  const panelRects = useMemo((): LayoutRect[] => mode === 'canvas' && canvas
    ? canvasPaintOrder(canvas).map(({ id, x, y, width, height }) => ({ id, x, y, width, height }))
    : geometry.panels, [mode, canvas, geometry]);
  const panelTypes = useMemo(() => new Map([...(layout.root ? layoutPanels(layout.root) : []), ...(canvas?.panels ?? [])]
    .map((item) => [item.id, item.panelType])), [layout, canvas]);
  const slots = useMemo(() => new Map(panelRects.map((rect) => [rect.id, rect])), [panelRects]);
  const canvasStacking = useMemo(() => new Map((mode === 'canvas' && canvas ? canvas.panels : []).map((item) => [item.id, item.z])),
    [mode, canvas]);
  const dividerNodes = useMemo(() => mode === 'canvas' ? [] : splitNodes, [mode, splitNodes]);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const update = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      const previous = previousViewport.current;
      if (previous && (previous.width !== next.width || previous.height !== next.height)) {
        try {
          const rebased = rebaseViewport(layoutRef.current, previous, next, gap);
          layoutRef.current = rebased;
          setLayout(rebased);
        } catch (error) {
          notify({ type: 'error', title: 'Unable to update layout',
            description: error instanceof Error ? error.message : String(error) });
          return;
        }
      }
      previousViewport.current = next;
      setViewport(next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const animate = animateNext.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const live = new Set<string>();
    // A panel that just entered starts at a fraction of its slot and grows into it; its sibling responds.
    const enteringId = entering.current;
    entering.current = null;
    const fadingId = fading.current;
    fading.current = null;
    const starts = animate && enteringId ? entryStartRects(layout, geometry, enteringId, entryStartFraction)
      : new Map<string, LayoutRect>();
    const position = (key: string, element: HTMLElement | undefined, rect: LayoutRect, start?: LayoutRect) => {
      if (!element) return;
      live.add(key);
      if (start) {
        gsap.killTweensOf(element);
        // A panel moved by undo or redo fades in so the panels sliding past its new slot don't visibly overlap it.
        const fade = key === `panel:${fadingId}`;
        gsap.set(element, { x: start.x, y: start.y, width: start.width, height: start.height, opacity: fade ? 0 : 1 });
        gsap.to(element, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, opacity: 1,
          duration: 0.25, ease: 'power2.out', overwrite: true });
        return;
      }
      // Retargeting mid-flight with an ease-in would restart from zero velocity and look like a hesitation.
      const retarget = gsap.isTweening(element);
      gsap.killTweensOf(element);
      const properties = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      if (animate && mounted.current.has(key))
        gsap.to(element, { ...properties, duration: 0.25, ease: retarget ? 'power2.out' : 'power2.inOut',
          overwrite: true });
      else gsap.set(element, properties);
    };
    const canvasRect = viewRect();
    for (const rect of panelRects)
      position(`panel:${rect.id}`, panelRefs.current.get(rect.id),
        fullscreenRef.current === rect.id ? { ...rect, ...canvasRect } : rect, starts.get(rect.id));
    for (const split of dividerNodes) {
      const outer = rects.get(split.id);
      const first = rects.get(split.first.id);
      if (!outer || !first) throw new Error(`Missing geometry for split "${split.id}".`);
      const horizontal = split.direction === 'horizontal';
      const dividerFor = (outerRect: LayoutRect, firstRect: LayoutRect): LayoutRect => ({
        id: split.id,
        x: horizontal ? firstRect.x + firstRect.width + (gap - dividerHitSize) / 2 : outerRect.x,
        y: horizontal ? outerRect.y : firstRect.y + firstRect.height + (gap - dividerHitSize) / 2,
        width: horizontal ? dividerHitSize : outerRect.width,
        height: horizontal ? outerRect.height : dividerHitSize,
      });
      const startOuter = starts.get(split.id);
      const startFirst = starts.get(split.first.id);
      const dividerStart = startOuter || startFirst ? dividerFor(startOuter ?? outer, startFirst ?? first) : undefined;
      position(`split:${split.id}`, dividerRefs.current.get(split.id), dividerFor(outer, first), dividerStart);
    }
    if (!fullscreenRef.current)
      for (const rect of panelRects) {
        const element = panelRefs.current.get(rect.id);
        const z = canvasStacking.get(rect.id);
        if (element) gsap.set(element, z === undefined ? { clearProps: 'zIndex' } : { zIndex: z + 1 });
      }
    mounted.current = live;
    animateNext.current = false;
  }, [geometry, rects, dividerNodes, panelRects, canvasStacking]);

  const frontZ = 1000000;
  // A panel's resting stacking: canvas panels keep their z, fixed panels have none.
  const stackingOf = (id: string): gsap.TweenVars => {
    const z = canvasStacking.get(id);
    return z === undefined ? { clearProps: 'zIndex' } : { zIndex: z + 1 };
  };

  // What fullscreen fills: the viewport, which on the canvas is the part of the world the camera sees.
  const viewRect = (view: { x: number; y: number; zoom: number } = camera.current): { x: number; y: number; width: number; height: number } => {
    if (modeRef.current !== 'canvas') return { x: 0, y: 0, width: geometry.width, height: geometry.height };
    const { x, y, zoom } = view;
    return { x, y, width: viewport.width / zoom, height: viewport.height / zoom };
  };

  // Puts every panel and divider back as the layout places them, without animating.
  const leaveFullscreen = (): void => {
    fullscreenAnimation.current?.kill();
    fullscreenAnimation.current = null;
    fullscreenRef.current = null;
    setFullscreenId(null);
    if (cameraBeforeFullscreen.current) {
      camera.current = cameraBeforeFullscreen.current;
      cameraBeforeFullscreen.current = null;
      applyCameraRef.current();
    }
    for (const [id, element] of panelRefs.current) {
      const rect = slots.get(id);
      gsap.set(element, rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: 1,
        ...stackingOf(id) } : { autoAlpha: 1, ...stackingOf(id) });
    }
    gsap.set([...dividerRefs.current.values()], { autoAlpha: 1 });
  };

  // Fullscreen is not part of the saved layout. The panel grows toward the viewport while the others shrink away,
  // then cuts to a slightly smaller centered rect with the others gone and finishes growing. Leaving plays it back.
  const toggleFullscreen = (panelId: string): void => {
    const element = panelRefs.current.get(panelId);
    const slot = slots.get(panelId);
    if (!element || !slot || drag.current || resize.current || settling.current) return;
    const opening = fullscreenRef.current !== panelId;
    const canvasMode = modeRef.current === 'canvas';
    // On the canvas a fullscreen panel is shown at 100% zoom, centered on where it was, whatever the camera was doing.
    const fullscreenCamera = canvasMode ? { x: slot.x + slot.width / 2 - viewport.width / 2,
      y: slot.y + slot.height / 2 - viewport.height / 2, zoom: 1 } : null;
    if (opening) cameraTween.current?.kill();
    if (canvasMode && fullscreenCamera) {
      if (opening) cameraBeforeFullscreen.current = { ...camera.current };
      const back = cameraBeforeFullscreen.current;
      if (opening) tweenCamera(fullscreenCamera, fullscreenHalfSeconds * 2, 'power2.inOut');
      else if (back) {
        tweenCamera(back, fullscreenHalfSeconds * 2, 'power2.inOut');
        cameraBeforeFullscreen.current = null;
      }
    }
    const full = viewRect(fullscreenCamera ?? undefined);
    // The panel and its neighbours move as if the splits above it were dragged toward it, which is what a resize
    // does, so the neighbours stretch to fill whatever the others give up.
    let squeezedRects = new Map<string, LayoutRect>();
    try {
      if (!canvasMode) squeezedRects = new Map(measureLayout(squeezeToward(layoutRef.current, panelId, fullscreenGrowFraction),
        viewport.width, viewport.height, gap).panels.map((rect) => [rect.id, rect]));
    } catch {
      // Without a squeezed layout the panels simply keep their slots until the cut.
    }
    const box = (rect: LayoutRect): { x: number; y: number; width: number; height: number } =>
      ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    // On the canvas nothing stretches to fill gaps: the panel grows and the others are pushed away from it.
    const push = 80;
    const pushed = (rect: LayoutRect) => {
      const dx = rect.x + rect.width / 2 - (slot.x + slot.width / 2);
      const dy = rect.y + rect.height / 2 - (slot.y + slot.height / 2);
      const distance = Math.hypot(dx, dy) || 1;
      return { x: rect.x + dx / distance * push, y: rect.y + dy / distance * push, width: rect.width, height: rect.height };
    };
    const squeezed = (id: string, rect: LayoutRect) => canvasMode ? pushed(rect) : box(squeezedRects.get(id) ?? rect);
    const toward = (from: number, to: number): number => from + (to - from) * fullscreenGrowFraction;
    const grown = canvasMode
      ? { x: toward(slot.x, full.x), y: toward(slot.y, full.y), width: toward(slot.width, full.width), height: toward(slot.height, full.height) }
      : squeezed(panelId, slot);
    // The cut jumps further along the same path the panel is already growing on, so each edge keeps moving toward
    // the viewport edge it was heading for instead of re-centering. An axis the panel already fills does not move.
    const along = (from: number, to: number, size: number, fullSize: number): { at: number; size: number } => {
      const length = Math.max(fullSize * fullscreenCutFraction, size);
      const t = fullSize > size ? (length - size) / (fullSize - size) : 0;
      return { at: from + (to - from) * t, size: length };
    };
    const cutX = along(slot.x, full.x, slot.width, full.width);
    const cutY = along(slot.y, full.y, slot.height, full.height);
    const cut = { x: cutX.at, y: cutY.at, width: cutX.size, height: cutY.size };
    const others = [...panelRefs.current].filter(([id]) => id !== panelId)
      .flatMap(([id, other]) => { const rect = slots.get(id); return rect ? [{ id, element: other, rect }] : []; });
    const dividers = [...dividerRefs.current.values()];
    fullscreenAnimation.current?.kill();
    fullscreenRef.current = opening ? panelId : null;
    setFullscreenId(opening ? panelId : null);
    const half = fullscreenHalfSeconds;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.set(element, opening ? { ...full, zIndex: frontZ } : { x: slot.x, y: slot.y, width: slot.width,
        height: slot.height, ...stackingOf(panelId) });
      for (const { element: other, rect } of others)
        gsap.set(other, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: opening ? 0 : 1 });
      gsap.set(dividers, { autoAlpha: opening ? 0 : 1 });
      return;
    }
    const timeline = gsap.timeline({ onComplete: () => { fullscreenAnimation.current = null; } });
    timeline.set(element, { zIndex: frontZ });
    if (opening) {
      timeline.to(element, { ...grown, duration: half, ease: 'power2.in' }, 0);
      for (const { id, element: other, rect } of others)
        timeline.to(other, { ...squeezed(id, rect), autoAlpha: 0, duration: half, ease: 'power2.in' }, 0);
      timeline
        .to(dividers, { autoAlpha: 0, duration: half, ease: 'power2.in' }, 0)
        .set(element, cut)
        .to(element, { ...full, duration: half, ease: 'power2.out' });
    } else {
      timeline
        .to(element, { ...cut, duration: half, ease: 'power2.in' }, 0)
        .set(element, grown);
      for (const { id, element: other, rect } of others)
        timeline.set(other, { ...squeezed(id, rect), autoAlpha: 0 }, half);
      timeline
        .set(dividers, { autoAlpha: 0 }, half)
        .to(element, { x: slot.x, y: slot.y, width: slot.width, height: slot.height, duration: half,
          ease: 'power2.out' }, half);
      for (const { element: other, rect } of others)
        timeline.to(other, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: 1,
          duration: half, ease: 'power2.out' }, half);
      timeline
        .to(dividers, { autoAlpha: 1, duration: half, ease: 'power2.out' }, half)
        .set(element, stackingOf(panelId));
    }
    fullscreenAnimation.current = timeline;
  };

  const commit = (next: Layout, animate = false, enteringPanel: string | null = null, fade = false): void => {
    if (fullscreenRef.current) leaveFullscreen();
    measureLayout(next, viewport.width, viewport.height, gap);
    animateNext.current = animate;
    entering.current = animate ? enteringPanel : null;
    fading.current = animate && fade ? enteringPanel : null;
    layoutRef.current = next;
    setLayout(next);
  };

  const commitRef = useRef(commit);
  commitRef.current = commit;

  const reportError = (error: unknown): void => {
    notify({ type: 'error', title: 'Unable to update layout',
      description: error instanceof Error ? error.message : String(error) });
  };

  // The camera is view state: it positions the world, is never saved, and is not part of undo.
  const applyCamera = (): void => {
    const world = canvasRef.current;
    const view = viewportRef.current;
    if (!world || !view) return;
    const { x, y, zoom } = camera.current;
    const canvasMode = modeRef.current === 'canvas';
    gsap.set(world, canvasMode ? { x: -x * zoom, y: -y * zoom, scale: zoom, transformOrigin: '0 0' }
      : { x: 0, y: 0, scale: 1 });
    view.style.setProperty('--grid-size', `${canvasGridSize * zoom}px`);
    view.style.setProperty('--grid-x', `${-x * zoom}px`);
    view.style.setProperty('--grid-y', `${-y * zoom}px`);
    const board = boardRef.current;
    const width = view.clientWidth / zoom;
    const height = view.clientHeight / zoom;
    setOffscreen(canvasMode && !!board && board.panels.length > 0 && !board.panels.some((item) =>
      item.x < x + width && item.x + item.width > x && item.y < y + height && item.y + item.height > y));
  };
  const applyCameraRef = useRef(applyCamera);
  applyCameraRef.current = applyCamera;

  useLayoutEffect(() => {
    const view = viewportRef.current;
    if (view && mode !== 'canvas') {
      view.scrollLeft = 0;
      view.scrollTop = 0;
    }
    applyCamera();
  }, [mode, canvas, viewport]);

  // Moves the camera by tweening the point at the center of the view and the zoom, not the corner. Tweening the corner
  // directly makes a zoom drift sideways, because the corner depends on the inverse of the zoom.
  const tweenCamera = (goal: { x: number; y: number; zoom: number }, seconds: number, ease: string,
    onComplete?: () => void): void => {
    cameraTween.current?.kill();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const centerOf = (view: { x: number; y: number; zoom: number }) =>
      ({ x: view.x + viewport.width / (2 * view.zoom), y: view.y + viewport.height / (2 * view.zoom) });
    const start = camera.current;
    const from = { ...centerOf(start), zoom: start.zoom };
    const to = { ...centerOf(goal), zoom: goal.zoom };
    cameraTween.current = gsap.to(from, { ...to, duration: reduced ? 0 : seconds, ease, onComplete,
      onUpdate: () => {
        camera.current = { x: from.x - viewport.width / (2 * from.zoom), y: from.y - viewport.height / (2 * from.zoom),
          zoom: from.zoom };
        applyCameraRef.current();
      } });
  };

  const showReturn = mode === 'canvas' && offscreen && !transitioning;
  const returnToOrigin = (): void => tweenCamera({ x: 0, y: 0, zoom: 1 }, 0.6, 'power2.inOut');

  useEffect(() => {
    const view = viewportRef.current;
    if (!view) return;
    // Pinching, or turning a mouse wheel, zooms about the cursor; two-finger scrolling pans.
    const onWheel = (event: WheelEvent): void => {
      if (modeRef.current !== 'canvas') return;
      event.preventDefault();
      if (fullscreenRef.current) return;
      cameraTween.current?.kill();
      const current = camera.current;
      const mouseWheel = event.deltaMode !== 0 ||
        (event.deltaX === 0 && Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50);
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || mouseWheel) {
        const zoom = Math.min(maxZoom, Math.max(minZoom,
          current.zoom * Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0015))));
        const rect = view.getBoundingClientRect();
        const pointerX = event.clientX - rect.left;
        const pointerY = event.clientY - rect.top;
        current.x += pointerX / current.zoom - pointerX / zoom;
        current.y += pointerY / current.zoom - pointerY / zoom;
        current.zoom = zoom;
      } else {
        current.x += event.deltaX * unit / current.zoom;
        current.y += event.deltaY * unit / current.zoom;
      }
      applyCameraRef.current();
    };
    const editable = (target: EventTarget | null): boolean => target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || editable(event.target)) return;
      spaceDown.current = true;
      if (modeRef.current === 'canvas') view.classList.add('workspace-viewport-pan');
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code !== 'Space') return;
      spaceDown.current = false;
      view.classList.remove('workspace-viewport-pan');
    };
    // Holding Space, or the middle button, turns any drag over the board into a pan.
    const onPointerDown = (event: PointerEvent): void => {
      if (modeRef.current !== 'canvas' || fullscreenRef.current || !(spaceDown.current || event.button === 1) || pan.current) return;
      event.preventDefault();
      event.stopPropagation();
      view.setPointerCapture(event.pointerId);
      pan.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
        cameraX: camera.current.x, cameraY: camera.current.y };
    };
    const onPointerMove = (event: PointerEvent): void => {
      const active = pan.current;
      if (!active || active.pointerId !== event.pointerId) return;
      cameraTween.current?.kill();
      camera.current.x = active.cameraX - (event.clientX - active.startX) / camera.current.zoom;
      camera.current.y = active.cameraY - (event.clientY - active.startY) / camera.current.zoom;
      applyCameraRef.current();
    };
    const onPointerEnd = (event: PointerEvent): void => {
      if (pan.current?.pointerId !== event.pointerId) return;
      pan.current = null;
      if (view.hasPointerCapture(event.pointerId)) view.releasePointerCapture(event.pointerId);
    };
    view.addEventListener('wheel', onWheel, { passive: false });
    view.addEventListener('pointerdown', onPointerDown, true);
    view.addEventListener('pointermove', onPointerMove);
    view.addEventListener('pointerup', onPointerEnd);
    view.addEventListener('pointercancel', onPointerEnd);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      view.removeEventListener('wheel', onWheel);
      view.removeEventListener('pointerdown', onPointerDown, true);
      view.removeEventListener('pointermove', onPointerMove);
      view.removeEventListener('pointerup', onPointerEnd);
      view.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const documentOf = (): WorkspaceDocument =>
    ({ version: 2, mode: modeRef.current, fixed: layoutRef.current, canvas: boardRef.current });

  // Shows a whole document, including its mode, without recording anything.
  const showDocument = (document: WorkspaceDocument, animate: boolean): void => {
    modeRef.current = document.mode;
    boardRef.current = document.canvas;
    setMode(document.mode);
    setCanvas(document.canvas);
    commit(document.fixed, animate);
  };

  // The camera pans right: the old arrangement slides out to the left, then the view cuts to the other mode's
  // arrangement, which slides in from the right. The board's background fades out and in with it. A canvas seen
  // for the first time also dollies out as its panels spread apart.
  const slideToMode = (next: WorkspaceDocument, fresh: boolean): void => {
    const world = canvasRef.current;
    const view = viewportRef.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const half = slideSeconds / 2;
    const arrive = (): void => {
      settling.current = false;
      gsap.delayedCall(reduced ? 0 : half, () => setTransitioning(false));
      cameraTween.current?.kill();
      const goal = fresh ? { x: viewport.width / 2 - viewport.width / (2 * freshZoom),
        y: viewport.height / 2 - viewport.height / (2 * freshZoom), zoom: freshZoom } : { ...camera.current };
      // The canvas slides in as camera movement, so it can dolly at the same time.
      // It starts far enough left that even the leftmost panel is beyond the right edge.
      const startZoom = fresh ? 1 : goal.zoom;
      const leftmost = Math.min(...(next.canvas?.panels ?? []).map((panel) => panel.x));
      if (next.mode === 'canvas') camera.current = { x: Math.min(goal.x - viewport.width / startZoom, leftmost - viewport.width / startZoom - 16),
        y: goal.y, zoom: startZoom };
      // The panels are only placed a frame after the cut, so the new arrangement stays hidden for two frames, off
      // to the side, until they are there.
      if (world && !reduced) gsap.set(world, { autoAlpha: 0 });
      flushSync(() => showDocument(next, false));
      applyCameraRef.current();
      view?.style.setProperty('--grid-alpha', reduced || next.mode !== 'canvas' ? '1' : '0');
      publish();
      if (!world || reduced) {
        if (next.mode === 'canvas') { camera.current = goal; applyCameraRef.current(); }
        return;
      }
      if (next.mode === 'canvas') {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          applyCameraRef.current();
          gsap.set(world, { autoAlpha: 1 });
          tweenCamera(goal, half, 'power2.out');
          if (view) gsap.to(view, { '--grid-alpha': 1, duration: half, ease: 'power2.out' });
          if (fresh && next.canvas) {
            // Each panel spreads from where it sat in the fixed layout to its place on the board.
            const sat = new Map(measureLayout(next.fixed, viewport.width, viewport.height, gap).panels.map((rect) => [rect.id, rect]));
            for (const panel of next.canvas.panels) {
              const element = panelRefs.current.get(panel.id);
              const from = sat.get(panel.id);
              if (element && from) gsap.fromTo(element, { x: from.x, y: from.y }, { x: panel.x, y: panel.y, duration: half,
                ease: 'power2.out', overwrite: true });
            }
          }
        }));
      } else {
        gsap.set(world, { x: viewport.width, autoAlpha: 0 });
        requestAnimationFrame(() => requestAnimationFrame(() => {
          gsap.fromTo(world, { x: viewport.width + gap * 2, autoAlpha: 1 }, { x: 0, duration: half, ease: 'power2.out', overwrite: true });
        }));
      }
    };
    if (!world || reduced) {
      arrive();
      return;
    }
    settling.current = true;
    setTransitioning(true);
    cameraTween.current?.kill();
    const slideOut = (): void => {
      // Every panel has to clear the left edge before the cut, so the shift covers the rightmost panel, which on a
      // canvas can sit well beyond the viewport.
      const worldX = Number(gsap.getProperty(world, 'x'));
      const scale = modeRef.current === 'canvas' ? camera.current.zoom : 1;
      const edges = modeRef.current === 'canvas' && boardRef.current
        ? boardRef.current.panels.map((item) => (item.x + item.width) * scale)
        : panelRects.map((rect) => rect.x + rect.width);
      const rightmost = Math.max(0, ...edges) + worldX;
      gsap.to(world, { x: worldX - Math.max(viewport.width, rightmost) - 16, duration: half,
        ease: 'power2.in', overwrite: true, onComplete: arrive });
      if (view && modeRef.current === 'canvas') gsap.to(view, { '--grid-alpha': 0, duration: half, ease: 'power2.in' });
    };
    const board = boardRef.current;
    if (modeRef.current !== 'canvas' || !board || board.panels.length === 0) {
      slideOut();
      return;
    }
    // Step one: the camera zooms out to fit every panel, so the pan right carries all of them off the screen.
    const left = Math.min(...board.panels.map((item) => item.x));
    const top = Math.min(...board.panels.map((item) => item.y));
    const right = Math.max(...board.panels.map((item) => item.x + item.width));
    const bottom = Math.max(...board.panels.map((item) => item.y + item.height));
    const margin = 48;
    const zoom = Math.max(0.01, Math.min(camera.current.zoom, (viewport.width - 2 * margin) / (right - left),
      (viewport.height - 2 * margin) / (bottom - top)));
    tweenCamera({ x: (left + right) / 2 - viewport.width / (2 * zoom), y: (top + bottom) / 2 - viewport.height / (2 * zoom), zoom },
      fitSeconds, 'power2.inOut', slideOut);
  };

  // Switching modes is one undoable step.
  const switchMode = (target: WorkspaceMode): void => {
    if (!project.current || settling.current || target === modeRef.current || drag.current || resize.current || fullscreenRef.current) return;
    try {
      const current = documentOf();
      slideToMode(target === 'canvas' ? enterCanvas(current, viewport.width, viewport.height, gap, freshSpread) : leaveCanvas(current),
        target === 'canvas' && !current.canvas);
    } catch (error) {
      reportError(error);
    }
  };
  modeSwitchRef.current = switchMode;

  // Called once per finished gesture; sends the whole layout and does not wait for the Engine.
  const publish = (original?: Layout): void => {
    const active = project.current;
    if (!active || (original && JSON.stringify(original) === JSON.stringify(layoutRef.current))) return;
    const document = documentOf();
    const json = JSON.stringify(document);
    const revision = recordRevision(active, document, json);
    if (active.id !== previewProject) layoutHub.sendLayout(active.path, revision, json);
  };

  const togglePanel = (number: number): void => {
    if (!project.current || drag.current || resize.current) return;
    const id = `Panel ${number}`;
    try {
      const board = boardRef.current;
      if (modeRef.current === 'canvas' && board) {
        const next = board.panels.some((item) => item.id === id) ? removeCanvasPanel(board, id)
          : addCanvasPanel(board, panel(id), camera.current.x + 40 + 30 * (board.panels.length % 8),
            camera.current.y + 40 + 30 * (board.panels.length % 8));
        boardRef.current = next;
        setCanvas(next);
        publish();
        return;
      }
      const present = layoutPanelIds(layoutRef.current).includes(id);
      const next = present
        ? removePanel(layoutRef.current, id)
        : insertPanelAtEdge(layoutRef.current, panel(id), 'left', `preview-split-${nextId.current++}`);
      commit(next, true, present ? null : id);
      publish();
    } catch (error) {
      reportError(error);
    }
  };
  toggleRef.current = togglePanel;

  useEffect(() => layoutHub.subscribe((next) => {
    const previous = project.current;
    if (previous) previous.document = documentOf();
    let loaded = emptyWorkspace();
    if (next) {
      let state = projects.current.get(next.id);
      if (state) {
        state.path = next.path;
        loaded = state.document;
        // The Engine is behind this renderer (for example after a missed message), so bring it up to date.
        if (state.revision > next.latestRevision) {
          const json = state.saved.get(state.revision);
          if (json) layoutHub.sendLayout(next.path, state.revision, json);
        }
      } else {
        state = newProjectState(next.id, next.path);
        projects.current.set(next.id, state);
        if (next.layout) {
          try {
            loaded = parseWorkspace(JSON.parse(next.layout));
            state.revision = Number.isSafeInteger(next.headRevision) ? next.headRevision : 0;
            state.saved.set(state.revision, next.layout);
          } catch (error) {
            reportError(error);
          }
        }
      }
      state.document = loaded;
      state.latest = Math.max(state.latest, next.latestRevision);
      project.current = state;
    } else project.current = null;
    nextId.current = nextSplitNumber(loaded.fixed);
    animateNext.current = false;
    layoutRef.current = loaded.fixed;
    setLayout(loaded.fixed);
    modeRef.current = loaded.mode;
    boardRef.current = loaded.canvas;
    setMode(loaded.mode);
    setCanvas(loaded.canvas);
    setHasProject(next !== null);
  }), []);

  useEffect(() => layoutHub.subscribeRenamed((id, path) => {
    const state = projects.current.get(id);
    if (state) state.path = path;
  }), []);

  // Applies the Engine's answer to an undo or redo, unless the user has moved on since asking.
  useEffect(() => layoutHub.subscribeRestored((restored) => {
    const state = projects.current.get(restored.id);
    if (!state) return;
    try {
      const loaded = applyRestored(state, restored, (json) => parseWorkspace(JSON.parse(json)));
      if (!loaded || project.current !== state) return;
      nextId.current = nextSplitNumber(loaded.fixed);
      // A change of mode, or of the canvas, plays as the panels gliding to the restored arrangement.
      if (loaded.mode !== modeRef.current || loaded.mode === 'canvas') {
        showDocument(loaded, true);
        return;
      }
      boardRef.current = loaded.canvas;
      setCanvas(loaded.canvas);
      // A panel that comes back through undo or redo spawns like any other, and one a drag moved lands like a drag.
      const before = layoutPanelIds(layoutRef.current);
      const added = layoutPanelIds(loaded.fixed).find((id) => !before.includes(id));
      const moved = added ? null : movedPanel(layoutRef.current, loaded.fixed);
      commitRef.current(loaded.fixed, true, added ?? moved, !!moved);
    } catch (error) {
      reportError(error);
    }
  }), []);

  // The Engine lacks revisions it needs; send what this session recorded, oldest first.
  useEffect(() => layoutHub.subscribeRequested((requested) => {
    const state = projects.current.get(requested.id);
    if (!state) return;
    for (const [revision, json] of revisionsToSend(state, requested)) layoutHub.sendLayout(state.path, revision, json);
  }), []);

  const stepHistory = (direction: 'undo' | 'redo'): void => {
    const active = project.current;
    if (!active || active.id === previewProject || active.pending || drag.current || resize.current) return;
    active.pending = true;
    window.setTimeout(() => { active.pending = false; }, historyTimeoutMs);
    layoutHub.sendStep(active.path, direction, active.revision);
  };
  const stepRef = useRef(stepHistory);
  stepRef.current = stepHistory;

  useEffect(() => window.frayBridge?.onHistoryStep((direction) => {
    // Text fields keep their own undo; project history applies everywhere else.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && (focused.isContentEditable || /^(INPUT|TEXTAREA)$/.test(focused.tagName)))
      document.execCommand(direction);
    else stepRef.current(direction);
  }), []);

  useEffect(() => window.frayBridge?.onTogglePanel((number) => toggleRef.current(number)), []);

  useEffect(() => {
    const visible = (mode === 'canvas' && canvas ? canvas.panels.map((item) => item.id) : layoutPanelIds(layout)).map((id) => /^Panel (\d+)$/.exec(id))
      .flatMap((match) => match ? [Number(match[1])] : []);
    window.frayBridge?.reportPanelMenu(hasProject, visible);
  }, [layout, mode, canvas, hasProject]);

  useEffect(() => workspaceHub.announceStatus({ mode, enabled: hasProject, fullscreen: fullscreenId !== null }), [mode, hasProject, fullscreenId]);
  useEffect(() => workspaceHub.subscribeModeRequests((requested) => modeSwitchRef.current(requested)), []);

  // Releasing outside the window may arrive as a lost capture or blur rather than pointerup;
  // the drop then keeps the edge snap the overdrag produced.
  const endInteractions = (restoreResize: boolean, cancelled = false): void => {
    endCanvasGesture();
    if (drag.current) {
      const active = drag.current;
      drag.current = null;
      releaseCapture(active.capture, active.pointerId);
      setDraggedId(null);
      if (active.moved && active.overdragged && !cancelled) publish(active.original);
      else restoreDrag(active);
    }
    if (resize.current) {
      const active = resize.current;
      resize.current = null;
      releaseCapture(active.capture, active.pointerId);
      if (restoreResize) commit(active.original);
      // A resize that ends without a pointerup (lost capture, blur) keeps its size, so it is still one gesture.
      else publish(active.original);
    }
  };

  useEffect(() => {
    const onBlur = () => endInteractions(false);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
    };
  });

  const raisePanel = (id: string): void => {
    const board = boardRef.current;
    if (modeRef.current !== 'canvas' || !board || spaceDown.current || canvasPaintOrder(board).at(-1)?.id === id) return;
    const next = raiseCanvasPanel(board, id);
    boardRef.current = next;
    setCanvas(next);
  };

  const startCanvasGesture = (panelId: string, handle: ResizeHandle | null,
    event: React.PointerEvent<HTMLElement>): void => {
    const board = boardRef.current;
    if (event.button !== 0 || !event.isPrimary || !board || settling.current || canvasGesture.current || spaceDown.current ||
        fullscreenRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    canvasGesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      original: board, capture: event.currentTarget, panelId, handle, moved: false };
    if (handle) event.preventDefault();
  };

  const moveCanvasGesture = (event: React.PointerEvent<HTMLElement>): void => {
    const active = canvasGesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (!active.moved && Math.hypot(event.clientX - active.startX, event.clientY - active.startY) < 3) return;
    active.moved = true;
    const zoom = camera.current.zoom;
    const dx = (event.clientX - active.startX) / zoom;
    const dy = (event.clientY - active.startY) / zoom;
    try {
      const start = active.original.panels.find((item) => item.id === active.panelId);
      if (!start) throw new Error(`Missing canvas panel "${active.panelId}".`);
      const next = active.handle ? resizeCanvasPanel(active.original, active.panelId, active.handle, dx, dy)
        : moveCanvasPanel(active.original, active.panelId, start.x + dx, start.y + dy);
      boardRef.current = next;
      setCanvas(next);
    } catch (error) {
      reportError(error);
    }
  };

  // One finished drag or resize is one undo step; raising alone is not, and is saved with the next one.
  const endCanvasGesture = (): void => {
    const active = canvasGesture.current;
    if (!active) return;
    canvasGesture.current = null;
    releaseCapture(active.capture, active.pointerId);
    if (boardRef.current && !sameCanvas(active.original, boardRef.current)) publish();
  };

  const cancelCanvasGesture = (event: React.PointerEvent<HTMLElement>): void => {
    if (canvasGesture.current?.pointerId === event.pointerId && canvasGesture.current.capture === event.currentTarget)
      endCanvasGesture();
  };

  const inside = (x: number, y: number, rect: { x: number; y: number; width: number; height: number }): boolean =>
    x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

  // Overdragging past the window edge, or onto the title bar above the workspace, counts as dragging to the nearest workspace edge.
  const dragPoint = (event: React.PointerEvent, rect: DOMRect): { x: number; y: number } => {
    if (!atWindowEdge(event) && event.clientY >= rect.top) return { x: event.clientX, y: event.clientY };
    return {
      x: Math.min(Math.max(event.clientX, rect.left), rect.right - 1),
      y: Math.min(Math.max(event.clientY, rect.top), rect.bottom - 1),
    };
  };

  const restoreDrag = (active: Drag): void => {
    const original = measureLayout(active.original, viewport.width, viewport.height, gap);
    const rect = original.panels.find((item) => item.id === active.id);
    const element = panelRefs.current.get(active.id);
    if (!rect || !element) throw new Error(`Missing geometry for panel "${active.id}".`);
    gsap.to(element, { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25,
      ease: 'power2.inOut', overwrite: true });
    commit(active.original, true);
  };

  const targetAt = (x: number, y: number, sourceId: string, panels: LayoutRect[]):
    { id: string; side: LayoutSide } | null => {
    const hit = panels.find((rect) => rect.id !== sourceId && inside(x, y, rect));
    if (!hit) return null;
    const horizontal = (x - hit.x) / hit.width;
    const vertical = (y - hit.y) / hit.height;
    const distances: [LayoutSide, number][] = [
      ['left', horizontal], ['right', 1 - horizontal], ['top', vertical], ['bottom', 1 - vertical],
    ];
    const side = distances.reduce((nearest, candidate) => candidate[1] < nearest[1] ? candidate : nearest)[0];
    return { id: hit.id, side };
  };

  const startDrag = (id: string, event: React.PointerEvent<HTMLButtonElement>): void => {
    if (modeRef.current === 'canvas') {
      startCanvasGesture(id, null, event);
      return;
    }
    if (event.button !== 0 || !event.isPrimary || drag.current || resize.current || fullscreenRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      original: layoutRef.current, moved: false, overdragged: false, invalidTarget: null, dividerLock: null,
      beforePanelSnap: null, capture: event.currentTarget };
  };

  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (modeRef.current === 'canvas') {
      moveCanvasGesture(event);
      return;
    }
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (!active.moved && Math.hypot(event.clientX - active.startX, event.clientY - active.startY) < 5) return;
    if (!active.moved) {
      active.moved = true;
      setDraggedId(active.id);
    }
    const canvas = canvasRef.current;
    const view = viewportRef.current;
    if (!canvas || !view) throw new Error(`Missing workspace element for panel "${active.id}".`);
    const canvasRect = canvas.getBoundingClientRect();
    const viewRect = view.getBoundingClientRect();
    const point = dragPoint(event, viewRect);
    active.overdragged = atWindowEdge(event) || event.clientY < viewRect.top;
    const x = point.x - canvasRect.x;
    const y = point.y - canvasRect.y;
    const current = measureLayout(layoutRef.current, viewport.width, viewport.height, gap);
    const source = current.panels.find((rect) => rect.id === active.id);
    if (!source) throw new Error(`Missing geometry for panel "${active.id}".`);
    if (!inside(point.x, point.y, viewRect)) {
      active.invalidTarget = null;
      return;
    }
    const edges: [LayoutSide, number][] = [
      ['left', point.x - viewRect.left], ['right', viewRect.right - point.x],
      ['top', point.y - viewRect.top], ['bottom', viewRect.bottom - point.y],
    ];
    const edge = edges.reduce((nearest, candidate) => candidate[1] < nearest[1] ? candidate : nearest);
    if (edge[1] <= edgeSnapDistance) {
      active.dividerLock = null;
      active.beforePanelSnap = null;
      const root = layoutRef.current.root;
      const horizontal = edge[0] === 'left' || edge[0] === 'right';
      const before = edge[0] === 'left' || edge[0] === 'top';
      if (root?.kind === 'split' && root.direction === (horizontal ? 'horizontal' : 'vertical') &&
          (before ? root.first : root.second).id === active.id) return;
      try {
        const next = movePanelToEdge(layoutRef.current, active.id, edge[0], `preview-split-${nextId.current++}`);
        active.invalidTarget = null;
        commit(next, true);
      } catch (error) {
        const key = `edge:${edge[0]}`;
        if (active.invalidTarget !== key) reportError(error);
        active.invalidTarget = key;
      }
      return;
    }

    let panelTarget: { id: string; side: LayoutSide } | null = null;
    if (active.dividerLock) {
      const lock = active.dividerLock;
      const perpendicular = lock.direction === 'horizontal' ? x : y;
      const along = lock.direction === 'horizontal' ? y : x;
      if (Math.abs(perpendicular - lock.coordinate) <= dividerReleaseDistance &&
          along >= lock.start && along <= lock.end) return;
      panelTarget = targetAt(x, y, active.id, lock.panels);
      active.dividerLock = null;
    }
    if (!panelTarget) {
      const sourceHit = inside(x, y, source);
      const reference = sourceHit ? active.beforePanelSnap : null;
      const targetLayout = reference?.layout ?? layoutRef.current;
      const targetGeometry = reference?.geometry ?? current;
      const currentRects = new Map([...targetGeometry.panels, ...targetGeometry.splits].map((rect) => [rect.id, rect]));
      const candidates = splits(targetLayout.root).flatMap((split) => {
        if (!containsOtherPanel(split.first, active.id) || !containsOtherPanel(split.second, active.id)) return [];
        const outer = currentRects.get(split.id);
        const first = currentRects.get(split.first.id);
        if (!outer || !first) throw new Error(`Missing geometry for split "${split.id}".`);
        const horizontal = split.direction === 'horizontal';
        const coordinate = horizontal ? first.x + first.width + gap / 2 : first.y + first.height + gap / 2;
        const along = horizontal ? y : x;
        const start = horizontal ? outer.y : outer.x;
        const end = start + (horizontal ? outer.height : outer.width);
        const distance = Math.abs((horizontal ? x : y) - coordinate);
        return along >= start && along <= end && distance <= dividerSnapDistance
          ? [{ split, coordinate, start, end, distance }] : [];
      }).sort((a, b) => a.distance - b.distance || (a.end - a.start) - (b.end - b.start));
      const divider = candidates[0];
      if (divider) {
        try {
          const next = movePanelToDivider(targetLayout, active.id, divider.split.id,
            `preview-split-${nextId.current++}`);
          // Landing where the panel already is must not restart the animation.
          if (!sameArrangement(next, layoutRef.current)) commit(next, true, active.id);
          active.dividerLock = { direction: divider.split.direction, coordinate: divider.coordinate,
            start: divider.start, end: divider.end, panels: targetGeometry.panels };
          active.beforePanelSnap = null;
          active.invalidTarget = null;
        } catch (error) {
          const key = `divider:${divider.split.id}`;
          if (active.invalidTarget !== key) reportError(error);
          active.invalidTarget = key;
        }
        return;
      }
      if (sourceHit) {
        active.invalidTarget = null;
        return;
      }
      panelTarget = targetAt(x, y, active.id, current.panels);
    }
    if (!panelTarget) {
      active.invalidTarget = null;
      return;
    }
    try {
      const next = movePanel(layoutRef.current, active.id, {
        targetId: panelTarget.id, side: panelTarget.side, splitId: `preview-split-${nextId.current++}`,
      });
      active.invalidTarget = null;
      if (sameArrangement(next, layoutRef.current)) return;
      active.beforePanelSnap = { layout: layoutRef.current, geometry: current };
      commit(next, true, active.id);
    } catch (error) {
      const key = `${panelTarget.id}:${panelTarget.side}`;
      if (active.invalidTarget !== key) reportError(error);
      active.invalidTarget = key;
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (canvasGesture.current?.pointerId === event.pointerId) {
      endCanvasGesture();
      return;
    }
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    releaseCapture(active.capture, active.pointerId);
    setDraggedId(null);
    const view = viewportRef.current;
    if (active.moved) {
      const rect = view?.getBoundingClientRect();
      if (!rect) restoreDrag(active);
      else {
        const point = dragPoint(event, rect);
        if (!inside(point.x, point.y, rect)) restoreDrag(active);
      }
      publish(active.original);
    }
  };

  const cancelDrag = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (canvasGesture.current) {
      cancelCanvasGesture(event);
      return;
    }
    if (drag.current?.pointerId === event.pointerId && drag.current.capture === event.currentTarget)
      endInteractions(false, event.type === 'pointercancel');
  };

  const startResize = (split: LayoutSplit, event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !event.isPrimary || drag.current || resize.current || fullscreenRef.current) return;
    const first = rects.get(split.first.id);
    if (!first) throw new Error(`Missing geometry for split "${split.id}".`);
    event.currentTarget.setPointerCapture(event.pointerId);
    resize.current = { pointerId: event.pointerId, splitId: split.id, direction: split.direction,
      firstId: split.first.id,
      start: split.direction === 'horizontal' ? event.clientX : event.clientY,
      dividerStart: split.direction === 'horizontal' ? first.x + first.width : first.y + first.height,
      original: layoutRef.current, capture: event.currentTarget };
    event.preventDefault();
  };

  const moveResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = resize.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const coordinate = active.direction === 'horizontal' ? event.clientX : event.clientY;
    try {
      const current = measureLayout(layoutRef.current, viewport.width, viewport.height, gap);
      const first = [...current.panels, ...current.splits].find((rect) => rect.id === active.firstId);
      if (!first) throw new Error(`Missing geometry for split "${active.splitId}".`);
      const firstStart = active.direction === 'horizontal' ? first.x : first.y;
      const requestedSize = active.dividerStart + coordinate - active.start - firstStart;
      commit(resizeSplit(layoutRef.current, active.splitId, requestedSize,
        viewport.width, viewport.height, gap, event.altKey));
    } catch (error) {
      endInteractions(true);
      reportError(error);
    }
  };

  const endResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = resize.current;
    if (!active || active.pointerId !== event.pointerId) return;
    resize.current = null;
    releaseCapture(active.capture, active.pointerId);
    publish(active.original);
  };

  const cancelResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (resize.current?.pointerId === event.pointerId && resize.current.capture === event.currentTarget)
      endInteractions(false);
  };

  const resizeWithKey = (split: LayoutSplit, event: React.KeyboardEvent<HTMLDivElement>): void => {
    const horizontal = split.direction === 'horizontal';
    const delta = event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? -10
      : event.key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? 10 : 0;
    if (!delta) return;
    event.preventDefault();
    const first = rects.get(split.first.id);
    if (!first) throw new Error(`Missing geometry for split "${split.id}".`);
    try {
      commit(resizeSplit(layoutRef.current, split.id, (horizontal ? first.width : first.height) + delta,
        viewport.width, viewport.height, gap, event.altKey));
      publish();
    } catch (error) {
      reportError(error);
    }
  };

  return (
    <main className="panel-preview">
      <div ref={viewportRef} className={`workspace-viewport${mode === 'canvas' ? ' workspace-viewport-canvas' : ''}`}
        aria-label="Panel workspace" tabIndex={0}>
        <div ref={canvasRef} className="workspace-canvas" style={{ width: geometry.width, height: geometry.height }}>
          {[...panelRects].sort((a, b) => a.id.localeCompare(b.id)).map((rect) => (
            <div key={rect.id} className={`workspace-panel${draggedId === rect.id ? ' workspace-panel-dragging' : ''}`} data-panel-id={rect.id}
              onPointerDownCapture={() => raisePanel(rect.id)}
              ref={(element) => { if (element) panelRefs.current.set(rect.id, element); else panelRefs.current.delete(rect.id); }}>
              <Panel title={panelKindOf(panelTypes.get(rect.id)).title(rect.id)}
                front={panelKindOf(panelTypes.get(rect.id)).front} back={panelKindOf(panelTypes.get(rect.id)).back} canFlip={mode !== 'canvas'} fullscreen={fullscreenId === rect.id}
                onToggleFullscreen={() => toggleFullscreen(rect.id)} onHandlePointerDown={(event) => startDrag(rect.id, event)}
                onHandlePointerMove={moveDrag} onHandlePointerUp={endDrag}
                onHandlePointerCancel={cancelDrag} onHandleLostPointerCapture={cancelDrag} />
              {mode === 'canvas' && resizeHandles.map((handle) => (
                <div key={handle} className={`canvas-resize canvas-resize-${handle}`} data-resize-handle={handle}
                  onPointerDown={(event) => startCanvasGesture(rect.id, handle, event)}
                  onPointerMove={moveCanvasGesture} onPointerUp={endCanvasGesture}
                  onPointerCancel={cancelCanvasGesture} onLostPointerCapture={cancelCanvasGesture} />
              ))}
            </div>
          ))}
          {dividerNodes.map((split) => (
            <div key={split.id} className={`workspace-divider workspace-divider-${split.direction}`} data-split-id={split.id}
              ref={(element) => { if (element) dividerRefs.current.set(split.id, element); else dividerRefs.current.delete(split.id); }}
              role="separator" aria-label={`Resize ${split.id}`} aria-orientation={split.direction === 'horizontal' ? 'vertical' : 'horizontal'}
              aria-valuenow={Math.round(split.ratio * 100)} aria-valuemin={0} aria-valuemax={100} tabIndex={0}
              onPointerDown={(event) => startResize(split, event)} onPointerMove={moveResize}
              onPointerUp={endResize} onPointerCancel={cancelResize} onLostPointerCapture={cancelResize}
              onKeyDown={(event) => resizeWithKey(split, event)} />
          ))}
        </div>
      </div>
      <button type="button" className={`return-to-origin${showReturn ? ' return-to-origin-visible' : ''}`}
        tabIndex={showReturn ? 0 : -1} aria-hidden={!showReturn} disabled={transitioning}
        onClick={returnToOrigin}>Return to origin</button>
    </main>
  );
}
