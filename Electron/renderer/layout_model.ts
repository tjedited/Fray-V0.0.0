import { singletonPanelTypes } from './panel_types.ts';

export type LayoutSide = 'left' | 'right' | 'top' | 'bottom';

export interface LayoutPanel {
  kind: 'panel';
  id: string;
  panelType: string;
  minWidth: number;
  minHeight: number;
  maxWidth: number | null;
  maxHeight: number | null;
}

export interface LayoutSplit {
  kind: 'split';
  id: string;
  direction: 'horizontal' | 'vertical';
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = LayoutPanel | LayoutSplit;

export interface Layout {
  version: 1;
  root: LayoutNode | null;
}

export interface PanelPlacement {
  targetId: string;
  side: LayoutSide;
  splitId: string;
}

interface Bounds {
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
}

export interface LayoutRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutGeometry {
  width: number;
  height: number;
  panels: LayoutRect[];
  splits: LayoutRect[];
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function keys(value: Record<string, unknown>, expected: string[], label: string): void {
  if (Object.keys(value).some((key) => !expected.includes(key)))
    throw new Error(`${label} contains an unknown field.`);
}

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0)
    throw new Error(`${label} must be a non-empty string.`);
  return value;
}

function minimumNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error(`${label} must be a non-negative finite number.`);
  return value;
}

function nonnegativeNumber(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`${label} must be a non-negative finite number.`);
}

function bounds(node: LayoutNode, gap: number): Bounds {
  if (node.kind === 'panel') {
    return {
      minWidth: node.minWidth, minHeight: node.minHeight,
      maxWidth: node.maxWidth ?? Infinity, maxHeight: node.maxHeight ?? Infinity,
    };
  }
  const first = bounds(node.first, gap);
  const second = bounds(node.second, gap);
  const combined = node.direction === 'horizontal'
    ? {
      minWidth: first.minWidth + second.minWidth + gap,
      minHeight: Math.max(first.minHeight, second.minHeight),
      maxWidth: first.maxWidth + second.maxWidth + gap,
      maxHeight: Math.min(first.maxHeight, second.maxHeight),
    }
    : {
      minWidth: Math.max(first.minWidth, second.minWidth),
      minHeight: first.minHeight + second.minHeight + gap,
      maxWidth: Math.min(first.maxWidth, second.maxWidth),
      maxHeight: first.maxHeight + second.maxHeight + gap,
    };
  if (!Number.isFinite(combined.minWidth) || !Number.isFinite(combined.minHeight) ||
      combined.minWidth > combined.maxWidth || combined.minHeight > combined.maxHeight)
    throw new Error(`Split "${node.id}" has incompatible sizing constraints.`);
  return combined;
}

export function layoutPanels(node: LayoutNode, into: LayoutPanel[] = []): LayoutPanel[] {
  if (node.kind === 'panel') into.push(node);
  else {
    layoutPanels(node.first, into);
    layoutPanels(node.second, into);
  }
  return into;
}

export function assertSingletons(panels: LayoutPanel[]): void {
  const seen = new Set<string>();
  for (const { panelType } of panels) {
    if (!singletonPanelTypes.has(panelType)) continue;
    if (seen.has(panelType)) throw new Error(`A workspace may have only one "${panelType}" panel.`);
    seen.add(panelType);
  }
}

