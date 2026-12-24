/**
 * Renders and manages the fixed and canvas workspace, including panel and layout interactions.
 * @module
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { setConsoleRevealer } from './notification_bridge';
import { flushSync } from 'react-dom';
import { gsap } from 'gsap';
import Panel, { PanelMinimumHeightContext } from './panel';
import { panelKindOf } from './panel_kinds';
import { applicationPreferencesPanelType, projectPreferencesPanelType, styleEditorPanelType } from './panel_types';
import { entryStartRects, movedPanel, squeezeToward, sameArrangement, insertPanelAtEdge, layoutPanelIds, measureLayout, movePanel, movePanelToDivider, movePanelToEdge,
  layoutPanels, rebaseViewport, removePanel, resizeSplit, type Layout, type LayoutGeometry, type LayoutNode, type LayoutRect,
  type LayoutSide, type LayoutSplit } from './layout_model';
import { useNotifications } from './notifications';
import { layoutHub } from './layout_hub';
import { styleWorkbenchHub } from './style_workbench_hub';
import { buttonVariantHub } from './component_variant_hub';
import { restoreComparisonHistory } from './style_comparison_workbench';
import { workspaceHub } from './workspace_hub';
import { addCanvasPanel, canvasPaintOrder, defaultPanel as panel, defaultWorkspace, enterCanvas, leaveCanvas, moveCanvasPanel, parseWorkspace,
  raiseCanvasPanel, removeCanvasPanel, resizeCanvasPanel, sameCanvas,
  type CanvasLayout, type ResizeHandle, type WorkspaceDocument, type WorkspaceMode } from './workspace_model';
import { applyRestored, layoutDomain, newProjectState, recordRevision, revisionsToSend } from './project_state';
import type { ProjectState } from './project_state';
import { newApplicationWorkspaceState, recordApplicationWorkspace, reconcileApplicationWorkspace,
  restoreApplicationWorkspace, type ApplicationWorkspaceEdit } from './application_workspace_state';

const gap = 8;
const dividerHitSize = 14;
const dividerSnapDistance = 18;
const dividerReleaseDistance = 36;
const edgeSnapDistance = 24;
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
const applicationWorkspaceDomain = 'application:workspace';
const minZoom = 0.1;
const maxZoom = 3;
const canvasGridSize = 32;
const resizeHandles: ResizeHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
// A step the Engine never answers must not block the next one forever.
const historyTimeoutMs = 2000;
const maxOutstandingHistoryRequests = 128;
const applicationWorkspaceTimeoutMs = 5000;
// A panel entering the layout starts at this fraction of its slot and grows to fill it.
const entryStartFraction = 0.9;
// Going fullscreen grows the panel part of the way, cuts to at least this fraction of the viewport, and grows to fill it.
const fullscreenGrowFraction = 0.35;
const fullscreenCutFraction = 0.9;
const fullscreenHalfSeconds = 0.375;
// Probes load the workspace with a sample layout instead of waiting for a project.
const previewMode = new URLSearchParams(window.location.search).get('workspace') === 'preview';

/**
 * Finds the next unused preview split number.
 * @param layout Fixed layout to inspect.
 * @returns One greater than the largest preview split number, at least 3.
 */
function nextSplitNumber(layout: Layout): number {
  const numbers = splits(layout.root).map((split) => /^preview-split-(\d+)$/.exec(split.id))
    .map((match) => match ? Number(match[1]) : 0);
  return Math.max(2, ...numbers) + 1;
}

/** State for a captured fixed-layout panel drag. */
interface Drag {
  /** Dragged panel identifier. */
  id: string;
  /** Captured pointer identifier. */
  pointerId: number;
  /** Starting pointer client x coordinate in pixels. */
  startX: number;
  /** Starting pointer client y coordinate in pixels. */
  startY: number;
  /** Fixed layout before the gesture. */
  original: Layout;
  /** Whether the drag threshold was crossed. */
  moved: boolean;
  /** Whether the latest pointer position is at the window edge or above the workspace. */
  overdragged: boolean;
  /** Last invalid snap target, used to avoid repeated errors. */
  invalidTarget: string | null;
  /** Current divider snap and reference panel geometry, in workspace pixels. */
  dividerLock: { direction: LayoutSplit['direction']; coordinate: number; start: number; end: number;
    panels: LayoutRect[] } | null;
  /** Layout and geometry before the latest panel snap. */
  beforePanelSnap: { layout: Layout; geometry: LayoutGeometry } | null;
  /** Handle holding pointer capture. */
  capture: HTMLButtonElement;
}

/** State for a captured canvas panel drag or resize. */
interface CanvasGesture {
  /** Captured pointer identifier. */
  pointerId: number;
  /** Starting pointer client x coordinate in pixels. */
  startX: number;
  /** Starting pointer client y coordinate in pixels. */
  startY: number;
  /** Canvas layout before the gesture. */
  original: CanvasLayout;
  /** Element holding pointer capture. */
  capture: HTMLElement;
  /** Panel being dragged or resized. */
  panelId: string;
  /** Resize edge or corner, or null for a drag. */
  handle: ResizeHandle | null;
  /** Whether the gesture crossed its movement threshold. */
  moved: boolean;
  /** Rendered height before resizing, including any transient content minimum. */
  displayedHeight: number;
}

/** State for a captured canvas camera pan. */
interface Pan {
  /** Captured pointer identifier. */
  pointerId: number;
  /** Starting pointer client x coordinate in pixels. */
  startX: number;
  /** Starting pointer client y coordinate in pixels. */
  startY: number;
  /** Camera world x coordinate at pan start. */
  cameraX: number;
  /** Camera world y coordinate at pan start. */
  cameraY: number;
}

/** State for a captured fixed-layout divider resize. */
interface Resize {
  /** Captured pointer identifier. */
  pointerId: number;
  /** Split being resized. */
  splitId: string;
  /** First child of the split. */
  firstId: string;
  /** Split axis used to choose the pointer coordinate. */
  direction: LayoutSplit['direction'];
  /** Starting pointer client coordinate in pixels along the split axis. */
  start: number;
  /** Starting divider coordinate in workspace pixels. */
  dividerStart: number;
  /** Fixed layout before resizing. */
  original: Layout;
  /** Divider element holding pointer capture. */
  capture: HTMLDivElement;
}

/** Combined history request, retained after timeout to recognize a late result. */
interface PendingHistory {
  /** Renderer-local request identity. */
  id: number;
  /** Project identity, or empty when no project is open. */
  projectId: string;
  /** Project layout revision at request time. */
  fromRevision: number;
  /** Application database generation when the request was sent. */
  applicationEpoch: number;
  /** Local projectless workspace version when the request was sent. */
  applicationVersion: number;
  /** Component style edit generation at request time. */
  styleEdit: number;
  /** Component style database generation at request time. */
  styleEpoch: number;
  /** Workbench document version at request time. */
  workbenchVersion: number;
  /** Workbench database generation at request time. */
  workbenchEpoch: number;
  /** Requested direction. */
  direction: 'undo' | 'redo';
  /** Whether another request is currently guarded. */
  waiting: boolean;
}

