/**
 * Defines and validates fixed workspace layouts and computes panel geometry and edits.
 * @module
 */
import { singletonPanelTypes } from './panel_types.ts';

/** Edge of a target panel or layout where another panel is placed. */
export type LayoutSide = 'left' | 'right' | 'top' | 'bottom';

/** One resizable leaf panel in the fixed workspace tree. Dimensions are renderer CSS pixels. */
export interface LayoutPanel {
  kind: 'panel';
  /** Stable identifier unique among layout nodes. */
  id: string;
  /** Built-in or plugin-provided panel type id. */
  panelType: string;
  /** Required width in CSS pixels. */
  minWidth: number;
  /** Required height in CSS pixels. */
  minHeight: number;
  /** Maximum width in CSS pixels, or null when unbounded. */
  maxWidth: number | null;
  /** Maximum height in CSS pixels, or null when unbounded. */
  maxHeight: number | null;
}

/** Binary divider joining two layout nodes; ratio is the first child's share of available space. */
export interface LayoutSplit {
  kind: 'split';
  /** Stable identifier unique among layout nodes. */
  id: string;
  /** Axis along which the two children are arranged. */
  direction: 'horizontal' | 'vertical';
  /** Fraction of available axis size allocated to the first child, from 0 to 1. */
  ratio: number;
  /** First child in split order; its share is controlled by ratio. */
  first: LayoutNode;
  /** Second child in split order, occupying the remaining axis space. */
  second: LayoutNode;
}

/** A panel leaf or a split branch in a layout tree. */
export type LayoutNode = LayoutPanel | LayoutSplit;

/** Versioned fixed-layout tree; a null root represents an empty workspace. */
export interface Layout {
  version: 1;
  root: LayoutNode | null;
}

/** Describes a new split relative to an existing panel. */
export interface PanelPlacement {
  /** Existing panel beside which the new panel is placed. */
  targetId: string;
  /** Edge of the target used for insertion. */
  side: LayoutSide;
  /** Unique id assigned to the newly created split. */
  splitId: string;
}

/** Minimum and maximum dimensions a layout subtree can occupy, in CSS pixels. */
interface Bounds {
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
}

/** Measured position and size of one panel or split, relative to the workspace origin. */
export interface LayoutRect {
  id: string;
  /** Left coordinate in CSS pixels. */
  x: number;
  /** Top coordinate in CSS pixels. */
  y: number;
  /** Width in CSS pixels. */
  width: number;
  /** Height in CSS pixels. */
  height: number;
}

/** Workspace measurement plus rectangles for every panel and split. */
export interface LayoutGeometry {
  /** Measured workspace width in CSS pixels. */
  width: number;
  /** Measured workspace height in CSS pixels. */
  height: number;
  panels: LayoutRect[];
  splits: LayoutRect[];
}

/** Validates an unknown value is a non-array object. @param value Candidate parsed value. @param label Name used in validation errors. @returns The same value narrowed to a record. */
function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

/** Rejects object fields outside the schema's allowlist. @param value Object to inspect. @param expected Allowed field names. @param label Schema name for errors. */
function keys(value: Record<string, unknown>, expected: string[], label: string): void {
  if (Object.keys(value).some((key) => !expected.includes(key)))
    throw new Error(`${label} contains an unknown field.`);
}

/** Requires a non-empty string identifier. @param value Candidate identifier. @param label Field name for errors. @returns The validated identifier unchanged. */
function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0)
    throw new Error(`${label} must be a non-empty string.`);
  return value;
}

/** Parses a finite nonnegative dimension. @param value Candidate number. @param label Field name for errors. @returns The validated number. */
function minimumNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error(`${label} must be a non-negative finite number.`);
  return value;
}

/** Throws unless a measurement is finite and nonnegative. @param value Measurement in CSS pixels. @param label Field name for errors. */
function nonnegativeNumber(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`${label} must be a non-negative finite number.`);
}

