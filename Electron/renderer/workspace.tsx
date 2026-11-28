import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gsap } from 'gsap';
import Panel from './panel';
import { measureLayout, movePanel, movePanelToDivider, movePanelToEdge, rebaseViewport, resizeSplit,
  type Layout, type LayoutGeometry, type LayoutNode, type LayoutRect,
  type LayoutSide, type LayoutSplit } from './layout_model';
import { useNotifications } from './notifications';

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

interface Drag {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  original: Layout;
  moved: boolean;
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

function releaseCapture(element: Element, pointerId: number): void {
  if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
}

export default function Workspace(): React.JSX.Element {
  const [layout, setLayout] = useState(initialLayout);
  const layoutRef = useRef(layout);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const previousViewport = useRef<{ width: number; height: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const panelRefs = useRef(new Map<string, HTMLDivElement>());
  const dividerRefs = useRef(new Map<string, HTMLDivElement>());
  const mounted = useRef(new Set<string>());
  const animateNext = useRef(false);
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
    const position = (key: string, element: HTMLElement | undefined, rect: LayoutRect) => {
      if (!element) return;
      live.add(key);
      gsap.killTweensOf(element);
      const properties = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      if (animate && mounted.current.has(key))
        gsap.to(element, { ...properties, duration: 0.25, ease: 'power2.inOut', overwrite: true });
      else gsap.set(element, properties);
    };
    for (const rect of geometry.panels) position(`panel:${rect.id}`, panelRefs.current.get(rect.id), rect);
    for (const split of splitNodes) {
      const outer = rects.get(split.id);
      const first = rects.get(split.first.id);
      if (!outer || !first) throw new Error(`Missing geometry for split "${split.id}".`);
      const horizontal = split.direction === 'horizontal';
      position(`split:${split.id}`, dividerRefs.current.get(split.id), {
        id: split.id,
        x: horizontal ? first.x + first.width + (gap - dividerHitSize) / 2 : outer.x,
        y: horizontal ? outer.y : first.y + first.height + (gap - dividerHitSize) / 2,
        width: horizontal ? dividerHitSize : outer.width,
        height: horizontal ? outer.height : dividerHitSize,
      });
    }
    mounted.current = live;
    animateNext.current = false;
  }, [geometry, rects, splitNodes]);

  const commit = (next: Layout, animate = false): void => {
    measureLayout(next, viewport.width, viewport.height, gap);
    animateNext.current = animate;
    layoutRef.current = next;
    setLayout(next);
  };

  const reportError = (error: unknown): void => {
    notify({ type: 'error', title: 'Unable to update layout',
      description: error instanceof Error ? error.message : String(error) });
  };

  const endInteractions = (restoreResize: boolean): void => {
    if (drag.current) {
      const active = drag.current;
      drag.current = null;
      releaseCapture(active.capture, active.pointerId);
      setDraggedId(null);
      restoreDrag(active);
    }
    if (resize.current) {
      const active = resize.current;
      resize.current = null;
      releaseCapture(active.capture, active.pointerId);
      if (restoreResize) commit(active.original);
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
    if (event.button !== 0 || !event.isPrimary || drag.current || resize.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      original: layoutRef.current, moved: false, invalidTarget: null, dividerLock: null,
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
    const x = event.clientX - canvasRect.x;
    const y = event.clientY - canvasRect.y;
    const current = measureLayout(layoutRef.current, viewport.width, viewport.height, gap);
    const source = current.panels.find((rect) => rect.id === active.id);
    if (!source) throw new Error(`Missing geometry for panel "${active.id}".`);
    const viewRect = view.getBoundingClientRect();
    if (!inside(event.clientX, event.clientY, viewRect)) {
      active.invalidTarget = null;
      return;
    }
    const edges: [LayoutSide, number][] = [
      ['left', event.clientX - viewRect.left], ['right', viewRect.right - event.clientX],
      ['top', event.clientY - viewRect.top], ['bottom', viewRect.bottom - event.clientY],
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
          commit(next, true);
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
      active.beforePanelSnap = { layout: layoutRef.current, geometry: current };
      active.invalidTarget = null;
      commit(next, true);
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
    if (active.moved && (!view || !inside(event.clientX, event.clientY, view.getBoundingClientRect())))
      restoreDrag(active);
  };

  const cancelDrag = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (drag.current?.pointerId === event.pointerId && drag.current.capture === event.currentTarget)
      endInteractions(false);
  };

  const startResize = (split: LayoutSplit, event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !event.isPrimary || drag.current || resize.current) return;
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
              <Panel title={rect.id} onHandlePointerDown={(event) => startDrag(rect.id, event)}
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