/**
 * Collects all splits in a layout subtree.
 * @param node Subtree root, or null for an empty layout.
 * @returns Splits in preorder.
 */
function splits(node: LayoutNode | null): LayoutSplit[] {
  if (!node || node.kind === 'panel') return [];
  return [node, ...splits(node.first), ...splits(node.second)];
}

/**
 * Checks whether a subtree contains a panel other than the source.
 * @param node Subtree to search.
 * @param sourceId Dragged panel identifier to exclude.
 * @returns Whether another panel exists.
 */
function containsOtherPanel(node: LayoutNode, sourceId: string): boolean {
  return node.kind === 'panel' ? node.id !== sourceId
    : containsOtherPanel(node.first, sourceId) || containsOtherPanel(node.second, sourceId);
}

/**
 * Detects the last pixel of the window, including fullscreen where the pointer cannot leave.
 * @param event Pointer position in client pixels.
 * @returns Whether the pointer is at a window edge.
 */
function atWindowEdge(event: { clientX: number; clientY: number }): boolean {
  return event.clientX <= 0 || event.clientY <= 0 ||
    event.clientX >= window.innerWidth - 1 || event.clientY >= window.innerHeight - 1;
}

/**
 * Releases pointer capture only if the element holds it.
 * @param element Element that may own capture.
 * @param pointerId Pointer to release.
 */
function releaseCapture(element: Element, pointerId: number): void {
  if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
}

/**
 * Renders fixed and canvas workspaces, owning interaction, camera and fullscreen state. Subscribes to layout and workspace hubs, manages animations and publishes layout revisions without waiting for the Engine.
 * @returns The interactive workspace.
 */