// Parse rather than cast persisted or message-provided data; unknown versions and fields must not be discarded.
export function parseLayout(value: unknown): Layout {
  const layout = record(value, 'Layout');
  keys(layout, ['version', 'root'], 'Layout');
  if (layout.version !== 1) throw new Error('Unsupported layout version.');
  const ids = new Set<string>();
  const visited = new Set<object>();
  const readNode = (input: unknown): LayoutNode => {
    const node = record(input, 'Layout node');
    if (visited.has(node)) throw new Error('Layout nodes must not be repeated or cyclic.');
    visited.add(node);
    const id = identifier(node.id, 'Node ID');
    if (ids.has(id)) throw new Error(`Duplicate layout node ID "${id}".`);
    ids.add(id);
    if (node.kind === 'panel') {
      keys(node, ['kind', 'id', 'panelType', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight'], 'Panel');
      const minWidth = minimumNumber(node.minWidth, 'Panel minimum width');
      const minHeight = minimumNumber(node.minHeight, 'Panel minimum height');
      const maxWidth = node.maxWidth === null ? null : minimumNumber(node.maxWidth, 'Panel maximum width');
      const maxHeight = node.maxHeight === null ? null : minimumNumber(node.maxHeight, 'Panel maximum height');
      if ((maxWidth !== null && maxWidth < minWidth) || (maxHeight !== null && maxHeight < minHeight))
        throw new Error(`Panel "${id}" has incompatible sizing constraints.`);
      return { kind: 'panel', id, panelType: identifier(node.panelType, 'Panel type'),
        minWidth, minHeight, maxWidth, maxHeight };
    }
    if (node.kind === 'split') {
      keys(node, ['kind', 'id', 'direction', 'ratio', 'first', 'second'], 'Split');
      if (node.direction !== 'horizontal' && node.direction !== 'vertical')
        throw new Error(`Split "${id}" has an invalid direction.`);
      const ratio = minimumNumber(node.ratio, 'Split ratio');
      if (ratio > 1) throw new Error('Split ratio must not exceed 1.');
      return { kind: 'split', id, direction: node.direction, ratio,
        first: readNode(node.first), second: readNode(node.second) };
    }
    throw new Error(`Layout node "${id}" has an invalid kind.`);
  };
  const root = layout.root === null ? null : readNode(layout.root);
  if (root) bounds(root, 0);
  assertSingletons(root ? layoutPanels(root) : []);
  return { version: 1, root };
}

function findPanel(node: LayoutNode | null, id: string): LayoutPanel | null {
  if (!node) return null;
  if (node.kind === 'panel') return node.id === id ? node : null;
  return findPanel(node.first, id) ?? findPanel(node.second, id);
}

function replacePanel(node: LayoutNode, id: string, replacement: LayoutNode): LayoutNode {
  if (node.kind === 'panel') return node.id === id ? replacement : node;
  return { ...node, first: replacePanel(node.first, id, replacement),
    second: replacePanel(node.second, id, replacement) };
}

function removeNode(node: LayoutNode, id: string): LayoutNode | null {
  if (node.kind === 'panel') return node.id === id ? null : node;
  const first = removeNode(node.first, id);
  const second = removeNode(node.second, id);
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

function findNode(node: LayoutNode | null, id: string): LayoutNode | null {
  if (!node || node.id === id) return node;
  return node.kind === 'split' ? findNode(node.first, id) ?? findNode(node.second, id) : null;
}

function replaceNode(node: LayoutNode, id: string, replacement: LayoutNode): LayoutNode {
  if (node.id === id) return replacement;
  if (node.kind === 'panel') return node;
  return { ...node, first: replaceNode(node.first, id, replacement), second: replaceNode(node.second, id, replacement) };
}

export function insertPanel(layout: Layout, panel: LayoutPanel, placement: PanelPlacement | null): Layout {
  const current = parseLayout(layout);
  const checkedPanel = parseLayout({ version: 1, root: panel }).root;
  if (!checkedPanel || checkedPanel.kind !== 'panel') throw new Error('Expected a panel.');
  if (!current.root) {
    if (placement !== null) throw new Error('An empty layout cannot have a placement target.');
    return { version: 1, root: checkedPanel };
  }
  if (!placement) throw new Error('A placement target is required.');
  const target = findPanel(current.root, placement.targetId);
  if (!target) throw new Error(`Panel "${placement.targetId}" was not found.`);
  const { side } = placement;
  if (side !== 'left' && side !== 'right' && side !== 'top' && side !== 'bottom')
    throw new Error('Invalid panel placement side.');
  const before = side === 'left' || side === 'top';
  const split: LayoutSplit = {
    kind: 'split', id: identifier(placement.splitId, 'Split ID'),
    direction: side === 'left' || side === 'right' ? 'horizontal' : 'vertical',
    ratio: 0.5, first: before ? checkedPanel : target, second: before ? target : checkedPanel,
  };
  return parseLayout({ version: 1, root: replacePanel(current.root, target.id, split) });
}

export function removePanel(layout: Layout, panelId: string): Layout {
  const current = parseLayout(layout);
  if (!current.root || !findPanel(current.root, panelId)) throw new Error(`Panel "${panelId}" was not found.`);
  return parseLayout({ version: 1, root: removeNode(current.root, panelId) });
}

export function movePanel(layout: Layout, panelId: string, placement: PanelPlacement): Layout {
  const current = parseLayout(layout);
  const panel = findPanel(current.root, panelId);
  if (!panel) throw new Error(`Panel "${panelId}" was not found.`);
  if (panelId === placement.targetId) throw new Error('A panel cannot be placed relative to itself.');
  if (!findPanel(current.root, placement.targetId)) throw new Error(`Panel "${placement.targetId}" was not found.`);
  return insertPanel(removePanel(current, panelId), panel, placement);
}

export function movePanelToDivider(layout: Layout, panelId: string, dividerId: string, splitId: string): Layout {
  const current = parseLayout(layout);
  const panel = findPanel(current.root, panelId);
  if (!panel) throw new Error(`Panel "${panelId}" was not found.`);
  const original = findNode(current.root, dividerId);
  if (!original || original.kind !== 'split') throw new Error(`Split "${dividerId}" was not found.`);
  const remaining = removePanel(current, panelId);
  const divider = findNode(remaining.root, dividerId);
  if (!remaining.root || !divider || divider.kind !== 'split')
    throw new Error('Both sides of the divider must remain after moving the panel.');
  const inserted: LayoutSplit = { kind: 'split', id: identifier(splitId, 'Split ID'),
    direction: divider.direction, ratio: 0.5, first: panel, second: divider.second };
  const replacement: LayoutSplit = { ...divider, second: inserted };
  return parseLayout({ version: 1, root: replaceNode(remaining.root, dividerId, replacement) });
}

export function movePanelToEdge(layout: Layout, panelId: string, side: LayoutSide, splitId: string): Layout {
  const current = parseLayout(layout);
  const panel = findPanel(current.root, panelId);
  if (!panel) throw new Error(`Panel "${panelId}" was not found.`);
  if (side !== 'left' && side !== 'right' && side !== 'top' && side !== 'bottom')
    throw new Error('Invalid panel placement side.');
  const remaining = removePanel(current, panelId);
  if (!remaining.root) throw new Error('An edge placement requires another panel.');
  const before = side === 'left' || side === 'top';
  const root: LayoutSplit = { kind: 'split', id: identifier(splitId, 'Split ID'),
    direction: side === 'left' || side === 'right' ? 'horizontal' : 'vertical', ratio: 0.5,
    first: before ? panel : remaining.root, second: before ? remaining.root : panel };
  return parseLayout({ version: 1, root });
}

export function insertPanelAtEdge(layout: Layout, panel: LayoutPanel, side: LayoutSide, splitId: string): Layout {
  const current = parseLayout(layout);
  if (!current.root) return insertPanel(current, panel, null);
  if (side !== 'left' && side !== 'right' && side !== 'top' && side !== 'bottom')
    throw new Error('Invalid panel placement side.');
  const checkedPanel = parseLayout({ version: 1, root: panel }).root;
  const before = side === 'left' || side === 'top';
  const root: LayoutSplit = { kind: 'split', id: identifier(splitId, 'Split ID'),
    direction: side === 'left' || side === 'right' ? 'horizontal' : 'vertical', ratio: 0.5,
    first: before ? checkedPanel! : current.root, second: before ? current.root : checkedPanel! };
  return parseLayout({ version: 1, root });
}

export function layoutPanelIds(layout: Layout): string[] {
  const ids: string[] = [];
  const visit = (node: LayoutNode | null): void => {
    if (!node) return;
    if (node.kind === 'panel') ids.push(node.id);
    else { visit(node.first); visit(node.second); }
  };
  visit(layout.root);
  return ids;
}

// Whether two layouts place the same panels in the same arrangement. Split ids and ratios are ignored, since a
// move that lands where the panel already is creates a fresh split.
export function sameArrangement(a: Layout, b: Layout): boolean {
  // Nested splits in the same direction are one row (or column) however they are grouped, so A|(B|C) equals (A|B)|C.
  type Flat = { id: string } | { direction: string; items: Flat[] };
  const flatten = (node: LayoutNode): Flat => {
    if (node.kind === 'panel') return { id: node.id };
    const items: Flat[] = [];
    const add = (child: LayoutNode): void => {
      if (child.kind === 'split' && child.direction === node.direction) {
        add(child.first);
        add(child.second);
      } else items.push(flatten(child));
    };
    add(node.first);
    add(node.second);
    return { direction: node.direction, items };
  };
  return JSON.stringify(a.root && flatten(a.root)) === JSON.stringify(b.root && flatten(b.root));
}

// A copy of the layout with every split above `panelId` moved `fraction` of the way toward giving that panel's side
// all of the space. Measuring it yields what a resize toward the panel would: the panel grows, its neighbours give way
// along the same axes, and nothing is left empty.
export function squeezeToward(layout: Layout, panelId: string, fraction: number): Layout {
  const visit = (node: LayoutNode): LayoutNode | null => {
    if (node.kind === 'panel') return node.id === panelId ? node : null;
    const first = visit(node.first);
    const second = first ? null : visit(node.second);
    if (!first && !second) return null;
    const target = first ? 1 : 0;
    return { ...node, first: first ?? node.first, second: second ?? node.second,
      ratio: node.ratio + (target - node.ratio) * fraction };
  };
  return { ...layout, root: layout.root && (visit(layout.root) ?? layout.root) };
}

// The panel a drag moved between two layouts: the one whose removal leaves both with the same arrangement.
// Resizes and unrelated edits return null.
export function movedPanel(before: Layout, after: Layout): string | null {
  if (sameArrangement(before, after)) return null;
  const ids = layoutPanelIds(after);
  if (ids.length !== layoutPanelIds(before).length) return null;
  return ids.find((id) => {
    try {
      return layoutPanelIds(before).includes(id) &&
        sameArrangement(removePanel(before, id), removePanel(after, id));
    } catch {
      return false;
    }
  }) ?? null;
}

// Where a panel that has just entered the layout starts its grow animation: it already sits in its slot but only
// `fraction` of the way along the parent split's direction, anchored to its outer edge. The sibling stretches to
// take up the difference. Returns start rects for the panel, the sibling's subtree, and nothing else.
export function entryStartRects(
  layout: Layout,
  geometry: LayoutGeometry,
  panelId: string,
  fraction: number,
): Map<string, LayoutRect> {
  const starts = new Map<string, LayoutRect>();
  const rects = new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect]));
  const find = (node: LayoutNode | null): LayoutSplit | null => {
    if (!node || node.kind === 'panel') return null;
    if (node.first.id === panelId || node.second.id === panelId) return node;
    return find(node.first) ?? find(node.second);
  };
  const parent = find(layout.root);
  const entering = rects.get(panelId);
  if (!parent || !entering) return starts;
  const enteringFirst = parent.first.id === panelId;
  const sibling = enteringFirst ? parent.second : parent.first;
  const siblingRect = rects.get(sibling.id);
  if (!siblingRect) return starts;
  const horizontal = parent.direction === 'horizontal';
  const position = (rect: LayoutRect): number => horizontal ? rect.x : rect.y;
  const size = (rect: LayoutRect): number => horizontal ? rect.width : rect.height;
  const place = (rect: LayoutRect, start: number, length: number): LayoutRect =>
    horizontal ? { ...rect, x: start, width: length } : { ...rect, y: start, height: length };

  const enteringSize = size(entering) * fraction;
  const enteringStart = enteringFirst ? position(entering) : position(entering) + size(entering) - enteringSize;
  starts.set(panelId, place(entering, enteringStart, enteringSize));
  const siblingStart = enteringFirst ? enteringStart + enteringSize + geometryGap(entering, siblingRect, horizontal)
    : position(siblingRect);
  const siblingEnd = enteringFirst ? position(siblingRect) + size(siblingRect)
    : enteringStart - geometryGap(entering, siblingRect, horizontal);
  const scale = size(siblingRect) > 0 ? (siblingEnd - siblingStart) / size(siblingRect) : 1;
  const stretch = (node: LayoutNode): void => {
    const rect = rects.get(node.id);
    if (rect) starts.set(node.id, place(rect, siblingStart + (position(rect) - position(siblingRect)) * scale,
      size(rect) * scale));
    if (node.kind === 'split') { stretch(node.first); stretch(node.second); }
  };
  stretch(sibling);
  return starts;
}

