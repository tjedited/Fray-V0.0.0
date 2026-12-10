/**
 * Defines workspace documents and operations for fixed and freeform canvas layouts.
 * @module
 */
import { assertSingletons, measureLayout, parseLayout, type Layout, type LayoutNode, type LayoutPanel } from './layout_model.ts';
import { consolePanelType, styleEditorPanelType } from './panel_types.ts';

/** Active workspace presentation: docked fixed layout or freeform canvas. */
export type WorkspaceMode = 'fixed' | 'canvas';

/** A freeform panel positioned in canvas world coordinates; larger z values paint in front. */
export interface CanvasPanel extends LayoutPanel {
  /** Left edge in canvas world coordinates. */
  x: number;
  /** Top edge in canvas world coordinates. */
  y: number;
  /** Panel width in canvas units, constrained by inherited min/max dimensions. */
  width: number;
  /** Panel height in canvas units, constrained by inherited min/max dimensions. */
  height: number;
  /** Stacking order; larger values are painted in front. */
  z: number;
}

/** Panel collection for the freeform workspace canvas. */
export interface CanvasLayout {
  panels: CanvasPanel[];
}

/** Undoable workspace state: mode and both layouts; camera/view state is intentionally excluded. */
export interface WorkspaceDocument {
  /** Persisted workspace schema version. */
  version: 2;
  /** Which arrangement is currently displayed and edited. */
  mode: WorkspaceMode;
  /** Docked arrangement, preserved while canvas mode is active. */
  fixed: Layout;
  /** Freeform arrangement, null until canvas mode is entered for the first time. */
  canvas: CanvasLayout | null;
}

/** Canvas resize grip or grip pair, named by the edges it moves. */
export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Validates an unknown value is a non-array object. @param value Candidate parsed value. @param label Schema name for validation errors. @returns The narrowed record. */
function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

/** Rejects fields not explicitly allowed by the workspace schema. @param value Object to inspect. @param expected Allowed property names. @param label Schema name for errors. */
function keys(value: Record<string, unknown>, expected: string[], label: string): void {
  if (Object.keys(value).some((key) => !expected.includes(key)))
    throw new Error(`${label} contains an unknown field.`);
}

/** Parses a finite number, including negative world coordinates. @param value Candidate value. @param label Field name for errors. @returns The validated number. */
function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

/** Clamps requested dimensions to a panel's minimum and optional maximum bounds. @param panel Sizing constraints. @param width Requested width in CSS pixels. @param height Requested height in CSS pixels. @returns Bounded width and height. */
function fitSize(panel: LayoutPanel, width: number, height: number): { width: number; height: number } {
  return {
    width: Math.min(panel.maxWidth ?? Infinity, Math.max(panel.minWidth, width)),
    height: Math.min(panel.maxHeight ?? Infinity, Math.max(panel.minHeight, height)),
  };
}

/** Creates a canvas with no panels. @returns A fresh empty canvas value. */
export function emptyCanvas(): CanvasLayout {
  return { panels: [] };
}

/** Creates a fixed-mode workspace with an empty fixed layout and uninitialized canvas. @returns A fresh version-2 document. */
export function emptyWorkspace(): WorkspaceDocument {
  return { version: 2, mode: 'fixed', fixed: { version: 1, root: null }, canvas: null };
}

/**
 * Creates a numbered panel with the workspace's default size constraints.
 * @param id Panel identifier; Panel 1 is the application console.
 * @returns A new panel descriptor.
 */
export function defaultPanel(id: string): LayoutPanel {
  return {
    kind: 'panel', id, panelType: id === 'Panel 1' ? consolePanelType : 'preview',
    minWidth: 200, minHeight: 120, maxWidth: null, maxHeight: null,
  };
}

/**
 * Creates a new workspace with the application Style Editor open.
 * @returns A fixed workspace containing only the Style Editor.
 */
export function defaultWorkspace(): WorkspaceDocument {
  return { ...emptyWorkspace(), fixed: { version: 1, root: { ...defaultPanel('Style Editor'), panelType: styleEditorPanelType } } };
}

/** Validates canvas panel data, ids, dimensions, and singleton panel types. @param value Candidate persisted canvas. @returns Normalized canvas layout. @throws If its schema or panel constraints are invalid. */
export function parseCanvas(value: unknown): CanvasLayout {
  const canvas = record(value, 'Canvas');
  keys(canvas, ['panels'], 'Canvas');
  if (!Array.isArray(canvas.panels)) throw new Error('Canvas panels must be an array.');
  const ids = new Set<string>();
  const panels = canvas.panels.map((input): CanvasPanel => {
    const item = record(input, 'Canvas panel');
    keys(item, ['kind', 'id', 'panelType', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'x', 'y', 'width', 'height', 'z'],
      'Canvas panel');
    const { x, y, width, height, z, ...rest } = item;
    // The shared panel parser validates identity and sizing limits.
    const base = parseLayout({ version: 1, root: rest }).root as LayoutPanel;
    if (ids.has(base.id)) throw new Error(`Duplicate canvas panel ID "${base.id}".`);
    ids.add(base.id);
    const size = fitSize(base, finite(width, 'Canvas panel width'), finite(height, 'Canvas panel height'));
    if (size.width !== width || size.height !== height)
      throw new Error(`Canvas panel "${base.id}" violates its size limits.`);
    return { ...base, x: finite(x, 'Canvas panel x'), y: finite(y, 'Canvas panel y'), ...size, z: finite(z, 'Canvas panel z') };
  });
  assertSingletons(panels);
  return { panels };
}

