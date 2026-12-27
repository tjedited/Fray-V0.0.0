/**
 * Presents reusable slot-based lists with row, box, and individual selection.
 * Callers own their data while this component owns selection and drag/delete gestures.
 * The list acts like a board of movable cards; see {@link NativeContainer} for item appearances.
 * @module
 */
import React from 'react';
import { NativeContainer, type NativeContainerProps } from './native_container';
import { NativeDragHandleIcon } from './native_drag_handle_icon';
import { clickSelection } from './console_selection';
import './Fray Styles/01 Basic Components/fray_native_drag_drop_list.css';

/** A shared row label with optional caller-rendered details. */
export interface DragDropListRow {
  id: string;
  label: string;
}

/** One independently visible column of slots. */
export interface DragDropListColumn {
  id: string;
  label: string;
  visible?: boolean;
  disabled?: boolean;
}

/** A slot, whether occupied or empty, at one row/column coordinate. */
export interface DragDropListItem {
  id: string;
  rowId: string;
  columnId: string;
  empty?: boolean;
  disabled?: boolean;
}

/** Selected slot identities and the gesture that assembled them. */
export interface DragDropListSelection {
  ids: ReadonlySet<string>;
  mode: 'individual' | 'box';
}

/** One requested move or copy, interpreted against the caller's latest data. */
export interface DragDropListDrop {
  sourceIds: readonly string[];
  targetId: string;
  placement: 'on' | 'before' | 'after';
  copy: boolean;
}

/** Reusable list data, render slots, and independently handled operations. */
export interface NativeDragDropListProps {
  label: string;
  rows: readonly DragDropListRow[];
  columns: readonly DragDropListColumn[];
  items: readonly DragDropListItem[];
  selection?: DragDropListSelection;
  onSelectionChange?: (selection: DragDropListSelection) => void;
  onDelete: (ids: readonly string[]) => void;
  onDrop: (drop: DragDropListDrop) => void;
  /** Additional domain-specific drop validation; occupied slots are never overwritten. */
  canDrop?: (drop: DragDropListDrop) => boolean;
  onCreateItem?: (id: string) => void;
  /** Adds a slot before a given item, or after the column's last slot. */
  onCreateSlot?: (columnId: string, beforeId?: string) => void;
  /** Inserts a new item immediately above or below the target. */
  onInsertItem?: (targetId: string, placement: 'before' | 'after') => void;
  /** Inserts alongside every occupied target in a row. */
  onInsertRow?: (targetIds: readonly string[], placement: 'before' | 'after') => void;
  /** Names inserted items in the native menu. */
  insertItemKind?: 'item' | 'layer';
  /** Adds the first item to an otherwise empty list. */
  onAppendItem?: (columnId: string) => void;
  renderItem: (item: DragDropListItem, selected: boolean) => React.ReactNode;
  /** Selected layers can expose all their child properties as selected through this render slot. */
  renderDetails?: (row: DragDropListRow, selection: DragDropListSelection, rowSelected: boolean,
    expanded: boolean, detailsId: string) => React.ReactNode;
  /** Rows whose caller-rendered details can unfold beneath the row header. */
  expandableRows?: ReadonlySet<string>;
  /** Controlled row expansion state for accordion-style rows. */
  expandedRows?: ReadonlySet<string>;
  /** Receives a requested expansion change for one row. */
  onRowExpandedChange?: (rowId: string, expanded: boolean) => void;
  itemVariant?: NativeContainerProps['variant'];
  itemClassName?: string;
  disabled?: boolean;
  className?: string;
}

/** Coordinates for a clean rectangular selection. */
interface SelectionBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Shows a list handle's reversible panel-style grip while it is hovered or keyboard-focused.
 * Keeping interaction state with the handle prevents removed handles from retaining hover state.
 * The handle is a movable card's grip; see {@link NativeDragHandleIcon}.
 * @param props Button behavior and accessible label supplied by the list.
 * @returns A draggable button with an animated indicator.
 */