// The space between two neighbours along the split's direction.
function geometryGap(first: LayoutRect, second: LayoutRect, horizontal: boolean): number {
  const [before, after] = (horizontal ? first.x : first.y) < (horizontal ? second.x : second.y)
    ? [first, second] : [second, first];
  return horizontal ? after.x - (before.x + before.width) : after.y - (before.y + before.height);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function measureLayout(layout: Layout, viewportWidth: number, viewportHeight: number, gap: number): LayoutGeometry {
  nonnegativeNumber(viewportWidth, 'Viewport width');
  nonnegativeNumber(viewportHeight, 'Viewport height');
  nonnegativeNumber(gap, 'Gap');
  const current = parseLayout(layout);
  const geometry: LayoutGeometry = { width: viewportWidth, height: viewportHeight, panels: [], splits: [] };
  if (!current.root) return geometry;
  const rootBounds = bounds(current.root, gap);
  geometry.width = clamp(viewportWidth, rootBounds.minWidth, rootBounds.maxWidth);
  geometry.height = clamp(viewportHeight, rootBounds.minHeight, rootBounds.maxHeight);
  const measure = (node: LayoutNode, x: number, y: number, width: number, height: number): void => {
    const rect = { id: node.id, x, y, width, height };
    if (node.kind === 'panel') {
      geometry.panels.push(rect);
      return;
    }
    geometry.splits.push(rect);
    const firstBounds = bounds(node.first, gap);
    const secondBounds = bounds(node.second, gap);
    const horizontal = node.direction === 'horizontal';
    const available = (horizontal ? width : height) - gap;
    const firstMin = horizontal ? firstBounds.minWidth : firstBounds.minHeight;
    const firstMax = horizontal ? firstBounds.maxWidth : firstBounds.maxHeight;
    const secondMin = horizontal ? secondBounds.minWidth : secondBounds.minHeight;
    const secondMax = horizontal ? secondBounds.maxWidth : secondBounds.maxHeight;
    const firstSize = clamp(available * node.ratio, Math.max(firstMin, available - secondMax),
      Math.min(firstMax, available - secondMin));
    const secondSize = available - firstSize;
    if (horizontal) {
      measure(node.first, x, y, firstSize, height);
      measure(node.second, x + firstSize + gap, y, secondSize, height);
    } else {
      measure(node.first, x, y, width, firstSize);
      measure(node.second, x, y + firstSize + gap, width, secondSize);
    }
  };
  measure(current.root, 0, 0, geometry.width, geometry.height);
  return geometry;
}

function normalizeNode(node: LayoutNode, rects: Map<string, LayoutRect>,
  directions: ReadonlySet<LayoutSplit['direction']>): LayoutNode {
  if (node.kind === 'panel') return node;
  const first = normalizeNode(node.first, rects, directions);
  const second = normalizeNode(node.second, rects, directions);
  if (!directions.has(node.direction)) return { ...node, first, second };
  const firstRect = rects.get(node.first.id);
  const secondRect = rects.get(node.second.id);
  if (!firstRect || !secondRect) throw new Error(`Missing geometry for split "${node.id}".`);
  const horizontal = node.direction === 'horizontal';
  const firstSize = horizontal ? firstRect.width : firstRect.height;
  const secondSize = horizontal ? secondRect.width : secondRect.height;
  const available = firstSize + secondSize;
  return { ...node, first, second, ratio: available === 0 ? node.ratio : firstSize / available };
}

export function rebaseViewport(layout: Layout, previous: { width: number; height: number },
  next: { width: number; height: number }, gap: number): Layout {
  nonnegativeNumber(next.width, 'Viewport width');
  nonnegativeNumber(next.height, 'Viewport height');
  const current = parseLayout(layout);
  const geometry = measureLayout(current, previous.width, previous.height, gap);
  const directions = new Set<LayoutSplit['direction']>();
  if (previous.width !== next.width) directions.add('horizontal');
  if (previous.height !== next.height) directions.add('vertical');
  if (!current.root || directions.size === 0) return current;
  const rects = new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect]));
  return { ...current, root: normalizeNode(current.root, rects, directions) };
}