export default function Workspace(): React.JSX.Element {
  const [layout, setLayout] = useState(previewMode ? initialLayout : defaultWorkspace().fixed);
  const layoutRef = useRef(layout);
  const [mode, setMode] = useState<WorkspaceMode>('fixed');
  const modeRef = useRef(mode);
  const [canvas, setCanvas] = useState<CanvasLayout | null>(null);
  const boardRef = useRef(canvas);
  const [hasProject, setHasProject] = useState(previewMode);
  const project = useRef<ProjectState | null>(previewMode ? newProjectState(previewProject, previewProject) : null);
  const projects = useRef(new Map<string, ProjectState>(project.current ? [[previewProject, project.current]] : []));
  const applicationWorkspace = useRef<WorkspaceDocument>(defaultWorkspace());
  const applicationState = useRef(newApplicationWorkspaceState(JSON.stringify(defaultWorkspace())));
  const pendingHistory = useRef(new Map<number, PendingHistory>());
  const nextHistoryRequest = useRef(0);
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
  const modeTransition = useRef(0);
  const cameraBeforeModeTransition = useRef<{ x: number; y: number; zoom: number } | null>(null);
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
  const [contentMinimums, setContentMinimums] = useState<ReadonlyMap<string, number>>(new Map());
  const minimumsRef = useRef(contentMinimums);
  const [relaxContentMinimums, setRelaxContentMinimums] = useState(false);
  /** Receives a panel's transient minimum without changing its saved workspace. @param id Panel identity. @param minimum Current content minimum, or null when unavailable. */
  const reportMinimum = useCallback((id: string, minimum: number | null): void => {
    setContentMinimums((previous) => {
      if ((previous.get(id) ?? null) === minimum) return previous;
      const next = new Map(previous);
      if (minimum === null) next.delete(id);
      else next.set(id, minimum);
      return next;
    });
  }, []);
  const appliedMinimums = useMemo(() => {
    if (!relaxContentMinimums) return contentMinimums;
    const next = new Map(contentMinimums);
    const targetPanels = mode === 'canvas' && canvas
      ? canvas.panels : measureLayout(layout, viewport.width, viewport.height, gap).panels;
    for (const [id] of next) {
      const panelElement = panelRefs.current.get(id);
      const element = panelElement?.querySelector<HTMLElement>('.style-editor-comparison');
      const target = targetPanels.find((panel) => panel.id === id);
      if (panelElement && element && target &&
          element.clientWidth + target.width - panelElement.offsetWidth <= 560) next.delete(id);
    }
    return next;
  }, [contentMinimums, relaxContentMinimums, mode, canvas, layout, viewport]);
  const measured = useMemo(() => {
    try {
      return { geometry: measureLayout(layout, viewport.width, viewport.height, gap,
        mode === 'fixed' ? appliedMinimums : undefined), error: '' };
    } catch (problem) {
      return { geometry: measureLayout(layout, viewport.width, viewport.height, gap),
        error: problem instanceof Error ? problem.message : String(problem) };
    }
  }, [layout, viewport, appliedMinimums, mode]);
  const geometry = measured.geometry;
  useEffect(() => {
    if (measured.error) notify({ type: 'error', title: 'Unable to apply panel content minimum', description: measured.error });
  }, [measured.error, notify]);
  const usableMinimums = measured.error ? undefined : appliedMinimums;
  minimumsRef.current = mode === 'fixed' ? usableMinimums ?? new Map() : new Map();
  const canvasLimitError = mode === 'canvas' && canvas
    ? canvas.panels.find((item) => item.maxHeight !== null && (usableMinimums?.get(item.id) ?? 0) > item.maxHeight)
    : undefined;
  useEffect(() => {
    if (canvasLimitError)
      notify({ type: 'error', title: 'Unable to apply panel content minimum',
        description: `Panel "${canvasLimitError.id}" has incompatible content height constraints.` });
  }, [canvasLimitError?.id, notify]);
  /** Restores preview minimums after resizing, except where the final geometry reaches the compact layout. */
  const finishContentResize = (): void => {
    const targetRects = modeRef.current === 'canvas' && boardRef.current
      ? boardRef.current.panels
      : measureLayout(layoutRef.current, viewport.width, viewport.height, gap, usableMinimums).panels;
    for (const [id] of contentMinimums) {
      const panelElement = panelRefs.current.get(id);
      const element = panelElement?.querySelector<HTMLElement>('.style-editor-comparison');
      const target = targetRects.find((rect) => rect.id === id);
      if (panelElement && element && target &&
          element.clientWidth + target.width - panelElement.offsetWidth <= 560 &&
          element.clientHeight + target.height - panelElement.offsetHeight <= 240) reportMinimum(id, null);
    }
    setRelaxContentMinimums(false);
  };
  const splitNodes = useMemo(() => splits(layout.root), [layout]);
  const rects = useMemo(() => new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect])),
    [geometry]);
  // Each mode supplies its own panel rects; the panels themselves stay mounted across a mode change.
  const panelRects = useMemo((): LayoutRect[] => mode === 'canvas' && canvas
    ? canvasPaintOrder(canvas).map(({ id, x, y, width, height, maxHeight }) => ({ id, x, y, width,
      height: Math.max(height, Math.min(maxHeight ?? Infinity, usableMinimums?.get(id) ?? 0)) }))
    : geometry.panels, [mode, canvas, geometry, usableMinimums]);
  const panelTypes = useMemo(() => new Map([...(layout.root ? layoutPanels(layout.root) : []), ...(canvas?.panels ?? [])]
    .map((item) => [item.id, item.panelType])), [layout, canvas]);
  const slots = useMemo(() => new Map(panelRects.map((rect) => [rect.id, rect])), [panelRects]);
  const canvasStacking = useMemo(() => new Map((mode === 'canvas' && canvas ? canvas.panels : []).map((item) => [item.id, item.z])),
    [mode, canvas]);
  const dividerNodes = useMemo(() => mode === 'canvas' ? [] : splitNodes, [mode, splitNodes]);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    /**
     * Measures the viewport and rebases the fixed layout when its size changes; reports failures.
     */
    const update = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      const previous = previousViewport.current;
      if (previous && previous.width === next.width && previous.height === next.height) return;
      if (previous) {
        try {
          const rebased = rebaseViewport(layoutRef.current, previous, next, gap, minimumsRef.current);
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
    /**
     * Positions or animates a panel or divider and tracks it as mounted.
     * @param key Mount tracking key.
     * @param element DOM element to position, if mounted.
     * @param rect Target rectangle in workspace pixels.
     * @param start Optional animation start rectangle.
     */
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
      /**
       * Computes a split divider hit rectangle.
       * @param outerRect Split bounds in workspace pixels.
       * @param firstRect First child bounds in workspace pixels.
       * @returns The divider rectangle.
       */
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
  /**
   * Finds a panel’s resting stacking properties in the current mode.
   * @param id Panel identifier.
   * @returns GSAP z-index properties, or a request to clear z-index.
   */
  const stackingOf = (id: string): gsap.TweenVars => {
    const z = canvasStacking.get(id);
    return z === undefined ? { clearProps: 'zIndex' } : { zIndex: z + 1 };
  };

  /**
   * Computes the viewport rectangle in the current mode’s coordinates.
   * @param view Canvas camera in world coordinates; defaults to the current camera.
   * @returns The area fullscreen fills.
   */
  const viewRect = (view: { x: number; y: number; zoom: number } = camera.current): { x: number; y: number; width: number; height: number } => {
    if (modeRef.current !== 'canvas') return { x: 0, y: 0, width: geometry.width, height: geometry.height };
    const { x, y, zoom } = view;
    return { x, y, width: viewport.width / zoom, height: viewport.height / zoom };
  };

  /**
   * Cancels fullscreen and its camera animation, then restores panel, divider and camera positions without animation.
   */
  const leaveFullscreen = (): void => {
    fullscreenAnimation.current?.kill();
    fullscreenAnimation.current = null;
    fullscreenRef.current = null;
    setFullscreenId(null);
    if (cameraBeforeFullscreen.current) {
      cameraTween.current?.kill();
      camera.current = cameraBeforeFullscreen.current;
      cameraBeforeFullscreen.current = null;
      applyCameraRef.current();
    }
    for (const [id, element] of panelRefs.current) {
      const rect = slots.get(id);
      gsap.set(element, rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: 1,
        ...stackingOf(id) } : { autoAlpha: 1, ...stackingOf(id) });
    }
    const dividers = [...dividerRefs.current.values()];
    if (dividers.length) gsap.set(dividers, { autoAlpha: 1 });
  };
  const leaveFullscreenRef = useRef(leaveFullscreen);
  leaveFullscreenRef.current = leaveFullscreen;

  /**
   * Animates a panel into or out of transient fullscreen, including the canvas camera and other panels; respects reduced motion. Fullscreen is not saved: the panel grows, cuts forward along its path, then fills the viewport, with the reverse on exit.
   * @param panelId Panel to toggle.
   */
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
    /**
     * Copies rectangle geometry without its identifier.
     * @param rect Source rectangle.
     * @returns Position and dimensions.
     */
    const box = (rect: LayoutRect): { x: number; y: number; width: number; height: number } =>
      ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    // On the canvas nothing stretches to fill gaps: the panel grows and the others are pushed away from it.
    const push = 80;
    /**
     * Offsets a canvas panel away from the fullscreen panel.
     * @param rect Panel rectangle in canvas coordinates.
     * @returns Offset position and unchanged dimensions.
     */
    const pushed = (rect: LayoutRect) => {
      const dx = rect.x + rect.width / 2 - (slot.x + slot.width / 2);
      const dy = rect.y + rect.height / 2 - (slot.y + slot.height / 2);
      const distance = Math.hypot(dx, dy) || 1;
      return { x: rect.x + dx / distance * push, y: rect.y + dy / distance * push, width: rect.width, height: rect.height };
    };
    /**
     * Chooses the intermediate fullscreen rectangle for a neighboring panel.
     * @param id Panel identifier.
     * @param rect Original panel rectangle.
     * @returns Pushed canvas or squeezed fixed geometry.
     */
    const squeezed = (id: string, rect: LayoutRect) => canvasMode ? pushed(rect) : box(squeezedRects.get(id) ?? rect);
    /**
     * Interpolates partway toward a fullscreen coordinate.
     * @param from Starting value.
     * @param to Target value.
     * @returns The intermediate value.
     */
    const toward = (from: number, to: number): number => from + (to - from) * fullscreenGrowFraction;
    const grown = canvasMode
      ? { x: toward(slot.x, full.x), y: toward(slot.y, full.y), width: toward(slot.width, full.width), height: toward(slot.height, full.height) }
      : squeezed(panelId, slot);
    // The cut jumps further along the same path the panel is already growing on, so each edge keeps moving toward
    // the viewport edge it was heading for instead of re-centering. An axis the panel already fills does not move.
    /**
     * Computes one axis of the fullscreen cut along its existing growth path.
     * @param from Starting coordinate.
     * @param to Viewport coordinate.
     * @param size Starting size.
     * @param fullSize Viewport size.
     * @returns Cut coordinate and size.
     */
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
      if (dividers.length) gsap.set(dividers, { autoAlpha: opening ? 0 : 1 });
      return;
    }
    const timeline = gsap.timeline({ onComplete: () => { fullscreenAnimation.current = null; } });
    timeline.set(element, { zIndex: frontZ });
    if (opening) {
      timeline.to(element, { ...grown, duration: half, ease: 'power2.in' }, 0);
      for (const { id, element: other, rect } of others)
        timeline.to(other, { ...squeezed(id, rect), autoAlpha: 0, duration: half, ease: 'power2.in' }, 0);
      if (dividers.length) timeline.to(dividers, { autoAlpha: 0, duration: half, ease: 'power2.in' }, 0);
      timeline.set(element, cut)
        .to(element, { ...full, duration: half, ease: 'power2.out' });
    } else {
      timeline
        .to(element, { ...cut, duration: half, ease: 'power2.in' }, 0)
        .set(element, grown);
      for (const { id, element: other, rect } of others)
        timeline.set(other, { ...squeezed(id, rect), autoAlpha: 0 }, half);
      if (dividers.length) timeline.set(dividers, { autoAlpha: 0 }, half);
      timeline.to(element, { x: slot.x, y: slot.y, width: slot.width, height: slot.height, duration: half,
          ease: 'power2.out' }, half);
      for (const { element: other, rect } of others)
        timeline.to(other, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: 1,
          duration: half, ease: 'power2.out' }, half);
      if (dividers.length) timeline.to(dividers, { autoAlpha: 1, duration: half, ease: 'power2.out' }, half);
      timeline.set(element, stackingOf(panelId));
    }
    fullscreenAnimation.current = timeline;
  };

  /**
   * Validates and applies a fixed layout, leaving fullscreen and optionally scheduling a layout animation.
   * @param next Layout to apply.
   * @param animate Whether to animate the change.
   * @param enteringPanel Panel to animate into its slot, if any.
   * @param fade Whether the entering panel fades in.
   */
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

  /**
   * Shows a layout update error notification.
   * @param error Error or other failure value to describe.
   */
  const reportError = (error: unknown): void => {
    notify({ type: 'error', title: 'Unable to update layout',
      description: error instanceof Error ? error.message : String(error) });
  };

  /**
   * Applies the transient canvas camera transform and grid and updates whether all panels are offscreen. The camera is view state, not saved or included in undo.
   */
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

  /**
   * Animates the camera around the viewport center, avoiding sideways zoom drift; respects reduced motion.
   * @param goal Target camera origin in world coordinates and zoom.
   * @param seconds Animation duration in seconds.
   * @param ease GSAP easing name.
   * @param onComplete Optional completion callback.
   */
  const tweenCamera = (goal: { x: number; y: number; zoom: number }, seconds: number, ease: string,
    onComplete?: () => void): void => {
    cameraTween.current?.kill();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    /**
     * Finds a camera’s viewport center.
     * @param view Camera origin and zoom.
     * @returns Center in canvas world coordinates.
     */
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
  /**
   * Animates the canvas camera back to its origin at unit zoom.
   */
  const returnToOrigin = (): void => tweenCamera({ x: 0, y: 0, zoom: 1 }, 0.6, 'power2.inOut');

  useEffect(() => {
    const view = viewportRef.current;
    if (!view) return;
    /**
     * Lets scrollable panel content handle wheel input before the canvas camera does.
     * Panel controls need native scrolling, including nested scrollers and scroll boundaries.
     * Walk toward the panel like checking each compartment before moving the whole canvas.
     * See {@link onWheel} for camera gestures.
     * @param event Wheel event originating in the workspace.
     * @returns Whether panel content supports scrolling on an input axis.
     */
    const scrollablePanelContent = (event: WheelEvent): boolean => {
      if (!(event.target instanceof Element)) return false;
      const panel = event.target.closest('.workspace-panel');
      if (!panel || !view.contains(panel)) return false;
      for (let element: Element | null = event.target; element && element !== panel; element = element.parentElement) {
        if (!(element instanceof HTMLElement)) continue;
        const style = getComputedStyle(element);
        const horizontal = event.deltaX !== 0 || (event.shiftKey && event.deltaY !== 0);
        const vertical = event.deltaY !== 0 && !event.shiftKey;
        if ((horizontal && /^(auto|scroll)$/.test(style.overflowX) && element.scrollWidth > element.clientWidth) ||
            (vertical && /^(auto|scroll)$/.test(style.overflowY) && element.scrollHeight > element.clientHeight))
          return true;
      }
      return false;
    };
    /**
     * Gives panel scrolling priority, then zooms for pinch or mouse-wheel input and pans for two-finger scrolling.
     * @param event Wheel or pinch event.
     */
    const onWheel = (event: WheelEvent): void => {
      if (modeRef.current !== 'canvas' || event.defaultPrevented ||
          (!event.ctrlKey && scrollablePanelContent(event))) return;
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
    /**
     * Checks whether a keyboard target accepts text input.
     * @param target Event target to inspect.
     * @returns Whether the target is editable.
     */
    const editable = (target: EventTarget | null): boolean => target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    /**
     * Starts Space-assisted canvas panning outside editable controls.
     * @param event Keyboard event.
     */
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || editable(event.target)) return;
      spaceDown.current = true;
      if (modeRef.current === 'canvas') view.classList.add('workspace-viewport-pan');
    };
    /**
     * Ends Space-assisted canvas panning.
     * @param event Keyboard event.
     */
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code !== 'Space') return;
      spaceDown.current = false;
      view.classList.remove('workspace-viewport-pan');
    };
    /**
     * Starts a canvas pan for Space-drag or middle-button drag and captures the pointer.
     * @param event Pointer-down event.
     */
    const onPointerDown = (event: PointerEvent): void => {
      if (modeRef.current !== 'canvas' || fullscreenRef.current || !(spaceDown.current || event.button === 1) || pan.current) return;
      event.preventDefault();
      event.stopPropagation();
      view.setPointerCapture(event.pointerId);
      pan.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
        cameraX: camera.current.x, cameraY: camera.current.y };
    };
    /**
     * Updates the canvas camera during a captured pan.
     * @param event Pointer-move event.
     */
    const onPointerMove = (event: PointerEvent): void => {
      const active = pan.current;
      if (!active || active.pointerId !== event.pointerId) return;
      cameraTween.current?.kill();
      camera.current.x = active.cameraX - (event.clientX - active.startX) / camera.current.zoom;
      camera.current.y = active.cameraY - (event.clientY - active.startY) / camera.current.zoom;
      applyCameraRef.current();
    };
    /**
     * Ends a matching canvas pan and releases capture.
     * @param event Pointer-up or cancellation event.
     */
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

  /**
   * Snapshots the current workspace state for persistence.
   * @returns The current versioned fixed and canvas document.
   */
  const documentOf = (): WorkspaceDocument =>
    ({ version: 2, mode: modeRef.current, fixed: layoutRef.current, canvas: boardRef.current });

  /**
   * Applies a complete document and its mode without recording a revision.
   * @param document Workspace document to show.
   * @param animate Whether to animate the fixed layout.
   */
  const showDocument = (document: WorkspaceDocument, animate: boolean): void => {
    modeRef.current = document.mode;
    boardRef.current = document.canvas;
    setMode(document.mode);
    setCanvas(document.canvas);
    commit(document.fixed, animate);
  };

  /**
   * Slides the old workspace out to the left and the new mode in from the right, fading the canvas grid; a fresh canvas also spreads its panels and zooms out. Publishes the new document.
   * @param next Document to display.
   * @param fresh Whether the canvas is being created for the first time.
   */
  const slideToMode = (next: WorkspaceDocument, fresh: boolean): void => {
    const transition = ++modeTransition.current;
    cameraBeforeModeTransition.current = { ...camera.current };
    const world = canvasRef.current;
    const view = viewportRef.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const half = slideSeconds / 2;
    /**
     * Applies and animates the incoming mode after the outgoing workspace has cleared.
     */
    const arrive = (): void => {
      if (modeTransition.current !== transition) return;
      settling.current = false;
      gsap.delayedCall(reduced ? 0 : half, () => {
        if (modeTransition.current !== transition) return;
        cameraBeforeModeTransition.current = null;
        setTransitioning(false);
      });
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
          if (modeTransition.current !== transition) return;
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
          if (modeTransition.current !== transition) return;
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
    /**
     * Animates the current workspace offscreen before arriving at the new mode.
     */
    const slideOut = (): void => {
      if (modeTransition.current !== transition) return;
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

  /**
   * Starts a workspace mode change when no conflicting interaction is active; project changes are undoable.
   * @param target Requested fixed or canvas mode.
   */
  const switchMode = (target: WorkspaceMode): void => {
    if (settling.current || target === modeRef.current || drag.current || resize.current || fullscreenRef.current) return;
    try {
      const current = documentOf();
      slideToMode(target === 'canvas' ? enterCanvas(current, viewport.width, viewport.height, gap, freshSpread) : leaveCanvas(current),
        target === 'canvas' && !current.canvas);
    } catch (error) {
      reportError(error);
    }
  };
  modeSwitchRef.current = switchMode;

  /**
   * Records a workspace revision and sends it to the Engine without waiting; skips an unchanged fixed gesture.
   * @param original Optional fixed layout from before the gesture.
   */
  const publish = (original?: Layout): void => {
    const active = project.current;
    if (original && JSON.stringify(original) === JSON.stringify(layoutRef.current)) return;
    const document = documentOf();
    const json = JSON.stringify(document);
    if (!active) {
      applicationWorkspace.current = document;
      const edit = recordApplicationWorkspace(applicationState.current, json);
      if (edit) sendApplicationEdit(edit);
      return;
    }
    const revision = recordRevision(active, document, json);
    if (active.id !== previewProject) layoutHub.sendLayout(active.path, revision, json);
  };

  /** Sends a queued projectless workspace edit and reports synchronous transport failures. @param edit Edit selected for transmission. */
  const sendApplicationEdit = (edit: ApplicationWorkspaceEdit): void => {
    try {
      layoutHub.sendApplication(edit.before, edit.layout, edit.epoch, edit.edit);
      window.setTimeout(() => {
        const state = applicationState.current;
        if (!state.pending.some((pending) => pending.edit === edit.edit && pending.epoch === edit.epoch)) return;
        reconcileApplicationWorkspace(state, { layout: '', epoch: 0, edit: 0, error: '' });
        notify({ type: 'error', title: 'Application workspace result delayed',
          description: 'The Engine has not reported the edit; the saved workspace will be reloaded.' });
        try {
          layoutHub.requestApplication();
        } catch (error) {
          reportError(error);
        }
      }, applicationWorkspaceTimeoutMs);
    } catch (error) {
      reportError(error);
      const reset = reconcileApplicationWorkspace(applicationState.current, { layout: '', epoch: 0, edit: 0, error: '' });
      if (reset.error) notify({ type: 'error', title: 'Application workspace', description: reset.error });
      try {
        layoutHub.requestApplication();
      } catch (requestError) {
        reportError(requestError);
      }
    }
  };

  /**
   * Adds or removes a numbered panel in the active mode and publishes project changes. Only the console is available without a project.
   * @param number Panel number from the application menu.
   */
  const togglePanel = (number: number): void => {
    if ((!project.current && number !== 1) || drag.current || resize.current) return;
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

  /** Toggles a built-in settings panel in the current workspace. @param id Panel identity. @param panelType Singleton panel type. */
  const togglePreferences = (id: string, panelType: string): void => {
    if (drag.current || resize.current || fullscreenRef.current || settling.current) return;
    if (panelType === projectPreferencesPanelType && !project.current) return;
    const descriptor = { ...panel(id), panelType };
    try {
      const board = boardRef.current;
      if (modeRef.current === 'canvas' && board) {
        const present = board.panels.find((item) => item.panelType === panelType);
        const next = present
          ? removeCanvasPanel(board, present.id)
          : addCanvasPanel(board, descriptor, camera.current.x + 40 + 30 * (board.panels.length % 8),
            camera.current.y + 40 + 30 * (board.panels.length % 8));
        boardRef.current = next;
        setCanvas(next);
      } else {
        const present = layoutRef.current.root && layoutPanels(layoutRef.current.root)
          .find((item) => item.panelType === panelType);
        const next = present ? removePanel(layoutRef.current, present.id)
          : insertPanelAtEdge(layoutRef.current, descriptor, 'left', `preview-split-${nextId.current++}`);
        commit(next, true, present ? null : id);
      }
      publish();
    } catch (error) {
      reportError(error);
    }
  };
  const preferencesRef = useRef(togglePreferences);
  preferencesRef.current = togglePreferences;

  useEffect(() => layoutHub.subscribe((next) => {
    if (fullscreenRef.current) leaveFullscreen();
    const previous = project.current;
    if (previous) previous.document = documentOf();
    else applicationWorkspace.current = documentOf();
    let loaded = next ? defaultWorkspace() : applicationWorkspace.current;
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
      // A project with no saved layout starts from the default one. Recording it as the first revision gives the first edit something to undo to.
      if (!next.layout && state.latest === 0) {
        const json = JSON.stringify(loaded);
        const revision = recordRevision(state, loaded, json);
        if (next.id !== previewProject) layoutHub.sendLayout(next.path, revision, json);
      }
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

  /** Cancels an in-progress gesture or mode transition before showing an authoritative workspace. */
  const cancelForApplicationRestore = (): void => {
    const interrupted = !!(drag.current || resize.current || canvasGesture.current || cameraBeforeModeTransition.current);
    if (drag.current) {
      const active = drag.current;
      drag.current = null;
      releaseCapture(active.capture, active.pointerId);
      setDraggedId(null);
    }
    if (resize.current) {
      const active = resize.current;
      resize.current = null;
      finishContentResize();
      releaseCapture(active.capture, active.pointerId);
    }
    if (canvasGesture.current) {
      const active = canvasGesture.current;
      canvasGesture.current = null;
      if (active.handle) finishContentResize();
      releaseCapture(active.capture, active.pointerId);
    }
    modeTransition.current++;
    settling.current = false;
    setTransitioning(false);
    cameraTween.current?.kill();
    if (cameraBeforeModeTransition.current) {
      camera.current = cameraBeforeModeTransition.current;
      cameraBeforeModeTransition.current = null;
    }
    if (canvasRef.current) {
      gsap.killTweensOf(canvasRef.current);
      gsap.set(canvasRef.current, { autoAlpha: 1 });
    }
    if (viewportRef.current) {
      gsap.killTweensOf(viewportRef.current);
      viewportRef.current.style.setProperty('--grid-alpha', '1');
    }
    if (fullscreenRef.current) leaveFullscreen();
    if (interrupted)
      notify({ type: 'error', title: 'Workspace changed',
        description: 'The current gesture was cancelled because the application workspace was restored.' });
  };

  useEffect(() => layoutHub.subscribeApplication((snapshot) => {
    if (previewMode) return;
    try {
      if (!snapshot.epoch && !snapshot.error && pendingHistory.current.size) {
        pendingHistory.current.clear();
        for (const state of projects.current.values()) state.pending = false;
        notify({ type: 'error', title: 'History interrupted',
          description: 'History results were interrupted by an Engine reconnection.' });
      }
      const update = reconcileApplicationWorkspace(applicationState.current, snapshot);
      if (update.error)
        notify({ type: 'error', title: 'Application workspace', description: update.error });
      if (update.refresh) layoutHub.requestApplication();
      if (update.layout !== null) {
        const document = parseWorkspace(JSON.parse(update.layout));
        applicationWorkspace.current = document;
        if (!project.current) {
          cancelForApplicationRestore();
          nextId.current = nextSplitNumber(document.fixed);
          showDocument(document, false);
          applyCameraRef.current();
        }
      }
      for (const edit of update.send) {
        if (applicationState.current.epoch !== edit.epoch) break;
        sendApplicationEdit(edit);
      }
    } catch (error) {
      reportError(error);
    }
  }), []);

  // Applies the Engine's answer to an undo or redo, unless the user has moved on since asking.
  useEffect(() => layoutHub.subscribeRestored((restored) => {
    const pending = pendingHistory.current.get(restored.requestId);
    if (restored.requestId !== 0) {
      if (!pending || pending.projectId !== restored.id || pending.fromRevision !== restored.fromRevision) return;
      pendingHistory.current.delete(restored.requestId);
      pending.waiting = false;
      const state = projects.current.get(restored.id);
      if (state) state.pending = false;
      if (restored.error) {
        notify({ type: 'error', title: `Could not ${pending.direction}`, description: restored.error });
        buttonVariantHub.refresh();
        return;
      }
      if (!restored.changed) {
        if ((project.current?.id ?? '') === pending.projectId)
          notify({ type: 'error', title: `Nothing left to ${pending.direction}` });
        return;
      }
      if (restored.domain === applicationWorkspaceDomain) {
        try {
          const document = parseWorkspace(JSON.parse(restored.payload));
          if (restored.applicationEpoch !== pending.applicationEpoch ||
              !restoreApplicationWorkspace(applicationState.current, restored.applicationEpoch,
                                           pending.applicationVersion, restored.payload)) {
            layoutHub.requestApplication();
            return;
          }
          applicationWorkspace.current = document;
          if (!project.current) {
            cancelForApplicationRestore();
            nextId.current = nextSplitNumber(document.fixed);
            showDocument(document, true);
            applyCameraRef.current();
          }
        } catch (error) {
          reportError(error);
        }
        return;
      }
      if (restored.styleRegistry || restored.workbenchColumns) {
        try {
          if (!restored.styleRegistry || !restored.workbenchColumns ||
              restored.applicationEpoch !== pending.styleEpoch || restored.applicationEpoch !== pending.workbenchEpoch ||
              !restoreComparisonHistory(restored.styleRegistry, restored.workbenchColumns, pending.styleEpoch,
                pending.styleEdit, pending.workbenchVersion))
            throw new Error('The restored layers could not replace newer or unsaved local styles and slots.');
        } catch (error) {
          reportError(error);
        }
        return;
      }
      if (restored.domain === 'application:styles') {
        try {
          if (restored.applicationEpoch !== pending.styleEpoch ||
              !buttonVariantHub.restoreHistory(restored.payload, pending.styleEpoch, pending.styleEdit))
            notify({ type: 'error', title: 'Style history changed',
              description: 'The restored styles could not replace newer or unsaved local edits.' });
        } catch (error) {
          reportError(error);
        }
        return;
      }
      if (restored.domain === 'application:style-workbench') {
        if (restored.applicationEpoch !== pending.workbenchEpoch ||
            !styleWorkbenchHub.restoreHistory(restored.payload, pending.workbenchEpoch, pending.workbenchVersion))
          notify({ type: 'error', title: 'Style workbench history changed',
            description: 'The restored columns could not replace newer or unsaved workbench changes.' });
        return;
      }
      if (restored.domain !== layoutDomain) return;
    }
    const state = projects.current.get(restored.id);
    if (!state) return;
    try {
      const answersCurrent = state.revision === restored.fromRevision;
      const loaded = applyRestored(state, restored, (json) => parseWorkspace(JSON.parse(json)));
      if (!loaded && !restored.changed && answersCurrent && project.current === state)
        notify({ type: 'error', title: `Nothing left to ${state.direction}` });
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
    const revisions = revisionsToSend(state, requested);
    for (const [revision, json] of revisions) layoutHub.sendLayout(state.path, revision, json);
  }), []);

  /**
   * Requests an Engine undo or redo and clears the pending guard after a timeout.
   * @param direction History direction to request.
   */
  const stepHistory = (direction: 'undo' | 'redo'): void => {
    const active = project.current;
    if (active?.id === previewProject || [...pendingHistory.current.values()].some((request) => request.waiting) ||
        drag.current || resize.current ||
        canvasGesture.current || settling.current) return;
    if (pendingHistory.current.size >= maxOutstandingHistoryRequests) {
      notify({ type: 'error', title: `Could not ${direction}`,
        description: 'Too many history results are outstanding. Reconnect to the Engine before trying again.' });
      return;
    }
    if (!applicationState.current.epoch) {
      notify({ type: 'error', title: `Could not ${direction}`, description: 'Application workspace is still synchronizing.' });
      return;
    }
    const styles = buttonVariantHub.historyState();
    const styleEpoch = !styles.dirty && styles.epoch === applicationState.current.epoch ? styles.epoch : 0;
    const workbench = styleWorkbenchHub.historyState();
    const workbenchEpoch = !workbench.dirty && workbench.epoch === applicationState.current.epoch ? workbench.epoch : 0;
    const pending: PendingHistory = { id: ++nextHistoryRequest.current, projectId: active?.id ?? '',
      fromRevision: active?.revision ?? 0, applicationEpoch: applicationState.current.epoch,
      applicationVersion: applicationState.current.version, styleEpoch, styleEdit: styles.edit,
      workbenchEpoch, workbenchVersion: workbench.version,
      direction, waiting: true };
    pendingHistory.current.set(pending.id, pending);
    if (active) {
      active.pending = true;
      active.direction = direction;
    }
    window.setTimeout(() => {
      if (!pendingHistory.current.has(pending.id) || !pending.waiting) return;
      pending.waiting = false;
      if (active) active.pending = false;
      notify({ type: 'error', title: `${direction === 'undo' ? 'Undo' : 'Redo'} result delayed`,
        description: 'The Engine has not reported the result yet.' });
    }, historyTimeoutMs);
    layoutHub.sendStep(pending.projectId, direction, pending.fromRevision, pending.id, pending.styleEpoch,
      styleEpoch ? styles.contents : '', workbenchEpoch, workbenchEpoch ? workbench.columns : '');
  };
  const stepRef = useRef(stepHistory);
  stepRef.current = stepHistory;

  useEffect(() => window.frayBridge?.onHistoryStep((direction) => {
    // Unfinished text keeps native undo; saved property values use shared history.
    const focused = document.activeElement;
    const savedPropertyInput = focused instanceof HTMLInputElement &&
      focused.matches('.style-editor-property-css-input, .style-editor-property-font-input') &&
      focused.closest('[data-property-key]')?.getAttribute('data-property-draft') === 'false';
    if (focused instanceof HTMLElement && (focused.isContentEditable || focused instanceof HTMLTextAreaElement ||
        (focused instanceof HTMLInputElement && !savedPropertyInput && /^(text|search|url|tel|email|password|number)$/.test(focused.type))))
      document.execCommand(direction);
    else stepRef.current(direction);
  }), []);

  useEffect(() => window.frayBridge?.onTogglePanel((number) => toggleRef.current(number)), []);
  useEffect(() => window.frayBridge?.onApplicationPreferences(() =>
    preferencesRef.current('Application Preferences', applicationPreferencesPanelType)), []);
  useEffect(() => window.frayBridge?.onStyleEditor(() =>
    preferencesRef.current('Style Editor', styleEditorPanelType)), []);
  useEffect(() => window.frayBridge?.onProjectPreferences(() =>
    preferencesRef.current('Project Preferences', projectPreferencesPanelType)), []);

  useEffect(() => {
    setConsoleRevealer(() => {
      if (fullscreenRef.current && fullscreenRef.current !== 'Panel 1') leaveFullscreenRef.current();
      const open = modeRef.current === 'canvas' && boardRef.current
        ? boardRef.current.panels.some((item) => item.id === 'Panel 1')
        : layoutPanelIds(layoutRef.current).includes('Panel 1');
      if (!open) toggleRef.current(1);
    });
    return () => setConsoleRevealer(undefined);
  }, []);

  useEffect(() => {
    const panels = mode === 'canvas' && canvas ? canvas.panels : layout.root ? layoutPanels(layout.root) : [];
    const visible = panels.map((item) => /^Panel (\d+)$/.exec(item.id))
      .flatMap((match) => match ? [Number(match[1])] : []);
    window.frayBridge?.reportPanelMenu(hasProject, visible, panels.some((item) => item.panelType === styleEditorPanelType));
  }, [layout, mode, canvas, hasProject]);

  useEffect(() => workspaceHub.announceStatus({ mode, enabled: true, fullscreen: fullscreenId !== null }), [mode, fullscreenId]);
  useEffect(() => workspaceHub.subscribeModeRequests((requested) => modeSwitchRef.current(requested)), []);

  /**
   * Finishes active gestures after blur or lost capture, restoring or publishing as appropriate. A non-cancelled overdrag keeps its edge snap.
   * @param restoreResize Restore the original fixed layout instead of keeping a resize.
   * @param cancelled Whether a cancelled drag should be restored instead of edge-snapped.
   */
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
      finishContentResize();
      releaseCapture(active.capture, active.pointerId);
      if (restoreResize) commit(active.original);
      // A resize that ends without a pointerup (lost capture, blur) keeps its size, so it is still one gesture.
      else publish(active.original);
    }
  };

  useEffect(() => {
    /**
     * Finishes active workspace gestures when the window loses focus.
     */
    const onBlur = () => endInteractions(false);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
    };
  });

  /**
   * Raises a canvas panel in the local stacking order; the next published gesture saves it.
   * @param id Panel identifier.
   */
  const raisePanel = (id: string): void => {
    const board = boardRef.current;
    if (modeRef.current !== 'canvas' || !board || spaceDown.current || canvasPaintOrder(board).at(-1)?.id === id) return;
    const next = raiseCanvasPanel(board, id);
    boardRef.current = next;
    setCanvas(next);
  };

  /**
   * Captures a pointer to begin a canvas panel drag or resize.
   * @param panelId Panel to manipulate.
   * @param handle Resize edge or corner, or null for a drag.
   * @param event Pointer-down event.
   */
  const startCanvasGesture = (panelId: string, handle: ResizeHandle | null,
    event: React.PointerEvent<HTMLElement>): void => {
    const board = boardRef.current;
    if (event.button !== 0 || !event.isPrimary || !board || settling.current || canvasGesture.current || spaceDown.current ||
        fullscreenRef.current) return;
    const displayedHeight = panelRects.find((rect) => rect.id === panelId)?.height;
    if (displayedHeight === undefined) throw new Error(`Missing geometry for panel "${panelId}".`);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (handle) setRelaxContentMinimums(true);
    canvasGesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      original: board, capture: event.currentTarget, panelId, handle, moved: false, displayedHeight };
    if (handle) event.preventDefault();
  };

  /**
   * Moves or resizes a canvas panel after the drag threshold, using camera zoom to convert pointer deltas.
   * @param event Pointer-move event.
   */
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
      const panelElement = panelRefs.current.get(active.panelId);
      const editor = panelElement?.querySelector<HTMLElement>('.style-editor-comparison');
      const width = Math.min(start.maxWidth ?? Infinity, Math.max(start.minWidth,
        start.width + (active.handle?.includes('w') ? -dx : active.handle?.includes('e') ? dx : 0)));
      const narrow = panelElement && editor && editor.clientWidth + width - panelElement.offsetWidth <= 560;
      const minimum = narrow ? 0 : contentMinimums.get(active.panelId) ?? 0;
      const next = active.handle ? resizeCanvasPanel(active.original, active.panelId, active.handle, dx, dy,
        Math.min(start.maxHeight ?? Infinity, minimum), active.displayedHeight)
        : moveCanvasPanel(active.original, active.panelId, start.x + dx, start.y + dy);
      boardRef.current = next;
      setCanvas(next);
    } catch (error) {
      reportError(error);
    }
  };

  /**
   * Releases capture and publishes a changed canvas drag or resize as one undo step; raising alone is not a step.
   */
  const endCanvasGesture = (): void => {
    const active = canvasGesture.current;
    if (!active) return;
    canvasGesture.current = null;
    if (active.handle) finishContentResize();
    releaseCapture(active.capture, active.pointerId);
    if (boardRef.current && !sameCanvas(active.original, boardRef.current)) publish();
  };

  /**
   * Ends the matching captured canvas gesture on cancellation or lost capture.
   * @param event Pointer event identifying the capture.
   */
  const cancelCanvasGesture = (event: React.PointerEvent<HTMLElement>): void => {
    if (canvasGesture.current?.pointerId === event.pointerId && canvasGesture.current.capture === event.currentTarget)
      endCanvasGesture();
  };

  /**
   * Tests whether a point lies inside a rectangle, excluding its right and bottom edges.
   * @param x Point x coordinate.
   * @param y Point y coordinate.
   * @param rect Rectangle in the same coordinate space.
   * @returns Whether the point is inside.
   */
  const inside = (x: number, y: number, rect: { x: number; y: number; width: number; height: number }): boolean =>
    x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

  /**
   * Clamps overdrags at the window edge or title bar to the nearest workspace edge.
   * @param event Pointer position in client pixels.
   * @param rect Workspace viewport bounds in client pixels.
   * @returns The effective client-coordinate drag point.
   */
  const dragPoint = (event: React.PointerEvent, rect: DOMRect): { x: number; y: number } => {
    if (!atWindowEdge(event) && event.clientY >= rect.top) return { x: event.clientX, y: event.clientY };
    return {
      x: Math.min(Math.max(event.clientX, rect.left), rect.right - 1),
      y: Math.min(Math.max(event.clientY, rect.top), rect.bottom - 1),
    };
  };

  /**
   * Animates a dragged panel back and restores its original fixed layout.
   * @param active Gesture containing the original layout and panel identifier.
   */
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

  /**
   * Finds the panel under a point and its nearest edge.
   * @param x Workspace x coordinate in pixels.
   * @param y Workspace y coordinate in pixels.
   * @param sourceId Dragged panel identifier to exclude.
   * @param panels Candidate panel rectangles in workspace pixels.
   * @returns Target panel and side, or null when none is hit.
   */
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

  /**
   * Starts a fixed panel drag or delegates to a canvas gesture, capturing the pointer.
   * @param id Panel to drag.
   * @param event Handle pointer-down event.
   */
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

  /**
   * Updates a panel drag, snapping to fixed layout edges, dividers or panels, or moves it on canvas.
   * @param event Handle pointer-move event.
   */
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

  /**
   * Completes a panel drag, restoring invalid drops and publishing changed layouts.
   * @param event Handle pointer-up event.
   */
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

  /**
   * Handles cancellation or lost capture for a panel drag.
   * @param event Handle pointer event.
   */
  const cancelDrag = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (canvasGesture.current) {
      cancelCanvasGesture(event);
      return;
    }
    if (drag.current?.pointerId === event.pointerId && drag.current.capture === event.currentTarget)
      endInteractions(false, event.type === 'pointercancel');
  };

  /**
   * Starts a fixed divider resize and captures the pointer.
   * @param split Split being resized.
   * @param event Divider pointer-down event.
   */
  const startResize = (split: LayoutSplit, event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !event.isPrimary || drag.current || resize.current || fullscreenRef.current) return;
    const first = rects.get(split.first.id);
    if (!first) throw new Error(`Missing geometry for split "${split.id}".`);
    setRelaxContentMinimums(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    resize.current = { pointerId: event.pointerId, splitId: split.id, direction: split.direction,
      firstId: split.first.id,
      start: split.direction === 'horizontal' ? event.clientX : event.clientY,
      dividerStart: split.direction === 'horizontal' ? first.x + first.width : first.y + first.height,
      original: layoutRef.current, capture: event.currentTarget };
    event.preventDefault();
  };

  /**
   * Resizes the active fixed split; Alt changes resize behavior and errors restore the original layout.
   * @param event Divider pointer-move event.
   */
  const moveResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = resize.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const coordinate = active.direction === 'horizontal' ? event.clientX : event.clientY;
    try {
      const current = measureLayout(layoutRef.current, viewport.width, viewport.height, gap, usableMinimums);
      const first = [...current.panels, ...current.splits].find((rect) => rect.id === active.firstId);
      if (!first) throw new Error(`Missing geometry for split "${active.splitId}".`);
      const firstStart = active.direction === 'horizontal' ? first.x : first.y;
      const requestedSize = active.dividerStart + coordinate - active.start - firstStart;
      commit(resizeSplit(layoutRef.current, active.splitId, requestedSize,
        viewport.width, viewport.height, gap, event.altKey, usableMinimums));
    } catch (error) {
      endInteractions(true);
      reportError(error);
    }
  };

  /**
   * Releases the divider pointer and publishes the completed resize.
   * @param event Divider pointer-up event.
   */
  const endResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = resize.current;
    if (!active || active.pointerId !== event.pointerId) return;
    resize.current = null;
    finishContentResize();
    releaseCapture(active.capture, active.pointerId);
    publish(active.original);
  };

  /**
   * Finishes a divider resize after cancellation or lost capture.
   * @param event Divider pointer event.
   */
  const cancelResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (resize.current?.pointerId === event.pointerId && resize.current.capture === event.currentTarget)
      endInteractions(false);
  };

  /**
   * Resizes a fixed split by 10 pixels with arrow keys and publishes the result.
   * @param split Split to resize.
   * @param event Divider keyboard event; Alt changes resize behavior.
   */
  const resizeWithKey = (split: LayoutSplit, event: React.KeyboardEvent<HTMLDivElement>): void => {
    const horizontal = split.direction === 'horizontal';
    const delta = event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? -10
      : event.key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? 10 : 0;
    if (!delta) return;
    event.preventDefault();
    setRelaxContentMinimums(true);
    const first = rects.get(split.first.id);
    if (!first) throw new Error(`Missing geometry for split "${split.id}".`);
    try {
      const minimums = new Map(usableMinimums);
      for (const [id] of minimums) {
        const editor = panelRefs.current.get(id)?.querySelector<HTMLElement>('.style-editor-comparison');
        if (editor && editor.clientWidth <= 560) minimums.delete(id);
      }
      commit(resizeSplit(layoutRef.current, split.id, (horizontal ? first.width : first.height) + delta,
        viewport.width, viewport.height, gap, event.altKey, minimums));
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
              <PanelMinimumHeightContext.Provider value={(minimum) => reportMinimum(rect.id, minimum)}>
              <Panel title={panelKindOf(panelTypes.get(rect.id)).title(rect.id)}
                front={panelKindOf(panelTypes.get(rect.id)).front} back={panelKindOf(panelTypes.get(rect.id)).back} flipLabels={panelKindOf(panelTypes.get(rect.id)).flipLabels} flipIcons={panelKindOf(panelTypes.get(rect.id)).flipIcons} showMenu={panelKindOf(panelTypes.get(rect.id)).showMenu} canFlip={mode !== 'canvas' && panelKindOf(panelTypes.get(rect.id)).canFlip !== false} canFullscreen={mode === 'canvas' || panelRects.length > 1} fullscreen={fullscreenId === rect.id}
                onToggleFullscreen={() => toggleFullscreen(rect.id)} onHandlePointerDown={(event) => startDrag(rect.id, event)}
                onHandlePointerMove={moveDrag} onHandlePointerUp={endDrag}
                onHandlePointerCancel={cancelDrag} onHandleLostPointerCapture={cancelDrag} />
              </PanelMinimumHeightContext.Provider>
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
              onKeyDown={(event) => resizeWithKey(split, event)} onBlur={finishContentResize} />
          ))}
        </div>
      </div>
      <button type="button" className={`return-to-origin${showReturn ? ' return-to-origin-visible' : ''}`}
        tabIndex={showReturn ? 0 : -1} aria-hidden={!showReturn} disabled={transitioning}
        onClick={returnToOrigin}>Return to origin</button>
    </main>
  );
}