/** Validates a workspace document and its fixed and optional canvas layouts. @param value Candidate persisted document. @returns Normalized version-2 workspace. @throws If the version, mode, or nested layouts are invalid. */
export function parseWorkspace(value: unknown): WorkspaceDocument {
  const document = record(value, 'Workspace');
  keys(document, ['version', 'mode', 'fixed', 'canvas'], 'Workspace');
  if (document.version !== 2) throw new Error('Unsupported workspace version.');
  if (document.mode !== 'fixed' && document.mode !== 'canvas') throw new Error('Workspace mode is invalid.');
  const canvas = document.canvas === null ? null : parseCanvas(document.canvas);
  if (document.mode === 'canvas' && canvas === null) throw new Error('Canvas mode requires a canvas layout.');
  return { version: 2, mode: document.mode, fixed: parseLayout(document.fixed), canvas };
}

/** Collects fixed-layout panel definitions in tree order. @param node Subtree to traverse. @param into Optional panel accumulator. @returns The accumulator with all panel leaves. */
function collectPanels(node: LayoutNode | null, into: LayoutPanel[] = []): LayoutPanel[] {
  if (!node) return into;
  if (node.kind === 'panel') into.push(node);
  else {
    collectPanels(node.first, into);
    collectPanels(node.second, into);
  }
  return into;
}

/** Seeds a freeform canvas from the fixed layout's measured panel rectangles. @param fixed Fixed layout to copy. @param viewportWidth Viewport width in CSS pixels. @param viewportHeight Viewport height in CSS pixels. @param gap Gap between fixed panels in CSS pixels. @param spread Multiplier for distance from viewport center. @returns Canvas panels with their initial positions, sizes, and stacking order. */
export function seedCanvas(
  fixed: Layout,
  viewportWidth: number,
  viewportHeight: number,
  gap: number,
  spread = 1,
): CanvasLayout {
  const geometry = measureLayout(fixed, viewportWidth, viewportHeight, gap);
  /** Moves seeded panels away from the viewport center according to the spread factor. @param value Panel coordinate. @param size Panel dimension. @param center Viewport center on this axis. @returns Adjusted panel coordinate. */
  const apart = (value: number, size: number, center: number): number => center + (value + size / 2 - center) * spread - size / 2;
  const definitions = new Map(collectPanels(parseLayout(fixed).root).map((panel) => [panel.id, panel]));
  return {
    panels: geometry.panels.map((rect, index) => {
      const panel = definitions.get(rect.id) as LayoutPanel;
      return { ...panel, x: apart(rect.x, rect.width, viewportWidth / 2), y: apart(rect.y, rect.height, viewportHeight / 2),
        width: rect.width, height: rect.height, z: index };
    }),
  };
}

/** Switches to canvas mode, seeding it from fixed layout only on first entry. @param document Current workspace. @param viewportWidth Viewport width in CSS pixels. @param viewportHeight Viewport height in CSS pixels. @param gap Fixed-layout gap in CSS pixels. @param spread Initial seed spread factor. @returns A copied document in canvas mode. */
export function enterCanvas(
  document: WorkspaceDocument,
  viewportWidth: number,
  viewportHeight: number,
  gap: number,
  spread = 1,
): WorkspaceDocument {
  const canvas = document.canvas ?? seedCanvas(document.fixed, viewportWidth, viewportHeight, gap, spread);
  return { ...document, mode: 'canvas', canvas };
}

/** Switches back to fixed mode without changing either arrangement. @param document Current workspace. @returns A copied document in fixed mode. */
export function leaveCanvas(document: WorkspaceDocument): WorkspaceDocument {
  return { ...document, mode: 'fixed' };
}

/** Orders panels from back to front for painting. @param canvas Canvas to order. @returns A sorted copy; the canvas array is not mutated. */
export function canvasPaintOrder(canvas: CanvasLayout): CanvasPanel[] {
  return [...canvas.panels].sort((a, b) => a.z - b.z);
}

/** Applies an immutable update to one identified canvas panel. @param canvas Current canvas. @param panelId Panel to update. @param change Transformation applied to that panel. @returns Canvas with the transformed panel. @throws If the panel id is absent. */
function updatePanel(canvas: CanvasLayout, panelId: string, change: (panel: CanvasPanel) => CanvasPanel): CanvasLayout {
  if (!canvas.panels.some((panel) => panel.id === panelId)) throw new Error(`Canvas panel "${panelId}" not found.`);
  return { panels: canvas.panels.map((panel) => panel.id === panelId ? change(panel) : panel) };
}