// The requested divider offset may lie outside its split when aligned ancestors also resize.
export function resizeSplit(layout: Layout, splitId: string, firstSize: number,
  viewportWidth: number, viewportHeight: number, gap: number, adjacentOnly = false): Layout {
  if (!Number.isFinite(firstSize)) throw new Error('Requested split size must be finite.');
  const current = parseLayout(layout);
  const geometry = measureLayout(current, viewportWidth, viewportHeight, gap);
  const path = (node: LayoutNode): LayoutSplit[] | null => {
    if (node.kind === 'panel') return null;
    if (node.id === splitId) return [node];
    const child = path(node.first) ?? path(node.second);
    return child ? [node, ...child] : null;
  };
  const ancestors = current.root ? path(current.root) : null;
  if (!ancestors) throw new Error(`Split "${splitId}" was not found.`);
  const target = ancestors[ancestors.length - 1];
  const horizontal = target.direction === 'horizontal';
  const rects = new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect]));
  const targetRect = rects.get(target.id);
  if (!targetRect) throw new Error(`Missing geometry for split "${splitId}".`);
  if ((horizontal ? targetRect.width : targetRect.height) === gap)
    throw new Error(`Split "${splitId}" has no space to resize.`);

  let groupIndex = ancestors.length - 1;
  while (groupIndex > 0 && ancestors[groupIndex - 1].direction === target.direction) groupIndex--;
  const group = ancestors[groupIndex];
  const segments: LayoutNode[] = [];
  let divider = -1;
  const collect = (node: LayoutNode): void => {
    if (node.id === target.id) {
      if (adjacentOnly) {
        collect(target.first);
        divider = segments.length;
        collect(target.second);
      } else {
        segments.push(target.first);
        divider = segments.length;
        segments.push(target.second);
      }
    } else if (node.kind === 'split' && node.direction === target.direction) {
      collect(node.first);
      collect(node.second);
    } else segments.push(node);
  };
  collect(group);
  if (divider < 1 || divider >= segments.length)
    throw new Error(`Missing segments for split "${splitId}".`);
  const sizes = new Map<string, number>();
  const limits = new Map<string, { min: number; max: number }>();
  for (const node of segments) {
    const rect = rects.get(node.id);
    if (!rect) throw new Error(`Missing geometry for layout node "${node.id}".`);
    const constraint = bounds(node, gap);
    sizes.set(node.id, horizontal ? rect.width : rect.height);
    limits.set(node.id, horizontal
      ? { min: constraint.minWidth, max: constraint.maxWidth }
      : { min: constraint.minHeight, max: constraint.maxHeight });
  }
  const sizeOf = (id: string): number => {
    const size = sizes.get(id);
    if (size === undefined) throw new Error(`Missing size for layout node "${id}".`);
    return size;
  };
  const limitsOf = (id: string): { min: number; max: number } => {
    const limit = limits.get(id);
    if (!limit) throw new Error(`Missing constraints for layout node "${id}".`);
    return limit;
  };
  const firstRect = rects.get(target.first.id);
  if (!firstRect) throw new Error(`Missing geometry for split "${splitId}".`);
  const delta = firstSize - (horizontal ? firstRect.width : firstRect.height);
  if (delta !== 0) {
    const before = segments.slice(adjacentOnly ? divider - 1 : 0, divider);
    const after = segments.slice(divider, adjacentOnly ? divider + 1 : undefined);
    const expanding = delta > 0 ? before : after;
    const shrinking = delta > 0 ? after : before;
    const capacity = (node: LayoutNode, grow: boolean): number => {
      const size = sizeOf(node.id);
      const limit = limitsOf(node.id);
      return Math.max(0, grow ? limit.max - size : size - limit.min);
    };
    const totalCapacity = (nodes: LayoutNode[], grow: boolean): number =>
      nodes.reduce((total, node) => total + capacity(node, grow), 0);
    const expansionCapacity = totalCapacity(expanding, true);
    const shrinkCapacity = totalCapacity(shrinking, false);
    const amount = Math.min(Math.abs(delta), expansionCapacity, shrinkCapacity);
    const distribute = (nodes: LayoutNode[], grow: boolean): void => {
      let remaining = amount;
      let active = nodes.filter((node) => capacity(node, grow) > 0)
        .map((node) => ({ node, weight: Math.max(sizeOf(node.id), 1) }));
      while (active.length && remaining > 0) {
        const totalWeight = active.reduce((total, item) => total + item.weight, 0);
        const limited = active.filter((item) =>
          capacity(item.node, grow) <= remaining * item.weight / totalWeight);
        if (!limited.length) {
          const toShare = remaining;
          for (const [index, { node, weight }] of active.entries()) {
            const share = index === active.length - 1 ? remaining
              : toShare * weight / totalWeight;
            sizes.set(node.id, sizeOf(node.id) + (grow ? share : -share));
            remaining -= share;
          }
          break;
        }
        for (const { node } of limited) {
          const share = capacity(node, grow);
          sizes.set(node.id, sizeOf(node.id) + (grow ? share : -share));
          remaining -= share;
        }
        active = active.filter((item) => !limited.includes(item));
      }
    };
    distribute(expanding, true);
    distribute(shrinking, false);
  }
  // Orthogonal splits remain groups; aligned splits are rebuilt from their resized segments.
  const directions = new Set([target.direction]);
  const rebuild = (node: LayoutNode): { node: LayoutNode; size: number } => {
    const size = sizes.get(node.id);
    if (size !== undefined) {
      const rect = rects.get(node.id);
      if (!rect) throw new Error(`Missing geometry for layout node "${node.id}".`);
      const originalSize = horizontal ? rect.width : rect.height;
      return { node: Math.abs(size - originalSize) < 1e-9 ? node : normalizeNode(node, rects, directions), size };
    }
    if (node.kind !== 'split' || node.direction !== target.direction)
      throw new Error(`Cannot rebuild layout node "${node.id}".`);
    const firstPart = rebuild(node.first);
    const secondPart = rebuild(node.second);
    const available = firstPart.size + secondPart.size;
    const firstRect = rects.get(node.first.id);
    const secondRect = rects.get(node.second.id);
    if (!firstRect || !secondRect) throw new Error(`Missing geometry for split "${node.id}".`);
    const unchanged = Math.abs(firstPart.size - (horizontal ? firstRect.width : firstRect.height)) < 1e-9 &&
      Math.abs(secondPart.size - (horizontal ? secondRect.width : secondRect.height)) < 1e-9;
    return {
      node: { ...node, first: firstPart.node, second: secondPart.node,
        ratio: unchanged || available === 0 ? node.ratio : firstPart.size / available },
      size: available + gap,
    };
  };
  const updatedGroup = rebuild(group).node;
  const replace = (node: LayoutNode): LayoutNode => {
    if (node.id === group.id) return updatedGroup;
    if (node.kind === 'panel') return node;
    return { ...node, first: replace(node.first), second: replace(node.second) };
  };
  if (!current.root) throw new Error('Cannot resize an empty layout.');
  return parseLayout({ version: 1, root: replace(current.root) });
}
