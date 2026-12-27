/**
 * Adapts the native slot list to independent CSS background stacks and saved comparison rows.
 * Images and their companion values travel together while duplicate previews share one stack.
 * The board files styles and layout in one envelope; see updateComponentDeclarations.
 * @module
 */
import React from 'react';
import { gsap } from 'gsap';
import { NativeDragDropList, type DragDropListDrop, type DragDropListSelection } from './native_drag_drop_list';
import { NativeComparisonProperties, type ComponentPropertyColumn } from './native_component_properties';
import { backgroundLayerStackKey, parseBackgroundLayerSlots, reconcileBackgroundLayerSlots,
  type BackgroundLayerSlots } from './background_layer_slots';
import { backgroundLayerProperties, readBackgroundLayers, replaceBackgroundLayers, updateBackgroundLayer,
  type BackgroundLayer } from './background_layers';
import { buttonVariantHub, updateComponentDeclarations, type ComponentDeclarationUpdate,
  type ComponentPropertyUpdate } from './component_variant_hub';
import { parseColumns } from './style_comparison_workbench';
import { styleWorkbenchHub } from './style_workbench_hub';
import { stylePropertyDefault } from './style_property_defaults';
import { formatScrubbingParts, splitScrubbingText } from './scrubbing_value';

/**
 * Pairs saved slot identities with resolved cards without making empty slots CSS images.
 * The layout retains unavailable stacks while operations change only known cards.
 * This is the board and its movable deck; see reorderBackgroundLayerBoard.
 */
export interface BackgroundLayerBoard {
  layout: BackgroundLayerSlots;
  layers: ReadonlyMap<string, readonly BackgroundLayer[]>;
}

/** One visible slot addressed independently of the shared stack it displays. */
export interface BackgroundLayerCell {
  id: string;
  rowId: string;
  columnId: string;
  key: string;
}

/** A shared state block and preserved declarations used by NativeBackgroundLayers when filing edits. */
interface StackSource {
  column: ComponentPropertyColumn;
  declarations: string;
  base: string;
  error: string;
}

/**
 * Animates one layer's property drawer without adding a second accordion heading.
 * Its visible layer row remains the expansion control, like one card unfolding in place.
 * @param props Expanded state, accessible panel identity, and layer properties.
 * @returns An expandable property panel controlled by the layer row.
 */