/** Moves a canvas panel to a world-coordinate position. @param canvas Current canvas. @param panelId Panel to move. @param x New left coordinate in canvas units. @param y New top coordinate in canvas units. @returns Updated canvas; input remains unchanged. */
export function moveCanvasPanel(canvas: CanvasLayout, panelId: string, x: number, y: number): CanvasLayout {
  finite(x, 'Canvas panel x');
  finite(y, 'Canvas panel y');
  return updatePanel(canvas, panelId, (panel) => ({ ...panel, x, y }));
}

/** Resizes a canvas panel by moving the selected edge or corner while fixing its opposite edges. @param canvas Current canvas. @param panelId Panel to resize. @param handle Edges being dragged. @param dx Horizontal pointer delta in canvas units. @param dy Vertical pointer delta in canvas units. @param minimumHeight Transient content minimum, not saved in the panel. @param displayedHeight Height at gesture start when content expanded the panel. @returns Updated canvas with dimensions clamped to panel limits. */
export function resizeCanvasPanel(
  canvas: CanvasLayout,
  panelId: string,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minimumHeight = 0,
  displayedHeight?: number,
): CanvasLayout {
  finite(dx, 'Resize dx');
  finite(dy, 'Resize dy');
  return updatePanel(canvas, panelId, (panel) => {
    const minHeight = Math.max(panel.minHeight, minimumHeight);
    if (!Number.isFinite(minHeight) || minHeight > (panel.maxHeight ?? Infinity))
      throw new Error(`Panel "${panel.id}" has incompatible content height constraints.`);
    if (displayedHeight !== undefined) finite(displayedHeight, 'Displayed height');
    const startHeight = Math.max(panel.height, minHeight, displayedHeight ?? 0);
    const west = handle.includes('w');
    const north = handle.includes('n');
    const size = fitSize(
      { ...panel, minHeight },
      panel.width + (west ? -dx : handle.includes('e') ? dx : 0),
      startHeight + (north ? -dy : handle.includes('s') ? dy : 0),
    );
    return {
      ...panel, ...size,
      x: west ? panel.x + panel.width - size.width : panel.x,
      y: north ? panel.y + startHeight - size.height : panel.y,
    };
  });
}

/** Brings the selected panel to the front and compacts all z indices. @param canvas Current canvas. @param panelId Panel to raise. @returns Updated canvas with compact stacking order. @throws If the panel id is absent. */
export function raiseCanvasPanel(canvas: CanvasLayout, panelId: string): CanvasLayout {
  const order = canvasPaintOrder(canvas);
  const index = order.findIndex((panel) => panel.id === panelId);
  if (index < 0) throw new Error(`Canvas panel "${panelId}" not found.`);
  const [raised] = order.splice(index, 1);
  order.push(raised);
  const z = new Map(order.map((panel, position) => [panel.id, position]));
  return { panels: canvas.panels.map((panel) => ({ ...panel, z: z.get(panel.id) as number })) };
}

/** Adds a validated panel at its minimum size and places it above current panels. @param canvas Current canvas. @param panel Panel definition to add. @param x Left world-coordinate position. @param y Top world-coordinate position. @returns Updated canvas. @throws If its id duplicates an existing canvas panel; callers still enforce workspace singleton types. */
export function addCanvasPanel(canvas: CanvasLayout, panel: LayoutPanel, x: number, y: number): CanvasLayout {
  const checked = parseLayout({ version: 1, root: panel }).root as LayoutPanel;
  if (canvas.panels.some((existing) => existing.id === checked.id))
    throw new Error(`Duplicate canvas panel ID "${checked.id}".`);
  const size = fitSize(checked, checked.minWidth, checked.minHeight);
  const top = canvas.panels.reduce((highest, existing) => Math.max(highest, existing.z), -1);
  return { panels: [...canvas.panels, { ...checked, x: finite(x, 'Canvas panel x'), y: finite(y, 'Canvas panel y'), ...size, z: top + 1 }] };
}

/** Removes a panel from the canvas. @param canvas Current canvas. @param panelId Panel to remove. @returns Updated canvas. @throws If the panel id is absent. */
export function removeCanvasPanel(canvas: CanvasLayout, panelId: string): CanvasLayout {
  if (!canvas.panels.some((panel) => panel.id === panelId)) throw new Error(`Canvas panel "${panelId}" not found.`);
  return { panels: canvas.panels.filter((panel) => panel.id !== panelId) };
}

/** Compares panel positions, sizes, and front-to-back order while ignoring numeric z labels. @param a First canvas. @param b Second canvas. @returns Whether their displayed arrangements match. */
export function sameCanvas(a: CanvasLayout, b: CanvasLayout): boolean {
  const left = canvasPaintOrder(a);
  const right = canvasPaintOrder(b);
  return left.length === right.length && left.every((panel, index) => {
    const other = right[index];
    return panel.id === other.id && panel.x === other.x && panel.y === other.y &&
      panel.width === other.width && panel.height === other.height;
  });
}
