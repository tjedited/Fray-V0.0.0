import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gsap } from 'gsap';
import Panel from './panel';
import { entryStartRects, movedPanel, squeezeToward, sameArrangement, insertPanelAtEdge, layoutPanelIds, measureLayout, movePanel, movePanelToDivider, movePanelToEdge,
  parseLayout, rebaseViewport, removePanel, resizeSplit, type Layout, type LayoutGeometry, type LayoutNode, type LayoutRect,
  type LayoutSide, type LayoutSplit } from './layout_model';
import { useNotifications } from './notifications';
import { layoutHub } from './layout_hub';
import { applyRestored, newProjectState, recordRevision, revisionsToSend } from './project_state';
import type { ProjectState } from './project_state';

const gap = 8;
const dividerHitSize = 14;
const dividerSnapDistance = 18;
const dividerReleaseDistance = 36;
const edgeSnapDistance = 24;
const panel = (id: string) => ({
  kind: 'panel' as const, id, panelType: 'preview', minWidth: 200, minHeight: 120,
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

const emptyLayout: Layout = { version: 1, root: null };
const previewProject = 'preview';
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
  const [layout, setLayout] = useState(previewMode ? initialLayout : emptyLayout);
  const layoutRef = useRef(layout);
  const [hasProject, setHasProject] = useState(previewMode);
  const project = useRef<ProjectState | null>(previewMode ? newProjectState(previewProject, previewProject) : null);
  const projects = useRef(new Map<string, ProjectState>(project.current ? [[previewProject, project.current]] : []));
  const toggleRef = useRef<(panel: number) => void>(() => undefined);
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
    const canvasRect = { x: 0, y: 0, width: geometry.width, height: geometry.height };
    for (const rect of geometry.panels)
      position(`panel:${rect.id}`, panelRefs.current.get(rect.id),
        fullscreenRef.current === rect.id ? { ...rect, ...canvasRect } : rect, starts.get(rect.id));
    for (const split of splitNodes) {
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
    mounted.current = live;
    animateNext.current = false;
  }, [geometry, rects, splitNodes]);

  // Puts every panel and divider back as the layout places them, without animating.
  const leaveFullscreen = (): void => {
    fullscreenAnimation.current?.kill();
    fullscreenAnimation.current = null;
    fullscreenRef.current = null;
    setFullscreenId(null);
    for (const [id, element] of panelRefs.current) {
      const rect = rects.get(id);
      gsap.set(element, rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: 1,
        clearProps: 'zIndex' } : { autoAlpha: 1, clearProps: 'zIndex' });
    }
    gsap.set([...dividerRefs.current.values()], { autoAlpha: 1 });
  };

  // Fullscreen is not part of the saved layout. The panel grows toward the viewport while the others shrink away,
  // then cuts to a slightly smaller centered rect with the others gone and finishes growing. Leaving plays it back.
  const toggleFullscreen = (panelId: string): void => {
    const element = panelRefs.current.get(panelId);
    const slot = rects.get(panelId);
    if (!element || !slot || drag.current || resize.current) return;
    const opening = fullscreenRef.current !== panelId;
    const full = { x: 0, y: 0, width: geometry.width, height: geometry.height };
    // The panel and its neighbours move as if the splits above it were dragged toward it, which is what a resize
    // does, so the neighbours stretch to fill whatever the others give up.
    let squeezedRects = new Map<string, LayoutRect>();
    try {
      squeezedRects = new Map(measureLayout(squeezeToward(layoutRef.current, panelId, fullscreenGrowFraction),
        viewport.width, viewport.height, gap).panels.map((rect) => [rect.id, rect]));
    } catch {
      // Without a squeezed layout the panels simply keep their slots until the cut.
    }
    const box = (rect: LayoutRect): { x: number; y: number; width: number; height: number } =>
      ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    const squeezed = (id: string, rect: LayoutRect) => box(squeezedRects.get(id) ?? rect);
    const grown = squeezed(panelId, slot);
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
      .flatMap(([id, other]) => { const rect = rects.get(id); return rect ? [{ id, element: other, rect }] : []; });
    const dividers = [...dividerRefs.current.values()];
    fullscreenAnimation.current?.kill();
    fullscreenRef.current = opening ? panelId : null;
    setFullscreenId(opening ? panelId : null);
    const half = fullscreenHalfSeconds;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.set(element, opening ? { ...full, zIndex: 2 } : { x: slot.x, y: slot.y, width: slot.width,
        height: slot.height, clearProps: 'zIndex' });
      for (const { element: other, rect } of others)
        gsap.set(other, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, autoAlpha: opening ? 0 : 1 });
      gsap.set(dividers, { autoAlpha: opening ? 0 : 1 });
      return;
    }
    const timeline = gsap.timeline({ onComplete: () => { fullscreenAnimation.current = null; } });
    timeline.set(element, { zIndex: 2 });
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
        .set(element, { clearProps: 'zIndex' });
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

  // Called once per finished gesture; sends the whole layout and does not wait for the Engine.
  const publish = (original?: Layout): void => {
    const active = project.current;
    if (!active || (original && JSON.stringify(original) === JSON.stringify(layoutRef.current))) return;
    const json = JSON.stringify(layoutRef.current);
    const revision = recordRevision(active, layoutRef.current, json);
    if (active.id !== previewProject) layoutHub.sendLayout(active.path, revision, json);
  };

  const togglePanel = (number: number): void => {
    if (!project.current || drag.current || resize.current) return;
    const id = `Panel ${number}`;
    try {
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
    if (previous) previous.layout = layoutRef.current;
    let loaded = emptyLayout;
    if (next) {
      let state = projects.current.get(next.id);
      if (state) {
        state.path = next.path;
        loaded = state.layout;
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
            loaded = parseLayout(JSON.parse(next.layout));
            state.revision = Number.isSafeInteger(next.headRevision) ? next.headRevision : 0;
            state.saved.set(state.revision, next.layout);
          } catch (error) {
            reportError(error);
          }
        }
      }
      state.layout = loaded;
      state.latest = Math.max(state.latest, next.latestRevision);
      project.current = state;
    } else project.current = null;
    nextId.current = nextSplitNumber(loaded);
    animateNext.current = false;
    layoutRef.current = loaded;
    setLayout(loaded);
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
      const loaded = applyRestored(state, restored, (json) => parseLayout(JSON.parse(json)));
      if (!loaded || project.current !== state) return;
      nextId.current = nextSplitNumber(loaded);
      // A panel that comes back through undo or redo spawns like any other, and one a drag moved lands like a drag.
      const before = layoutPanelIds(layoutRef.current);
      const added = layoutPanelIds(loaded).find((id) => !before.includes(id));
      const moved = added ? null : movedPanel(layoutRef.current, loaded);
      commitRef.current(loaded, true, added ?? moved, !!moved);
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
    const visible = layoutPanelIds(layout).map((id) => /^Panel (\d+)$/.exec(id))
      .flatMap((match) => match ? [Number(match[1])] : []);
    window.frayBridge?.reportPanelMenu(hasProject, visible);
  }, [layout, hasProject]);

  // Releasing outside the window may arrive as a lost capture or blur rather than pointerup;
  // the drop then keeps the edge snap the overdrag produced.
  const endInteractions = (restoreResize: boolean, cancelled = false): void => {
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
    if (event.button !== 0 || !event.isPrimary || drag.current || resize.current || fullscreenRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      original: layoutRef.current, moved: false, overdragged: false, invalidTarget: null, dividerLock: null,
      beforePanelSnap: null, capture: event.currentTarget };
  };

  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>): void => {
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
      <div ref={viewportRef} className="workspace-viewport" aria-label="Panel workspace" tabIndex={0}>
        <div ref={canvasRef} className="workspace-canvas" style={{ width: geometry.width, height: geometry.height }}>
          {[...geometry.panels].sort((a, b) => a.id.localeCompare(b.id)).map((rect) => (
            <div key={rect.id} className={`workspace-panel${draggedId === rect.id ? ' workspace-panel-dragging' : ''}`} data-panel-id={rect.id}
              ref={(element) => { if (element) panelRefs.current.set(rect.id, element); else panelRefs.current.delete(rect.id); }}>
              <Panel title={rect.id} fullscreen={fullscreenId === rect.id}
                onToggleFullscreen={() => toggleFullscreen(rect.id)} onHandlePointerDown={(event) => startDrag(rect.id, event)}
                onHandlePointerMove={moveDrag} onHandlePointerUp={endDrag}
                onHandlePointerCancel={cancelDrag} onHandleLostPointerCapture={cancelDrag} />
            </div>
          ))}
          {splitNodes.map((split) => (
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
    </main>
  );
}