/** Computes feasible dimensions for a subtree, including transient content limits. @param node Subtree to inspect. @param gap Gap between adjacent panes in CSS pixels. @param minimumHeights Runtime minimum heights keyed by panel id. @returns Combined minimum and maximum dimensions; throws for incompatible constraints. */
function bounds(node: LayoutNode, gap: number, minimumHeights?: ReadonlyMap<string, number>): Bounds {
  if (node.kind === 'panel') {
    const minHeight = Math.max(node.minHeight, minimumHeights?.get(node.id) ?? 0);
    if (!Number.isFinite(minHeight) || minHeight > (node.maxHeight ?? Infinity))
      throw new Error(`Panel "${node.id}" has incompatible content height constraints.`);
    return {
      minWidth: node.minWidth, minHeight,
      maxWidth: node.maxWidth ?? Infinity, maxHeight: node.maxHeight ?? Infinity,
    };
  }
  const first = bounds(node.first, gap, minimumHeights);
  const second = bounds(node.second, gap, minimumHeights);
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

/** Collects panel leaves in tree order. @param node Root node to traverse. @param into Optional accumulator to append to. @returns The accumulator containing every panel. */
export function layoutPanels(node: LayoutNode, into: LayoutPanel[] = []): LayoutPanel[] {
  if (node.kind === 'panel') into.push(node);
  else {
    layoutPanels(node.first, into);
    layoutPanels(node.second, into);
  }
  return into;
}

/** Rejects repeated panel types that are configured as singletons. @param panels Panels whose types are checked. @throws If a singleton type occurs more than once. */
export function assertSingletons(panels: LayoutPanel[]): void {
  const seen = new Set<string>();
  for (const { panelType } of panels) {
    if (!singletonPanelTypes.has(panelType)) continue;
    if (seen.has(panelType)) throw new Error(`A workspace may have only one "${panelType}" panel.`);
    seen.add(panelType);
  }
}

/** Validates untrusted or persisted layout data without discarding unknown schema fields. @param value Candidate layout value. @returns A normalized version-1 layout. @throws For malformed nodes, unsupported versions, or invalid sizing. */
export function parseLayout(value: unknown): Layout {
  const layout = record(value, 'Layout');
  keys(layout, ['version', 'root'], 'Layout');
  if (layout.version !== 1) throw new Error('Unsupported layout version.');
  const ids = new Set<string>();
  const visited = new Set<object>();
/** Parses and validates one recursive layout node, tracking ids and object cycles. @param input Candidate node. @returns A typed panel or split node. @throws If its shape, ids, or constraints are invalid. */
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

/** Finds a panel leaf by id. @param node Subtree to search. @param id Panel id to match. @returns The matching panel, or null when absent. */
function findPanel(node: LayoutNode | null, id: string): LayoutPanel | null {
  if (!node) return null;
  if (node.kind === 'panel') return node.id === id ? node : null;
  return findPanel(node.first, id) ?? findPanel(node.second, id);
}

/** Replaces a panel leaf immutably while preserving the surrounding tree. @param node Root of the tree to copy. @param id Panel id to replace. @param replacement New subtree. @returns Updated tree. */
function replacePanel(node: LayoutNode, id: string, replacement: LayoutNode): LayoutNode {
  if (node.kind === 'panel') return node.id === id ? replacement : node;
  return { ...node, first: replacePanel(node.first, id, replacement),
    second: replacePanel(node.second, id, replacement) };
}

/** Removes a panel and collapses any split left with one child. @param node Subtree to copy. @param id Panel id to remove. @returns Updated subtree, or null if it becomes empty. */
function removeNode(node: LayoutNode, id: string): LayoutNode | null {
  if (node.kind === 'panel') return node.id === id ? null : node;
  const first = removeNode(node.first, id);
  const second = removeNode(node.second, id);
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

/** Finds any panel or split by id. @param node Subtree to search. @param id Node id to match. @returns The node, or null when absent. */
function findNode(node: LayoutNode | null, id: string): LayoutNode | null {
  if (!node || node.id === id) return node;
  return node.kind === 'split' ? findNode(node.first, id) ?? findNode(node.second, id) : null;
}

/** Replaces any layout node immutably. @param node Root of the tree to copy. @param id Node id to replace. @param replacement New subtree. @returns Updated tree. */
function replaceNode(node: LayoutNode, id: string, replacement: LayoutNode): LayoutNode {
  if (node.id === id) return replacement;
  if (node.kind === 'panel') return node;
  return { ...node, first: replaceNode(node.first, id, replacement), second: replaceNode(node.second, id, replacement) };
}

/** Inserts a validated panel at the root of an empty layout or beside a target. @param layout Current tree. @param panel Panel definition to add. @param placement Target id, edge, and new split id; null is valid only for an empty tree. @returns A new validated layout. @throws If ids, placement, or sizing constraints are invalid. */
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

/** Removes a panel and collapses its parent split. @param layout Current tree. @param panelId Panel to remove. @returns A new validated layout. @throws If the panel is absent. */
export function removePanel(layout: Layout, panelId: string): Layout {
  const current = parseLayout(layout);
  if (!current.root || !findPanel(current.root, panelId)) throw new Error(`Panel "${panelId}" was not found.`);
  return parseLayout({ version: 1, root: removeNode(current.root, panelId) });
}

/** Moves an existing panel beside another panel. @param layout Current tree. @param panelId Panel to move. @param placement Destination target and edge. @returns A new validated layout. @throws If either panel is absent or the target is the moved panel. */
export function movePanel(layout: Layout, panelId: string, placement: PanelPlacement): Layout {
  const current = parseLayout(layout);
  const panel = findPanel(current.root, panelId);
  if (!panel) throw new Error(`Panel "${panelId}" was not found.`);
  if (panelId === placement.targetId) throw new Error('A panel cannot be placed relative to itself.');
  if (!findPanel(current.root, placement.targetId)) throw new Error(`Panel "${placement.targetId}" was not found.`);
  return insertPanel(removePanel(current, panelId), panel, placement);
}

/** Places a panel beside the second branch of a split divider. @param layout Current tree. @param panelId Panel to move. @param dividerId Existing split to target. @param splitId Id for the inserted split. @returns A new validated layout. @throws If the target divider or panel is unavailable. */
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

/** Moves a panel to an outer edge of the remaining layout. @param layout Current tree. @param panelId Panel to move. @param side Destination edge. @param splitId Id for the new root split. @returns A new validated layout. @throws If no other panel remains. */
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

/** Adds a new panel at the outer edge of a fixed layout. @param layout Current tree. @param panel Panel definition to add. @param side Destination edge. @param splitId Id for the new split. @returns A new validated layout. */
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

/** Lists panel ids in depth-first layout order. @param layout Tree to inspect. @returns Panel ids from first branch to second. */
export function layoutPanelIds(layout: Layout): string[] {
  const ids: string[] = [];
/** Walks the tree and appends panel identifiers in display order. @param node Current subtree, if present. */
  const visit = (node: LayoutNode | null): void => {
    if (!node) return;
    if (node.kind === 'panel') ids.push(node.id);
    else { visit(node.first); visit(node.second); }
  };
  visit(layout.root);
  return ids;
}

/** Compares panel arrangement while ignoring split ids and ratios. @param a First layout. @param b Second layout. @returns Whether their normalized split trees place panels identically. */
export function sameArrangement(a: Layout, b: Layout): boolean {
  /** Canonicalized split tree used only to compare arrangements independent of split ids/ratios. */
  type Flat = { id: string } | { direction: string; items: Flat[] };
/** Flattens nested same-direction splits into a single row or column regardless of grouping. @param node Subtree to flatten. @returns Canonical panel/split representation. */
  const flatten = (node: LayoutNode): Flat => {
    if (node.kind === 'panel') return { id: node.id };
    const items: Flat[] = [];
/** Adds a child to the canonical split list, flattening matching directions. @param child Child node to append or recurse into. */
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

/** Returns a copy with ancestor dividers shifted toward the selected panel. @param layout Current tree. @param panelId Target panel. @param fraction Interpolation factor applied to ancestor ratios toward the target panel. @returns Layout geometry inputs with adjusted ancestor ratios; does not mutate the input. */
export function squeezeToward(layout: Layout, panelId: string, fraction: number): Layout {
/** Walks toward the requested panel and adjusts ratios along its ancestor path. @param node Current subtree. @returns Updated subtree when it contains the panel, otherwise null. */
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

/** Identifies the single panel moved between two arrangements. @param before Original layout. @param after Updated layout. @returns Moved panel id, or null for a resize, unrelated edit, or ambiguous change. */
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

/** Calculates initial rectangles for a panel-entry grow animation and its sibling subtree. @param layout Current tree. @param geometry Measured final rectangles. @param panelId Entering panel. @param fraction Its initial size as a fraction of its final size. @returns Start rectangles keyed by node id, or an empty map when the panel has no direct parent split. */
export function entryStartRects(
  layout: Layout,
  geometry: LayoutGeometry,
  panelId: string,
  fraction: number,
): Map<string, LayoutRect> {
  const starts = new Map<string, LayoutRect>();
  const rects = new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect]));
/** Finds the split whose direct child is the entering panel. @param node Subtree to inspect. @returns Direct parent split, or null. */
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
  /** Reads the rectangle coordinate along the split axis. @param rect Rectangle to inspect. @returns Its x or y coordinate in CSS pixels. */
  const position = (rect: LayoutRect): number => horizontal ? rect.x : rect.y;
  /** Reads the rectangle dimension along the split axis. @param rect Rectangle to inspect. @returns Its width or height in CSS pixels. */
  const size = (rect: LayoutRect): number => horizontal ? rect.width : rect.height;
/** Repositions and resizes one rectangle along the animation axis. @param rect Original rectangle. @param start New axis coordinate. @param length New axis size. @returns A copied rectangle. */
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
/** Scales every rectangle in the sibling subtree into its animation start area. @param node Subtree whose start rectangles are recorded. */
  const stretch = (node: LayoutNode): void => {
    const rect = rects.get(node.id);
    if (rect) starts.set(node.id, place(rect, siblingStart + (position(rect) - position(siblingRect)) * scale,
      size(rect) * scale));
    if (node.kind === 'split') { stretch(node.first); stretch(node.second); }
  };
  stretch(sibling);
  return starts;
}

/** Measures the space between neighbouring rectangles along the split direction. @param first First rectangle. @param second Second rectangle. @param horizontal Selects x/width instead of y/height. @returns Distance between their facing edges. */

function geometryGap(first: LayoutRect, second: LayoutRect, horizontal: boolean): number {
  const [before, after] = (horizontal ? first.x : first.y) < (horizontal ? second.x : second.y)
    ? [first, second] : [second, first];
  return horizontal ? after.x - (before.x + before.width) : after.y - (before.y + before.height);
}

/** Restricts a value to an inclusive range. @param value Requested value. @param min Lower bound. @param max Upper bound. @returns The bounded value. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Measures panel and split rectangles subject to saved and transient limits. @param layout Tree to measure. @param viewportWidth Available width in CSS pixels. @param viewportHeight Available height in CSS pixels. @param gap Space between adjacent panes in CSS pixels. @param minimumHeights Runtime panel minimums, not saved in the layout. @returns Clamped workspace dimensions and rectangles in renderer coordinates. */
export function measureLayout(layout: Layout, viewportWidth: number, viewportHeight: number, gap: number,
  minimumHeights?: ReadonlyMap<string, number>): LayoutGeometry {
  nonnegativeNumber(viewportWidth, 'Viewport width');
  nonnegativeNumber(viewportHeight, 'Viewport height');
  nonnegativeNumber(gap, 'Gap');
  const current = parseLayout(layout);
  const geometry: LayoutGeometry = { width: viewportWidth, height: viewportHeight, panels: [], splits: [] };
  if (!current.root) return geometry;
  const rootBounds = bounds(current.root, gap, minimumHeights);
  geometry.width = clamp(viewportWidth, rootBounds.minWidth, rootBounds.maxWidth);
  geometry.height = clamp(viewportHeight, rootBounds.minHeight, rootBounds.maxHeight);
/** Recursively records node rectangles and allocates each split's available dimension. @param node Current subtree. @param x Left coordinate in CSS pixels. @param y Top coordinate in CSS pixels. @param width Allocated width in CSS pixels. @param height Allocated height in CSS pixels. */
  const measure = (node: LayoutNode, x: number, y: number, width: number, height: number): void => {
    const rect = { id: node.id, x, y, width, height };
    if (node.kind === 'panel') {
      geometry.panels.push(rect);
      return;
    }
    geometry.splits.push(rect);
    const firstBounds = bounds(node.first, gap, minimumHeights);
    const secondBounds = bounds(node.second, gap, minimumHeights);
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

/** Recomputes split ratios from measured child rectangles on selected axes. @param node Subtree to normalize. @param rects Measured rectangles keyed by node id. @param directions Axes whose ratios should be updated. @returns A copied subtree with adjusted ratios. */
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

/** Preserves measured pane sizes across a viewport change by rebasing affected split ratios. @param layout Current tree. @param previous Previous viewport dimensions in CSS pixels. @param next New viewport dimensions in CSS pixels. @param gap Divider gap in CSS pixels. @param minimumHeights Runtime panel minimums. @returns A layout with ratios normalized on changed axes; inputs are not mutated. */
export function rebaseViewport(layout: Layout, previous: { width: number; height: number },
  next: { width: number; height: number }, gap: number, minimumHeights?: ReadonlyMap<string, number>): Layout {
  nonnegativeNumber(next.width, 'Viewport width');
  nonnegativeNumber(next.height, 'Viewport height');
  const current = parseLayout(layout);
  const geometry = measureLayout(current, previous.width, previous.height, gap, minimumHeights);
  const directions = new Set<LayoutSplit['direction']>();
  if (previous.width !== next.width) directions.add('horizontal');
  if (previous.height !== next.height) directions.add('vertical');
  if (!current.root || directions.size === 0) return current;
  const rects = new Map([...geometry.panels, ...geometry.splits].map((rect) => [rect.id, rect]));
  return { ...current, root: normalizeNode(current.root, rects, directions) };
}

/** Resizes a divider and redistributes space across aligned neighboring panes. @param layout Current tree. @param splitId Divider to resize. @param firstSize Requested first-child size in CSS pixels. @param viewportWidth Workspace width in CSS pixels. @param viewportHeight Workspace height in CSS pixels. @param gap Divider gap in CSS pixels. @param adjacentOnly If true, restricts redistribution to the divider's immediate branches. @param minimumHeights Runtime panel minimums. @returns A new validated layout with adjusted ratios. @throws If the divider is missing or has no measurable space. */
export function resizeSplit(layout: Layout, splitId: string, firstSize: number,
  viewportWidth: number, viewportHeight: number, gap: number, adjacentOnly = false,
  minimumHeights?: ReadonlyMap<string, number>): Layout {
  if (!Number.isFinite(firstSize)) throw new Error('Requested split size must be finite.');
  const current = parseLayout(layout);
  const geometry = measureLayout(current, viewportWidth, viewportHeight, gap, minimumHeights);
/** Builds the root-to-target split path used for resizing. @param node Current subtree. @returns Ancestor splits through the target, or null if absent. */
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
/** Flattens an aligned split group into ordered resize segments. @param node Current node in the group. */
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
    const constraint = bounds(node, gap, minimumHeights);
    sizes.set(node.id, horizontal ? rect.width : rect.height);
    limits.set(node.id, horizontal
      ? { min: constraint.minWidth, max: constraint.maxWidth }
      : { min: constraint.minHeight, max: constraint.maxHeight });
  }
/** Reads a segment's measured size or throws if geometry is missing. @param id Layout node id. @returns Size along the resize axis in CSS pixels. */
  const sizeOf = (id: string): number => {
    const size = sizes.get(id);
    if (size === undefined) throw new Error(`Missing size for layout node "${id}".`);
    return size;
  };
/** Reads a segment's resize limits or throws if constraints are missing. @param id Layout node id. @returns Minimum and maximum axis sizes in CSS pixels. */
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
/** Computes remaining growth or shrinkage capacity for one segment. @param node Segment to measure. @param grow Whether it is expanding rather than shrinking. @returns Available capacity in CSS pixels. */
    const capacity = (node: LayoutNode, grow: boolean): number => {
      const size = sizeOf(node.id);
      const limit = limitsOf(node.id);
      return Math.max(0, grow ? limit.max - size : size - limit.min);
    };
/** Sums the resize capacity of a set of segments. @param nodes Segments to measure. @param grow Whether capacity is for expansion or shrinkage. @returns Total available capacity in CSS pixels. */
    const totalCapacity = (nodes: LayoutNode[], grow: boolean): number =>
      nodes.reduce((total, node) => total + capacity(node, grow), 0);
    const expansionCapacity = totalCapacity(expanding, true);
    const shrinkCapacity = totalCapacity(shrinking, false);
    const amount = Math.min(Math.abs(delta), expansionCapacity, shrinkCapacity);
/** Distributes the clamped divider movement proportionally, respecting segment limits. @param nodes Segments to resize. @param grow Whether their sizes increase. */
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
  const directions = new Set([target.direction]);
/** Rebuilds aligned splits from resized segments while preserving orthogonal subtrees. @param node Current subtree. @returns Rebuilt subtree and its aggregate axis size. */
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
/** Replaces the resized aligned group in the full tree. @param node Current subtree. @returns Updated tree node. */
  const replace = (node: LayoutNode): LayoutNode => {
    if (node.id === group.id) return updatedGroup;
    if (node.kind === 'panel') return node;
    return { ...node, first: replace(node.first), second: replace(node.second) };
  };
  if (!current.root) throw new Error('Cannot resize an empty layout.');
  return parseLayout({ version: 1, root: replace(current.root) });
}
