import { assertSingletons, measureLayout, parseLayout, type Layout, type LayoutNode, type LayoutPanel } from './layout_model.ts';

export type WorkspaceMode = 'fixed' | 'canvas';

// A panel on the infinite board, in world coordinates. Higher z is in front.
export interface CanvasPanel extends LayoutPanel {
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
}

export interface CanvasLayout {
  panels: CanvasPanel[];
}

// Everything undo and redo cover: the mode and both arrangements. The camera is view state and is not stored.
// canvas is null until the canvas has been entered once, which is when it is seeded from the fixed layout.
export interface WorkspaceDocument {
  version: 2;
  mode: WorkspaceMode;
  fixed: Layout;
  canvas: CanvasLayout | null;
}

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function keys(value: Record<string, unknown>, expected: string[], label: string): void {
  if (Object.keys(value).some((key) => !expected.includes(key)))
    throw new Error(`${label} contains an unknown field.`);
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

function fitSize(panel: LayoutPanel, width: number, height: number): { width: number; height: number } {
  return {
    width: Math.min(panel.maxWidth ?? Infinity, Math.max(panel.minWidth, width)),
    height: Math.min(panel.maxHeight ?? Infinity, Math.max(panel.minHeight, height)),
  };
}

export function emptyCanvas(): CanvasLayout {
  return { panels: [] };
}

export function emptyWorkspace(): WorkspaceDocument {
  return { version: 2, mode: 'fixed', fixed: { version: 1, root: null }, canvas: null };
}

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

export function parseWorkspace(value: unknown): WorkspaceDocument {
  const document = record(value, 'Workspace');
  keys(document, ['version', 'mode', 'fixed', 'canvas'], 'Workspace');
  if (document.version !== 2) throw new Error('Unsupported workspace version.');
  if (document.mode !== 'fixed' && document.mode !== 'canvas') throw new Error('Workspace mode is invalid.');
  const canvas = document.canvas === null ? null : parseCanvas(document.canvas);
  if (document.mode === 'canvas' && canvas === null) throw new Error('Canvas mode requires a canvas layout.');
  return { version: 2, mode: document.mode, fixed: parseLayout(document.fixed), canvas };
}

function collectPanels(node: LayoutNode | null, into: LayoutPanel[] = []): LayoutPanel[] {
  if (!node) return into;
  if (node.kind === 'panel') into.push(node);
  else {
    collectPanels(node.first, into);
    collectPanels(node.second, into);
  }
  return into;
}

// The canvas a document first shows: every fixed panel where it sits in the fixed layout.
export function seedCanvas(
  fixed: Layout,
  viewportWidth: number,
  viewportHeight: number,
  gap: number,
  spread = 1,
): CanvasLayout {
  const geometry = measureLayout(fixed, viewportWidth, viewportHeight, gap);
  // Panels move away from the viewport center so they have room to breathe on the board.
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

// Entering canvas mode seeds the canvas the first time and keeps whatever the canvas already holds after that.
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

// Leaving canvas mode returns to the last saved fixed layout, which is never touched while on the canvas.
export function leaveCanvas(document: WorkspaceDocument): WorkspaceDocument {
  return { ...document, mode: 'fixed' };
}

// Back to front, which is the order to paint them in.
export function canvasPaintOrder(canvas: CanvasLayout): CanvasPanel[] {
  return [...canvas.panels].sort((a, b) => a.z - b.z);
}

function updatePanel(canvas: CanvasLayout, panelId: string, change: (panel: CanvasPanel) => CanvasPanel): CanvasLayout {
  if (!canvas.panels.some((panel) => panel.id === panelId)) throw new Error(`Canvas panel "${panelId}" not found.`);
  return { panels: canvas.panels.map((panel) => panel.id === panelId ? change(panel) : panel) };
}

export function moveCanvasPanel(canvas: CanvasLayout, panelId: string, x: number, y: number): CanvasLayout {
  finite(x, 'Canvas panel x');
  finite(y, 'Canvas panel y');
  return updatePanel(canvas, panelId, (panel) => ({ ...panel, x, y }));
}

// Moves the grabbed edges by (dx, dy). The size stays within the panel's limits and the opposite edges stay put.
export function resizeCanvasPanel(
  canvas: CanvasLayout,
  panelId: string,
  handle: ResizeHandle,
  dx: number,
  dy: number,
): CanvasLayout {
  finite(dx, 'Resize dx');
  finite(dy, 'Resize dy');
  return updatePanel(canvas, panelId, (panel) => {
    const west = handle.includes('w');
    const north = handle.includes('n');
    const size = fitSize(
      panel,
      panel.width + (west ? -dx : handle.includes('e') ? dx : 0),
      panel.height + (north ? -dy : handle.includes('s') ? dy : 0),
    );
    return {
      ...panel, ...size,
      x: west ? panel.x + panel.width - size.width : panel.x,
      y: north ? panel.y + panel.height - size.height : panel.y,
    };
  });
}

// Brings a panel in front of the others and renumbers z so it stays compact.
export function raiseCanvasPanel(canvas: CanvasLayout, panelId: string): CanvasLayout {
  const order = canvasPaintOrder(canvas);
  const index = order.findIndex((panel) => panel.id === panelId);
  if (index < 0) throw new Error(`Canvas panel "${panelId}" not found.`);
  const [raised] = order.splice(index, 1);
  order.push(raised);
  const z = new Map(order.map((panel, position) => [panel.id, position]));
  return { panels: canvas.panels.map((panel) => ({ ...panel, z: z.get(panel.id) as number })) };
}

export function addCanvasPanel(canvas: CanvasLayout, panel: LayoutPanel, x: number, y: number): CanvasLayout {
  const checked = parseLayout({ version: 1, root: panel }).root as LayoutPanel;
  if (canvas.panels.some((existing) => existing.id === checked.id))
    throw new Error(`Duplicate canvas panel ID "${checked.id}".`);
  const size = fitSize(checked, checked.minWidth, checked.minHeight);
  const top = canvas.panels.reduce((highest, existing) => Math.max(highest, existing.z), -1);
  return { panels: [...canvas.panels, { ...checked, x: finite(x, 'Canvas panel x'), y: finite(y, 'Canvas panel y'), ...size, z: top + 1 }] };
}

export function removeCanvasPanel(canvas: CanvasLayout, panelId: string): CanvasLayout {
  if (!canvas.panels.some((panel) => panel.id === panelId)) throw new Error(`Canvas panel "${panelId}" not found.`);
  return { panels: canvas.panels.filter((panel) => panel.id !== panelId) };
}

// Whether two canvases hold the same arrangement, ignoring z values that are merely renumbered.
export function sameCanvas(a: CanvasLayout, b: CanvasLayout): boolean {
  const left = canvasPaintOrder(a);
  const right = canvasPaintOrder(b);
  return left.length === right.length && left.every((panel, index) => {
    const other = right[index];
    return panel.id === other.id && panel.x === other.x && panel.y === other.y &&
      panel.width === other.width && panel.height === other.height;
  });
}