function BackgroundLayerDetails({ expanded, id, children }: {
  expanded: boolean;
  id: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const panel = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const initialExpanded = React.useRef(expanded);
  const firstRender = React.useRef(true);
  React.useLayoutEffect(() => {
    const element = panel.current;
    const inner = content.current;
    if (!element || !inner) return;
    if (firstRender.current) { firstRender.current = false; return; }
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : .2;
    gsap.set(element, { overflow: 'hidden' });
    gsap.to(element, {
      height: expanded ? inner.offsetHeight : 0,
      duration, ease: 'power2.out', overwrite: true,
      onComplete: () => { if (expanded) gsap.set(element, { height: 'auto', overflow: 'visible' }); },
    });
    return () => gsap.killTweensOf(element);
  }, [expanded]);
  return <div ref={panel} id={id} className="style-editor-background-details"
    aria-hidden={!expanded} inert={!expanded}
    style={{ height: initialExpanded.current ? 'auto' : 0, overflow: initialExpanded.current ? 'visible' : 'hidden' }}>
    <div ref={content} className="style-editor-background-details-content">{children}</div>
  </div>;
}

/**
 * Addresses a preview slot without duplicating its CSS identity.
 * A card can appear in several windows; see backgroundLayerStackKey for its shared address.
 * @param row Shared row identity.
 * @param column Preview column identity.
 * @returns Stable list cell identity.
 */
export function backgroundLayerCellId(row: string, column: string): string {
  return JSON.stringify([row, column]);
}

/**
 * Associates resolved cards with their saved rows before an operation.
 * Unavailable stacks stay in metadata rather than being erased.
 * This lays the known cards on the board; see finishBoard.
 * @param board Reconciled board.
 * @returns Independently mutable known stack cells.
 */
function boardCells(board: BackgroundLayerBoard): Map<string, Map<string, BackgroundLayer>> {
  return new Map([...board.layers].map(([key, layers]) => {
    const slots = board.layout.stacks.find((stack) => stack.key === key)?.slots ?? [];
    if (slots.length !== layers.length) throw new Error('The background stack changed before the operation.');
    return [key, new Map(slots.map((row, index) => [row, layers[index]]))];
  }));
}

/**
 * Rebuilds ordered stacks while retaining unavailable stacks and unrelated empty rows.
 * The row order determines CSS image order, like reading cards from top to bottom.
 * See boardCells for the input mapping.
 * @param board Original board.
 * @param rows Next shared rows.
 * @param cells Updated known stack cells.
 * @returns Validated independent board.
 */
function finishBoard(board: BackgroundLayerBoard, rows: readonly string[],
  cells: ReadonlyMap<string, ReadonlyMap<string, BackgroundLayer>>): BackgroundLayerBoard {
  const keys = new Set([...board.layout.stacks.map((stack) => stack.key), ...cells.keys()]);
  return { layout: parseBackgroundLayerSlots({ version: 1, rows, stacks: [...keys].map((key) => ({
    key, slots: cells.has(key) ? rows.filter((row) => cells.get(key)!.has(row)) :
      board.layout.stacks.find((stack) => stack.key === key)!.slots,
  })) }), layers: new Map([...cells].map(([key, stack]) =>
    [key, rows.flatMap((row) => stack.has(row) ? [stack.get(row)!] : [])])) };
}

/**
 * Extends shared rows only far enough to hold a destination column's shifted cards.
 * Other stacks keep their original row identities, like extending a board beneath one column.
 * See reorderBackgroundLayerBoard for insertion.
 * @param rows Mutable shared row identities.
 * @param length Required row count.
 * @param createId Stable row identity factory.
 */
function extendRows(rows: string[], length: number, createId: () => string): void {
  while (rows.length < length) {
    const id = createId();
    if (!id || rows.includes(id)) throw new Error('Background slot identity is missing or duplicated.');
    rows.push(id);
  }
}

/**
 * Moves only one destination stack down to open insertion slots.
 * Global row insertion would disturb unrelated preview stacks.
 * This shifts one column of cards, not the board; see extendRows.
 * @param stack Destination cells.
 * @param rows Mutable shared rows.
 * @param start First shifted row index.
 * @param count Number of insertion slots.
 * @param createId Stable row identity factory.
 */
function shiftStack(stack: Map<string, BackgroundLayer>, rows: string[], start: number, count: number,
  createId: () => string): void {
  const shifted = [...stack].map(([row, layer]) => ({ index: rows.indexOf(row), layer }))
    .filter(({ index }) => index >= start).sort((a, b) => b.index - a.index);
  extendRows(rows, Math.max(start + count, ...shifted.map(({ index }) => index + count + 1)), createId);
  for (const { index, layer } of shifted) { stack.delete(rows[index]); stack.set(rows[index + count], layer); }
}

/**
 * Moves or Alt-copies a selected rectangle without overwriting occupied destinations.
 * Individual handles supply one card; grouped handles retain their relative row and column offsets.
 * Duplicate previews cannot send the same shared card to conflicting destinations.
 * This transfers cards between windows onto one board; see NativeDragDropList.
 * @param board Current resolved board.
 * @param cells Visible list coordinates.
 * @param columnIds Visible preview columns in display order.
 * @param drop Native move/copy intent.
 * @param createId Stable row identity factory.
 * @returns Updated board, leaving its input untouched.
 */
export function reorderBackgroundLayerBoard(board: BackgroundLayerBoard, cells: readonly BackgroundLayerCell[],
  columnIds: readonly string[], drop: DragDropListDrop, createId: () => string = () => crypto.randomUUID()): BackgroundLayerBoard {
  const target = cells.find((cell) => cell.id === drop.targetId);
  const sources = drop.sourceIds.map((id) => cells.find((cell) => cell.id === id));
  if (!target || !sources.length || sources.some((cell) => !cell))
    throw new Error('The background drag selection is no longer available.');
  const selected = sources.filter((cell): cell is BackgroundLayerCell => !!cell);
  const stacks = boardCells(board);
  if (drop.placement === 'on' && stacks.get(target.key)?.has(target.rowId))
    throw new Error('Background layers can only be dropped into empty slots.');
  const rows = [...board.layout.rows];
  const top = Math.min(...selected.map((cell) => rows.indexOf(cell.rowId)));
  const left = Math.min(...selected.map((cell) => columnIds.indexOf(cell.columnId)));
  const start = rows.indexOf(target.rowId) + (drop.placement === 'after' ? 1 : 0);
  const widthStart = columnIds.indexOf(target.columnId);
  const height = Math.max(...selected.map((cell) => rows.indexOf(cell.rowId))) - top + 1;
  if (top < 0 || left < 0 || start < 0 || widthStart < 0) throw new Error('The background drop target changed.');
  const transfers = new Map<string, { source: BackgroundLayerCell; key: string; index: number; layer: BackgroundLayer }>();
  const destinations = new Set<string>();
  for (const source of selected) {
    const column = columnIds[widthStart + columnIds.indexOf(source.columnId) - left];
    const key = cells.find((cell) => cell.columnId === column)?.key;
    const layer = stacks.get(source.key)?.get(source.rowId);
    if (!key || !stacks.has(key) || !layer) throw new Error('The background group does not fit an editable destination.');
    const index = start + rows.indexOf(source.rowId) - top;
    const identity = JSON.stringify([source.key, source.rowId]);
    const destination = JSON.stringify([key, index]);
    const previous = transfers.get(identity);
    if (previous) {
      if (previous.key !== key || previous.index !== index)
        throw new Error('Duplicate previews cannot move the same layer to different destinations.');
      continue;
    }
    if (destinations.has(destination)) throw new Error('Two layers cannot occupy the same shared destination.');
    destinations.add(destination);
    transfers.set(identity, { source, key, index, layer });
  }
  if (!drop.copy) for (const { source } of transfers.values()) stacks.get(source.key)!.delete(source.rowId);
  if (drop.placement !== 'on') {
    for (const key of new Set([...transfers.values()].map((transfer) => transfer.key)))
      shiftStack(stacks.get(key)!, rows, start, height, createId);
  }
  extendRows(rows, Math.max(...[...transfers.values()].map(({ index }) => index + 1)), createId);
  for (const { key, index, layer } of transfers.values()) {
    if (stacks.get(key)!.has(rows[index])) throw new Error('Background layers can only be dropped into empty slots.');
    stacks.get(key)!.set(rows[index], layer);
  }
  return finishBoard(board, rows, stacks);
}

/**
 * Inserts a fresh image above or below one preview slot and shifts only that stack.
 * Other previews retain their shared rows, so the new card fills only the target column.
 * @param board Current resolved board.
 * @param cells Visible list coordinates.
 * @param targetId Slot next to which the layer is inserted.
 * @param placement Whether to insert before or after the target.
 * @returns Updated board with a concrete new image layer.
 */
export function insertBackgroundLayerBoard(board: BackgroundLayerBoard, cells: readonly BackgroundLayerCell[],
  targetId: string, placement: 'before' | 'after'): BackgroundLayerBoard {
  const target = cells.find((cell) => cell.id === targetId);
  const stacks = boardCells(board);
  if (!target || !stacks.has(target.key))
    throw new Error('The background insertion target is no longer available.');
  const rows = [...board.layout.rows];
  const index = rows.indexOf(target.rowId);
  if (index < 0 || !stacks.get(target.key)!.has(target.rowId))
    throw new Error('The background insertion row is no longer available.');
  const start = index + (placement === 'after' ? 1 : 0);
  shiftStack(stacks.get(target.key)!, rows, start, 1, () => crypto.randomUUID());
  stacks.get(target.key)!.set(rows[start],
    readBackgroundLayers('background-image:linear-gradient(90deg, #fff, #000)').layers![0]);
  return finishBoard(board, rows, stacks);
}

/**
 * Appends a fresh image to one stack after the final saved row.
 * Wholly empty rows remain layout metadata and do not create visible placeholder cards.
 * @param board Current resolved board.
 * @param key Shared stack identity.
 * @param createId Stable row identity factory.
 * @returns Updated board with one new final image.
 */
export function appendBackgroundLayerBoard(board: BackgroundLayerBoard, key: string,
  createId: () => string = () => crypto.randomUUID()): BackgroundLayerBoard {
  const stacks = boardCells(board);
  const stack = stacks.get(key);
  if (!stack) throw new Error('The background append target is no longer available.');
  const id = createId();
  if (!id || board.layout.rows.includes(id))
    throw new Error('Background slot identity is missing or duplicated.');
  stack.set(id, readBackgroundLayers('background-image:linear-gradient(90deg, #fff, #000)').layers![0]);
  return finishBoard(board, [...board.layout.rows, id], stacks);
}

/**
 * Deletes only selected cards, removing a complete shared row when it has no unselected occupant.
 * Hidden or duplicate views cannot cause an unrelated stack's layer to disappear.
 * Empty individual cells remain available; select their entire row to remove a slot.
 * See reorderBackgroundLayerBoard for moving rather than destroying cards.
 * @param board Current resolved board.
 * @param cells Visible list coordinates.
 * @param ids Selected list cells.
 * @returns Updated board.
 */
export function deleteBackgroundLayerCells(board: BackgroundLayerBoard, cells: readonly BackgroundLayerCell[],
  ids: readonly string[]): BackgroundLayerBoard {
  if (!ids.length || ids.some((id) => !cells.some((cell) => cell.id === id)))
    throw new Error('The selected background slots are no longer available.');
  const selected = cells.filter((cell) => ids.includes(cell.id));
  const stacks = boardCells(board);
  let changed = false;
  for (const cell of selected) if (stacks.get(cell.key)?.delete(cell.rowId)) changed = true;
  const remove = new Set(board.layout.rows.filter((row) =>
    cells.filter((cell) => cell.rowId === row).every((cell) => ids.includes(cell.id)) &&
    board.layout.stacks.every((stack) => !stack.slots.includes(row) ||
      selected.some((cell) => cell.rowId === row && cell.key === stack.key))));
  if (!changed && !remove.size) throw new Error('Select the entire empty row to remove its slot.');
  return finishBoard(board, board.layout.rows.filter((row) => !remove.has(row)), stacks);
}

/**
 * Shows saved slot rows and expandable per-layer properties across comparison previews.
 * The reusable list owns gestures; this adapter owns CSS meaning and one coordinated save.
 * It is a stack of cards above their property drawers; see BackgroundLayerBoard.
 * @param props.columns Current preview columns, including hidden views.
 * @param props.drafts Unfinished property notes.
 * @param props.setDrafts Persists property notes through the workbench.
 * @param props.shortWide Whether previews occupy the side of the editor.
 * @param props.rememberedColors Persisted per-layer custom colors.
 * @param props.onRememberColor Persists a color before selecting a keyword.
 * @returns Background layer board with native property drawers.
 */
export function NativeBackgroundLayers({ columns, drafts, setDrafts, shortWide = false, rememberedColors, onRememberColor }: {
  columns: readonly ComponentPropertyColumn[];
  drafts: ReadonlyMap<string, string>;
  setDrafts: React.Dispatch<React.SetStateAction<ReadonlyMap<string, string>>>;
  shortWide?: boolean;
  rememberedColors?: ReadonlyMap<string, string>;
  onRememberColor?: (key: string, value: string) => void;
}): React.JSX.Element {
  const workbench = React.useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.current);
  React.useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
  const [selection, setSelection] = React.useState<DragDropListSelection>({ ids: new Set(), mode: 'individual' });
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set());
  const retained = React.useRef<{ columns: string; layout: BackgroundLayerSlots } | null>(null);
  const registry = buttonVariantHub.historyState().contents;
  const model = React.useMemo(() => {
    let layout = retained.current?.columns === workbench.columns ? retained.current.layout :
      parseColumns(workbench.columns).backgroundLayers ?? { version: 1 as const, rows: [], stacks: [] };
    const layers = new Map<string, readonly BackgroundLayer[]>();
    const sources = new Map<string, StackSource>();
    for (const column of columns) {
      const key = backgroundLayerStackKey(column.component, column.variant.id, column.state);
      if (sources.has(key)) continue;
      const snapshot = column.hub.current();
      const declarations = column.variant.id.startsWith('custom-') ? column.variant.styles[column.state] :
        snapshot.builtInOverrides.find((item) => item.id === column.variant.id)?.styles[column.state] ?? '';
      const base = column.variant.id.startsWith('custom-') ? '' :
        column.builtins.find((variant) => variant.id === column.variant.id)?.styles[column.state] ?? '';
      const source = { column, declarations, base, error: '' };
      sources.set(key, source);
      try {
        const stack = readBackgroundLayers(declarations, base);
        if (!stack.layers) throw new Error(`Resolve ${stack.unresolved.join(', ')} in the CSS editor before editing layers.`);
        const saved = layout.stacks.find((item) => item.key === key);
        const cards = saved?.slots.length === 0 && stack.layers.length === 1 &&
          stack.layers[0]['background-image'] === 'none' ? [] : stack.layers;
        layout = reconcileBackgroundLayerSlots(layout, key, cards.length);
        layers.set(key, cards);
      } catch (problem) { source.error = problem instanceof Error ? problem.message : String(problem); }
    }
    retained.current = { columns: workbench.columns, layout };
    return { board: { layout, layers }, sources };
  }, [workbench.columns, registry]);
  const visible = columns.filter((column) => column.visible !== false);
  const visibleKeys = new Set(visible.map((column) =>
    backgroundLayerStackKey(column.component, column.variant.id, column.state)));
  const occupiedRows = new Set(model.board.layout.stacks.filter((stack) => visibleKeys.has(stack.key))
    .flatMap((stack) => [...stack.slots]));
  const displayedRows = model.board.layout.rows.filter((rowId) => occupiedRows.has(rowId));
  const cells = model.board.layout.rows.flatMap((rowId) => columns.map((column): BackgroundLayerCell => ({
    id: backgroundLayerCellId(rowId, column.id), rowId, columnId: column.id,
    key: backgroundLayerStackKey(column.component, column.variant.id, column.state),
  })));
  const displayedCells = cells.filter((cell) => displayedRows.includes(cell.rowId));
  const visibleCells = displayedCells.filter((cell) => visible.some((column) => column.id === cell.columnId));
  const enabled = !!workbench.epoch && !workbench.error && !workbench.recovery;

  /** Checks raw and property drafts before changing a stack. @param key Shared stack identity. */
  function guard(key: string): void {
    const source = model.sources.get(key);
    const column = columns.find((item) => backgroundLayerStackKey(item.component, item.variant.id, item.state) === key);
    if (!source || !column || source.error || !column.ready || column.hasDraft(column.variant.id, column.state))
      throw new Error(source?.error || 'Finish or discard the raw CSS draft before editing background layers.');
    if ([...drafts.keys()].some((text) => {
      const parts: unknown = JSON.parse(text);
      return Array.isArray(parts) && parts[1] === source.column.component && parts[2] === source.column.variant.id &&
        parts[3] === source.column.state && backgroundLayerProperties.some((property) => parts[4] === property ||
          model.board.layout.rows.some((row) => parts[4] === JSON.stringify([row, property])));
    })) throw new Error('Finish or discard property drafts before changing background layers.');
  }

  /**
   * Files the board and changed declaration blocks without waiting for confirmation.
   * Errors propagate to the native list instead of claiming a completed move.
   * See updateComponentDeclarations for persistence.
   * @param board Updated resolved board.
   */
  function commit(board: BackgroundLayerBoard): void {
    const current = styleWorkbenchHub.current();
    if (current.columns !== workbench.columns || buttonVariantHub.historyState().contents !== registry)
      throw new Error('The background board changed before the operation. Try again.');
    const updates: ComponentDeclarationUpdate[] = [];
    for (const [key, layers] of board.layers) {
      const source = model.sources.get(key)!;
      const declarations = replaceBackgroundLayers(source.declarations, layers, source.base);
      if (declarations === source.declarations) continue;
      guard(key);
      updates.push({ component: source.column.component, variantId: source.column.variant.id,
        state: source.column.state, declarations });
    }
    updateComponentDeclarations(updates, JSON.stringify({ ...parseColumns(current.columns), backgroundLayers: board.layout }), current.drafts);
  }

  /**
   * Edits one drawer's cards and selected compatible peers using their latest authored stack.
   * Scrubbing preserves proportional numeric values and uses one final coordinated revision.
   * See updateBackgroundLayer for the longhand-only update.
   * @param rowId Drawer row.
   * @param updates Selected property assignments.
   * @param gesture Live property scrub token.
   * @param origin Original edited property, before the catalog calculates its selected peer values.
   */
  function editProperties(rowId: string, updates: readonly ComponentPropertyUpdate[], gesture?: symbol,
    origin?: ComponentPropertyUpdate): void {
    const changes = new Map<string, Map<string, string>>();
    for (const update of updates) {
      const key = backgroundLayerStackKey(update.component, update.variantId, update.state);
      const index = model.board.layout.stacks.find((stack) => stack.key === key)?.slots.indexOf(rowId) ?? -1;
      const property = backgroundLayerProperties.find((name) => name === update.property);
      if (index < 0 || !property)
        throw new Error('The background property is no longer available.');
      const column = columns.find((item) => backgroundLayerStackKey(item.component, item.variant.id, item.state) === key);
      if (!column?.ready || column.hasDraft(update.variantId, update.state))
        throw new Error('Finish or discard raw CSS drafts before editing background properties.');
      const before = model.board.layers.get(key)![index][property];
      const value = update.value || stylePropertyDefault(update.property);
      const isOrigin = !!origin && origin.component === update.component && origin.variantId === update.variantId &&
        origin.state === update.state && origin.property === property;
      const targets = new Set([JSON.stringify([key, rowId]), ...visibleCells.filter((cell) => selection.ids.has(cell.id) &&
        cell.rowId !== rowId && (!origin || isOrigin) &&
        visibleCells.some((item) => item.key === key && item.rowId === rowId && selection.ids.has(item.id)))
        .map((cell) => JSON.stringify([cell.key, cell.rowId]))]);
      for (const identity of targets) {
        const [targetKey, targetRow]: string[] = JSON.parse(identity);
        const targetIndex = model.board.layout.stacks.find((stack) => stack.key === targetKey)?.slots.indexOf(targetRow) ?? -1;
        if (targetIndex < 0) continue;
        const targetColumn = columns.find((item) => backgroundLayerStackKey(item.component, item.variant.id, item.state) === targetKey);
        if (!targetColumn?.ready || targetColumn.hasDraft(targetColumn.variant.id, targetColumn.state))
          throw new Error('Finish or discard raw CSS drafts before editing selected background layers.');
        for (const name of isOrigin && targetRow !== rowId ? backgroundLayerProperties : [property]) {
          const old = model.board.layers.get(targetKey)?.[targetIndex]?.[name];
          if (!old) throw new Error('The selected background stack is unresolved.');
          const from = splitScrubbingText(before), to = splitScrubbingText(value), peer = splitScrubbingText(old);
          const next = targetKey === key && targetRow === rowId || !from || !to || !peer || !from.number || from.unit !== to.unit
            ? value : formatScrubbingParts({ number: peer.number * to.number / from.number, unit: peer.unit });
          if (!CSS.supports(name, next)) continue;
          if ((targetKey !== key || targetRow !== rowId) && [...drafts.keys()].some((text) => {
            const parts: unknown = JSON.parse(text);
            return Array.isArray(parts) && parts[1] === targetColumn.component && parts[2] === targetColumn.variant.id &&
              parts[3] === targetColumn.state && parts[4] === JSON.stringify([targetRow, name]);
          })) throw new Error('Finish or discard drafts before editing selected background properties.');
          const names = changes.get(identity) ?? new Map<string, string>();
          names.set(name, next); changes.set(identity, names);
        }
      }
    }
    const declarations = new Map<string, string>();
    for (const [identity, names] of changes) {
      const [key, row]: string[] = JSON.parse(identity);
      const source = model.sources.get(key)!;
      const index = model.board.layout.stacks.find((stack) => stack.key === key)!.slots.indexOf(row);
      for (const [name, value] of names) {
        const property = backgroundLayerProperties.find((item) => item === name)!;
        declarations.set(key, updateBackgroundLayer(declarations.get(key) ?? source.declarations, index, property, value, source.base));
      }
    }
    const current = styleWorkbenchHub.current();
    if (current.columns !== workbench.columns || buttonVariantHub.historyState().contents !== registry)
      throw new Error('The background properties changed before the edit. Try again.');
    updateComponentDeclarations([...declarations].map(([key, text]) => {
      const column = model.sources.get(key)!.column;
      return { component: column.component, variantId: column.variant.id, state: column.state, declarations: text };
    }), JSON.stringify({ ...parseColumns(current.columns), backgroundLayers: model.board.layout }), current.drafts, gesture);
  }

  return <div className="style-editor-background-layers">
    {[...model.sources].filter(([, source]) => source.error).map(([key, source]) =>
      <p key={key} role="status">{source.column.variant.name}: {source.error}</p>)}
    <NativeDragDropList label="Background layers" className="style-editor-background-list"
      rows={displayedRows.map((id, index) => ({ id, label: `Layer ${index + 1}` }))}
      columns={columns.map((column) => ({ id: column.id, label: column.variant.name, visible: column.visible,
        disabled: !!model.sources.get(backgroundLayerStackKey(column.component, column.variant.id, column.state))?.error ||
          !column.ready || column.hasDraft(column.variant.id, column.state) }))}
      items={displayedCells.map((cell) => ({ ...cell,
        empty: !model.board.layout.stacks.find((stack) => stack.key === cell.key)?.slots.includes(cell.rowId),
        disabled: !!model.sources.get(cell.key)?.error || !columns.find((column) => column.id === cell.columnId)?.ready ||
          !!columns.find((column) => column.id === cell.columnId)?.hasDraft(model.sources.get(cell.key)!.column.variant.id, model.sources.get(cell.key)!.column.state),
      }))}
      disabled={!enabled} selection={selection} onSelectionChange={setSelection}
      itemClassName="style-editor-property-value"
      expandableRows={new Set(model.board.layout.stacks.flatMap((stack) => stack.slots))}
      expandedRows={expanded} onRowExpandedChange={(row, open) => setExpanded((previous) => {
        const next = new Set(previous);
        if (open) next.add(row); else next.delete(row);
        return next;
      })}
      onDelete={(ids) => {
        for (const cell of visibleCells.filter((cell) => ids.includes(cell.id))) guard(cell.key);
        commit(deleteBackgroundLayerCells(model.board, visibleCells, ids));
      }}
      canDrop={(drop) => {
        try { reorderBackgroundLayerBoard(model.board, visibleCells, visible.map((column) => column.id), drop); return true; }
        catch { return false; }
      }}
      onDrop={(drop) => commit(reorderBackgroundLayerBoard(model.board, visibleCells, visible.map((column) => column.id), drop))}
      insertItemKind="layer"
      onInsertItem={(targetId, placement) => {
        const target = displayedCells.find((item) => item.id === targetId);
        if (!target) throw new Error('The background insertion target is no longer available.');
        guard(target.key);
        const board = insertBackgroundLayerBoard(model.board, displayedCells, targetId, placement);
        commit(board);
      }}
      onInsertRow={(targetIds, placement) => {
        const targets = targetIds.map((id) => visibleCells.find((cell) => cell.id === id));
        if (!targets.length)
          throw new Error('The background insertion row is no longer available.');
        const unique = new Map<string, BackgroundLayerCell>();
        for (const target of targets) {
          if (!target) throw new Error('The background insertion row is no longer available.');
          unique.set(target.key, target);
        }
        for (const key of unique.keys()) guard(key);
        let board: BackgroundLayerBoard = model.board;
        for (const target of unique.values())
          board = insertBackgroundLayerBoard(board, displayedCells, target.id, placement);
        commit(board);
      }}
      onAppendItem={(columnId) => {
        const column = columns.find((item) => item.id === columnId);
        if (!column) throw new Error('The background append column is no longer available.');
        const key = backgroundLayerStackKey(column.component, column.variant.id, column.state);
        guard(key);
        const board = appendBackgroundLayerBoard(model.board, key);
        commit(board);
      }}
      onCreateItem={(id) => {
        const cell = displayedCells.find((item) => item.id === id);
        if (!cell) throw new Error('The background slot is no longer available.');
        guard(cell.key);
        const stacks = boardCells(model.board);
        if (stacks.get(cell.key)!.has(cell.rowId)) throw new Error('The background slot already contains a layer.');
        stacks.get(cell.key)!.set(cell.rowId, readBackgroundLayers('background-image:linear-gradient(90deg, #fff, #000)').layers![0]);
        commit(finishBoard(model.board, model.board.layout.rows, stacks));
      }}
      renderItem={(item) => {
        const cell = cells.find((candidate) => candidate.id === item.id)!;
        const index = model.board.layout.stacks.find((stack) => stack.key === cell.key)?.slots.indexOf(cell.rowId) ?? -1;
        const layer = model.board.layers.get(cell.key)?.[index];
        return layer ? <span className="style-editor-background-card" title={layer['background-image']}>
          {layer['background-image'] === 'none' ? '' : layer['background-image']}</span> : null;
      }}
      renderDetails={(row, selected, rowSelected, open, detailsId) => {
        const occupied = columns.filter((column) => model.board.layout.stacks.find((stack) =>
          stack.key === backgroundLayerStackKey(column.component, column.variant.id, column.state))?.slots.includes(row.id));
        if (!occupied.length) return null;
        const drawerColumns = columns.map((column): ComponentPropertyColumn => {
          const key = backgroundLayerStackKey(column.component, column.variant.id, column.state);
          const index = model.board.layout.stacks.find((stack) => stack.key === key)?.slots.indexOf(row.id) ?? -1;
          const layer = model.board.layers.get(key)?.[index];
          return { ...column, propertyKeyPrefix: row.id, empty: !layer, ready: column.ready && !!layer,
            variant: { ...column.variant, styles: { ...column.variant.styles, [column.state]: layer ?
              backgroundLayerProperties.map((name) => `${name}:${layer[name]};`).join('') : '' } } };
        });
        return <BackgroundLayerDetails id={detailsId} expanded={open}>
          <NativeComparisonProperties columns={drawerColumns} component={columns[0].component} hub={columns[0].hub}
            builtins={columns[0].builtins} ready={enabled} hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts}
            resetSignal={null} comparison shortWide={shortWide} propertyScope={{ id: row.id, names: backgroundLayerProperties,
              rowSelected,
              selectedColumns: new Set(columns.filter((column) => selected.ids.has(backgroundLayerCellId(row.id, column.id))).map((column) => column.id)),
              onPropertySelection: () => {
                const ids = columns.map((column) => backgroundLayerCellId(row.id, column.id));
                if (!ids.some((id) => selected.ids.has(id))) return false;
                const remaining = new Set(selection.ids);
                for (const id of ids) remaining.delete(id);
                setSelection({ ids: remaining, mode: selection.mode });
                return true;
              },
              apply: (updates, gesture, origin) => editProperties(row.id, updates, gesture, origin) }}
            rememberedColors={rememberedColors} onRememberColor={onRememberColor} />
        </BackgroundLayerDetails>;
      }} />
  </div>;
}