function DragListHandle(props: React.ComponentPropsWithoutRef<'button'>): React.JSX.Element {
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  return <button {...props} onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={(event) => setFocused(event.currentTarget.matches(':focus-visible'))}
    onBlur={() => setFocused(false)}>
    <NativeDragHandleIcon expanded={hovered || focused} />
  </button>;
}

/**
 * Renders a reusable native drag-and-drop list without interpreting the caller's data.
 * Individual handles move their own item; a box handle moves the whole box, and complete rows are promoted.
 * Empty slots offer creation, Delete affects only selected slots, and Alt changes a move into a copy.
 * Native menus and keyboard pickup/drop provide alternatives to dragging cards on the board.
 * See {@link DragDropListDrop} for the operation sent to the caller.
 * @param props List coordinates, render slots, and synchronous operation handlers.
 * @returns An accessible selectable list grid.
 */
export function NativeDragDropList({ label, rows, columns, items, selection: controlled, onSelectionChange,
  onDelete, onDrop, canDrop, onCreateItem, onCreateSlot, renderItem, renderDetails, expandableRows,
  expandedRows, onRowExpandedChange, onInsertItem, onInsertRow, insertItemKind = 'item', onAppendItem, itemVariant, itemClassName,
  disabled = false, className }: NativeDragDropListProps): React.JSX.Element {
  const [local, setLocal] = React.useState<DragDropListSelection>({ ids: new Set(), mode: 'individual' });
  const [error, setError] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [dropTarget, setDropTarget] = React.useState<DragDropListDrop | null>(null);
  const [box, setBox] = React.useState<SelectionBox | null>(null);
  const host = React.useRef<HTMLDivElement>(null);
  const pointerEvents = React.useRef(new WeakSet<PointerEvent>());
  const anchor = React.useRef<string | undefined>(undefined);
  const selecting = React.useRef<{ id: string; pointerId: number; moved: boolean } | null>(null);
  const dragging = React.useRef<{ ids: readonly string[]; keyboard: boolean } | null>(null);
  const menu = React.useRef<{ id: string; ids: readonly string[]; target: string | null;
    row?: string; rowTargets?: readonly string[] } | null>(null);
  const identity = React.useId();
  const visibleColumns = columns.filter((column) => column.visible !== false);
  const visible = rows.flatMap((row) => visibleColumns.flatMap((column) =>
    items.filter((item) => item.rowId === row.id && item.columnId === column.id)));
  const selectable = visible.filter((item) => !disabled && !item.disabled);
  const selection = controlled ?? local;
  const chosen = selectable.filter((item) => selection.ids.has(item.id));
  const selected = new Set(chosen.map((item) => item.id));
  const current = React.useRef({ visible, selectable, selected, selection, items, disabled, onDelete, onCreateItem,
    onCreateSlot, onInsertItem, onInsertRow });
  current.current = { visible, selectable, selected, selection, items, disabled, onDelete, onCreateItem,
    onCreateSlot, onInsertItem, onInsertRow };
  const rowSelected = new Set(rows.filter((row) => {
    const cells = selectable.filter((item) => item.rowId === row.id);
    return cells.length > 0 && cells.every((item) => selected.has(item.id));
  }).map((row) => row.id));
  const rowIndexes = chosen.map((item) => rows.findIndex((row) => row.id === item.rowId));
  const columnIndexes = chosen.map((item) => visibleColumns.findIndex((column) => column.id === item.columnId));
  const rectangle = selection.mode === 'box' && chosen.length > 0 &&
    chosen.length === (Math.max(...rowIndexes) - Math.min(...rowIndexes) + 1) *
      (Math.max(...columnIndexes) - Math.min(...columnIndexes) + 1);
  const boxHandle = rectangle ? chosen.find((item) => item.rowId === rows[Math.min(...rowIndexes)]?.id &&
    item.columnId === visibleColumns[Math.max(...columnIndexes)]?.id)?.id : undefined;

  /**
   * Reports operation failures without hiding them behind a successful gesture.
   * @param action Operation supplied by the caller.
   */
  function perform(action: () => void): void {
    try { action(); setError(''); }
    catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
  }

  /**
   * Publishes selection so descendants can reflect selected parent items.
   * @param next Complete next selection.
   */
  function select(next: DragDropListSelection): void {
    if (!controlled) setLocal(next);
    onSelectionChange?.(next);
  }

  /**
   * Selects the inclusive rectangle between two visible slots, skipping disabled items.
   * @param from Anchor slot identity.
   * @param to Destination slot identity.
   * @returns Selected slot identities.
   */
  function range(from: string, to: string): Set<string> {
    const first = selectable.find((item) => item.id === from);
    const last = selectable.find((item) => item.id === to);
    if (!first || !last) return new Set();
    const a = rows.findIndex((row) => row.id === first.rowId);
    const b = rows.findIndex((row) => row.id === last.rowId);
    const x = visibleColumns.findIndex((column) => column.id === first.columnId);
    const y = visibleColumns.findIndex((column) => column.id === last.columnId);
    return new Set(selectable.filter((item) => {
      const row = rows.findIndex((candidate) => candidate.id === item.rowId);
      const column = visibleColumns.findIndex((candidate) => candidate.id === item.columnId);
      return row >= Math.min(a, b) && row <= Math.max(a, b) && column >= Math.min(x, y) && column <= Math.max(x, y);
    }).map((item) => item.id));
  }

  /**
   * Applies plain, toggle, or rectangular range selection to a slot.
   * A plain press retains selected peers unless an expanded-list row is selected.
   * @param id Slot identity.
   * @param event Held selection modifiers.
   * @param collapseRow Whether a pointer press should narrow a selected expandable row.
   */
  function selectItem(id: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
    collapseRow = false): void {
    const item = selectable.find((candidate) => candidate.id === id);
    if (!item) return;
    if (event.shiftKey && anchor.current && selectable.some((item) => item.id === anchor.current))
      select({ ids: range(anchor.current, id), mode: 'box' });
    else {
      if (selected.has(id) && !event.metaKey && !event.ctrlKey &&
          !(collapseRow && expandableRows?.has(item.rowId) && rowSelected.has(item.rowId))) return;
      const next = clickSelection(selectable.map((item) => item.id), selected, anchor.current, id,
        { shift: false, toggle: event.metaKey || event.ctrlKey });
      anchor.current = next.anchor;
      select({ ids: next.selected, mode: 'individual' });
    }
  }

  /**
   * Selects a row's visible slots without changing expansion.
   * Command or Control toggles the row while preserving other selections, as with its label.
   * @param rowId Row whose slots are being selected.
   * @param event Held selection modifiers.
   */
  function selectRow(rowId: string, event: { metaKey: boolean; ctrlKey: boolean }): void {
    const ids = selectable.filter((item) => item.rowId === rowId).map((item) => item.id);
    if (!ids.length) return;
    const toggle = event.metaKey || event.ctrlKey;
    const next = toggle ? new Set(selected) : new Set<string>();
    for (const id of ids) {
      if (toggle && rowSelected.has(rowId)) next.delete(id); else next.add(id);
    }
    anchor.current = ids[0];
    select({ ids: next, mode: 'box' });
  }

  /**
   * Deletes a captured selection only if its identities still exist and remain editable.
   * @param ids Selected slot identities, including empty slots.
   */
  function remove(ids: readonly string[]): void {
    const state = current.current;
    if (!ids.length || ids.some((id) => !state.selectable.some((item) => item.id === id)))
      throw new Error('The selected list items are no longer available for deletion.');
    state.onDelete(ids);
    const retained = new Set(state.selection.ids);
    for (const id of ids) retained.delete(id);
    select({ ids: retained, mode: 'individual' });
    setStatus(`Requested deletion of ${ids.length} selected slot${ids.length === 1 ? '' : 's'}.`);
  }

  const actions = React.useRef({ perform, remove, select });
  actions.current = { perform, remove, select };
  React.useEffect(() => {
    const unsubscribe = window.frayBridge?.onDragDropListMenuAction?.((id, action) => {
      const request = menu.current;
      if (!request || request.id !== id) return;
      menu.current = null;
      actions.current.perform(() => {
        if (action === 'delete') actions.current.remove(request.ids);
        else if (action === 'select-all') actions.current.select({ ids: new Set(current.current.selectable.map((item) => item.id)), mode: 'box' });
        else if ((action === 'insert-before' || action === 'insert-after') && request.rowTargets) {
          const state = current.current;
          const captured = request.rowTargets;
          const targets = state.visible.filter((item) => item.rowId === request.row && !item.empty);
          if (!state.onInsertRow || state.disabled || targets.length !== captured.length ||
              targets.some((item) => item.disabled || !captured.includes(item.id)))
            throw new Error('The list row is no longer available for insertion.');
          state.onInsertRow(captured, action === 'insert-before' ? 'before' : 'after');
        }
        else {
          const target = current.current.selectable.find((item) => item.id === request.target);
          if (!target) throw new Error('The list slot is no longer available.');
          if (action === 'create-item') {
            if (!target.empty || !current.current.onCreateItem) throw new Error('The slot cannot accept a new item.');
            current.current.onCreateItem(target.id);
          } else if (action === 'create-slot') {
            if (!current.current.onCreateSlot) throw new Error('Slot creation is unavailable.');
            current.current.onCreateSlot(target.columnId, target.id);
          } else if (action === 'insert-before' || action === 'insert-after') {
            if (target.empty || !current.current.onInsertItem) throw new Error('Item insertion is unavailable.');
            current.current.onInsertItem(target.id, action === 'insert-before' ? 'before' : 'after');
          } else {
            throw new Error('The list menu action is unavailable.');
          }
        }
      });
    });
    return () => { menu.current = null; unsubscribe?.(); };
  }, []);

  React.useEffect(() => {
    /** Clears selection when the user presses outside this list. @param event Pointer press. */
    function outside(event: PointerEvent): void {
      if (event.target instanceof Node && !host.current?.contains(event.target) &&
          !pointerEvents.current.has(event) && current.current.selected.size)
        actions.current.perform(() => actions.current.select({ ids: new Set(), mode: 'individual' }));
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);

  React.useLayoutEffect(() => {
    const element = host.current;
    if (!element || !rectangle) { setBox(null); return; }
    /** Tracks the selected rectangle when rows or their details resize. */
    function measure(): void {
      if (!element) return;
      const cells = Array.from(element.querySelectorAll<HTMLElement>('[data-drag-list-item]'))
        .filter((cell) => selected.has(cell.dataset.dragListItem ?? ''));
      if (!cells.length) { setBox(null); return; }
      const bounds = cells.map((cell) => cell.getBoundingClientRect());
      const root = element.getBoundingClientRect();
      const scaleX = root.width / element.offsetWidth || 1;
      const scaleY = root.height / element.offsetHeight || 1;
      setBox({ left: (Math.min(...bounds.map((rect) => rect.left)) - root.left) / scaleX + element.scrollLeft,
        top: (Math.min(...bounds.map((rect) => rect.top)) - root.top) / scaleY + element.scrollTop,
        width: (Math.max(...bounds.map((rect) => rect.right)) - Math.min(...bounds.map((rect) => rect.left))) / scaleX,
        height: (Math.max(...bounds.map((rect) => rect.bottom)) - Math.min(...bounds.map((rect) => rect.top))) / scaleY });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const row of element.querySelectorAll('.fray-drag-list-row')) observer.observe(row);
    return () => observer.disconnect();
  }, [selection, rows, columns, items, rectangle]);

  /**
   * Chooses one item's handle or a promoted row/box handle's source group.
   * Empty slots can be selected and deleted, but carry no item to drag.
   * @param item Handle's slot.
   * @returns Occupied editable source identities.
   */
  function sources(item: DragDropListItem): string[] {
    const group = rectangle && item.id === boxHandle ? chosen : rowSelected.has(item.rowId)
      ? chosen.filter((candidate) => candidate.rowId === item.rowId) : [item];
    return group.filter((candidate) => !candidate.empty && !candidate.disabled).map((candidate) => candidate.id);
  }

  /**
   * Validates a target without allowing replacement of an occupied slot.
   * @param drop Proposed move or copy.
   * @returns Whether the caller can receive the operation.
   */
  function accepts(drop: DragDropListDrop): boolean {
    const target = selectable.find((item) => item.id === drop.targetId);
    return !!target && drop.sourceIds.length > 0 && drop.sourceIds.every((id) =>
      selectable.some((item) => item.id === id && !item.empty)) &&
      (!drop.sourceIds.includes(drop.targetId) || (drop.copy && drop.placement !== 'on')) &&
      (drop.placement !== 'on' || !!target.empty) &&
      (canDrop?.(drop) ?? true);
  }

  /**
   * Files one validated drop and clears local pickup state.
   * @param drop Requested operation.
   */
  function finishDrop(drop: DragDropListDrop): void {
    if (!accepts(drop)) throw new Error('The selected items cannot be dropped here.');
    onDrop(drop);
    dragging.current = null;
    setDropTarget(null);
    setStatus(`Requested ${drop.copy ? 'copy' : 'move'} of ${drop.sourceIds.length} item${drop.sourceIds.length === 1 ? '' : 's'}.`);
  }

  /**
   * Finds the top, center, or bottom drop zone within a slot.
   * @param item Target slot.
   * @param event Pointer drag position.
   * @returns Proposed drop operation.
   */
  function pointerDrop(item: DragDropListItem, event: React.DragEvent<HTMLElement>): DragDropListDrop {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = (event.clientY - bounds.top) / bounds.height;
    return { sourceIds: dragging.current?.ids ?? [], targetId: item.id, copy: event.altKey,
      placement: position < 0.25 ? 'before' : position > 0.75 ? 'after' : 'on' };
  }

  const invalid = new Set(rows.map((row) => row.id)).size !== rows.length ||
    new Set(columns.map((column) => column.id)).size !== columns.length ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => JSON.stringify([item.rowId, item.columnId]))).size !== items.length ||
    items.some((item) => !item.id || !rows.some((row) => row.id === item.rowId) ||
      !columns.some((column) => column.id === item.columnId)) ||
    rows.some((row) => !row.id) || columns.some((column) => !column.id) ||
    rows.length * columns.length !== items.length;
  if (invalid) return <p role="alert">Invalid drag-and-drop list coordinates.</p>;

  return <div ref={host} className={`fray-native-drag-drop-list${className ? ` ${className}` : ''}`}
    role="grid" tabIndex={disabled ? -1 : 0} aria-label={label} aria-multiselectable="true" aria-disabled={disabled || undefined}
    style={{ '--fray-drag-list-columns': visibleColumns.length } as React.CSSProperties}
    onPointerDownCapture={(event) => pointerEvents.current.add(event.nativeEvent)}
    onPointerDown={(event) => {
      if (event.target === event.currentTarget && event.button === 0 && !disabled) {
        perform(() => select({ ids: new Set(), mode: 'individual' })); anchor.current = undefined;
      }
    }}
    onPointerMove={(event) => {
      const gesture = selecting.current;
      if (!gesture || gesture.pointerId !== event.pointerId || !(event.buttons & 1)) return;
      const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-drag-list-item]');
      const id = hit?.dataset.dragListItem;
      if (!hit || !host.current?.contains(hit) || !id || (id === gesture.id && !gesture.moved) ||
          !selectable.some((item) => item.id === id) || !selectable.some((item) => item.id === gesture.id)) return;
      gesture.moved = true;
      perform(() => select({ ids: range(gesture.id, id), mode: 'box' }));
    }}
    onPointerUp={() => { selecting.current = null; }}
    onPointerCancel={() => { selecting.current = null; }}
    onLostPointerCapture={() => { selecting.current = null; }}
    onKeyDown={(event) => {
      if (disabled || event.defaultPrevented || !(event.target instanceof HTMLElement) ||
          event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const cell = event.target.closest<HTMLElement>('[data-drag-list-item]');
      if (!cell) {
        if (event.target === event.currentTarget || event.target.closest('.fray-drag-list-label, .fray-drag-list-row')) {
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault(); event.stopPropagation();
            if (selected.size) perform(() => remove([...selected]));
          } else if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation();
            dragging.current = null; selecting.current = null; setDropTarget(null);
            perform(() => select({ ids: new Set(), mode: 'individual' }));
          } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault(); event.stopPropagation();
            perform(() => select({ ids: new Set(selectable.map((candidate) => candidate.id)), mode: 'box' }));
          }
        }
        return;
      }
      if (event.target !== cell && !event.target.closest('.fray-drag-list-handle')) return;
      const id = cell.dataset.dragListItem;
      const item = selectable.find((candidate) => candidate.id === id);
      if (!item) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault(); event.stopPropagation();
        perform(() => remove(selected.has(item.id) ? [...selected] : [item.id]));
      } else if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        dragging.current = null; selecting.current = null; setDropTarget(null);
        perform(() => select({ ids: new Set(), mode: 'individual' })); setStatus('Selection and drag cleared.');
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault(); event.stopPropagation();
        perform(() => select({ ids: new Set(selectable.map((candidate) => candidate.id)), mode: 'box' }));
      } else if (event.key === 'Enter' && dragging.current?.keyboard) {
        event.preventDefault();
        perform(() => finishDrop({ sourceIds: dragging.current!.ids, targetId: item.id,
          placement: item.empty ? 'on' : event.shiftKey ? 'after' : 'before', copy: event.altKey }));
      } else if (event.key === ' ' && event.target === cell) {
        event.preventDefault(); perform(() => selectItem(item.id, event));
      } else if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        const row = rows.findIndex((candidate) => candidate.id === item.rowId);
        const column = visibleColumns.findIndex((candidate) => candidate.id === item.columnId);
        const nextRow = row + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0);
        const nextColumn = column + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0);
        const next = selectable.find((candidate) => candidate.rowId === rows[nextRow]?.id &&
          candidate.columnId === visibleColumns[nextColumn]?.id);
        if (next) {
          Array.from(host.current?.querySelectorAll<HTMLElement>('[data-drag-list-item]') ?? [])
            .find((element) => element.dataset.dragListItem === next.id)?.focus();
          if (event.shiftKey && !dragging.current) perform(() => selectItem(next.id, event));
        }
      }
    }}>
    {rows.map((row, rowIndex) => <div key={row.id} className="fray-drag-list-row">
      <div className="fray-drag-list-line" role="row" data-row-selected={rowSelected.has(row.id)}
        onContextMenu={(event) => {
          if (!onInsertRow || event.defaultPrevented || !(event.target instanceof Element) ||
              (event.target !== event.currentTarget && !event.target.closest('.fray-drag-list-label'))) return;
          event.preventDefault(); event.stopPropagation();
          perform(() => {
            if (disabled) throw new Error('The list is disabled.');
            const rowIds = selectable.filter((item) => item.rowId === row.id).map((item) => item.id);
            const ids = rowSelected.has(row.id) ? [...selected] : rowIds;
            if (!rowSelected.has(row.id)) select({ ids: new Set(ids), mode: 'box' });
            const bridge = window.frayBridge;
            if (!bridge?.showDragDropListMenu) throw new Error('The native list menu is unavailable.');
            const id = `${identity}:${crypto.randomUUID()}`;
            const rowTargets = visible.filter((item) => item.rowId === row.id && !item.empty).map((item) => item.id);
            menu.current = { id, ids, target: null, row: row.id, rowTargets };
            bridge.showDragDropListMenu(id, ids.length > 0, false, false,
              rowTargets.length ? insertItemKind : null);
          });
        }}
        onPointerDown={(event) => {
          if (disabled || !expandableRows?.has(row.id) || event.button !== 0 ||
              event.target !== event.currentTarget) return;
          event.preventDefault();
          event.stopPropagation();
          host.current?.focus({ preventScroll: true });
          perform(() => selectRow(row.id, event));
        }}>
        <button type="button" className="fray-drag-list-label" role="rowheader" disabled={disabled}
          aria-expanded={expandableRows?.has(row.id) ? !!expandedRows?.has(row.id) : undefined}
          aria-controls={expandableRows?.has(row.id) ? `${identity}-details-${row.id}` : undefined}
          onClick={(event) => {
            if (expandableRows?.has(row.id)) {
              onRowExpandedChange?.(row.id, !expandedRows?.has(row.id));
              return;
            }
            perform(() => selectRow(row.id, event));
          }}>
          {expandableRows?.has(row.id) && <svg className="fray-drag-list-label-icon" aria-hidden="true" viewBox="0 0 16 16">
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>}
          {row.label}
        </button>
        {visibleColumns.map((column) => {
          const item = items.find((candidate) => candidate.rowId === row.id && candidate.columnId === column.id)!;
          const locked = disabled || item.disabled;
          const rowLast = chosen.filter((candidate) => candidate.rowId === row.id).at(-1)?.id;
          const handleShown = rectangle ? item.id === boxHandle : rowSelected.has(row.id) ? item.id === rowLast : true;
          const dragIds = sources(item);
          return <NativeContainer key={item.id} variant={itemVariant} role="gridcell" tabIndex={locked ? -1 : 0}
            className={`fray-drag-list-item${itemClassName ? ` ${itemClassName}` : ''}`}
            data-drag-list-item={item.id} data-selected={selected.has(item.id)}
            data-empty={!!item.empty} aria-selected={selected.has(item.id)} aria-disabled={locked || undefined}
            aria-label={`${row.label}, ${column.label}${item.empty ? ', empty' : ''}`}
            data-drop={dropTarget?.targetId === item.id ? dropTarget.placement : undefined}
            onPointerDown={(event) => {
              if (event.button !== 0 || locked || (event.target instanceof Element &&
                  event.target.closest('button, input, textarea, select, [contenteditable="true"]'))) return;
              event.preventDefault(); event.stopPropagation(); event.currentTarget.focus();
              perform(() => selectItem(item.id, event, true));
              if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                anchor.current = item.id;
                selecting.current = { id: item.id, pointerId: event.pointerId, moved: false };
                event.currentTarget.setPointerCapture(event.pointerId);
              }
            }}
            onContextMenu={(event) => {
              event.preventDefault(); event.stopPropagation();
              perform(() => {
                if (locked) throw new Error('The list item is disabled.');
                const ids = selected.has(item.id) ? [...selected] : [item.id];
                if (!selected.has(item.id)) select({ ids: new Set(ids), mode: 'individual' });
                const bridge = window.frayBridge;
                if (!bridge?.showDragDropListMenu) throw new Error('The native list menu is unavailable.');
                const id = `${identity}:${crypto.randomUUID()}`;
                menu.current = { id, ids, target: item.id };
                bridge.showDragDropListMenu(id, ids.length > 0, !!item.empty && !!onCreateItem, !!onCreateSlot,
                  !item.empty && onInsertItem ? insertItemKind : null);
              });
            }}
            onDragOver={(event) => {
              if (!dragging.current || dragging.current.keyboard) return;
              const drop = pointerDrop(item, event);
              perform(() => {
                if (!accepts(drop)) { setDropTarget(null); event.dataTransfer.dropEffect = 'none'; return; }
                event.preventDefault();
                event.dataTransfer.dropEffect = drop.copy ? 'copy' : 'move';
                setDropTarget(drop);
              });
            }}
            onDragLeave={() => setDropTarget((target) => target?.targetId === item.id ? null : target)}
            onDrop={(event) => {
              if (!dragging.current || event.dataTransfer.getData('application/x-fray-list') !== identity) return;
              event.preventDefault(); event.stopPropagation();
              perform(() => finishDrop(pointerDrop(item, event)));
            }}>
            <div className="fray-drag-list-item-content">{renderItem(item, selected.has(item.id))}</div>
            {item.empty && onCreateItem && <button type="button" className="fray-drag-list-add" disabled={locked}
              aria-label={`Add item to ${row.label}, ${column.label}`}
              onClick={() => perform(() => onCreateItem(item.id))}>+</button>}
            {handleShown && dragIds.length > 0 && <DragListHandle type="button" className="fray-drag-list-handle"
              aria-label={`Drag ${rectangle || rowSelected.has(row.id) ? 'selected group' : `${row.label}, ${column.label}`}`}
              aria-keyshortcuts="Space" disabled={locked} draggable={!locked}
              data-group-handle={rectangle || rowSelected.has(row.id)}
              onPointerDown={(event) => event.stopPropagation()}
              onDragStart={(event) => {
                event.stopPropagation();
                if (!selected.has(item.id)) perform(() => select({ ids: new Set([item.id]), mode: 'individual' }));
                dragging.current = { ids: dragIds, keyboard: false };
                event.dataTransfer.setData('application/x-fray-list', identity);
                event.dataTransfer.effectAllowed = 'copyMove';
                setStatus(`Dragging ${dragIds.length} item${dragIds.length === 1 ? '' : 's'}. Hold Alt to copy.`);
              }}
              onDragEnd={() => { dragging.current = null; setDropTarget(null); }}
              onKeyDown={(event) => {
                if (event.key !== ' ' && event.key !== 'Enter') return;
                if (dragging.current?.keyboard && event.key === 'Enter') return;
                event.preventDefault(); event.stopPropagation();
                if (!selected.has(item.id)) perform(() => select({ ids: new Set([item.id]), mode: 'individual' }));
                dragging.current = { ids: dragIds, keyboard: true };
                setStatus('Item picked up. Use arrow keys to choose a slot, Enter to drop, Alt to copy, or Escape to cancel.');
              }} />}
            {rowIndex > 0 && onCreateSlot && <button type="button" className="fray-drag-list-insert" disabled={locked}
              aria-label={`Insert slot before ${row.label}, ${column.label}`}
              onClick={() => perform(() => onCreateSlot(column.id, item.id))}>+</button>}
          </NativeContainer>;
        })}
      </div>
      {renderDetails?.(row, { ids: selected, mode: selection.mode }, rowSelected.has(row.id),
        !!expandedRows?.has(row.id), `${identity}-details-${row.id}`)}
    </div>)}
    {rows.length === 0 && onAppendItem && <div className="fray-drag-list-line fray-drag-list-empty" role="row">
      <span aria-hidden="true" />
      {visibleColumns.map((column) => <div key={column.id} role="gridcell">
        <button type="button" disabled={disabled || column.disabled}
          className="fray-drag-list-empty-add" aria-label={`Add ${insertItemKind} to ${column.label}`}
          onClick={() => perform(() => onAppendItem(column.id))}>+</button>
      </div>)}
    </div>}
    {rows.length > 0 && onCreateSlot && <div className="fray-drag-list-line fray-drag-list-final-gap" role="row"><span />
      {visibleColumns.map((column) => <button key={column.id} type="button" disabled={disabled}
        className="fray-drag-list-append" aria-label={`Add slot to ${column.label}`}
        onClick={() => perform(() => onCreateSlot(column.id))}>+</button>)}</div>}
    {box && <div className="fray-drag-list-selection-box" aria-hidden="true" style={box} />}
    {error && <p role="alert">{error}</p>}
    <span className="fray-drag-list-status" role="status">{status}</span>
  </div>;
}
