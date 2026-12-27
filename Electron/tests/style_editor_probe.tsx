import React from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { gsap } from 'gsap';
import { NotificationProvider, useNotifications, type NotificationOptions } from '../renderer/notifications';
import { PromptProvider } from '../renderer/prompts';
import { buttonVariantHub, windowSettingsHub, iconButtonVariantHub, containerVariantHub, panelVariantHub, statusIconVariantHub, statusIconMenuVariantHub, processIndicatorVariantHub, linkVariantHub, textFieldVariantHub, colorFieldVariantHub, dropdownVariantHub, autocompleteVariantHub, accordionVariantHub, scrollableTextVariantHub, sliderVariantHub, angleVariantHub, textVariantHub, updateComponentProperties, type ComponentVariantOperation, type ComponentKind } from '../renderer/component_variant_hub';
import { builtInAccordionVariants, builtInAutocompleteVariants, builtInButtonVariants, builtInContainerVariants, builtInDropdownVariants, builtInLinkVariants, builtInStatusIconVariants, builtInStatusIconMenuVariants, builtInTextVariants, parseButtonVariants, processIndicatorPresets, updateVariantDeclaration, variantDeclarationValue } from '../renderer/component_variants';
import { NativeButton } from '../renderer/native_button';
import { NativeText } from '../renderer/native_text';
import { NativeIconButton } from '../renderer/native_icon_button';
import { NativeContainer } from '../renderer/native_container';
import { NativeDragHandleIcon } from '../renderer/native_drag_handle_icon';
import { ConsoleCommandEntry } from '../renderer/console_command_entry';
import type { DragDropListMenuAction, FrayBridge } from '../shared/types';
import { NativeStatusIcon } from '../renderer/native_status_icon';
import { NativeStatusIconMenu } from '../renderer/native_status_icon_menu';
import { NativeProcessIndicator } from '../renderer/native_process_indicator';
import { NativeLink } from '../renderer/native_link';
import { NativeLabeledTextField, NativeTextField } from '../renderer/native_text_field';
import { NativeColorField } from '../renderer/native_color_field';
import { NativeDropdown } from '../renderer/native_dropdown';
import { NativeAutocomplete } from '../renderer/native_autocomplete';
import { NativeAccordion } from '../renderer/native_accordion';
import { systemFontsHub } from '../renderer/system_fonts_hub';
import { NativeScrollableText } from '../renderer/native_scrollable_text';
import { NativeSlider } from '../renderer/native_slider';
import { segmentedControlVariantHub } from '../renderer/component_variant_hub';
import { FraySlider } from '../renderer/basic_components';
import { ComponentDraftContext, NativeComponentEditor, NativeComponentPreviews, nativeComponentCatalog, type Draft } from '../renderer/native_component_editor';
import { copyComponentPropertyDrafts, NativeComparisonProperties, type ComponentPropertyColumn } from '../renderer/native_component_properties';
import { stylePropertyDefault } from '../renderer/style_property_defaults';
import { formatScrubbingParts, splitScrubbingText } from '../renderer/scrubbing_value';
import { getStylePropertyKeywords } from '../renderer/style_property_keywords';
import { StyleEditorFront } from '../renderer/style_editor';
import { styleWorkbenchHub, type StyleWorkbenchEdit } from '../renderer/style_workbench_hub';
import { parseComparisonColors, parseComparisonDrafts, serializeComparisonDrafts } from '../renderer/style_comparison_workbench';
import { parseRecentColors } from '../renderer/color_recent';
import { initialStyleWorkbenchColumns } from '../renderer/style_workbench_state';
import Panel, { PanelHeaderContext, PanelMinimumHeightContext } from '../renderer/panel';
import { panelKindOf } from '../renderer/panel_kinds';
import { applicationPreferencesPanelType, projectPreferencesPanelType, styleEditorPanelType } from '../renderer/panel_types';
import Workspace from '../renderer/workspace';
import { workspaceHub } from '../renderer/workspace_hub';
import { readBackgroundLayers, replaceBackgroundLayers, updateBackgroundLayer, backgroundLayerProperties } from '../renderer/background_layers';
import { NativeDragDropList, type DragDropListDrop, type DragDropListItem, type DragDropListSelection } from '../renderer/native_drag_drop_list';
import { appendBackgroundLayerSlot, backgroundLayerStackKey, parseBackgroundLayerSlots, reconcileBackgroundLayerSlots } from '../renderer/background_layer_slots';
import { beginStyleWorkbenchRecovery, completeStyleWorkbenchRecovery, newStyleWorkbenchState, reconcileStyleWorkbench, recordStyleWorkbench } from '../renderer/style_workbench_state';
import { finishComponentPropertyGesture, updateComponentDeclarations } from '../renderer/component_variant_hub';
import { parseColumns, restoreComparisonHistory } from '../renderer/style_comparison_workbench';
import { NativeBackgroundLayers, backgroundLayerCellId, deleteBackgroundLayerCells,
  appendBackgroundLayerBoard, insertBackgroundLayerBoard, reorderBackgroundLayerBoard, type BackgroundLayerBoard,
  type BackgroundLayerCell } from '../renderer/native_background_layers';

/**
 * Exercises shared-stack transfers and selected-only deletion independently of pointer gestures.
 * Companion values, empty rows, and hidden stacks must survive each operation.
 * This checks the cards on the board; see reorderBackgroundLayerBoard.
 */
function testBackgroundLayerBoard(): void {
  const first = backgroundLayerStackKey('button', 'fray-button-medium', 'default');
  const second = backgroundLayerStackKey('button', 'fray-button-small', 'default');
  const layers = readBackgroundLayers('background-image:linear-gradient(red, blue),linear-gradient(black, white);background-size:20px,40px').layers!;
  const other = readBackgroundLayers('background-image:linear-gradient(green, yellow);background-size:60px').layers!;
  const rows = ['a', 'b', 'c', 'd'];
  const board: BackgroundLayerBoard = { layout: { version: 1, rows,
    stacks: [{ key: first, slots: ['a', 'c'] }, { key: second, slots: ['b'] }] },
  layers: new Map([[first, layers], [second, other]]) };
  const columns = ['left', 'right', 'duplicate'];
  const cells: BackgroundLayerCell[] = rows.flatMap((rowId) => columns.map((columnId) => ({
    id: backgroundLayerCellId(rowId, columnId), rowId, columnId, key: columnId === 'right' ? second : first,
  })));
  const sourceIds = [backgroundLayerCellId('a', 'left')];
  const moved = reorderBackgroundLayerBoard(board, cells, columns, {
    sourceIds, targetId: backgroundLayerCellId('d', 'right'), placement: 'on', copy: false,
  });
  check(moved.layers.get(first)?.length === 1 && moved.layers.get(second)?.length === 2 &&
    moved.layers.get(second)?.[1]['background-size'] === layers[0]['background-size'] && board.layers.get(first)?.length === 2 &&
    moved.layout.stacks.find((stack) => stack.key === first)?.slots.join(',') === 'c',
  'A cross-column move must retain companion values, update the duplicate-view stack, and leave its input untouched');
  const copied = reorderBackgroundLayerBoard(board, cells, columns, {
    sourceIds, targetId: backgroundLayerCellId('d', 'right'), placement: 'on', copy: true,
  });
  check(copied.layers.get(first)?.length === 2 && copied.layers.get(second)?.length === 2,
    'Alt-copy must retain the source and add its complete card');
  const inserted = reorderBackgroundLayerBoard(board, cells, columns, {
    sourceIds: [backgroundLayerCellId('c', 'left')], targetId: backgroundLayerCellId('b', 'right'),
    placement: 'before', copy: false,
  }, () => 'e');
  check(inserted.layout.stacks.find((stack) => stack.key === second)?.slots.join(',') === 'b,c' &&
    inserted.layout.stacks.find((stack) => stack.key === first)?.slots.join(',') === 'a' &&
    inserted.layers.get(second)?.map((layer) => layer['background-size']).join(',') ===
      [layers[1]['background-size'], other[0]['background-size']].join(','),
  'Between-slot insertion must shift only the destination stack and preserve image order');
  const created = insertBackgroundLayerBoard(board, cells, backgroundLayerCellId('b', 'right'), 'before');
  const freshLayer = readBackgroundLayers('background-image:linear-gradient(90deg, #fff, #000)').layers![0];
  check(created.layout.stacks.find((stack) => stack.key === second)?.slots.join(',') === 'b,c' &&
    created.layers.get(second)?.length === 2 &&
    created.layers.get(second)?.[0]['background-image'] === freshLayer['background-image'] &&
    created.layers.get(second)?.[1]['background-image'] === other[0]['background-image'],
  'Insertion above must create a new image before the target without moving unrelated preview stacks');
  const below = insertBackgroundLayerBoard(board, cells, backgroundLayerCellId('a', 'left'), 'after');
  check(below.layout.stacks.find((stack) => stack.key === first)?.slots.join(',') === 'a,b,d' &&
    below.layers.get(first)?.map((layer) => layer['background-image']).join(',') ===
      [layers[0]['background-image'], freshLayer['background-image'], layers[1]['background-image']].join(',') &&
    below.layout.stacks.find((stack) => stack.key === second)?.slots.join(',') === 'b',
  'Insertion below must shift only the target stack and retain the other preview stack');
  const afterLast = insertBackgroundLayerBoard(board, cells, backgroundLayerCellId('c', 'left'), 'after');
  check(afterLast.layout.stacks.find((stack) => stack.key === first)?.slots.join(',') === 'a,c,d',
    'Insertion below the last layer must create a final layer');
  let rejectedEmpty = false;
  try { insertBackgroundLayerBoard(board, cells, backgroundLayerCellId('a', 'right'), 'before'); }
  catch { rejectedEmpty = true; }
  check(rejectedEmpty, 'Insertion must reject an empty target rather than silently creating a layer');
  const appended = appendBackgroundLayerBoard(board, first, () => 'e');
  check(appended.layout.rows.at(-1) === 'e' &&
    appended.layout.stacks.find((stack) => stack.key === first)?.slots.join(',') === 'a,c,e' &&
    appended.layers.get(first)?.at(-1)?.['background-image'] === freshLayer['background-image'],
  'Appending must create a real final image instead of a visible empty slot');
  const duplicateCopy = reorderBackgroundLayerBoard(board, cells, columns, {
    sourceIds: [...sourceIds, backgroundLayerCellId('a', 'duplicate')], targetId: backgroundLayerCellId('d', 'left'),
    placement: 'on', copy: true,
  });
  check(duplicateCopy.layers.get(first)?.length === 3, 'Duplicate windows must not copy the same card twice to the same shared slot');
  for (const drop of [
    { sourceIds, targetId: backgroundLayerCellId('b', 'right'), placement: 'on' as const, copy: false },
    { sourceIds: [...sourceIds, backgroundLayerCellId('a', 'duplicate')],
      targetId: backgroundLayerCellId('d', 'duplicate'), placement: 'on' as const, copy: false },
  ]) {
    let rejected = false;
    try { reorderBackgroundLayerBoard(board, cells, ['left', 'duplicate', 'right'], drop); }
    catch { rejected = true; }
    check(rejected, 'Occupied targets and conflicting duplicate-view transfers must be rejected without mutating the board');
  }
  const deleted = deleteBackgroundLayerCells(board, cells, sourceIds);
  check(deleted.layers.get(first)?.length === 1 && deleted.layers.get(second)?.length === 1 &&
    deleted.layout.rows.join(',') === rows.join(','),
  'Deleting an individual layer must leave other layers and its empty slot intact');
  const rowIds = cells.filter((cell) => cell.rowId === 'a').map((cell) => cell.id);
  check(deleteBackgroundLayerCells(board, cells, rowIds).layout.rows.join(',') === 'b,c,d',
    'Deleting an entire selected row must remove its shared slot');
  const hidden = backgroundLayerStackKey('text', 'fray-text-default', 'default');
  const hiddenBoard = { ...board, layout: { ...board.layout, stacks: [...board.layout.stacks, { key: hidden, slots: ['a'] }] } };
  check(deleteBackgroundLayerCells(hiddenBoard, cells, rowIds).layout.rows.includes('a'),
    'A selected visible row must not erase an unselected hidden stack or its occupied slot');
  let rejected = false;
  try { deleteBackgroundLayerCells(board, cells, [backgroundLayerCellId('d', 'left')]); }
  catch { rejected = true; }
  check(rejected && deleteBackgroundLayerCells(board, cells,
    cells.filter((cell) => cell.rowId === 'd').map((cell) => cell.id)).layout.rows.length === 3,
  'Individual empty-slot deletion must report how to remove a shared row, while full-row deletion succeeds');
}

/**
 * Checks slot metadata independently of CSS and retained recovery requests.
 * Duplicate previews share a stack, empty rows survive serialization, and recovery carries both documents.
 * This checks the board and its retained work order; see parseBackgroundLayerSlots.
 */
function testBackgroundSlotDocuments(): void {
  const key = backgroundLayerStackKey('button', 'fray-button-medium', 'default');
  let slots = parseBackgroundLayerSlots({ version: 1, rows: ['one', 'two', 'three'], stacks: [{ key, slots: ['one', 'three'] }] });
  check(reconcileBackgroundLayerSlots(slots, key, 2) === slots, 'Duplicate previews must reuse the same unchanged stack mapping');
  slots = reconcileBackgroundLayerSlots(slots, key, 3, () => 'four');
  check(slots.rows.join(',') === 'one,two,three,four' && slots.stacks[0].slots.join(',') === 'one,three,four',
    'New images must retain empty rows and extend after their existing mapped stack');
  slots = reconcileBackgroundLayerSlots(slots, key, 1);
  check(slots.rows.length === 4 && slots.stacks[0].slots.join(',') === 'one',
    'Removing CSS images must leave saved empty rows in place');
  const appended = appendBackgroundLayerSlot(slots, 'empty');
  const document = JSON.stringify({ ...JSON.parse(initialStyleWorkbenchColumns), backgroundLayers: appended });
  check(parseColumns(document).backgroundLayers?.rows.at(-1) === 'empty' &&
    parseColumns(document).backgroundLayers?.stacks[0].slots.length === 1,
  'Comparison parsing must preserve empty slots without inventing CSS images');
  for (const invalid of [
    { version: 1, rows: ['same', 'same'], stacks: [] },
    { version: 1, rows: ['one', 'two'], stacks: [{ key, slots: ['two', 'one'] }] },
    { version: 1, rows: ['one'], stacks: [{ key, slots: ['missing'] }] },
  ]) {
    let rejected = false;
    try { parseColumns(JSON.stringify({ ...JSON.parse(initialStyleWorkbenchColumns), backgroundLayers: invalid })); }
    catch { rejected = true; }
    check(rejected, 'Malformed stored slots must be rejected rather than overwritten');
  }
  const state = newStyleWorkbenchState(initialStyleWorkbenchColumns);
  reconcileStyleWorkbench(state, { columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
  const edit = recordStyleWorkbench(state, document, '{"version":1,"properties":[]}',
    { before: 'old-styles', contents: 'new-styles', edit: 7 });
  check(edit?.stylesBefore === 'old-styles' && edit.styles === 'new-styles' && state.pending.length === 1,
    'One coordinated request must retain styles and slot layout together');
  reconcileStyleWorkbench(state, { columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: edit.edit,
    styleEdit: 7, error: 'Save failed.' });
  check(state.styles?.contents === 'new-styles' && state.columns === document && !!state.error,
    'Failed coordinated saves must preserve both optimistic documents');
  const request = beginStyleWorkbenchRecovery(state);
  const recovered = completeStyleWorkbenchRecovery(state, { columns: initialStyleWorkbenchColumns, drafts: '',
    styles: 'fresh-styles', epoch: 1, edit: 0, snapshotId: request, error: '' });
  check(recovered.edit?.stylesBefore === 'fresh-styles' && recovered.edit.styles === 'new-styles' &&
    recovered.edit.columns === document && recovered.edit.styleEdit === 7,
  'Recovery must rebase both retained documents against the same Engine snapshot');
  reconcileStyleWorkbench(state, { columns: document, drafts: recovered.edit.drafts, styles: 'new-styles',
    styleEdit: 7, epoch: 1, edit: recovered.edit.edit, error: '' });
  check(!state.styles && !state.pending.length && !state.error, 'A matching coordinated result must clear the retained work order');
}

/**
 * Verifies the structural editor emits one guarded operation, not two independent saves.
 * Registry and workbench snapshots are updated locally before independent results arrive.
 * This files both cards in one envelope; see updateComponentDeclarations.
 * @param variantOperations Ordinary registry requests captured by the surrounding fixture.
 */
function testBackgroundLayerCoordination(variantOperations: readonly ComponentVariantOperation[]): void {
  const before = buttonVariantHub.historyState();
  const edits: StyleWorkbenchEdit[] = [];
  const ordinaryCount = variantOperations.length;
  styleWorkbenchHub.initialize(initialStyleWorkbenchColumns);
  styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  const key = backgroundLayerStackKey('button', 'fray-button-medium', 'default');
  const columns = JSON.stringify({ ...JSON.parse(initialStyleWorkbenchColumns),
    backgroundLayers: { version: 1, rows: ['front', 'back', 'empty'], stacks: [{ key, slots: ['front', 'back'] }] } });
  try {
    const declarations = replaceBackgroundLayers('', [
      { ...readBackgroundLayers('background-image:linear-gradient(red, blue)').layers![0] },
      { ...readBackgroundLayers('background-image:linear-gradient(black, white)').layers![0] },
    ]);
    flushSync(() => updateComponentDeclarations([{ component: 'button', variantId: 'fray-button-medium',
      state: 'default', declarations }], columns, '{"version":1,"properties":[]}'));
    const edit = edits[0];
    const styles = buttonVariantHub.historyState();
    check(edits.slice().length === 1 && variantOperations.length === ordinaryCount && edit.stylesBefore === before.contents &&
      edit.styles === styles.contents && edit.styleEdit === styles.edit && edit.columns === columns,
    'Structural edits must send only one guarded combined request containing both documents');
    check(styles.dirty && styleWorkbenchHub.current().pending.length === 1,
      'Both local documents must retain their unconfirmed state');
    flushSync(() => styleWorkbenchHub.announce({ columns, drafts: edit.drafts, styles: edit.styles,
      styleEdit: edit.styleEdit, epoch: 1, edit: edit.edit, error: '' }));
    buttonVariantHub.receive({ before: '', contents: edit.styles!, save: true, edit: edit.styleEdit!, epoch: 1, error: '' });
    check(!buttonVariantHub.historyState().dirty && !styleWorkbenchHub.current().pending.length,
      'Independent combined results must release both history guards');
    const version = styleWorkbenchHub.current().version;
    flushSync(() => styleWorkbenchHub.update(columns, '{"version":1,"properties":[],"recentColors":["#123456"]}'));
    check(!restoreComparisonHistory(before.contents, initialStyleWorkbenchColumns, 1, styles.edit, version) &&
      buttonVariantHub.historyState().contents === styles.contents,
    'A newer scratchpad edit must reject the linked restore before either document changes');
    const draftEdit = edits.at(-1)!;
    styleWorkbenchHub.announce({ columns, drafts: draftEdit.drafts, epoch: 1, edit: draftEdit.edit, error: '' });
    check(restoreComparisonHistory(before.contents, initialStyleWorkbenchColumns, 1, styles.edit,
      styleWorkbenchHub.current().version) && styleWorkbenchHub.current().drafts === draftEdit.drafts,
    'Both synchronized documents must support guarded restoration');
    const emptyColumns = JSON.stringify({ ...JSON.parse(initialStyleWorkbenchColumns),
      backgroundLayers: { version: 1, rows: ['empty'], stacks: [] } });
    flushSync(() => updateComponentDeclarations([{ component: 'button', variantId: 'fray-button-medium',
      state: 'default', declarations: '' }], emptyColumns, edit.drafts));
    const layoutEdit = edits.at(-1)!;
    check(edits.length === 3 && !layoutEdit.styles && !buttonVariantHub.historyState().dirty,
      'An empty-slot edit with unchanged declarations must not create a style revision');
    styleWorkbenchHub.announce({ columns: emptyColumns, drafts: layoutEdit.drafts, epoch: 1, edit: layoutEdit.edit, error: '' });
  } finally {
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Checks real layer drawers, duplicate previews, creation, and coordinated keyboard moves.
 * Child properties reuse the ordinary menu and input controls rather than a separate editor.
 * This opens the board's drawers and files their cards; see NativeBackgroundLayers.
 * @param variantOperations Ordinary registry requests, which coordinated edits must not add to.
 * @returns Probe completion after deferred selection handling.
 */
async function testBackgroundLayerEditor(variantOperations: readonly ComponentVariantOperation[]): Promise<void> {
  const bridgeDescriptor = Object.getOwnPropertyDescriptor(window, 'frayBridge');
  const layerMenus: { id: string; insertKind: 'item' | 'layer' | null }[] = [];
  const layerListeners = new Set<(id: string, action: DragDropListMenuAction) => void>();
  Object.defineProperty(window, 'frayBridge', { configurable: true, value: {
    ...window.frayBridge,
    showDragDropListMenu: (id: string, _delete: boolean, _item: boolean, _slot: boolean,
      insertKind: 'item' | 'layer' | null) => layerMenus.push({ id, insertKind }),
    onDragDropListMenuAction: (listener: (id: string, action: DragDropListMenuAction) => void) => {
      layerListeners.add(listener); return () => layerListeners.delete(listener);
    },
  } });
  const before = buttonVariantHub.historyState();
  const ordinaryCount = variantOperations.length;
  const other = buttonVariantHub.current().variants.find((variant) => variant.id !== 'fray-button-medium')!;
  const first = backgroundLayerStackKey('button', 'fray-button-medium', 'default');
  const second = backgroundLayerStackKey('button', other.id, 'default');
  const layout = { version: 1 as const, rows: ['front', 'middle', 'back', 'empty'],
    stacks: [{ key: first, slots: ['front', 'back'] }, { key: second, slots: ['middle'] }] };
  const document = JSON.stringify({ version: 1, columns: [
    { id: 'left', component: 'button', variant: 'fray-button-medium', state: 'default' },
    { id: 'right', component: 'button', variant: other.id, state: 'default' },
    { id: 'duplicate', component: 'button', variant: 'fray-button-medium', state: 'default' },
  ], backgroundLayers: layout });
  const edits: StyleWorkbenchEdit[] = [];
  styleWorkbenchHub.initialize(document);
  styleWorkbenchHub.announce({ columns: document, drafts: '', epoch: 1, edit: 0, error: '' });
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  const host = window.document.createElement('div');
  host.className = 'style-editor style-editor-comparison';
  host.style.cssText = 'position:fixed;top:0;left:0;width:1000px;height:760px;overflow:auto;z-index:9999;background:#222';
  window.document.body.appendChild(host);
  const root = createRoot(host);
  /** Confirms one captured operation through the two independent domain routes. */
  function settle(): void {
    const edit = edits.at(-1)!;
    check(edit, 'Layer operation did not reach the workbench transport');
    flushSync(() => {
      styleWorkbenchHub.announce({ columns: edit.columns, drafts: edit.drafts, styles: edit.styles,
        styleEdit: edit.styleEdit, epoch: 1, edit: edit.edit, error: '' });
      if (edit.styles) buttonVariantHub.receive({ before: '', contents: edit.styles, save: true, edit: edit.styleEdit!, epoch: 1, error: '' });
    });
  }
  /** Renders current registry values and shared workbench notes. @returns Live layer editor. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
    const workbench = React.useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.current);
    const columns = parseColumns(workbench.columns).columns.map((column): ComponentPropertyColumn => ({
      id: column.id, component: 'button', hub: buttonVariantHub, builtins: nativeComponentCatalog.button.builtins,
      variant: snapshot.variants.find((variant) => variant.id === column.variant)!, state: column.state,
      ready: snapshot.ready, hasDraft: () => false, active: true, visible: true, onPreview: () => {},
    }));
    const drafts = parseComparisonDrafts(workbench.drafts);
    const setDrafts: React.Dispatch<React.SetStateAction<ReadonlyMap<string, string>>> = (update) => {
      const current = styleWorkbenchHub.current();
      const latest = parseComparisonDrafts(current.drafts);
      styleWorkbenchHub.update(current.columns, serializeComparisonDrafts(typeof update === 'function' ? update(latest) : update, current.drafts));
    };
    return <PromptProvider><NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub}
      builtins={nativeComponentCatalog.button.builtins} ready={snapshot.ready} hasAnyDraft={false}
      drafts={drafts} setDrafts={setDrafts} resetSignal={null} comparison
      backgroundEditor={<NativeBackgroundLayers columns={columns} drafts={drafts} setDrafts={setDrafts} />} /></PromptProvider>;
  }
  /** Finds a current slot after a structural rerender. @param row Shared row identity. @param column Preview identity. @returns Slot element. */
  function cell(row: string, column: string): HTMLElement {
    const item = Array.from(host.querySelectorAll<HTMLElement>('[data-drag-list-item]'))
      .find((element) => element.dataset.dragListItem === backgroundLayerCellId(row, column));
    check(item, `Background slot missing: ${row}, ${column}`);
    return item;
  }
  try {
    flushSync(() => updateComponentDeclarations([
      { component: 'button', variantId: 'fray-button-medium', state: 'default',
        declarations: 'background-image:none,linear-gradient(black, white);background-size:20px,40px;' +
          'background-position-x:10%,20%;background-position-y:5%,10%;color:purple' },
      { component: 'button', variantId: other.id, state: 'default', declarations: 'background-image:linear-gradient(green, yellow)' },
    ], document, '{"version":1,"properties":[]}'));
    settle();
    flushSync(() => root.render(<Probe />));
    check(!host.querySelector('[aria-label="Background layers"]'),
      'The background board must not appear in another property category');
    const referenceGroup = host.querySelector<HTMLElement>('.style-editor-property-group')!;
    const referenceLine = referenceGroup.querySelector<HTMLElement>('.style-editor-property-line')!;
    const referenceName = referenceLine.querySelector<HTMLElement>('.style-editor-property-name')!;
    const referenceText = window.document.createRange();
    referenceText.selectNodeContents(referenceGroup.querySelector('.fray-native-accordion-title')!.lastChild!);
    const referenceNameInset = referenceName.getBoundingClientRect().left - referenceLine.getBoundingClientRect().left;
    const referenceOutlineInset = referenceLine.getBoundingClientRect().left - referenceGroup.getBoundingClientRect().left;
    const referenceHeadingOffset = referenceText.getBoundingClientRect().left - referenceGroup.getBoundingClientRect().left;
    const backgroundCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Background');
    check(backgroundCategory, 'Background property category is missing');
    flushSync(() => backgroundCategory.click());
    check(host.querySelectorAll('[aria-label="Background layers"]').length === 1,
      'The Background category must show exactly one layer board independently of property control type');
    const layerBoard = host.querySelector<HTMLElement>('.style-editor-background-layers')!;
    const backgroundColorRow = host.querySelector<HTMLElement>(
      '.style-editor-property-row[data-property-name="background-color"]',
    );
    const lastProperty = host.querySelectorAll<HTMLElement>('.style-editor-property-row').item(
      host.querySelectorAll<HTMLElement>('.style-editor-property-row').length - 1,
    );
    check(backgroundColorRow && lastProperty === backgroundColorRow &&
      !!(layerBoard.compareDocumentPosition(backgroundColorRow) & Node.DOCUMENT_POSITION_FOLLOWING),
    'Background color must remain below the image layer board at the bottom of the Background list');
    const standardPropertyHeight = backgroundColorRow
      .querySelector<HTMLElement>('.style-editor-property-value')!.getBoundingClientRect().height;
    const firstLayer = cell('front', 'left');
    const standardValues = Array.from(backgroundColorRow.querySelectorAll<HTMLElement>(
      '.style-editor-property-value',
    )).map((item) => item.getBoundingClientRect());
    const layerValues = ['left', 'right', 'duplicate'].map((column) =>
      cell('front', column).getBoundingClientRect());
    check(firstLayer.classList.contains('style-editor-property-value') &&
      Math.abs(firstLayer.getBoundingClientRect().height - standardPropertyHeight) < .1 &&
      standardValues.every((bounds, index) =>
        Math.abs(bounds.left - layerValues[index].left) < .1 &&
        Math.abs(bounds.width - layerValues[index].width) < .1),
      `Each background layer card must match ordinary property value appearance, height, and columns: ` +
      `height=${firstLayer.getBoundingClientRect().height}/${standardPropertyHeight}, ` +
      `standard=${JSON.stringify(standardValues.map((bounds) => [bounds.left, bounds.width]))}, ` +
      `layers=${JSON.stringify(layerValues.map((bounds) => [bounds.left, bounds.width]))}`);
    const emptyLayer = cell('front', 'right');
    const emptyAppearance = getComputedStyle(emptyLayer);
    const emptyAdd = emptyLayer.querySelector<HTMLButtonElement>('.fray-drag-list-add');
    check(emptyAppearance.borderTopColor === 'rgba(0, 0, 0, 0)' &&
      emptyAppearance.backgroundColor === 'rgba(0, 0, 0, 0)' && emptyAdd &&
      getComputedStyle(emptyAdd).opacity === '0',
    'An empty layer slot must have no visible container and keep its add button hidden until hover');
    const layerText = firstLayer.querySelector<HTMLElement>('.style-editor-background-card')!;
    const layerLabel = firstLayer.closest<HTMLElement>('.fray-drag-list-line')!
      .querySelector<HTMLElement>('.fray-drag-list-label')!;
    check(Math.abs((layerText.getBoundingClientRect().top + layerText.getBoundingClientRect().bottom) / 2 -
      (firstLayer.getBoundingClientRect().top + firstLayer.getBoundingClientRect().bottom) / 2) < .1 &&
      Math.abs((layerLabel.getBoundingClientRect().top + layerLabel.getBoundingClientRect().bottom) / 2 -
        (firstLayer.getBoundingClientRect().top + firstLayer.getBoundingClientRect().bottom) / 2) < .1,
    'Background layer text and label must be vertically centered in the standard row');
    check(!host.querySelector('.fray-drag-list-insert, .fray-drag-list-append, .fray-drag-list-empty-add'),
      'Nonempty background lists must not show insertion gaps or an empty-list add control');
    check(cell('front', 'left').textContent === '',
      'A none layer must not display a visible None label');
    check(!host.querySelector(`[data-drag-list-item="${CSS.escape(backgroundLayerCellId('empty', 'left'))}"]`) &&
      host.querySelectorAll('[data-drag-list-item]').length === 9 && cell('front', 'right').dataset.empty === 'true' &&
      cell('front', 'left').textContent === cell('front', 'duplicate').textContent,
    'Wholly empty rows must remain hidden while comparison stacks align occupied rows');
    const layerHeader = cell('front', 'left').closest('.fray-drag-list-line')!
      .querySelector<HTMLButtonElement>('.fray-drag-list-label')!;
    const drawer = layerHeader.closest('.fray-drag-list-row')!
      .querySelector<HTMLElement>('.style-editor-background-details')!;
    const layerLine = layerHeader.closest<HTMLElement>('.fray-drag-list-line')!;
    check(layerHeader.getAttribute('aria-expanded') === 'false' &&
      !drawer.querySelector('.fray-native-accordion-title'),
    'Each occupied layer must use its row header as the only accordion control');
    const lineBounds = layerLine.getBoundingClientRect();
    const labelBounds = layerHeader.getBoundingClientRect();
    const valueBounds = firstLayer.getBoundingClientRect();
    const nextValueBounds = cell('front', 'right').getBoundingClientRect();
    for (const x of [(labelBounds.right + valueBounds.left) / 2, (valueBounds.right + nextValueBounds.left) / 2]) {
      const target = window.document.elementFromPoint(x, lineBounds.top + lineBounds.height / 2);
      check(target === layerLine, 'Blank layer row space must not be part of the accordion control');
      flushSync(() => target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
      check(layerLine.dataset.rowSelected === 'true' && layerHeader.getAttribute('aria-expanded') === 'false',
        'Clicking blank layer row space must select the entire row without opening it');
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    flushSync(() => {
      layerHeader.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      layerHeader.click();
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
    check(drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 18 &&
      Array.from(drawer.querySelectorAll<HTMLElement>('.style-editor-property-line'))
        .every((line) => line.dataset.rowSelected === 'true'),
    'Opening a row selected while collapsed must show all occupied child properties selected');
    flushSync(() => layerHeader.click());
    flushSync(() => firstLayer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    getComputedStyle(firstLayer).borderTopColor;
    flushSync(() => firstLayer.dispatchEvent(new PointerEvent('pointerdown',
      { bubbles: true, button: 0, ctrlKey: true })));
    check(firstLayer.dataset.selected === 'true' && layerLine.dataset.rowSelected === 'false' &&
      layerHeader.getAttribute('aria-expanded') === 'false',
    'Clicking a layer value must select its cell without opening the drawer');
    check(getComputedStyle(firstLayer).borderTopColor === 'rgb(255, 255, 255)' &&
      !firstLayer.getAnimations().some((animation) =>
        animation instanceof CSSTransition && animation.transitionProperty.startsWith('border-')),
    'A selected layer value outline must appear immediately');
    check(getComputedStyle(layerText).userSelect === 'none',
      'Layer value text must not be selectable by the cursor');
    flushSync(() => firstLayer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    flushSync(() => layerHeader.click());
    check(layerHeader.getAttribute('aria-expanded') === 'true' && drawer.getAttribute('aria-hidden') === 'false',
      'Clicking a layer header must unfold its properties without adding a second heading');
    flushSync(() => layerHeader.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    check(layerHeader.getAttribute('aria-expanded') === 'false',
      'Clicking the layer chevron must close the drawer');
    flushSync(() => layerHeader.click());
    const propertyLines = Array.from(drawer.querySelectorAll<HTMLElement>('.style-editor-property-line'));
    const headerGap = propertyLines[0].getBoundingClientRect().top - firstLayer.getBoundingClientRect().bottom;
    const rowGap = propertyLines[1].getBoundingClientRect().top - propertyLines[0].getBoundingClientRect().bottom;
    check(Math.abs(headerGap - rowGap) < .1,
      `The layer header gap must match property row spacing: header=${headerGap}, rows=${rowGap}`);
    const headerText = window.document.createRange();
    headerText.selectNodeContents(layerHeader.lastChild!);
    const propertyName = propertyLines[0].querySelector<HTMLElement>('.style-editor-property-name')!;
    const firstValue = propertyLines[0].querySelector<HTMLElement>('.style-editor-property-value')!;
    check(Math.abs(headerText.getBoundingClientRect().left - propertyName.getBoundingClientRect().left) < .1 &&
      Math.abs(firstValue.getBoundingClientRect().left - firstLayer.getBoundingClientRect().left) < .1,
    'Layer property names must align with the accordion text without shifting their value columns');
    flushSync(() => layerLine.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 18 &&
      propertyLines.every((line) => line.dataset.rowSelected === 'true'),
    'Selecting a layer row must retain selection of all occupied child properties after pointer handling');
    const insetOutline = getComputedStyle(propertyLines[0], '::before');
    check(Math.abs(Number.parseFloat(insetOutline.left) - referenceOutlineInset) < .1 && insetOutline.boxShadow !== 'none' &&
      getComputedStyle(propertyLines[0]).boxShadow === 'none',
    'A selected layer property must draw its row outline at the ordinary accordion inset');
    const layerNameInset = propertyName.getBoundingClientRect().left - propertyLines[0].getBoundingClientRect().left -
      Number.parseFloat(insetOutline.left);
    const layerHeadingOffset = headerText.getBoundingClientRect().left - layerLine.getBoundingClientRect().left;
    check(Math.abs(layerNameInset - referenceNameInset) < .1 &&
      Math.abs(layerHeadingOffset - referenceHeadingOffset) < .1,
    `Background spacing must match ordinary accordions: name=${layerNameInset}/${referenceNameInset}, ` +
      `heading=${layerHeadingOffset}/${referenceHeadingOffset}`);
    /** Drags from a parent-selected layer into its child rows and back. */
    async function checkPropertyRowDrag(): Promise<void> {
      const firstPropertyRow = propertyLines[0].closest<HTMLElement>('.style-editor-property-row')!;
      flushSync(() => firstPropertyRow.dispatchEvent(new PointerEvent('pointerdown',
        { bubbles: true, button: 0, buttons: 1, pointerId: 55 })));
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      check(layerLine.dataset.rowSelected === 'false' &&
        ['left', 'right', 'duplicate'].every((column) => cell('front', column).dataset.selected === 'false') &&
        drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 2 &&
        propertyLines[0].dataset.rowSelected === 'true' &&
        propertyLines.slice(1).every((line) => line.dataset.rowSelected === 'false'),
      'Selecting one property row must deselect the parent layer and retain only that row');
      for (const last of [2, 1]) {
        const label = propertyLines[last].querySelector<HTMLElement>('.style-editor-property-name')!;
        label.scrollIntoView({ block: 'nearest' });
        const bounds = label.getBoundingClientRect();
        const clientX = bounds.left + bounds.width / 2;
        const clientY = bounds.top + bounds.height / 2;
        const hit = window.document.elementFromPoint(clientX, clientY);
        check(hit && propertyLines[last].contains(hit), 'The dragged property row must be visible to pointer hit-testing');
        flushSync(() => hit.dispatchEvent(new PointerEvent('pointermove',
          { bubbles: true, buttons: 1, pointerId: 55, clientX, clientY })));
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        check(propertyLines.every((line, index) => line.dataset.rowSelected === String(index <= last)) &&
          drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === (last + 1) * 2,
        `Dragging from a selected layer must select only the property rows crossed: ` +
          `last=${last}, rows=${propertyLines.map((line) => line.dataset.rowSelected).join(',')}, ` +
          `cells=${drawer.querySelectorAll('[data-property-key][data-selected="true"]').length}`);
      }
      flushSync(() => window.dispatchEvent(new PointerEvent('pointerup', { button: 0, pointerId: 55 })));
    }
    await checkPropertyRowDrag();
    flushSync(() => layerLine.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    flushSync(() => {
      layerHeader.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      layerHeader.click();
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    flushSync(() => {
      layerHeader.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      layerHeader.click();
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
    check(drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 18 &&
      propertyLines.every((line) => line.dataset.rowSelected === 'true'),
    'Closing and reopening a selected layer must preserve and display all selected child properties');
    const capture = firstLayer.setPointerCapture;
    firstLayer.setPointerCapture = () => {};
    try {
      flushSync(() => firstLayer.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    } finally {
      firstLayer.setPointerCapture = capture;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(layerLine.dataset.rowSelected === 'false' &&
      ['left', 'right', 'duplicate'].filter((column) => cell('front', column).dataset.selected === 'true').join(',') === 'left' &&
      drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 9 &&
      propertyLines.every((line) => line.dataset.rowSelected === 'false'),
    'Clicking a layer in a selected row must select only that layer and its properties');
    await checkPropertyRowDrag();
    flushSync(() => window.document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(cell('front', 'left').dataset.selected === 'false' &&
      drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 0,
    'Clicking outside the background list must still clear layer and property selections');
    const middleCell = cell('middle', 'right');
    const middleLine = middleCell.closest<HTMLElement>('.fray-drag-list-line')!;
    const middleHeader = middleLine.querySelector<HTMLButtonElement>('.fray-drag-list-label')!;
    const middleDrawer = middleLine.closest('.fray-drag-list-row')!
      .querySelector<HTMLElement>('.style-editor-background-details')!;
    flushSync(() => middleHeader.click());
    flushSync(() => middleCell.dispatchEvent(new PointerEvent('pointerdown',
      { bubbles: true, button: 0, ctrlKey: true })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    const middleLines = Array.from(middleDrawer.querySelectorAll<HTMLElement>('.style-editor-property-line'));
    const middleProperty = middleLines[1].querySelector<HTMLElement>('[data-property-key]')!;
    middleProperty.style.transition = 'none';
    check(middleDrawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 9 &&
      middleLines.every((line) => line.dataset.rowSelected === 'false') &&
      getComputedStyle(middleProperty).borderColor === 'rgb(255, 255, 255)' &&
      Math.abs(middleProperty.getBoundingClientRect().left - middleCell.getBoundingClientRect().left) < .1,
    `A selected layer beside empty slots must outline its property values, not the whole rows: ` +
      `selected=${middleDrawer.querySelectorAll('[data-property-key][data-selected="true"]').length}, ` +
      `rows=${middleLines.map((line) => line.dataset.rowSelected).join(',')}, ` +
      `parent=${middleLine.dataset.rowSelected}, ` +
      `empty=${Array.from(middleLines[1].querySelectorAll<HTMLElement>('[aria-label="Empty background slot"]'))
        .map((slot) => [slot.getClientRects().length, getComputedStyle(slot).display, !!slot.closest('[inert]')])}, ` +
      `border=${getComputedStyle(middleProperty).borderColor}`);
    flushSync(() => middleLines[1].querySelector<HTMLButtonElement>('.style-editor-property-name')!.click());
    check(middleLines[1].dataset.rowSelected === 'true',
      'Explicitly selecting a property row must still outline the whole row beside empty slots');
    flushSync(() => middleLine.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(middleLines.every((line) => line.dataset.rowSelected === 'true'),
      'Explicitly selecting the layer row must select all its property rows beside empty slots');
    flushSync(() => middleProperty.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(middleLines[1].getAttribute('data-row-selected') === 'false' &&
      middleDrawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 1 &&
      middleLine.dataset.rowSelected === 'false' && cell('middle', 'right').dataset.selected === 'false',
    'Selecting one property after a layer row must deselect the layer and retain only that property');
    const emptySlots = Array.from(middleLines[1].querySelectorAll<HTMLElement>('.style-editor-empty-background-slot'));
    for (const slot of emptySlots) slot.style.display = 'none';
    flushSync(() => middleProperty.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' })));
    check(middleLines[1].getAttribute('data-row-selected') === 'true',
      'Hidden empty slots must not prevent a genuinely single-column property row from being selected');
    for (const slot of emptySlots) slot.style.removeProperty('display');
    flushSync(() => middleProperty.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' })));
    check(middleLines[1].getAttribute('data-row-selected') === 'false',
      'Restoring visible empty slots must return the property to individual selection');
    flushSync(() => middleCell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    flushSync(() => middleHeader.click());
    firstLayer.style.transition = 'none';
    flushSync(() => cell('front', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    check(getComputedStyle(cell('front', 'left').closest('.fray-drag-list-line')!).outlineStyle === 'none' &&
      getComputedStyle(cell('front', 'left')).borderColor === 'rgb(255, 255, 255)',
    'Selecting one layer among several columns must outline only its property value container');
    check(drawer.querySelectorAll('[data-property-key][data-selected="true"]').length === 9 &&
      drawer.querySelectorAll('[data-property-key]').length === 18 &&
      drawer.querySelectorAll('[aria-label="Empty background slot"]').length === 9,
    'Selecting a layer must select all nine properties while another preview empty slot stays blank');
    for (const column of ['right', 'duplicate']) flushSync(() =>
      cell('front', column).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', ctrlKey: true, bubbles: true })));
    const selectedLayerRow = cell('front', 'left').closest<HTMLElement>('.fray-drag-list-line')!;
    const selectionBox = host.querySelector<HTMLElement>('.fray-drag-list-selection-box');
    check(selectedLayerRow.dataset.rowSelected === 'true' &&
      getComputedStyle(selectedLayerRow).boxShadow !== 'none' &&
      getComputedStyle(cell('front', 'left')).borderTopColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(cell('front', 'left')).transitionDuration === '0s' &&
      getComputedStyle(layerText).overflowX === 'hidden' &&
      getComputedStyle(layerText).textOverflow === 'ellipsis' &&
      (!selectionBox || getComputedStyle(selectionBox).display === 'none'),
    'Selecting every layer in a row must switch to the standard inset row selection');
    flushSync(() => cell('front', 'left').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    ));
    flushSync(() => cell('front', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    const label = `${buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.name} background-size`;
    togglePropertyMode(drawer, label);
    const input = propertyCell(drawer, label).querySelector<HTMLInputElement>('input')!;
    const count = edits.length;
    editText(input, '30px');
    check(edits.length === count + 1 && variantOperations.length === ordinaryCount,
      'A layer property must use one coordinated save, not an ordinary registry save');
    settle();
    const styles = buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')!.styles.default;
    check(readBackgroundLayers(styles).layers?.map((layer) => layer['background-size']).join(',') === '30px auto,40px auto' &&
      variantDeclarationValue(styles, 'color') === 'purple',
    'Editing a drawer must affect its image only and preserve unrelated CSS');
    const gesture = Symbol('layer-scrub');
    const scrubCount = edits.length;
    for (const value of ['35px', '40px']) flushSync(() => {
      const current = buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')!.styles.default;
      updateComponentDeclarations([{ component: 'button', variantId: 'fray-button-medium', state: 'default',
        declarations: updateBackgroundLayer(current, 0, 'background-size', value) }],
      styleWorkbenchHub.current().columns, styleWorkbenchHub.current().drafts, gesture);
    });
    check(edits.length === scrubCount && buttonVariantHub.historyState().dirty,
      'Layer scrubbing must update previews locally without sending intermediate history revisions');
    flushSync(() => finishComponentPropertyGesture(gesture));
    check(edits.length === scrubCount + 1 && !!edits.at(-1)?.styles,
      'Ending a layer scrub must file one coordinated revision');
    settle();
    flushSync(() => cell('back', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', ctrlKey: true, bubbles: true })));
    const positionLabel = label.replace('background-size', 'background-position-x');
    const groupCount = edits.length;
    const positionBefore = splitScrubbingText(readBackgroundLayers(buttonVariantHub.current().builtInOverrides
      .find((item) => item.id === 'fray-button-medium')!.styles.default).layers![0]['background-position-x']);
    check(positionBefore && positionBefore.number > 0, 'The group edit requires a concrete positive source position');
    const nextPosition = formatScrubbingParts({ number: positionBefore.number * 1.5, unit: positionBefore.unit });
    editText(propertyCell(drawer, positionLabel).querySelector<HTMLInputElement>('input')!, nextPosition);
    const grouped = readBackgroundLayers(buttonVariantHub.current().builtInOverrides
      .find((item) => item.id === 'fray-button-medium')!.styles.default).layers!;
    check(edits.length === groupCount + 1 && grouped[0]['background-position-x'] === nextPosition &&
      grouped[1]['background-position-x'] === '30%' && grouped[1]['background-position-y'] === '15%',
    'Selected layers in separate drawers must share the original numeric edit ratio, not a derived zero-valued peer');
    settle();
    flushSync(() => cell('front', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    flushSync(() => cell('front', 'left').querySelector<HTMLElement>('.fray-drag-list-handle')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    const moveCount = edits.length;
    flushSync(() => cell('front', 'right').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(edits.length === moveCount + 1 && cell('front', 'left').dataset.empty === 'true' &&
      cell('front', 'duplicate').dataset.empty === 'true' && cell('front', 'right').dataset.empty === 'false',
    'Keyboard movement must move the shared stack once and update both duplicate previews');
    settle();
    const emptySlot = cell('front', 'left');
    const emptyRowHeader = emptySlot.closest('.fray-drag-list-line')!
      .querySelector<HTMLButtonElement>('.fray-drag-list-label')!;
    if (emptyRowHeader.getAttribute('aria-expanded') === 'true') flushSync(() => emptyRowHeader.click());
    const otherRowHeader = cell('back', 'left').closest('.fray-drag-list-line')!
      .querySelector<HTMLButtonElement>('.fray-drag-list-label')!;
    if (otherRowHeader.getAttribute('aria-expanded') === 'false') flushSync(() => otherRowHeader.click());
    emptySlot.scrollIntoView({ block: 'nearest' });
    const emptyButton = emptySlot.querySelector<HTMLButtonElement>('.fray-drag-list-add')!;
    const emptyBounds = emptySlot.getBoundingClientRect();
    for (const [x, y] of [[2, 2], [emptyBounds.width - 2, 2],
      [2, emptyBounds.height - 2], [emptyBounds.width - 2, emptyBounds.height - 2]]) {
      check(window.document.elementFromPoint(emptyBounds.left + x, emptyBounds.top + y) === emptyButton,
        'Every corner of an empty layer slot must hit its add button');
    }
    const clickX = emptyBounds.left + 2;
    const clickY = emptyBounds.top + 2;
    flushSync(() => {
      emptyButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: clickX, clientY: clickY }));
      emptyButton.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: clickX, clientY: clickY }));
      emptyButton.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: clickX, clientY: clickY }));
    });
    check(cell('front', 'left').dataset.empty === 'false' && cell('front', 'duplicate').dataset.empty === 'false',
      'Creating a layer in an empty slot must appear in all duplicate previews');
    check(emptyRowHeader.getAttribute('aria-expanded') === 'false' &&
      otherRowHeader.getAttribute('aria-expanded') === 'true',
    'Filling an empty slot must leave its collapsed row and other expanded rows unchanged');
    settle();
    flushSync(() => cell('front', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })));
    settle();
    flushSync(() => cell('back', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    flushSync(() => cell('back', 'left').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })));
    settle();
    check(!parseColumns(styleWorkbenchHub.current().columns).backgroundLayers!.stacks
      .find((stack) => stack.key === first)!.slots.length &&
      !host.querySelector(`[data-drag-list-item="${CSS.escape(backgroundLayerCellId('back', 'left'))}"]`),
    'Deleting the final layer must retain genuinely empty slots, not resurrect the CSS none mask as an image card');
    for (const row of ['front', 'middle']) {
      flushSync(() => cell(row, 'right').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
      flushSync(() => cell(row, 'right').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })));
      settle();
    }
    const emptyList = host.querySelector<HTMLElement>('.fray-drag-list-empty');
    const emptyAdds = Array.from(emptyList?.querySelectorAll<HTMLButtonElement>('.fray-drag-list-empty-add') ?? []);
    const backgroundValues = Array.from(host.querySelectorAll<HTMLElement>(
      '.style-editor-property-row[data-property-name="background-color"] .style-editor-property-value'));
    check(emptyList && emptyAdds.length === 3 && !host.querySelector('.fray-drag-list-label') &&
      emptyAdds.every((button, index) => !button.disabled && getComputedStyle(button).opacity === '0' &&
        Math.abs(button.getBoundingClientRect().left - backgroundValues[index].getBoundingClientRect().left) < 1 &&
        Math.abs(button.getBoundingClientRect().width - backgroundValues[index].getBoundingClientRect().width) < 1),
    'An empty list must show only unlabeled, column-aligned hover add targets');
    flushSync(() => emptyAdds[0].click());
    settle();
    const newRow = parseColumns(styleWorkbenchHub.current().columns).backgroundLayers!.rows.at(-1)!;
    check(cell(newRow, 'left').dataset.empty === 'false' &&
      !host.querySelector('.fray-drag-list-empty-add, .fray-drag-list-insert, .fray-drag-list-append') &&
      !!cell(newRow, 'right').querySelector('.fray-drag-list-add'),
    'Adding the first layer must restore ordinary rows and retain the plus in empty comparison cells');
    const newRowHeader = cell(newRow, 'left').closest('.fray-drag-list-line')!
      .querySelector<HTMLButtonElement>('.fray-drag-list-label')!;
    check(newRowHeader.getAttribute('aria-expanded') === 'false',
      'The first added layer must start collapsed');
    flushSync(() => newRowHeader.click());
    check(newRowHeader.getAttribute('aria-expanded') === 'true',
      'An added layer must still open when its header is clicked');
    flushSync(() => newRowHeader.click());
    let otherInsertedHeader: HTMLButtonElement | undefined;
    for (const action of ['insert-after', 'insert-before'] as const) {
      flushSync(() => cell(newRow, 'left').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 })));
      const request = layerMenus.at(-1);
      check(request?.insertKind === 'layer', 'Occupied background layers must request layer insertion menu actions');
      const beforeSlots = [...parseColumns(styleWorkbenchHub.current().columns).backgroundLayers!.stacks
        .find((stack) => stack.key === first)!.slots];
      flushSync(() => { for (const listener of layerListeners) listener(request.id, action); });
      settle();
      const layout = parseColumns(styleWorkbenchHub.current().columns).backgroundLayers!;
      const stack = layout.stacks.find((item) => item.key === first)!;
      check(stack.slots.length === beforeSlots.length + 1,
        `The ${action} menu action must add exactly one layer to the clicked stack`);
      const insertedRow = layout.rows[layout.rows.indexOf(newRow) + (action === 'insert-after' ? 1 : 0)];
      const insertedHeader = cell(insertedRow, 'left').closest('.fray-drag-list-line')!
        .querySelector<HTMLButtonElement>('.fray-drag-list-label')!;
      check(insertedHeader.getAttribute('aria-expanded') === 'false' &&
        (!otherInsertedHeader || otherInsertedHeader.getAttribute('aria-expanded') === 'true'),
      `The ${action} menu action must leave the target row collapsed and other expanded rows unchanged`);
      if (action === 'insert-after') {
        flushSync(() => insertedHeader.click());
        otherInsertedHeader = insertedHeader;
      }
    }
    flushSync(() => cell(newRow, 'right').querySelector<HTMLButtonElement>('.fray-drag-list-add')!.click());
    settle();
    for (const [location, action] of [['title', 'insert-before'], ['row', 'insert-after']] as const) {
      const line = cell(newRow, 'left').closest<HTMLElement>('.fray-drag-list-line')!;
      const target = location === 'title' ? line.querySelector<HTMLElement>('.fray-drag-list-label svg')! : line;
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      const menuCount = layerMenus.length;
      flushSync(() => target.dispatchEvent(event));
      const request = layerMenus.at(-1);
      check(event.defaultPrevented && layerMenus.length === menuCount + 1 && request?.insertKind === 'layer',
        `Right-clicking the layer ${location} must offer layer insertion`);
      const before = parseColumns(styleWorkbenchHub.current().columns).backgroundLayers!;
      const counts = [first, second].map((key) => before.stacks.find((stack) => stack.key === key)!.slots.length);
      const editCount = edits.length;
      flushSync(() => { for (const listener of layerListeners) listener(request.id, action); });
      check(edits.length === editCount + 1, 'Row insertion must file one coordinated edit');
      settle();
      const after = parseColumns(styleWorkbenchHub.current().columns).backgroundLayers!;
      check([first, second].every((key, index) =>
        after.stacks.find((stack) => stack.key === key)!.slots.length === counts[index] + 1),
      `The ${action} row action must insert once per occupied stack, including duplicate previews`);
    }
    check(!host.querySelector('[role="alert"]'), 'Layer interactions must not leave an unexpected error');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    if (bridgeDescriptor) Object.defineProperty(window, 'frayBridge', bridgeDescriptor);
    else Reflect.deleteProperty(window, 'frayBridge');
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.reset();
    buttonVariantHub.restoreHistory(before.contents, 1, buttonVariantHub.historyState().edit);
  }
}

/**
 * Exercises CSS layer editing before integrating the graphical layer list.
 * Browser declarations verify shorthand, priority, and list repetition alongside the model.
 * This checks the stack's cards against their CSS instructions; see {@link readBackgroundLayers}.
 */
function testBackgroundLayerModel(): void {
  const authored = '/* keep */ background: url("a,b.png") 10px 20px / 30px 40px no-repeat, ' +
    'linear-gradient(red, blue) 50px 60px / cover repeat rgb(1, 2, 3); color: purple; ' +
    'background-position-x: 11px !important; background-position-x: 99px; ' +
    'background-size: 30px 40px, cover, 90px 100px;';
  const stack = readBackgroundLayers(authored);
  check(stack.layers?.length === 2 && stack.layers[0]['background-image'].includes('a,b.png') &&
    stack.layers[1]['background-image'].startsWith('linear-gradient('),
  'Layer parsing must not split commas in URL strings or gradients');
  check(stack.layers.every((layer) => layer['background-position-x'] === '11px') &&
    stack.layers[0]['background-position-y'] === '20px' && stack.layers[1]['background-position-y'] === '60px' &&
    stack.layers[1]['background-size'] === 'cover' && stack.lists['background-size'].length === 3,
  'Layer parsing must respect important longhands, shorthand expansion, repetition, and unused values');
  const unchanged = replaceBackgroundLayers(authored, stack.layers);
  check(unchanged === authored &&
    updateBackgroundLayer(authored, 1, 'background-position-x', '11px') === authored,
  `Reading or applying an unchanged layer must preserve exact authored CSS: ${unchanged}`);
  const edited = updateBackgroundLayer(authored, 1, 'background-position-x', '96px');
  check(variantDeclarationValue(edited, 'background-position-x') === '11px, 96px' &&
    edited.startsWith(authored) && /background-position-x:\s*11px, 96px !important/.test(edited),
  'An individual edit must expand its repeated list and override the existing important declaration');
  const sizeEdited = updateBackgroundLayer(authored, 0, 'background-size', '42px 43px');
  check(variantDeclarationValue(sizeEdited, 'background-size') === '42px 43px, cover, 90px 100px',
    'Editing a layer must retain unused trailing list entries');
  const reordered = replaceBackgroundLayers(authored, [stack.layers[1], stack.layers[0]]);
  const after = readBackgroundLayers(reordered);
  check(after.layers?.length === 2 && backgroundLayerProperties.every((property) =>
    after.layers![0][property] === stack.layers![1][property] && after.layers![1][property] === stack.layers![0][property]) &&
    after.lists['background-size'][2] === '90px 100px' &&
    variantDeclarationValue(reordered, 'background-color') === 'rgb(1, 2, 3)' &&
    variantDeclarationValue(reordered, 'color') === 'purple' && reordered.startsWith(authored),
  'Reordering must move all companion values without changing color, unused values, or authored declarations');
  const deleted = replaceBackgroundLayers(authored, [stack.layers[1]]);
  check(readBackgroundLayers(deleted).layers?.length === 1 &&
    readBackgroundLayers(deleted).layers?.[0]['background-position-y'] === '60px',
  'Deleting an image must retain the surviving layer values');
  const copied = replaceBackgroundLayers(authored, [stack.layers[0], stack.layers[1], stack.layers[0]]);
  check(readBackgroundLayers(copied).layers?.length === 3 &&
    readBackgroundLayers(copied).layers?.[2]['background-size'] === '30px 40px',
  'Adding or copying a layer must use its own companion values');
  const noImages = replaceBackgroundLayers(authored, []);
  check(variantDeclarationValue(noImages, 'background-image') === 'none' &&
    variantDeclarationValue(noImages, 'background-color') === 'rgb(1, 2, 3)',
  'Deleting all images must leave background color intact');
  check(readBackgroundLayers('background-color: red').layers?.length === 0 &&
    readBackgroundLayers('background-image: none, linear-gradient(red, blue)').layers?.length === 2,
  'Absent images must not invent layers, but explicitly authored none must retain its list position');
  const repeated = readBackgroundLayers('background-image: url(a), url(b), url(c); background-position-x: 1px, 2px');
  check(repeated.layers?.map((layer) => layer['background-position-x']).join(',') === '1px,2px,1px',
    'Short background lists must repeat cyclically rather than repeat only their last value');
  const base = 'background: url(base) 7px 8px / 20px no-repeat red !important;';
  const overrides = 'background: url(override) 9px 10px blue;';
  const builtIn = readBackgroundLayers(overrides, base);
  check(builtIn.layers?.[0]['background-image'] === 'url("base")' &&
    builtIn.layers[0]['background-position-x'] === '7px',
  'Packaged important declarations must win over normal overrides');
  const builtInEdited = updateBackgroundLayer(overrides, 0, 'background-position-x', '17px', base);
  check(readBackgroundLayers(builtInEdited, base).layers?.[0]['background-position-x'] === '17px' &&
    variantDeclarationValue(builtInEdited, 'background-color') === 'blue',
  'Editing packaged layers must write a winning override without rewriting the source CSS');
  const masked = replaceBackgroundLayers('', [], 'background-image: url(base)');
  check(readBackgroundLayers(masked, 'background-image: url(base)').layers?.[0]['background-image'] === 'none',
    'Deleting all packaged images must mask them instead of exposing the packaged stack again');
  for (const value of ['initial', 'unset']) {
    const reset = readBackgroundLayers(`background: ${value}`);
    check(reset.layers?.[0]['background-image'] === 'none' && !reset.unresolved.length,
      `${value} must resolve to local initial background values`);
  }
  for (const css of ['background: var(--bg)', 'background-image: var(--images)',
    'background-image: url(a); background-size: var(--size)', 'background: v\\61 r(--bg)',
    'background: inherit', 'background: revert-layer']) {
    const unresolved = readBackgroundLayers(css);
    check(unresolved.layers === null && unresolved.unresolved.length > 0,
      `Context-dependent background values must remain unresolved: ${css}`);
    let failure = '';
    try { replaceBackgroundLayers(css, []); } catch (problem) {
      failure = problem instanceof Error ? problem.message : String(problem);
    }
    check(failure.startsWith('Resolve background values'), 'An unresolved stack must fail explicitly before changing CSS');
  }
  const shadowed = readBackgroundLayers('background: var(--bg); background: url(a) 3px 4px / cover no-repeat');
  check(shadowed.layers?.[0]['background-size'] === 'cover', 'A later resolved shorthand must replace pending substitutions');
  const partial = readBackgroundLayers('background: var(--bg); background-image: url(a)');
  check(partial.layers === null && !partial.unresolved.includes('background-image') &&
    partial.unresolved.includes('background-size'), 'A partial override must not invent the unresolved companion values');
  check(readBackgroundLayers('background-image: url("var(--not-a-variable)")').layers?.length === 1,
    'Variable-like text inside a quoted URL must remain a valid image');
  check(readBackgroundLayers('BACKGROUND-IMAGE: url(a); ALL: initial').layers?.[0]['background-image'] === 'none',
    'Property names and all resets must follow CSS declaration semantics');
  for (const value of ['url(a), url(b)', 'inherit', 'var(--image)']) {
    let failure = '';
    try { updateBackgroundLayer(authored, 0, 'background-image', value); } catch (problem) {
      failure = problem instanceof Error ? problem.message : String(problem);
    }
    check(failure, `A per-layer edit must reject multiple or unresolved images: ${value}`);
  }
  for (const css of ['background-image: invalid', 'background-image: url(a); } y {color: red', '@media screen {color: red}']) {
    let failure = '';
    try { readBackgroundLayers(css); } catch (problem) {
      failure = problem instanceof Error ? problem.message : String(problem);
    }
    check(failure, `Invalid or unscoped state CSS must be rejected: ${css}`);
  }
}

/** Observable state of the live native list fixture. */
interface NativeDragDropListProbeState {
  selected: string[];
  mode: DragDropListSelection['mode'];
  drops: DragDropListDrop[];
  deleted: string[][];
  error: string | null;
}

let nativeDragDropListProbe: { cleanup: () => void; read: () => NativeDragDropListProbeState } | undefined;

/** Mounts a checked fixture for real Electron pointer interaction. */
export async function mountNativeDragDropListProbe(): Promise<void> {
  if (nativeDragDropListProbe) throw new Error('Native list probe is already mounted.');
  await testNativeDragDropList(true);
}

/** Reads the live fixture's intent and selection state. @returns Current list probe state. */
export function readNativeDragDropListProbe(): NativeDragDropListProbeState {
  if (!nativeDragDropListProbe) throw new Error('Native list probe is not mounted.');
  return nativeDragDropListProbe.read();
}

/** Removes the live list and restores its independent menu bridge. */
export function unmountNativeDragDropListProbe(): void {
  if (!nativeDragDropListProbe) throw new Error('Native list probe is not mounted.');
  nativeDragDropListProbe.cleanup();
  nativeDragDropListProbe = undefined;
}

/**
 * Exercises the reusable slot list independently of CSS background operations.
 * Selection, handles, deletion, and drop requests are checked through its real DOM.
 * The caller records operations like a consumer of movable cards; see {@link NativeDragDropList}.
 * @param retainFixture Whether to keep a fresh fixture mounted for real input.
 */
async function testNativeDragDropList(retainFixture = false): Promise<void> {
  const originalMatchMedia = window.matchMedia;
  const motionHost = document.createElement('div');
  document.body.appendChild(motionHost);
  const motionRoot = createRoot(motionHost);
  try {
    window.matchMedia = (query) => {
      const result = originalMatchMedia.call(window, query);
      if (query === '(prefers-reduced-motion: reduce)') Object.defineProperty(result, 'matches', { value: true });
      return result;
    };
    flushSync(() => motionRoot.render(<NativeDragHandleIcon expanded={false} />));
    flushSync(() => motionRoot.render(<NativeDragHandleIcon expanded />));
    check(Array.from(motionHost.querySelectorAll('mask circle'))
      .every((dot) => dot.getAttribute('r') === '2'),
    'Reduced motion must immediately expand the shared drag indicator');
    flushSync(() => motionRoot.render(<NativeDragHandleIcon expanded={false} />));
    check(Array.from(motionHost.querySelectorAll('mask circle'))
      .every((dot) => dot.getAttribute('r') === '6'),
    'Reduced motion must immediately restore the shared status indicator');
  } finally {
    flushSync(() => motionRoot.unmount());
    motionHost.remove();
    window.matchMedia = originalMatchMedia;
  }
  const descriptor = Object.getOwnPropertyDescriptor(window, 'frayBridge');
  const listeners = new Set<(id: string, action: DragDropListMenuAction) => void>();
  const menus: { id: string; canDelete: boolean; canCreateItem: boolean; canCreateSlot: boolean;
    insertKind: 'item' | 'layer' | null }[] = [];
  Object.defineProperty(window, 'frayBridge', { configurable: true, value: {
    ...window.frayBridge,
    reportPanelMenu: window.frayBridge?.reportPanelMenu ?? (() => {}),
    showDragDropListMenu: (id: string, canDelete: boolean, canCreateItem: boolean, canCreateSlot: boolean,
      insertKind: 'item' | 'layer' | null) => menus.push({ id, canDelete, canCreateItem, canCreateSlot, insertKind }),
    onDragDropListMenuAction: (listener: (id: string, action: DragDropListMenuAction) => void) => {
      listeners.add(listener); return () => listeners.delete(listener);
    },
  } });
  const rows = [1, 2, 3].map((id) => ({ id: `row-${id}`, label: `Layer ${id}` }));
  const columns = [1, 2, 3].map((id) => ({ id: `column-${id}`, label: `Preview ${id}` }));
  const items: DragDropListItem[] = rows.flatMap((row, rowIndex) => columns.map((column, columnIndex) => ({
    id: `${rowIndex}:${columnIndex}`, rowId: row.id, columnId: column.id, empty: rowIndex === 1 && columnIndex === 0,
    disabled: rowIndex === 2 && columnIndex === 2,
  })));
  const deleted: string[][] = [];
  const drops: DragDropListDrop[] = [];
  const created: string[] = [];
  const slots: { columnId: string; beforeId?: string }[] = [];
  const insertedItems: string[] = [];
  let selected: DragDropListSelection = { ids: new Set(), mode: 'individual' };
  /** Reads selection after React's event updates. @returns Current controlled selection. */
  function selection(): DragDropListSelection { return selected; }
  let failDrop = false;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;width:740px;background:#000';
  document.body.appendChild(host);
  const portal = document.createElement('div');
  document.body.appendChild(portal);
  const root = createRoot(host);
  let retained = false;
  /** Restores test resources even when an assertion fails. */
  function cleanup(): void {
    flushSync(() => root.unmount());
    host.remove();
    portal.remove();
    if (descriptor) Object.defineProperty(window, 'frayBridge', descriptor);
    else Reflect.deleteProperty(window, 'frayBridge');
    check(listeners.size === 0, 'Unmounting the list must release its native menu subscription');
  }
  /** Owns selection while list operations remain independent. @param props.hidden Hides the third preview.
   * @param props.single Shows only the first preview.
   * @returns List fixture.
   */
  function Probe({ hidden = false, single = false }: { hidden?: boolean; single?: boolean }): React.JSX.Element {
    const [selection, setSelection] = React.useState<DragDropListSelection>({ ids: new Set(), mode: 'individual' });
    selected = selection;
    return <NativeDragDropList label="Layer list probe" rows={rows}
      columns={columns.map((column, index) => ({ ...column, visible: single ? index === 0 : !hidden || index !== 2 }))} items={items}
      selection={selection} onSelectionChange={setSelection}
      onDelete={(ids) => deleted.push([...ids])} onDrop={(drop) => {
        if (failDrop) throw new Error('List save failed.');
        drops.push(drop);
      }} onCreateItem={(id) => created.push(id)}
      onInsertItem={(id, placement) => insertedItems.push(`${placement}:${id}`)}
      onInsertRow={(ids, placement) => insertedItems.push(`${placement}:${ids.join(',')}`)}
      onAppendItem={(id) => insertedItems.push(`append:${id}`)}
      onCreateSlot={(columnId, beforeId) => slots.push({ columnId, beforeId })}
      renderItem={(item, isSelected) => <span data-list-child={item.id} data-parent-selected={isSelected}>Value</span>}
      renderDetails={(row, selection, rowSelected) => <div data-list-details={row.id} data-row-selected={rowSelected}>
        {items.filter((item) => item.rowId === row.id).map((item) =>
          <span key={item.id} data-list-property={item.id} data-selected={selection.ids.has(item.id)}>Property</span>)}
        {createPortal(<button type="button" data-list-portal={row.id}>Portaled property</button>, portal)}
      </div>} />;
  }
  /** Finds a slot. @param id Slot identity. @returns Mounted slot. */
  function cell(id: string): HTMLElement {
    const result = Array.from(host.querySelectorAll<HTMLElement>('[data-drag-list-item]'))
      .find((element) => element.dataset.dragListItem === id);
    check(result, `Missing list slot ${id}`);
    result.setPointerCapture = () => {};
    return result;
  }
  /** Selects a slot. @param id Slot identity. @param modifiers Selection modifiers. */
  function press(id: string, modifiers: PointerEventInit = {}): void {
    flushSync(() => cell(id).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 71, ...modifiers })));
    flushSync(() => cell(id).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 71 })));
  }
  /** Starts a native handle drag. @param id Slot identity. @returns Its drag payload. */
  function drag(id: string): DataTransfer {
    const handle = cell(id).querySelector<HTMLButtonElement>('.fray-drag-list-handle');
    check(handle, `Missing drag handle for ${id}`);
    const dataTransfer = new DataTransfer();
    flushSync(() => handle.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer })));
    return dataTransfer;
  }
  /** Drops onto a slot or its insertion zone. @param id Target identity. @param dataTransfer Drag payload. @param position Vertical zone. @param copy Whether Alt is held. */
  function drop(id: string, dataTransfer: DataTransfer, position = .5, copy = false): void {
    const target = cell(id);
    const bounds = target.getBoundingClientRect();
    const event = { bubbles: true, cancelable: true, dataTransfer, clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height * position, altKey: copy };
    flushSync(() => target.dispatchEvent(new DragEvent('dragover', event)));
    flushSync(() => target.dispatchEvent(new DragEvent('drop', event)));
  }
  /** Flushes a continuous React pointer event before checking selection. @param start Capturing slot. @param bounds Destination bounds. */
  async function movePointer(start: HTMLElement, bounds: DOMRect): Promise<void> {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
    try {
      await React.act(async () => {
        start.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 72, buttons: 1,
          clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 }));
      });
    } finally {
      if (previous) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    }
  }
  try {
    flushSync(() => root.render(<Probe />));
    check(listeners.size === 1 && getComputedStyle(cell('0:0')).animationName === 'none',
      'The list must subscribe once and avoid Container arrival animations');
    press('0:0');
    check(selection().ids.size === 1 && host.querySelector('[data-list-property="0:0"]')?.getAttribute('data-selected') === 'true',
      'Selecting an item must let all its rendered properties inherit selection');
    flushSync(() => portal.querySelector<HTMLButtonElement>('[data-list-portal="row-1"]')!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    check(selection().ids.has('0:0'), 'Interacting with a portaled child property must preserve its parent layer selection');
    press('0:1', { ctrlKey: true });
    press('0:0');
    check(selection().ids.size === 2, 'A plain press on a selected item must retain its selected peers');
    press('0:2', { ctrlKey: true });
    const firstRow = host.querySelector<HTMLElement>('.fray-drag-list-line');
    check(firstRow?.dataset.rowSelected === 'true' && firstRow.querySelectorAll('.fray-drag-list-handle').length === 1,
      'Individually selecting every slot in a row must promote the whole row and its group handle');
    flushSync(() => firstRow.querySelector<HTMLElement>('.fray-drag-list-label')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' })));
    check(deleted.at(-1)?.join(',') === '0:0,0:1,0:2', 'Delete on a selected row must delete only that row');
    press('0:0');
    press('1:1', { shiftKey: true });
    check(selection().mode === 'box' && selection().ids.size === 4 &&
      host.querySelectorAll('.fray-drag-list-handle').length === 1 &&
      cell('0:1').querySelector('[data-group-handle="true"]'),
    'A clean rectangular range must expose only its top-right group handle');
    const grouped = drag('0:1');
    drop('2:0', grouped, .1);
    check(drops.at(-1)?.sourceIds.join(',') === '0:0,0:1,1:1' && drops.at(-1)?.placement === 'before' &&
      drops.at(-1)?.copy === false, 'A rectangular handle must move its occupied items in display order');
    flushSync(() => cell('0:0').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    press('0:0');
    press('1:2', { ctrlKey: true });
    check(selection().mode === 'individual' && selection().ids.size === 2 &&
      cell('0:0').querySelector('.fray-drag-list-handle') && cell('1:2').querySelector('.fray-drag-list-handle'),
    'Individually grouped items must retain individual handles');
    drop('1:0', drag('1:2'), .5, true);
    check(drops.at(-1)?.sourceIds.join(',') === '1:2' && drops.at(-1)?.targetId === '1:0' &&
      drops.at(-1)?.placement === 'on' && drops.at(-1)?.copy === true,
    'Alt-drag from an individual handle must copy only its item into an empty slot');
    const beforeRejected = drops.length;
    drop('0:1', drag('0:0'));
    check(drops.length === beforeRejected && host.querySelector('[role="alert"]')?.textContent?.includes('cannot be dropped'),
      'Dropping onto an occupied slot must fail explicitly without requesting replacement');
    drop('1:0', drag('0:0'), .9);
    check(drops.at(-1)?.placement === 'after', 'Bottom edge drops must request insertion after the target');
    drop('0:0', drag('0:0'), .1, true);
    check(drops.at(-1)?.copy && drops.at(-1)?.targetId === '0:0' && drops.at(-1)?.placement === 'before',
      'Alt-copy must allow insertion next to its source without overwriting it');
    press('1:0');
    flushSync(() => cell('1:0').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' })));
    check(deleted.at(-1)?.join(',') === '1:0', 'Empty selected slots must also be deletable');
    flushSync(() => cell('1:0').querySelector<HTMLButtonElement>('.fray-drag-list-add')!.click());
    check(created.at(-1) === '1:0', 'An empty slot must offer an item creation action');
    flushSync(() => cell('1:0').querySelector<HTMLButtonElement>('.fray-drag-list-insert')!.click());
    check(slots.at(-1)?.beforeId === '1:0', 'Generic slot insertion must retain its gap action');
    flushSync(() => host.querySelector<HTMLButtonElement>('.fray-drag-list-append')!.click());
    check(slots.at(-1)?.columnId === 'column-1' && !slots.at(-1)?.beforeId,
      'The generic final gap must append an empty slot');
    for (const [action, placement] of [['insert-before', 'before'], ['insert-after', 'after']] as const) {
      flushSync(() => cell('0:0').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      const request = menus.at(-1)!;
      check(request.insertKind === 'item', 'Occupied items must offer the generic insertion actions');
      flushSync(() => { for (const listener of listeners) listener(request.id, action); });
      check(insertedItems.at(-1) === `${placement}:0:0`, 'Insertion must use the context-menu target and direction');
    }
    const firstLine = cell('0:0').closest<HTMLElement>('.fray-drag-list-line')!;
    const rowMenuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    flushSync(() => firstLine.querySelector<HTMLElement>('.fray-drag-list-label')!.dispatchEvent(rowMenuEvent));
    const rowRequest = menus.at(-1)!;
    check(rowMenuEvent.defaultPrevented && rowRequest.insertKind === 'item',
      'A row label must offer row insertion');
    flushSync(() => { for (const listener of listeners) listener(rowRequest.id, 'insert-before'); });
    check(insertedItems.at(-1) === 'before:0:0,0:1,0:2',
      'A row insertion must address every occupied visible item');
    const partialLine = cell('1:0').closest<HTMLElement>('.fray-drag-list-line')!;
    flushSync(() => partialLine.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const partialRequest = menus.at(-1)!;
    flushSync(() => { for (const listener of listeners) listener(partialRequest.id, 'insert-after'); });
    check(insertedItems.at(-1) === 'after:1:1,1:2',
      'A row insertion must skip empty comparison slots');
    const lockedLine = cell('2:0').closest<HTMLElement>('.fray-drag-list-line')!;
    flushSync(() => lockedLine.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const lockedRequest = menus.at(-1)!;
    const beforeLockedInsert = insertedItems.length;
    flushSync(() => { for (const listener of listeners) listener(lockedRequest.id, 'insert-before'); });
    check(insertedItems.length === beforeLockedInsert && host.querySelector('[role="alert"]'),
      'A locked occupied slot must reject the entire row insertion');
    flushSync(() => firstLine.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const staleRowMenu = menus.at(-1)!;
    flushSync(() => root.render(<Probe hidden />));
    const beforeStaleInsert = insertedItems.length;
    flushSync(() => { for (const listener of listeners) listener(staleRowMenu.id, 'insert-after'); });
    check(insertedItems.length === beforeStaleInsert && host.querySelector('[role="alert"]'),
      'Row insertion must reject a menu whose visible targets changed');
    flushSync(() => root.render(<Probe />));
    flushSync(() => cell('1:0').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    check(menus.at(-1)?.insertKind === null, 'Empty slots must not offer insertion relative to a nonexistent item');
    press('0:0');
    press('1:1', { ctrlKey: true });
    flushSync(() => cell('0:0').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const request = menus.at(-1)!;
    check(request.canDelete && listeners.size === 1, 'Selection rerenders must retain the native menu subscription');
    flushSync(() => { for (const listener of listeners) listener('other-list', 'delete'); });
    const beforeMenuDelete = deleted.length;
    flushSync(() => { for (const listener of listeners) listener(request.id, 'delete'); });
    check(deleted.length === beforeMenuDelete + 1 && deleted.at(-1)?.join(',') === '0:0,1:1',
      'Native Delete must address only its captured multi-selection without confirmation');
    press('0:0');
    const handle = cell('0:0').querySelector<HTMLButtonElement>('.fray-drag-list-handle')!;
    flushSync(() => handle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' })));
    flushSync(() => cell('1:0').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', altKey: true })));
    check(drops.at(-1)?.copy && drops.at(-1)?.sourceIds.join(',') === '0:0',
      'Keyboard pickup and Alt-drop must provide the same copy operation');
    failDrop = true;
    drop('1:0', drag('0:1'));
    check(host.querySelector('[role="alert"]')?.textContent === 'List save failed.',
      'Caller failures must remain visible rather than report successful drops');
    failDrop = false;
    flushSync(() => root.render(<Probe hidden />));
    press('0:0');
    flushSync(() => cell('0:0').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', ctrlKey: true })));
    check(selection().ids.size === 6 && !selection().ids.has('0:2') && !selection().ids.has('2:2'),
      'Select All must ignore hidden columns and disabled slots');
    const input = document.createElement('input');
    cell('0:0').appendChild(input);
    const beforeInputDelete = deleted.length;
    flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' })));
    check(deleted.length === beforeInputDelete, 'Editing text must not delete list items');
    input.remove();
    flushSync(() => root.render(<Probe key="pointer-selection" />));
    const start = cell('0:0');
    const end = cell('1:1').getBoundingClientRect();
    flushSync(() => start.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 72, button: 0 })));
    await movePointer(start, end);
    check(selection().mode === 'box' && selection().ids.size === 4,
      `Sweeping a pointer across slots must build a clean rectangle: ${JSON.stringify({
        selected: [...selection().ids], mode: selection().mode, bounds: end.toJSON(), viewport: [innerWidth, innerHeight],
        error: host.querySelector('[role="alert"]')?.textContent,
        hit: document.elementFromPoint(end.left + end.width / 2, end.top + end.height / 2)?.outerHTML.slice(0, 300),
      })}`);
    const disabledBounds = cell('2:2').getBoundingClientRect();
    await movePointer(start, disabledBounds);
    check(selection().ids.size === 4, 'Sweeping onto a disabled slot must not erase an existing rectangle');
    const anchorBounds = start.getBoundingClientRect();
    await movePointer(start, anchorBounds);
    check(selection().ids.size === 1, 'Sweeping back to the anchor must shrink the rectangle to that slot');
    await movePointer(start, end);
    flushSync(() => start.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 72 })));
    const farther = cell('2:1').getBoundingClientRect();
    await movePointer(start, farther);
    check(selection().ids.size === 4, 'A canceled pointer gesture must stop selecting');
    press('2:2');
    check(!selection().ids.has('2:2'), 'Disabled slots must not join a selection');
    flushSync(() => host.querySelector<HTMLElement>('[role="grid"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    press('0:0');
    flushSync(() => cell('0:0').querySelector<HTMLButtonElement>('.fray-drag-list-handle')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' })));
    flushSync(() => cell('0:0').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })));
    check(document.activeElement === cell('0:1'), 'Keyboard arrows must navigate the picked-up item to another slot');
    flushSync(() => cell('0:1').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const beforeCancelDrop = drops.length;
    flushSync(() => cell('1:0').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(drops.length === beforeCancelDrop, 'Escape must cancel keyboard pickup before Enter can drop');
    press('0:2');
    flushSync(() => cell('0:2').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const staleMenu = menus.at(-1)!;
    flushSync(() => root.render(<Probe key="pointer-selection" hidden />));
    const beforeStaleDelete = deleted.length;
    flushSync(() => { for (const listener of listeners) listener(staleMenu.id, 'delete'); });
    check(deleted.length === beforeStaleDelete && host.querySelector('[role="alert"]')?.textContent?.includes('no longer available'),
      'A menu action must reject slots that became unavailable while the menu was open');
    press('1:1', { shiftKey: true });
    check(selection().ids.has('1:1'), 'Shift selection must recover from a hidden anchor instead of clearing the target');
    flushSync(() => root.render(<Probe key="single-column" single />));
    press('0:0');
    check(host.querySelector<HTMLElement>('.fray-drag-list-line')?.dataset.rowSelected === 'true',
      'Selecting the only visible layer cell must promote its row');
    flushSync(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    check(selection().ids.size === 0, 'Pressing outside the list must clear its selection');
    flushSync(() => root.render(<NativeDragDropList label="Invalid list probe" rows={rows} columns={columns}
      items={items.slice(1)} onDelete={() => {}} onDrop={() => {}} renderItem={() => null} />));
    check(host.querySelector('[role="alert"]')?.textContent === 'Invalid drag-and-drop list coordinates.',
      'Incomplete grids must fail explicitly instead of inventing slots');
    flushSync(() => root.render(<NativeDragDropList label="Uncontrolled list probe" rows={rows} columns={columns}
      items={[...items].reverse()} onDelete={(ids) => deleted.push([...ids])} onDrop={(drop) => drops.push(drop)}
      canDrop={(drop) => drop.placement !== 'on'} renderItem={() => <span>Value</span>} />));
    press('0:0'); press('0:1', { ctrlKey: true }); press('0:2', { ctrlKey: true });
    check(host.querySelectorAll('[aria-selected="true"]').length === 3 &&
      cell('0:2').querySelector('[data-group-handle="true"]'),
    'Uncontrolled selection must promote rows in display order even when supplied items are unordered');
    drop('1:0', drag('0:2'), .1);
    check(drops.at(-1)?.sourceIds.join(',') === '0:0,0:1,0:2',
      'Promoted row sources must be ordered by column, not by incoming data order');
    const beforeDomainRejected = drops.length;
    drop('1:0', drag('0:2'));
    check(drops.length === beforeDomainRejected && host.querySelector('[role="alert"]'),
      'Domain-specific drop validation must prevent the operation');
    if (retainFixture) {
      drops.length = 0; deleted.length = 0;
      flushSync(() => root.render(<Probe key="real-input" />));
      nativeDragDropListProbe = { cleanup, read: () => ({ selected: [...selection().ids], mode: selection().mode,
        drops: [...drops], deleted: [...deleted], error: host.querySelector('[role="alert"]')?.textContent ?? null }) };
      retained = true;
    }
  } finally {
    if (!retained) cleanup();
  }
}

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Keeps the component editor's existing isolated tests independent of the public comparison UI.
 * The legacy editor still exercises registry and CSS behavior without being exposed in the panel.
 * Opened editors remain mounted like separate notebooks; see {@link NativeComponentEditor}.
 * @returns Fixture for component editor tests.
 */
function CompactEditorProbe(): React.JSX.Element {
  const [component, setComponent] = React.useState<ComponentKind>('button');
  const [opened, setOpened] = React.useState<ReadonlySet<ComponentKind>>(new Set(['button']));
  const [drafts, setDrafts] = React.useState<Partial<Record<ComponentKind, ReadonlyMap<string, Draft>>>>({});
  const [resets, setResets] = React.useState<Partial<Record<ComponentKind, { id: string; revision: number }>>>({});
  const host = React.useRef<HTMLDivElement>(null);
  const focus = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    host.current?.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]')?.focus();
  }, [component]);
  return <div ref={host} className="style-editor-host">
    <ComponentDraftContext.Provider value={{ drafts, setDrafts, resets, resetVariant: (kind, id) => {
      nativeComponentCatalog[kind].hub.resetBuiltIn(id);
      setDrafts((previous) => {
        const next = new Map(previous[kind] ?? []);
        for (const key of next.keys()) if (key.startsWith(`${id}:`)) next.delete(key);
        return { ...previous, [kind]: next };
      });
      setResets((previous) => ({ ...previous, [kind]: { id, revision: (previous[kind]?.revision ?? 0) + 1 } }));
    } }}>
      {[...opened].map((kind) => <div className="style-editor-page" data-component-editor={kind}
        key={kind} hidden={component !== kind}>
        <NativeComponentEditor component={kind} onComponentChange={(next) => {
          focus.current = next !== component;
          setOpened((previous) => new Set(previous).add(next));
          setComponent(next);
        }} />
      </div>)}
    </ComponentDraftContext.Provider>
  </div>;
}

/**
 * Sends an input event through React's controlled input handling.
 * @param element Input element to edit.
 * @param value New text.
 */
function editText(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  check(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement,
    `Expected an input for ${value}, got ${element?.outerHTML ?? 'nothing'}`);
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  check(setter, 'Native input setter unavailable');
  flushSync(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

type PropertyMenuAction = 'paste' | 'select-all' | 'toggle-css' | 'reset';
const menuRequests: { id: string; text: string; canPaste: boolean; editCss: boolean; textEditing: boolean; canReset: boolean;
  colorMenu?: { id: string; format: 'rgb' | 'hsl' } }[] = [];
const menuListeners = new Set<(id: string, action: PropertyMenuAction, text: string) => void>();

/**
 * Installs a simulated native property menu before the property grids mount.
 * The bridge captures independent menu actions as Main would; see {@link togglePropertyMode}.
 * @returns Restores the original bridge.
 */
function installPropertyMenuProbe(): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'frayBridge');
  const bridge: Pick<FrayBridge, 'showStylePropertyMenu' | 'onStylePropertyMenuAction'> = {
    showStylePropertyMenu: (id, text, canPaste, editCss, textEditing, canReset, colorMenu) =>
      { menuRequests.push({ id, text, canPaste, editCss, textEditing, canReset, colorMenu }); },
    onStylePropertyMenuAction: (listener) => {
      menuListeners.add(listener);
      return () => { menuListeners.delete(listener); };
    },
  };
  const fallback = () => () => {};
  Object.defineProperty(window, 'frayBridge', { configurable: true, value: new Proxy(bridge, {
    get: (target, key) => Reflect.has(target, key) ? Reflect.get(target, key) : fallback,
  }) });
  return () => {
    if (descriptor) Object.defineProperty(window, 'frayBridge', descriptor);
    else Reflect.deleteProperty(window, 'frayBridge');
  };
}

/**
 * Finds a comparison value by its accessible label.
 * A label can appear in multiple columns; the index chooses one like a grid coordinate.
 * See {@link togglePropertyMode} for its context menu.
 * @param host Editor fixture.
 * @param label Property label.
 * @param index Matching column index.
 * @returns Property cell.
 */
function propertyCell(host: HTMLElement, label: string, index = 0): HTMLElement {
  const cell = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-value, .style-editor-shorthand-group'))
    .filter((element) => element.getAttribute('aria-label')?.replace(/, selected$/, '') === `${label} property`)[index];
  check(cell, `Property cell missing for ${label}`);
  return cell;
}

/**
 * Chooses the CSS mode action from a property's simulated native menu.
 * Real context-menu events retain selection and menu identities; see {@link installPropertyMenuProbe}.
 * @param host Editor fixture.
 * @param label Property label.
 * @param index Matching column index.
 */
function togglePropertyMode(host: HTMLElement, label: string, index = 0): void {
  const cell = propertyCell(host, label, index);
  const previous = menuRequests.length;
  flushSync(() => cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  const menu = menuRequests.at(-1);
  check(menu && menuRequests.length > previous, `CSS menu missing for ${label}`);
  flushSync(() => { for (const listener of menuListeners) listener(menu.id, 'toggle-css', ''); });
}

/**
 * Resets a property through the simulated native menu.
 * Menu actions retain the selected cells rather than acting as request callbacks.
 * This exercises the same route as {@link togglePropertyMode}.
 * @param host Editor fixture.
 * @param label Property label.
 * @param index Matching column index.
 */
function resetProperty(host: HTMLElement, label: string, index = 0): void {
  const cell = propertyCell(host, label, index);
  const previous = menuRequests.length;
  flushSync(() => cell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
  flushSync(() => cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  const menu = menuRequests.at(-1);
  check(menu && menuRequests.length > previous && menu.canReset, `Reset menu missing or disabled for ${label}`);
  flushSync(() => { for (const listener of menuListeners) listener(menu.id, 'reset', ''); });
}

/**
 * Opens a property's CSS input in the requested comparison column.
 * The default graphical side may have no text input; see {@link NativeComparisonProperties}.
 * @param host Editor fixture.
 * @param label Accessible property label.
 * @param index Matching column index.
 * @returns The CSS input.
 */
function propertyCssInput(host: HTMLElement, label: string, index = 0): HTMLInputElement {
  const cell = propertyCell(host, label, index);
  if (cell.dataset.propertyMode !== 'css') togglePropertyMode(host, label, index);
  const input = Array.from(propertyCell(host, label, index).querySelectorAll<HTMLInputElement>('input'))
    .find((element) => element.getAttribute('aria-label') === label);
  check(input, `CSS input missing for ${label}`);
  return input;
}

/**
 * Selects an option through a dropdown's rendered list.
 * The probes must exercise the same interaction as users rather than mutate a hidden select.
 * This opens the menu and chooses its matching card; see {@link NativeDropdown}.
 * @param dropdown Dropdown trigger.
 * @param value Option value.
 */
function selectDropdown(dropdown: HTMLButtonElement, value: string): void {
  flushSync(() => dropdown.click());
  const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
  const option = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    .find((item) => item.dataset.value === value);
  check(option && option.getAttribute('aria-disabled') !== 'true',
    `Dropdown ${dropdown.getAttribute('aria-label')} is missing enabled option ${value}`);
  flushSync(() => option.click());
}

/**
 * Reads a dropdown's available option labels and values.
 * Menus are portaled and only exist while open; see {@link selectDropdown}.
 * @param dropdown Dropdown trigger.
 * @returns The rendered option labels and values.
 */
function dropdownOptions(dropdown: HTMLButtonElement): { value: string; label: string }[] {
  flushSync(() => dropdown.click());
  const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
  check(list, 'Dropdown options are missing');
  const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'),
    (option) => ({ value: option.dataset.value ?? '', label: option.textContent ?? '' }));
  flushSync(() => dropdown.click());
  return options;
}

/**
 * Selects a property keyword through its CSS text field.
 * An incomplete prefix filters the list without saving a partial value; see {@link propertyCssInput}.
 * @param host Editor fixture.
 * @param label Property label.
 * @param value CSS keyword to select.
 * @param index Matching column index.
 */
function selectCssKeyword(host: HTMLElement, label: string, value: string, index = 0): void {
  const input = propertyCssInput(host, label, index);
  flushSync(() => input.focus());
  editText(input, value.slice(0, -1));
  const list = document.getElementById(input.getAttribute('aria-controls') ?? '');
  const option = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    .find((item) => item.textContent === value);
  check(option, `CSS autocomplete for ${label} is missing ${value}`);
  flushSync(() => option.click());
}

/**
 * Verifies recovery requires confirmation and saves retained drafts against the new baseline.
 * The isolated sender acts as the Engine so no saved style data is touched.
 * It tests the recovery prompt and work order together; see {@link StyleEditorFront}.
 */
function testWorkbenchRecovery(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const edits: StyleWorkbenchEdit[] = [];
  let request = 0;
  styleWorkbenchHub.initialize(initialStyleWorkbenchColumns);
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  styleWorkbenchHub.setRequester((id = 0) => { request = id; });
  try {
    styleWorkbenchHub.announce({ columns: 'saved', drafts: '', epoch: 1, edit: 0, error: '' });
    styleWorkbenchHub.update('local', 'unfinished');
    styleWorkbenchHub.announce({ columns: 'saved', drafts: '', epoch: 1, edit: edits[0].edit, error: 'Rejected.' });
    flushSync(() => root.render(<PromptProvider><StyleEditorFront /></PromptProvider>));
    const retry = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Retry saving workbench');
    check(retry && host.textContent?.includes('Rejected.'), 'Workbench recovery error is not visible');
    flushSync(() => retry.click());
    let dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    check(dialog, 'Recovery confirmation is missing');
    check(dialog.textContent?.includes('replace the selected application database'), 'Recovery confirmation does not explain replacement');
    const cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Cancel');
    check(cancel, 'Recovery cancel button is missing');
    flushSync(() => cancel.click());
    check(!request, 'Cancelled recovery requested a snapshot');
    flushSync(() => retry.click());
    dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Retry');
    check(confirm, 'Recovery confirmation button is missing');
    flushSync(() => confirm.click());
    check(request > 0 && retry.disabled, 'Recovery did not request a snapshot');
    flushSync(() => styleWorkbenchHub.announce({ columns: 'new saved', drafts: 'new saved draft',
      epoch: 1, edit: 0, snapshotId: request, error: '' }));
    const edit = edits[1];
    check(edit && edit.before === 'new saved' && edit.draftsBefore === 'new saved draft' &&
      edit.columns === 'local' && edit.drafts === 'unfinished', 'Recovery did not retain and rebase local work');
    flushSync(() => styleWorkbenchHub.announce({ columns: 'local', drafts: 'unfinished', epoch: 1, edit: edit.edit, error: '' }));
    check(!host.textContent?.includes('Retry saving workbench'), 'Recovered workbench still shows an error');
    styleWorkbenchHub.setSender(null);
    let failed = false;
    try { flushSync(() => styleWorkbenchHub.update('local', 'unsent draft')); } catch { failed = true; }
    check(failed && styleWorkbenchHub.current().drafts === 'unsent draft' && !!styleWorkbenchHub.current().error,
      'A missing sender must retain the attempted draft and report failure');
    styleWorkbenchHub.setSender((next) => edits.push(next));
    flushSync(() => styleWorkbenchHub.retry());
    flushSync(() => styleWorkbenchHub.announce({ columns: 'local', drafts: 'unfinished', epoch: 1, edit: 0,
      snapshotId: request, error: '' }));
    const retryEdit = edits[2];
    check(retryEdit?.drafts === 'unsent draft', 'Retry did not retain the unsent draft');
    flushSync(() => styleWorkbenchHub.announce({ columns: 'local', drafts: 'unsent draft', epoch: 1,
      edit: retryEdit.edit, error: '' }));
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.setRequester(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Checks sparse built-in overrides for every native component catalog.
 * Unedited packaged declarations must remain in their original cascade rather than being re-emitted.
 * This checks each shelf's single edited note; see {@link nativeComponentCatalog}.
 */
function testSparseBuiltInOverrides(): void {
  for (const [kind, catalog] of Object.entries(nativeComponentCatalog)) {
    const previous = catalog.hub.current().builtInOverrides.find((item) => item.id === catalog.fallback)?.styles.default ?? '';
    const styleId = kind === 'scrollable-text' ? 'fray-scrollable-text-variants' : `fray-native-${kind}-variants`;
    try {
      flushSync(() => catalog.hub.updateBuiltInState(catalog.fallback, 'default', '--fray-test-sparse: 12px'));
      const sheet = document.querySelector<HTMLStyleElement>(`#${styleId}`)?.sheet;
      check(sheet, `Missing ${kind} variant stylesheet`);
      const matching = Array.from(sheet.cssRules).filter((rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule && rule.selectorText.includes(`"${catalog.fallback}"`) &&
        rule.style.getPropertyValue('--fray-test-sparse') === '12px');
      check(matching.length === 1 && matching[0].style.length === 1,
        `${kind} override re-emitted unchanged packaged declarations`);
    } finally {
      flushSync(() => catalog.hub.updateBuiltInState(catalog.fallback, 'default', previous));
    }
  }
}

/**
 * Exercises size-dependent columns, retained drafts and Engine history reconciliation.
 * The simulated transport keeps this probe isolated from the user's saved registry.
 * It tests the real panel surface as a shared desk; see {@link StyleEditorFront}.
 */
async function testResponsiveWorkbench(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'height: 300px; width: 480px;';
  document.body.appendChild(host);
  const headerSlot = document.createElement('div');
  document.body.appendChild(headerSlot);
  const root = createRoot(host);
  const edits: StyleWorkbenchEdit[] = [];
  const resizeErrors: string[] = [];
  const previousPlatform = window.platform;
  let nestedResizeObserver: ResizeObserver | null = null;
  const NativeResizeObserver = window.ResizeObserver;
  let synchronousResizeChanges = 0;
  window.ResizeObserver = class extends NativeResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        const header = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
        const before = header && `${header.style.gridTemplateColumns}:${Array.from(header.children)
          .map((column) => column.getAttribute('data-visible')).join(',')}`;
        callback(entries, observer);
        const after = header && `${header.style.gridTemplateColumns}:${Array.from(header.children)
          .map((column) => column.getAttribute('data-visible')).join(',')}`;
        if (before !== after) synchronousResizeChanges++;
      });
    }
  };
  /** Captures browser resize-loop diagnostics during the isolated fixture. @param event Browser error. */
  const captureResizeError = (event: ErrorEvent): void => {
    if (event.message.includes('ResizeObserver loop')) resizeErrors.push(event.message);
  };
  window.addEventListener('error', captureResizeError);
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
  /** Renders the editor while fullscreen is set, independently of its dimensions. @returns Editor fixture. */
  function Probe(): React.JSX.Element {
    return <PromptProvider>
      <PanelHeaderContext.Provider value={{ header: headerSlot, controls: null, active: true, expanded: false, fullscreen: true,
        setControlCount: () => {}, setHeaderOpen: () => {} }}><StyleEditorFront /></PanelHeaderContext.Provider>
    </PromptProvider>;
  }
  /**
   * Resizes the fixture and waits for container queries to update.
   * The same workbench must remain mounted independently of fullscreen.
   * This moves the wall around the desk; see {@link StyleEditorFront}.
   * @param width Editor width in pixels.
   * @param height Editor height in pixels.
   * @returns Completion after layout updates.
   */
  async function resize(width: number, height: number): Promise<void> {
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
    check(host.querySelector<HTMLElement>('.style-editor-comparison')?.getClientRects().length,
      `Comparison workbench is missing at ${width} × ${height}`);
  }
  /** Confirms the latest independent edit with the simulated Engine. */
  function acknowledge(): void {
    const edit = edits[edits.length - 1];
    check(edit, 'Expected a workbench edit');
    flushSync(() => styleWorkbenchHub.announce({ ...edit, error: '' }));
  }
  try {
    flushSync(() => root.render(<Probe />));
    await resize(700, 800);
    const defaultHeader = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
    check(defaultHeader, 'Comparison header is missing');
    const defaultHeaderHeight = defaultHeader.offsetHeight;
    defaultHeader.style.flexBasis = '0px';
    const forcedMinimumHeight = defaultHeader.offsetHeight;
    defaultHeader.style.removeProperty('flex-basis');
    check(Math.abs(defaultHeaderHeight - forcedMinimumHeight) <= 1,
      `The header must open at its content-safe minimum: ${defaultHeaderHeight} vs ${forcedMinimumHeight}`);
    const defaultTop = defaultHeader.querySelector<HTMLElement>('.style-editor-comparison-top');
    const defaultPreview = defaultHeader.querySelector<HTMLElement>('.style-editor-comparison-preview');
    const defaultSample = defaultHeader.querySelector<HTMLElement>('.style-editor-native-preview');
    const defaultButton = defaultHeader.querySelector<HTMLElement>('.fray-native-button-preview');
    const defaultBottom = defaultHeader.querySelector<HTMLElement>('.style-editor-comparison-bottom');
    check(!host.querySelector('[aria-label="Reset variant for column 1"]'),
      'An unchanged built-in variant must not show Reset');
    check(!host.querySelector('[aria-label="Remove comparison column 1"]'),
      'A single comparison must not show a disabled remove button');
    check(defaultTop && defaultPreview && defaultSample && defaultButton && defaultBottom &&
      defaultTop.getBoundingClientRect().bottom <= defaultPreview.getBoundingClientRect().top + 1 &&
      defaultPreview.getBoundingClientRect().bottom <= defaultBottom.getBoundingClientRect().top + 1 &&
      defaultSample.scrollHeight <= defaultSample.clientHeight + 1,
    'The default header must fit its controls and preview');
    await resize(210, 800);
    const narrowComponent = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 1"]');
    const narrowVariant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 1"]');
    const narrowValue = narrowVariant?.querySelector<HTMLElement>('.fray-native-dropdown-value');
    check(narrowComponent && narrowVariant && narrowValue &&
      Math.abs(narrowComponent.getBoundingClientRect().top - narrowVariant.getBoundingClientRect().top) < 1 &&
      narrowValue.getBoundingClientRect().right <= narrowVariant.getBoundingClientRect().right &&
      narrowValue.scrollWidth > narrowValue.clientWidth && getComputedStyle(narrowValue).overflowX === 'hidden',
    'Narrow comparison selectors must remain aligned and clip their labels inside the fields');
    flushSync(() => narrowVariant.click());
    const narrowList = document.getElementById(narrowVariant.getAttribute('aria-controls') ?? '');
    check(narrowList && Math.abs(narrowList.getBoundingClientRect().width - narrowVariant.getBoundingClientRect().width) < 1 &&
      Math.abs(narrowList.getBoundingClientRect().left - narrowVariant.getBoundingClientRect().left) < 1,
    'The narrow variant list must stay flush with its field');
    flushSync(() => narrowVariant.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await resize(700, 800);
    defaultButton.style.minHeight = '100px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultHeader.offsetHeight > defaultHeaderHeight && defaultSample.scrollHeight <= defaultSample.clientHeight + 1,
      'The default header must grow to fit a larger preview');
    defaultButton.style.minHeight = '';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(Math.abs(defaultHeader.offsetHeight - defaultHeaderHeight) <= 1,
      'The default header must return to its minimum when the preview shrinks');
    await resize(700, 300);
    const categories = host.querySelectorAll<HTMLButtonElement>('.style-editor-comparison .style-editor-property-categories button');
    check(categories.length > 0 && Array.from(categories).every((button) =>
      button.classList.contains('fray-native-button') && button.dataset.frayVariant === 'fray-button-small'),
    'Property categories must use the small native button variant');
    const dimensions = Array.from(categories).find((button) => button.textContent === 'Dimensions');
    const background = Array.from(categories).find((button) => button.textContent === 'Background');
    check(dimensions && background, 'Category controls are missing');
    const dimensionGroups = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-group'));
    const categoryBar = host.querySelector<HTMLElement>('.style-editor-property-categories');
    check(categoryBar && dimensionGroups[0] &&
      Math.abs(dimensionGroups[0].getBoundingClientRect().top - categoryBar.getBoundingClientRect().bottom - 16) < 1 &&
      !host.querySelector('.style-editor-native-properties > .style-editor-native-hint'),
    'Property categories must have a 16px gap above the properties without the old state hint');
    const expectedGroups: readonly [string, readonly string[], boolean][] = [
      ['Size', ['width', 'height', 'aspect-ratio', 'box-sizing'], true],
      ['Size limits', ['min-width', 'max-width', 'min-height', 'max-height'], false],
      ['Logical dimensions', ['inline-size', 'block-size', 'min-inline-size', 'max-inline-size', 'min-block-size', 'max-block-size'], false],
    ];
    check(dimensionGroups.length === expectedGroups.length, 'Dimensions must have three accordion groups');
    for (const [index, [name, properties, expanded]] of expectedGroups.entries()) {
      const group = dimensionGroups[index];
      const heading = group.querySelector<HTMLButtonElement>('.fray-native-accordion-title');
      const actual = Array.from(group.querySelectorAll<HTMLElement>('.style-editor-property-row'), (row) => row.dataset.propertyName);
      check(heading?.textContent === name && heading.getAttribute('aria-expanded') === String(expanded) &&
        JSON.stringify(actual) === JSON.stringify(properties),
      `Dimensions group ${name} has incorrect properties or initial expansion`);
      if (expanded) {
        const label = group.querySelector<HTMLElement>('.style-editor-property-name');
        check(heading && label && heading.lastChild, 'Dimension group label is missing');
        const title = document.createRange();
        title.selectNodeContents(heading.lastChild);
        const line = label.closest<HTMLElement>('.style-editor-property-line');
        check(line && Math.abs(title.getBoundingClientRect().left - label.getBoundingClientRect().left) < 1 &&
          Math.abs(label.getBoundingClientRect().left - line.getBoundingClientRect().left - 8) < 1 &&
          getComputedStyle(label.parentElement!).paddingRight === '8px',
        'Property names must align with their group heading while retaining their row padding');
        group.style.setProperty('--fray-accordion-icon-size', '24px');
        check(Math.abs(title.getBoundingClientRect().left - label.getBoundingClientRect().left) < 1,
          'Property names must remain aligned when the group icon size changes');
        group.style.removeProperty('--fray-accordion-icon-size');
      }
    }
    const boxCell = host.querySelector<HTMLElement>('.style-editor-property-row[data-property-name="box-sizing"] .style-editor-property-value');
    check(boxCell && !boxCell.querySelector('[role="combobox"]') && boxCell.querySelectorAll('[role="radio"]').length === 2 &&
      boxCell.querySelector('[aria-checked="true"]')?.textContent === 'border-box',
      'Dimension calculation method must show its current value in a two-option segmented control');
    const checkedButton = boxCell.querySelector<HTMLElement>('[aria-checked="true"]')!;
    const checkedSegment = checkedButton.getBoundingClientRect();
    const labelRange = document.createRange();
    labelRange.selectNodeContents(checkedButton);
    const labelBounds = labelRange.getBoundingClientRect();
    const boxBounds = boxCell.getBoundingClientRect();
    check(Math.abs(checkedSegment.top - boxBounds.top - boxCell.clientTop - 4) < 1 &&
      Math.abs(checkedSegment.bottom - boxBounds.bottom + boxCell.clientTop + 4) < 1 &&
      Math.abs(checkedSegment.left - boxBounds.left - boxCell.clientLeft - 4) < 1 &&
      labelBounds.top >= checkedSegment.top && labelBounds.bottom <= checkedSegment.bottom,
    'The selected segment must have a 4px inset without clipping its label');
    const boxControl = boxCell.querySelector<HTMLElement>('.style-editor-property-input')!;
    boxCell.classList.remove('is-inherited');
    check(getComputedStyle(boxControl).opacity === '0.55', 'An authored segmented value must also be dim when idle');
    boxCell.classList.add('is-inherited');
    const widthCell = host.querySelector<HTMLElement>('.style-editor-property-row[data-property-name="width"] .style-editor-property-value');
    check(widthCell && Math.abs(boxBounds.height - widthCell.getBoundingClientRect().height) < .1 &&
      getComputedStyle(boxCell).borderTopColor === getComputedStyle(widthCell).borderTopColor &&
      getComputedStyle(boxCell).opacity === getComputedStyle(widthCell).opacity &&
      getComputedStyle(widthCell.querySelector<HTMLElement>('.style-editor-property-input')!).opacity === '0.55',
    'Property values must retain their inherited appearance');
    for (const cell of [boxCell, widthCell]) {
      flushSync(() => cell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
      const input = cell.querySelector<HTMLElement>('.style-editor-property-input')!;
      check(cell.dataset.selected === 'true' &&
        getComputedStyle(input).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        getComputedStyle(input).opacity === '1',
      'Selecting a graphical value must not add a background fill');
      flushSync(() => cell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
      check(getComputedStyle(input).opacity === '0.55', 'Deselecting an idle graphical value must restore its dim appearance');
    }
    const widthScrubber = widthCell.querySelector<HTMLButtonElement>('button.fray-scrubbing-value');
    check(widthScrubber && !widthScrubber.querySelector('.fray-native-menu-indicator'),
      'Graphical numeric values must not offer keyword suggestions');
    const widthAppearance = getComputedStyle(widthScrubber);
    check(widthAppearance.borderTopWidth === '0px' && widthAppearance.backgroundColor === 'rgba(0, 0, 0, 0)' &&
      widthAppearance.padding === '0px' && widthAppearance.textDecorationLine === 'none',
    `Property scrollable values must remain plain text without button boxes or underlines: ${widthAppearance.cssText}`);
    check(widthAppearance.color === 'rgb(138, 138, 138)', 'Unselected property scrollable values must be dim');
    flushSync(() => widthCell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    check(getComputedStyle(widthScrubber).color === 'rgb(255, 255, 255)',
      'Selecting a property must brighten its scrollable value');
    flushSync(() => widthCell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    check(getComputedStyle(widthScrubber).color === 'rgb(138, 138, 138)',
      'Deselecting a property must dim its scrollable value again');
    flushSync(() => widthScrubber.click());
    const widthInput = widthCell.querySelector<HTMLInputElement>('input');
    check(widthInput && widthInput.getAttribute('role') !== 'combobox', 'Graphical numeric editing must use plain text');
    let shortWidth = 0;
    for (const text of ['1', '123456789012345', '1'.repeat(100), '1']) {
      editText(widthInput, text);
      const bounds = widthInput.getBoundingClientRect();
      const container = widthCell.getBoundingClientRect();
      const style = getComputedStyle(widthCell);
      const right = container.right - Number.parseFloat(style.borderRightWidth) - Number.parseFloat(style.paddingRight);
      const available = widthCell.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      check(getComputedStyle(widthInput).textAlign === 'right' && Math.abs(bounds.right - right) < 1 &&
        bounds.width <= available + 1,
      'Numeric editing must stay right-aligned within its property container');
      if (text.length === 1) {
        if (shortWidth) check(Math.abs(bounds.width - shortWidth) < 1, 'Numeric fields must shrink when text is removed');
        shortWidth = bounds.width;
      } else if (text.length === 100) {
        check(Math.abs(bounds.width - available) < 1, 'Long numeric drafts must stop growing at the available width');
      } else check(bounds.width > shortWidth + 20, 'Numeric fields must grow with the typed text');
    }
    flushSync(() => widthInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const previousContainer = containerVariantHub.current().builtInOverrides
      .find((item) => item.id === 'fray-container-default')?.styles.default ?? '';
    try {
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-default', 'default',
        updateVariantDeclaration(previousContainer, 'background-color', 'rgb(17, 34, 51)')));
      const valueCells = host.querySelectorAll<HTMLElement>('.style-editor-property-value');
      check(valueCells.length > 0 && Array.from(valueCells).every((cell) =>
        getComputedStyle(cell).backgroundColor === 'rgb(17, 34, 51)'),
      'Property value containers must use the Default Container background');
    } finally {
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-default', 'default', previousContainer));
    }
    const boxInput = propertyCssInput(host, 'Fray Button Medium box-sizing');
    check(boxInput.getAttribute('role') === 'combobox' && boxInput.dataset.frayVariant === 'fray-text-field-css',
      'CSS mode must combine the CSS Text Field with keyword suggestions');
    const boxValueCell = boxInput.closest<HTMLElement>('.style-editor-property-value');
    check(boxValueCell && Math.abs(boxInput.getBoundingClientRect().width - boxValueCell.clientWidth) < 1,
      'CSS-mode text fields must fill their value containers');
    flushSync(() => boxInput.click());
    const boxList = document.getElementById(boxInput.getAttribute('aria-controls') ?? '');
    check(boxList && Math.abs(boxList.getBoundingClientRect().width - boxValueCell.getBoundingClientRect().width) < 1 &&
      Array.from(boxList.querySelectorAll('[role="option"]')).some((option) => option.textContent === 'content-box'),
    `CSS keyword suggestions must match the value container and contain supported values: ${boxValueCell.getBoundingClientRect().width}, ${boxList?.getBoundingClientRect().width}, ${boxList?.textContent}`);
    flushSync(() => boxInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    togglePropertyMode(host, 'Fray Button Medium box-sizing');
    dimensions.style.transition = 'none';
    background.style.transition = 'none';
    for (const tab of [dimensions, background]) {
      const style = getComputedStyle(tab);
      check(style.paddingTop === '4px' && style.paddingBottom === '4px' &&
        style.paddingLeft === '8px' && style.paddingRight === '8px',
      'Category tabs must have 4px vertical and 8px horizontal padding');
    }
    check(dimensions.getAttribute('aria-pressed') === 'true' &&
      getComputedStyle(dimensions).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(dimensions.querySelector('.fray-native-text')!).color === 'rgb(0, 0, 0)',
    'The selected category must have a filled background and dark text');
    flushSync(() => background.click());
    check(background.getAttribute('aria-pressed') === 'true' && dimensions.getAttribute('aria-pressed') === 'false' &&
      getComputedStyle(background).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(background.querySelector('.fray-native-text')!).color === 'rgb(0, 0, 0)' &&
      getComputedStyle(dimensions).backgroundColor === 'rgba(0, 0, 0, 0)',
    'The fill must follow the selected category');
    flushSync(() => dimensions.click());
    const defaultWidth = host.querySelector<HTMLButtonElement>('.style-editor-comparison button[aria-label="Fray Button Medium width"]');
    check(defaultWidth?.classList.contains('fray-scrubbing-value'), 'Dimension properties must default to scrollable text');
    const width = propertyCssInput(host, 'Fray Button Medium width');
    check(!width.disabled, 'Comparison property control is missing');
    editText(width, 'invalid-value');
    acknowledge();
    check(host.querySelector('[aria-label="Reset variant for column 1"]'),
      'An unfinished property draft must make Reset available');
    const beforeCopy = styleWorkbenchHub.current().columns;
    const copy = host.querySelector<HTMLButtonElement>('[aria-label="Copy comparison column 1"]');
    check(copy, 'Copy column control is missing');
    flushSync(() => copy.click());
    acknowledge();
    const copied = styleWorkbenchHub.current().columns;
    propertyCssInput(host, 'Fray Button Medium width', 1);
    let widths = host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]');
    check(widths.length === 2 && widths[0].value === 'invalid-value' && widths[1].value === 'invalid-value',
      'Copied column did not receive an independent property draft');
    await resize(818, 300);
    const headers = host.querySelectorAll<HTMLElement>('.style-editor-comparison-column');
    check(host.querySelectorAll('[aria-label^="Remove comparison column"]').length === 2,
      'Multiple comparisons must offer a remove button for each column');
    const firstColumnBounds = headers[0].getBoundingClientRect();
    const secondColumnBounds = headers[1].getBoundingClientRect();
    const columnLine = getComputedStyle(headers[0], '::after');
    const columnLineLeft = firstColumnBounds.left + parseFloat(columnLine.left);
    check(Math.abs(columnLineLeft - firstColumnBounds.right - 16) < 0.1 &&
      Math.abs(secondColumnBounds.left - columnLineLeft - parseFloat(columnLine.width) - 16) < 0.1,
    'Preview columns must have 16px of space on both sides of their divider');
    const valueColumns = host.querySelector<HTMLElement>('.style-editor-comparison .style-editor-property-row')
      ?.querySelectorAll<HTMLElement>('.style-editor-property-value');
    const propertyRow = host.querySelector<HTMLElement>('.style-editor-comparison .style-editor-property-row')!;
    const sharedTitle = propertyRow.querySelector<HTMLElement>('.style-editor-property-title');
    check(valueColumns?.length === 2 && sharedTitle &&
      propertyRow.querySelectorAll('.style-editor-property-title').length === 1 &&
      sharedTitle.querySelector('.style-editor-property-name')?.textContent === 'Width' &&
      sharedTitle.getBoundingClientRect().right <= valueColumns[0].getBoundingClientRect().left,
    'One shared property name must precede all value columns');
    check(Array.from(valueColumns).every((value) => {
      const input = value.querySelector<HTMLElement>('.style-editor-property-input');
      const field = input?.firstElementChild;
      return input && field && !input.querySelector('.style-editor-property-mode, .fray-native-status-icon-menu') &&
        field.getBoundingClientRect().right <= input.getBoundingClientRect().right + 1 &&
        !value.querySelector('.style-editor-property-variant-label');
    }), 'Each value must contain its right-aligned input without a repeated property name');
    const header = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
    const top = headers[0].querySelector<HTMLElement>('.style-editor-comparison-top');
    const preview = headers[0].querySelector<HTMLElement>('.style-editor-comparison-preview');
    const bottom = headers[0].querySelector<HTMLElement>('.style-editor-comparison-bottom');
    const close = headers[0].querySelector<HTMLElement>('[aria-label="Remove comparison column 1"]');
    const plus = headers[0].querySelector<HTMLElement>('[aria-label="Copy comparison column 1"]');
    const selectors = headers[0].querySelectorAll<HTMLElement>('.style-editor-comparison-selectors .fray-native-dropdown');
    const propertyScroll = host.querySelector<HTMLElement>('.style-editor-comparison .style-editor-native-properties');
    check(header && top && preview && bottom && close && plus && selectors.length === 2 && propertyScroll,
      'Comparison header controls are missing');
    const previewItem = preview.querySelector<HTMLElement>('.style-editor-native-preview-item');
    const previewButton = previewItem?.querySelector<HTMLElement>('.fray-native-button-preview');
    check(previewItem && previewButton &&
      Math.abs(previewButton.getBoundingClientRect().top - previewItem.getBoundingClientRect().top - 16) < 1 &&
      Math.abs(previewItem.getBoundingClientRect().bottom - previewButton.getBoundingClientRect().bottom - 16) < 1 &&
      previewButton.getBoundingClientRect().left - previewItem.getBoundingClientRect().left >= 15.5 &&
      previewItem.getBoundingClientRect().right - previewButton.getBoundingClientRect().right >= 15.5,
    'Preview components must have at least 16px of space on every side');
    const resetControl = bottom.querySelector<HTMLButtonElement>('[aria-label="Reset variant for column 1"]');
    check(resetControl && getComputedStyle(resetControl).padding === '0px' && getComputedStyle(resetControl).borderTopWidth === '0px',
      'The preview Reset button must not add invisible padding or borders');
    for (const button of [close, plus]) {
      const icon = button.querySelector<SVGElement>('svg');
      const bounds = button.getBoundingClientRect();
      const iconBounds = icon?.getBoundingClientRect();
      check(icon && iconBounds && getComputedStyle(button).padding === '0px' &&
        Math.abs(bounds.width - iconBounds.width) < 0.1 && Math.abs(bounds.height - iconBounds.height) < 0.1 &&
        Math.abs(bounds.right - resetControl.getBoundingClientRect().right) < 0.1 &&
        icon.getAttribute('viewBox') === '5 5 14 14' &&
        icon.querySelector('path')?.getBBox().x === 5 && icon.querySelector('path')?.getBBox().width === 14,
      'Preview icons and Reset must align at their visible right edges without invisible padding');
    }
    check(getComputedStyle(header).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      Math.abs(selectors[0].getBoundingClientRect().top - selectors[1].getBoundingClientRect().top) < 1 &&
      Math.abs((close.getBoundingClientRect().top + close.getBoundingClientRect().bottom) / 2 -
        (selectors[0].getBoundingClientRect().top + selectors[0].getBoundingClientRect().bottom) / 2) < 0.1 &&
      selectors[0].getBoundingClientRect().right <= selectors[1].getBoundingClientRect().left + 1 &&
      selectors[1].getBoundingClientRect().right <= close.getBoundingClientRect().left &&
      close.getBoundingClientRect().left > selectors[0].getBoundingClientRect().left &&
      plus.getBoundingClientRect().top >= top.getBoundingClientRect().bottom - 1 &&
      plus.getBoundingClientRect().bottom <= bottom.getBoundingClientRect().top &&
      preview.getBoundingClientRect().top >= top.getBoundingClientRect().bottom,
    'Comparison header does not match the aligned selectors, centered preview, and bottom controls');
    const headerTop = header.getBoundingClientRect().top;
    propertyScroll.scrollTop = 100;
    check(propertyScroll.scrollTop > 0 && Math.abs(header.getBoundingClientRect().top - headerTop) < 1,
      'Property scrolling must not cover or move the transparent header');
    const divider = host.querySelector<HTMLElement>('[aria-label="Resize preview header"]');
    check(divider?.getClientRects().length && divider.getAttribute('role') === 'separator',
      'The preview header must have an accessible resize divider');
    const toggle = headerSlot.querySelector<HTMLButtonElement>('[aria-label="Toggle Style Editor header"]');
    check(toggle && toggle.getAttribute('aria-expanded') === 'true' && toggle.getAttribute('aria-controls') === header.id &&
      toggle.dataset.frayVariant === 'fray-icon-button-panel' && toggle.querySelector('[data-testid="ViewAgendaIcon"]') &&
      !host.querySelector('.style-editor-comparison-toggle'), 'The panel header toggle is missing');
    const editsBeforeToggle = edits.length;
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && !divider.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false' &&
      widths[0].value === 'invalid-value' && widths[1].value === 'invalid-value',
    'Hiding the wide header must preserve property drafts and release its space');
    await resize(560, 300);
    check(!header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false',
      'Header visibility must survive resizing to a narrow panel');
    flushSync(() => toggle.click());
    check(header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'true' && edits.length === editsBeforeToggle,
      'Restoring the header must not save a workbench edit');
    await resize(700, 300);
    const editsBeforeHeaderResize = edits.length;
    const initialHeight = header.offsetHeight;
    let captured = false;
    divider.setPointerCapture = () => { captured = true; };
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 7, clientY: 100,
    })));
    check(captured, 'The divider did not capture the pointer');
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 7, buttons: 1, clientY: 120,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(Math.abs(header.offsetHeight - (initialHeight + 20)) <= 1,
      `Dragging the divider downward must enlarge the preview header: ${initialHeight} -> ${header.offsetHeight}`);
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 7, buttons: 1, clientY: 1000,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(propertyScroll.offsetHeight >= 63, 'Dragging downward must leave room for the properties');
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })));
    const maximumHeight = header.offsetHeight;
    flushSync(() => divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' })));
    check(Math.abs(header.offsetHeight - (maximumHeight - 10)) <= 1, 'ArrowUp must resize the header');
    flushSync(() => divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })));
    check(Math.abs(header.offsetHeight - maximumHeight) <= 1, 'ArrowDown must resize the header');
    const savedHeaderHeight = header.offsetHeight;
    const propertyHeight = propertyScroll.offsetHeight;
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && propertyScroll.offsetHeight > propertyHeight,
      'Hiding the header must give its space to the properties');
    flushSync(() => toggle.click());
    check(Math.abs(header.offsetHeight - savedHeaderHeight) <= 1,
      'Restoring the header must retain its resized height');
    check(edits.length === editsBeforeHeaderResize, 'Resizing the header must not save workbench edits');
    host.style.transform = 'scale(0.5)';
    host.style.transformOrigin = 'top left';
    const scaledHeight = header.offsetHeight;
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 8, clientY: 100,
    })));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 8, buttons: 1, clientY: 90,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 8 })));
    check(Math.abs(header.offsetHeight - (scaledHeight - 20)) <= 1,
      'Dragging the divider must account for canvas zoom');
    host.style.transform = '';
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 9, clientY: 100,
    })));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 9, buttons: 1, clientY: -1000,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 9 })));
    for (const column of headers) {
      const topRect = column.querySelector<HTMLElement>('.style-editor-comparison-top')!.getBoundingClientRect();
      const previewRect = column.querySelector<HTMLElement>('.style-editor-comparison-preview')!.getBoundingClientRect();
      const bottomRect = column.querySelector<HTMLElement>('.style-editor-comparison-bottom')!.getBoundingClientRect();
      const sample = column.querySelector<HTMLElement>('.style-editor-native-preview')!;
      check(topRect.bottom <= previewRect.top + 1 && previewRect.bottom <= bottomRect.top + 1 &&
        sample.scrollHeight <= sample.clientHeight + 1 && header.scrollHeight <= header.clientHeight + 1,
      `The smallest header must fit its controls and preview: ${JSON.stringify({
        header: header.offsetHeight, headerScroll: header.scrollHeight, top: topRect.height, preview: previewRect.height,
        bottom: bottomRect.height, sample: sample.clientHeight, sampleScroll: sample.scrollHeight,
      })}`);
    }
    const sampleButton = headers[0].querySelector<HTMLElement>('.fray-native-button-preview');
    const samplePreview = headers[0].querySelector<HTMLElement>('.style-editor-native-preview');
    const comparisonScroll = host.querySelector<HTMLElement>('.style-editor-comparison-scroll');
    check(sampleButton && samplePreview && comparisonScroll, 'Resizable preview fixture is missing');
    const comparisonContent = comparisonScroll.querySelector<HTMLElement>('.style-editor-comparison-content');
    check(comparisonContent && getComputedStyle(comparisonScroll).overflowX === 'hidden' &&
      getComputedStyle(comparisonScroll).overflowY === 'auto' &&
      getComputedStyle(comparisonScroll).scrollbarWidth === 'none',
    'The comparison scrollport must hide scrollbars while retaining vertical scrolling');
    const scrollbarStyle = document.createElement('style');
    scrollbarStyle.textContent = '.style-editor-comparison-scroll::-webkit-scrollbar { width: 16px; height: 16px; }';
    host.appendChild(scrollbarStyle);
    comparisonScroll.style.scrollbarWidth = 'auto';
    comparisonScroll.style.overflowY = 'scroll';
    const heightWithoutHorizontalOverflow = comparisonScroll.clientHeight;
    comparisonContent.style.minWidth = '1200px';
    comparisonScroll.scrollLeft = 100;
    check(comparisonScroll.scrollWidth > comparisonScroll.clientWidth && comparisonScroll.scrollLeft > 0 &&
      comparisonScroll.clientHeight === heightWithoutHorizontalOverflow,
    'Horizontal overflow must remain scrollable without showing a scrollbar');
    comparisonScroll.style.overflowX = 'auto';
    check(comparisonScroll.clientHeight < heightWithoutHorizontalOverflow,
      'The scrollbar visibility check must detect a visible horizontal scrollbar');
    comparisonScroll.style.removeProperty('overflow-x');
    comparisonContent.style.removeProperty('min-width');
    comparisonScroll.scrollLeft = 0;
    comparisonScroll.style.removeProperty('overflow-y');
    comparisonScroll.style.removeProperty('scrollbar-width');
    scrollbarStyle.remove();
    const minimumHeaderHeight = header.offsetHeight;
    sampleButton.style.minHeight = '100px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(header.offsetHeight > minimumHeaderHeight && samplePreview.scrollHeight <= samplePreview.clientHeight + 1 &&
      propertyScroll.offsetHeight >= 63, 'The header minimum must grow with a larger preview while retaining the property area');
    sampleButton.style.minHeight = '400px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(samplePreview.scrollHeight <= samplePreview.clientHeight + 1 && comparisonScroll.scrollHeight > comparisonScroll.clientHeight,
      'An oversized preview must fit its header and allow access to the properties by scrolling');
    comparisonScroll.scrollTop = comparisonScroll.scrollHeight;
    check(comparisonScroll.scrollTop > 0 && propertyScroll.getBoundingClientRect().top < comparisonScroll.getBoundingClientRect().bottom,
      'Properties must remain accessible when the header exceeds the available height');
    sampleButton.style.minHeight = '';
    comparisonScroll.scrollTop = 0;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const minimumBeforeSelector = header.offsetHeight;
    selectors[0].style.paddingBlock = '20px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(header.offsetHeight > minimumBeforeSelector && header.scrollHeight <= header.clientHeight + 1,
      'The header minimum must grow with larger selector controls');
    selectors[0].style.paddingBlock = '';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })));
    await resize(817, 300);
    check(!host.querySelector('[aria-label^="Copy comparison column"]'),
      'Copy buttons must be hidden one pixel below the width threshold');
    await resize(818, 300);
    check(host.querySelector('[aria-label="Copy comparison column 1"]'),
      'Copy buttons must return at the exact width threshold');
    const copySecond = host.querySelector<HTMLButtonElement>('[aria-label="Copy comparison column 2"]');
    check(copySecond && !copySecond.disabled, 'Second column copy control is unavailable');
    flushSync(() => copySecond.click());
    acknowledge();
    check(host.querySelectorAll('.style-editor-comparison-column').length === 3 &&
      !host.querySelector('[aria-label^="Copy comparison column"]'),
    'Copying to capacity must hide further additions');
    const firstVariant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 1"]');
    const thirdVariant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 3"]');
    check(firstVariant && thirdVariant, 'Comparison variant selectors are missing');
    const originalButtonStyles = new Map(['fray-button-small', 'fray-button-medium', 'fray-button-large'].map((id) => {
      const variant = buttonVariantHub.current().variants.find((candidate) => candidate.id === id);
      check(variant, `Missing test variant ${id}`);
      return [id, variant.styles.default];
    }));
    selectDropdown(firstVariant, 'fray-button-small');
    acknowledge();
    selectDropdown(thirdVariant, 'fray-button-large');
    acknowledge();
    flushSync(() => {
      for (const [id, height] of [['fray-button-small', '10px'], ['fray-button-medium', '20px'], ['fray-button-large', '30px']])
        buttonVariantHub.updateBuiltInState(id, 'default', `${originalButtonStyles.get(id)}; height: ${height}`);
    });
    const heightLink = host.querySelector<HTMLButtonElement>('[aria-label="Link Height values"]');
    check(heightLink, 'Height link toggle is missing');
    flushSync(() => heightLink.click());
    const mediumHeight = propertyCssInput(host, 'Fray Button Medium height');
    flushSync(() => propertyCell(host, 'Fray Button Large height').focus());
    await resize(600, 300);
    check(!host.querySelector<HTMLElement>('[aria-label="Comparison column 1"]')?.getClientRects().length,
      `The first column should be hidden at two-column capacity: ${Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column'))
        .map((column) => `${column.getAttribute('aria-label')}:${column.dataset.active}:${column.dataset.visible}`).join(', ')}, ` +
        `host=${host.clientWidth}, scroll=${host.querySelector<HTMLElement>('.style-editor-comparison-scroll')?.clientWidth}`);
    editText(mediumHeight, '40px');
    acknowledge();
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-small')!.styles.default, 'height') === '10px' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-large')!.styles.default, 'height') === '60px',
    'Linked edits after resize must affect visible peers but not hidden columns');
    flushSync(() => mediumHeight.focus());
    await resize(544, 300);
    check(!host.querySelector('[aria-label="Unlink Height values"]'), 'The link toggle must disappear for one fitting column');
    editText(mediumHeight, '80px');
    acknowledge();
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-large')!.styles.default, 'height') === '60px',
      'A retained link must not edit another column while only one fits');
    await resize(818, 300);
    const restoredLink = host.querySelector<HTMLButtonElement>('[aria-label="Unlink Height values"]');
    check(restoredLink?.getAttribute('aria-pressed') === 'true', 'The link state must return when columns fit again');
    editText(mediumHeight, '160px');
    acknowledge();
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-small')!.styles.default, 'height') === '20px' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-large')!.styles.default, 'height') === '120px',
    'Restored linked columns must participate in subsequent edits');
    flushSync(() => restoredLink.click());
    flushSync(() => {
      for (const [id, styles] of originalButtonStyles) buttonVariantHub.updateBuiltInState(id, 'default', styles);
    });
    selectDropdown(firstVariant, 'fray-button-medium');
    acknowledge();
    selectDropdown(thirdVariant, 'fray-button-medium');
    acknowledge();
    widths = host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]');
    const restoredWidths = host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-property-name="width"] .style-editor-property-value');
    check(restoredWidths[2], 'Restored third width value is missing');
    flushSync(() => restoredWidths[2].focus());
    nestedResizeObserver = new ResizeObserver(() => {});
    for (const element of host.querySelectorAll('.style-editor-comparison-column, .style-editor-comparison-columns'))
      nestedResizeObserver.observe(element);
    for (const panelWidth of [817, 818, 700, 560, 561, 818, 817, 818])
      await resize(panelWidth, 300);
    check(resizeErrors.length === 0, `Resizing the workbench caused observer errors: ${resizeErrors.join(', ')}`);
    check(synchronousResizeChanges === 0, 'ResizeObserver callbacks must not synchronously change the observed layout');
    const savedThreeColumns = styleWorkbenchHub.current().columns;
    const savedThreeDrafts = styleWorkbenchHub.current().drafts;
    const editsBeforeResize = edits.length;
    for (const panelWidth of [817, 700, 600]) {
      await resize(panelWidth, 300);
      const visibleHeaders = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column'))
        .filter((element) => element.getClientRects().length);
      const visibleValues = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'))
        .filter((element) => element.getClientRects().length);
      const scroll = host.querySelector<HTMLElement>('.style-editor-comparison-scroll');
      check(visibleHeaders.length === 2 && visibleValues.length === 2 &&
        visibleHeaders[1].getAttribute('aria-label') === 'Comparison column 3' &&
        visibleValues.every((value) => value.getBoundingClientRect().width > 0) &&
        scroll && scroll.scrollWidth <= scroll.clientWidth + 1,
      `At ${panelWidth}px, only fitting columns may be displayed: ${JSON.stringify({
        headers: visibleHeaders.map((element) => [element.getAttribute('aria-label'), element.getBoundingClientRect().left]),
        values: visibleValues.map((element) => element.getBoundingClientRect().left),
        scrollWidth: scroll?.scrollWidth, clientWidth: scroll?.clientWidth,
      })}`);
      check(styleWorkbenchHub.current().columns === savedThreeColumns && styleWorkbenchHub.current().drafts === savedThreeDrafts,
        'Resizing must not remove comparison columns or drafts');
    }
    for (const [panelWidth, expected] of [[561, 2], [560, 2], [545, 2], [544, 1], [230, 1]]) {
      await resize(panelWidth, panelWidth > 560 ? 291 : 241);
      const fittingHeaders = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column'))
        .filter((element) => element.getClientRects().length);
      const fittingValues = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'))
        .filter((element) => element.getClientRects().length);
      const scroll = host.querySelector<HTMLElement>('.style-editor-comparison-scroll');
      check(fittingHeaders.length === expected && fittingValues.length === expected &&
        fittingHeaders.some((element) => element.getAttribute('aria-label') === 'Comparison column 3') &&
        scroll && scroll.scrollWidth <= scroll.clientWidth + 1,
      `At ${panelWidth}px, tall previews and values must show exactly ${expected} fitting columns`);
      check(fittingValues.every((element) =>
        Math.abs(element.getBoundingClientRect().top - fittingValues[0].getBoundingClientRect().top) < 1),
      'Tall property values must remain side by side');
      const link = host.querySelector<HTMLElement>('[aria-label="Link Width values"]');
      check(!!link?.getClientRects().length === (expected > 1),
        `At ${panelWidth}px, the link toggle must appear only for multiple visible columns`);
    }
    await resize(560, 241);
    const narrowProperty = host.querySelector<HTMLElement>(
      '.style-editor-property-row[data-current="true"] .style-editor-property-value[data-comparison-visible="true"]');
    const narrowTitle = narrowProperty?.closest('.style-editor-property-row')?.querySelector<HTMLElement>('.style-editor-property-title');
    const narrowInput = narrowProperty?.querySelector<HTMLElement>('.style-editor-property-input');
    check(narrowProperty && narrowTitle && narrowInput &&
      narrowTitle.getBoundingClientRect().right <= narrowInput.getBoundingClientRect().left &&
      narrowTitle.querySelector<HTMLElement>('.style-editor-property-name')?.textContent === 'Width',
    'Narrow properties must keep one shared property name beside the inputs');
    await resize(560, 240);
    const narrowValues = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'))
      .filter((element) => element.getClientRects().length);
    check(narrowValues.length === 1 && narrowValues[0].dataset.active === 'true',
      'Narrow and short must show only the active property value even with hidden columns');
    check(!host.querySelector<HTMLElement>('[aria-label="Link Width values"]')?.getClientRects().length,
      'The link toggle must be hidden when the compact layout shows one value');
    const compactChoices = host.querySelector<HTMLButtonElement>('[aria-label="Compact variant"]');
    check(compactChoices && dropdownOptions(compactChoices).length === 2,
      'The compact selector must exclude columns hidden by width');
    const compactProperty = host.querySelector<HTMLButtonElement>('[aria-label="Compact property"]');
    check(compactProperty, 'The compact property selector is missing');
    selectDropdown(compactProperty, 'max-width');
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
    const compactLimit = host.querySelector<HTMLElement>('.style-editor-property-row[data-property-name="max-width"]');
    check(compactLimit?.getClientRects().length && !compactLimit.closest('[inert]'),
      'A collapsed group property must remain editable in the short layout');
    const compactCategory = host.querySelector<HTMLButtonElement>('[aria-label="Compact property category"]');
    check(compactCategory, 'The compact category selector is missing');
    selectDropdown(compactCategory, 'Padding and margin');
    selectDropdown(compactProperty, 'margin-left');
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
    const compactMargin = host.querySelector<HTMLElement>('.style-editor-property-row[data-property-name="margin-left"]');
    check(compactMargin?.getClientRects().length && !compactMargin.closest('[inert]'),
      'A collapsed Margin property must remain editable in the short layout');
    selectDropdown(compactCategory, 'Dimensions');
    selectDropdown(compactProperty, 'width');
    await resize(544, 240);
    check(!host.querySelector('[aria-label="Compact variant"]'),
      'The compact selector must disappear when only one column fits');
    await resize(600, 320);
    const responsiveEditor = host.querySelector<HTMLElement>('.style-editor-comparison');
    const responsiveProperties = host.querySelector<HTMLElement>('.style-editor-native-properties');
    check(responsiveEditor && responsiveProperties, 'Responsive property fixture is missing');
    const regularCategories = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'));
    const regularSpacing = regularCategories.find((button) => button.textContent === 'Padding and margin');
    const regularDimensions = regularCategories.find((button) => button.textContent === 'Dimensions');
    check(regularSpacing && regularDimensions, 'Regular property categories are missing');
    flushSync(() => regularSpacing.click());
    const restoredMargin = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'))
      .find((button) => button.textContent === 'Margin');
    check(restoredMargin?.getAttribute('aria-expanded') === 'false',
      'Leaving the compact layout must restore the collapsed Margin group');
    flushSync(() => regularDimensions.click());
    const heightOverhead = host.clientHeight - responsiveEditor.clientHeight;
    for (const previewVisible of [false, true]) {
      flushSync(() => toggle.click());
      check(!!header.getClientRects().length === previewVisible, 'The fixture must use the requested regular preview state');
      for (const height of [290, 291]) {
        host.style.height = `${height + heightOverhead}px`;
        const before = responsiveProperties.getBoundingClientRect();
        const originBefore = responsiveEditor.getBoundingClientRect();
        const position = { x: before.left - originBefore.left, y: before.top - originBefore.top, width: before.width };
        if (height === 290) check(divider.getClientRects().length && getComputedStyle(responsiveProperties).paddingLeft === '13px',
          'The short-wide divider and catalog must switch before the resize observer updates React state');
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const after = responsiveProperties.getBoundingClientRect();
        const originAfter = responsiveEditor.getBoundingClientRect();
        check(Math.abs(position.x - (after.left - originAfter.left)) < 1 &&
          Math.abs(position.y - (after.top - originAfter.top)) < 1 && Math.abs(position.width - after.width) < 1,
        `The property catalog must not shift after the ${height}px layout switch with preview visible: ${previewVisible}`);
      }
    }
    const responsiveScroll = host.querySelector<HTMLElement>('.style-editor-comparison-scroll');
    check(responsiveScroll, 'Responsive scrollport is missing');
    const horizontalLine = getComputedStyle(divider, '::after');
    const horizontalBounds = divider.getBoundingClientRect();
    const editorBounds = responsiveEditor.getBoundingClientRect();
    check(Math.abs(horizontalBounds.left + parseFloat(horizontalLine.left) - editorBounds.left - 16) < 1 &&
      Math.abs(editorBounds.right - horizontalBounds.right + parseFloat(horizontalLine.right) - 16) < 1,
    'The horizontal divider must be inset 16px from each panel edge');
    responsiveProperties.scrollTop = responsiveProperties.scrollHeight;
    check(responsiveProperties.scrollTop > 0 && parseFloat(getComputedStyle(responsiveScroll).paddingBottom) === 0 &&
      Math.abs(responsiveProperties.getBoundingClientRect().bottom - editorBounds.bottom) < 1,
    'Regular properties must scroll to the bottom without an outer padding gap');
    await resize(600, 240);
    const shortProperties = host.querySelector<HTMLElement>('.style-editor-native-properties');
    const shortCategories = shortProperties?.querySelector<HTMLElement>('.style-editor-property-categories');
    const shortHeader = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
    const visiblePreviews = () => Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column'))
      .filter((column) => column.getClientRects().length);
    check(shortProperties && shortCategories && shortHeader && visiblePreviews().length === 1 &&
      visiblePreviews()[0].querySelector<HTMLElement>('.style-editor-native-preview')?.getClientRects().length,
    'Short-wide must show one active preview beside the property catalog');
    shortProperties.scrollTop = shortProperties.scrollHeight;
    check(shortProperties.scrollTop > 0 && parseFloat(getComputedStyle(responsiveScroll).paddingBottom) === 0 &&
      Math.abs(shortProperties.getBoundingClientRect().bottom - responsiveEditor.getBoundingClientRect().bottom) < 1,
    'Short-wide properties must scroll to the bottom without an outer padding gap');
    shortProperties.scrollTop = 0;
    const shortSelector = visiblePreviews()[0].querySelector<HTMLElement>('.style-editor-comparison-selectors .fray-native-dropdown');
    const shortClose = visiblePreviews()[0].querySelector<HTMLElement>('[aria-label^="Remove comparison column"]');
    const firstCategory = shortCategories.querySelector<HTMLElement>('button');
    const firstShortGroup = shortProperties.querySelector<HTMLElement>('.style-editor-property-group');
    check(shortSelector && firstCategory &&
      Math.abs(shortSelector.getBoundingClientRect().top - firstCategory.getBoundingClientRect().top) < 1,
    `Short-wide category chips must align with the preview controls: ${shortSelector?.getBoundingClientRect().top}, ${firstCategory?.getBoundingClientRect().top}`);
    check(shortClose &&
      Math.abs((shortClose.getBoundingClientRect().top + shortClose.getBoundingClientRect().bottom) / 2 -
        (shortSelector.getBoundingClientRect().top + shortSelector.getBoundingClientRect().bottom) / 2) < 0.1,
    'Short-wide remove button must be centered on the first dropdown');
    check(firstShortGroup &&
      Math.abs(firstShortGroup.getBoundingClientRect().top - shortCategories.getBoundingClientRect().bottom - 16) < 1,
    'Short-wide categories must have a 16px gap above the properties');
    const previewWidth = shortHeader.getBoundingClientRect().width;
    await resize(800, 240);
    check(Math.abs(shortHeader.getBoundingClientRect().width - previewWidth) < 1,
      'The short-wide preview must size to its contents rather than a percentage of the panel');
    const verticalDivider = host.querySelector<HTMLElement>('[aria-label="Resize preview width"]');
    const previewColumnStyle = getComputedStyle(visiblePreviews()[0]);
    check(verticalDivider?.getClientRects().length && verticalDivider.getAttribute('aria-orientation') === 'vertical' &&
      getComputedStyle(verticalDivider).cursor === 'col-resize' &&
      parseFloat(getComputedStyle(verticalDivider, '::after').top) === parseFloat(previewColumnStyle.paddingTop) &&
      parseFloat(getComputedStyle(verticalDivider, '::after').bottom) === parseFloat(previewColumnStyle.paddingBottom) &&
      Math.abs(verticalDivider.getBoundingClientRect().top + parseFloat(getComputedStyle(verticalDivider, '::after').top) -
        responsiveEditor.getBoundingClientRect().top - 16) < 1 &&
      Math.abs(responsiveEditor.getBoundingClientRect().bottom - verticalDivider.getBoundingClientRect().bottom +
        parseFloat(getComputedStyle(verticalDivider, '::after').bottom) - 16) < 1,
    'Short-wide divider must meet the preview column padding at both ends');
    const verticalLine = getComputedStyle(verticalDivider, '::after');
    let verticalLineLeft = verticalDivider.getBoundingClientRect().left + parseFloat(verticalLine.left);
    check(Math.abs(verticalLineLeft - visiblePreviews()[0].getBoundingClientRect().right - 16) < 0.1 &&
      Math.abs(firstCategory.getBoundingClientRect().left - verticalLineLeft - parseFloat(verticalLine.width) - 16) < 0.1,
    'Short-wide preview and properties must each have 16px of space beside the visible divider line');
    verticalDivider.setPointerCapture = () => {};
    const beforeWidthResize = edits.length;
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 21, clientX: 100,
    })));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 21, buttons: 1, clientX: 160,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 21 })));
    check(Math.abs(shortHeader.offsetWidth - (previewWidth + 60)) <= 1,
      'Dragging the vertical divider must widen the preview');
    verticalLineLeft = verticalDivider.getBoundingClientRect().left + parseFloat(getComputedStyle(verticalDivider, '::after').left);
    check(Math.abs(verticalLineLeft - visiblePreviews()[0].getBoundingClientRect().right - 16) < 0.1 &&
      Math.abs(firstCategory.getBoundingClientRect().left - verticalLineLeft - parseFloat(verticalLine.width) - 16) < 0.1,
    'Resizing must preserve 16px of space on both sides of the short-wide divider');
    const widened = shortHeader.offsetWidth;
    flushSync(() => verticalDivider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' })));
    check(Math.abs(shortHeader.offsetWidth - (widened - 10)) <= 1,
      'ArrowLeft must narrow the preview');
    flushSync(() => verticalDivider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })));
    check(Math.abs(shortHeader.offsetWidth - widened) <= 1,
      'ArrowRight must widen the preview');
    host.style.transform = 'scale(0.5)';
    host.style.transformOrigin = 'top left';
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 23, clientX: 100,
    })));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 23, buttons: 1, clientX: 120,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 23 })));
    check(Math.abs(shortHeader.offsetWidth - widened - 40) <= 1,
      'The vertical divider must account for canvas zoom');
    host.style.transform = '';
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 24, clientX: 100,
    })));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 24, buttons: 1, clientX: 2000,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 24 })));
    check(shortProperties.offsetWidth >= 63, 'Widening the preview must leave room for the properties');
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 22, clientX: 100,
    })));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 22, buttons: 1, clientX: -1000,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => verticalDivider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 22 })));
    check(Math.abs(shortHeader.offsetWidth - previewWidth) <= 1 && edits.length === beforeWidthResize,
      'The preview must stop at its content width without saving a workbench edit');
    await resize(600, 240);
    check(!toggle.getClientRects().length && !toggle.disabled, 'Short-wide preview toggle must be hidden, not disabled');
    check(shortHeader.getBoundingClientRect().right <= shortProperties.getBoundingClientRect().left &&
      shortCategories.getClientRects().length && shortCategories.scrollWidth <= shortCategories.clientWidth &&
      !host.querySelector<HTMLElement>('.style-editor-property-compact')?.getClientRects().length,
    'Categories must wrap within the property area to the right of the preview');
    const categoryButtons = Array.from(shortCategories.querySelectorAll<HTMLButtonElement>('button'));
    check(categoryButtons.some((button) => button.offsetTop > categoryButtons[0].offsetTop) &&
      categoryButtons.every((button) => button.getBoundingClientRect().right <= shortCategories.getBoundingClientRect().right + 1),
    'Category buttons must wrap into multiple rows without spilling outside the catalog');
    const widthRow = shortProperties.querySelector<HTMLElement>('.style-editor-property-row[data-property-name="width"]');
    const heightRow = shortProperties.querySelector<HTMLElement>('.style-editor-property-row[data-property-name="height"]');
    const shortSize = Array.from(shortProperties.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'))
      .find((button) => button.textContent === 'Size');
    const shortLimits = Array.from(shortProperties.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'))
      .find((button) => button.textContent === 'Size limits');
    check(shortSize?.getClientRects().length && shortSize.getAttribute('aria-expanded') === 'true' &&
      shortLimits?.getClientRects().length && shortLimits.getAttribute('aria-expanded') === 'false',
    'Short-wide must retain the independent Dimension accordion groups');
    const shortName = heightRow?.querySelector<HTMLElement>('.style-editor-property-name');
    check(shortSize.lastChild && shortName, 'Short-wide Dimension heading or property name is missing');
    const shortTitle = document.createRange();
    shortTitle.selectNodeContents(shortSize.lastChild);
    const shortLine = shortName.closest<HTMLElement>('.style-editor-property-line');
    check(shortLine && Math.abs(shortTitle.getBoundingClientRect().left - shortName.getBoundingClientRect().left) < 1 &&
      Math.abs(shortName.getBoundingClientRect().left - shortLine.getBoundingClientRect().left - 8) < 1,
    'Short-wide property names must align with their group heading and retain row padding');
    flushSync(() => shortLimits.click());
    check(shortLimits.getAttribute('aria-expanded') === 'true' && shortSize.getAttribute('aria-expanded') === 'true',
      'Expanding one short-wide group must not change another');
    flushSync(() => shortLimits.click());
    check(widthRow?.getClientRects().length && heightRow?.getClientRects().length &&
      widthRow.querySelector<HTMLElement>('.style-editor-property-title')?.getClientRects().length &&
      shortProperties.scrollHeight > shortProperties.clientHeight,
    'Short-wide must show multiple named property rows in a vertically scrolling catalog');
    const shortValues = Array.from(widthRow.querySelectorAll<HTMLElement>('.style-editor-property-value'))
      .filter((value) => value.getClientRects().length);
    check(shortValues.length === 2 && Math.abs(shortValues[0].getBoundingClientRect().top - shortValues[1].getBoundingClientRect().top) < 1,
      'Fitting comparison values must remain side by side');
    const savedIds = JSON.parse(savedThreeColumns).columns.map((column: { id: string }) => column.id);
    const firstValueColumn = shortValues[0].closest<HTMLElement>('[data-column-id]')?.dataset.columnId;
    const secondValueColumn = shortValues[1].closest<HTMLElement>('[data-column-id]')?.dataset.columnId;
    shortProperties.scrollTop = widthRow.offsetTop;
    flushSync(() => shortValues[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(visiblePreviews()[0]?.getAttribute('aria-label') === `Comparison column ${savedIds.indexOf(firstValueColumn) + 1}`,
      `Hovering a property value must show its comparison preview: ${visiblePreviews()[0]?.getAttribute('aria-label')}, expected ${savedIds.indexOf(firstValueColumn) + 1}, active values ${shortValues.map((value) => value.dataset.active).join(',')}`);
    flushSync(() => shortValues[1].focus());
    check(visiblePreviews()[0]?.getAttribute('aria-label') === `Comparison column ${savedIds.indexOf(secondValueColumn) + 1}`,
      'Focusing a property value must show its comparison preview');
    const backgroundCategory = Array.from(shortCategories.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Background');
    const dimensionsCategory = Array.from(shortCategories.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Dimensions');
    const spacingCategory = Array.from(shortCategories.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Padding and margin');
    check(backgroundCategory && dimensionsCategory && spacingCategory, 'Short-wide categories are missing');
    flushSync(() => backgroundCategory.click());
    check(shortProperties.querySelector<HTMLElement>('[data-property-name="background-color"]')?.getClientRects().length,
      'Selecting a category must show its property rows');
    flushSync(() => spacingCategory.click());
    const shortSpacing = Array.from(shortProperties.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'));
    check(shortSpacing[0]?.getAttribute('aria-expanded') === 'true' && shortSpacing[1]?.getAttribute('aria-expanded') === 'false',
      'Short-wide must retain the independent Padding and Margin groups');
    flushSync(() => shortSpacing[1].click());
    check(shortSpacing[0].getAttribute('aria-expanded') === 'true' && shortSpacing[1].getAttribute('aria-expanded') === 'true',
      'Opening Margin in short-wide must not close Padding');
    flushSync(() => dimensionsCategory.click());
    check(styleWorkbenchHub.current().columns === savedThreeColumns && styleWorkbenchHub.current().drafts === savedThreeDrafts,
      'Changing layout and categories must preserve comparisons and drafts');
    check(edits.length === editsBeforeResize, 'Resizing must not save changes to the Engine');
    await resize(600, 300);
    const limitsAfterShort = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'))
      .find((button) => button.textContent === 'Size limits');
    check(limitsAfterShort?.getAttribute('aria-expanded') === 'false',
      'Leaving the short layout must restore the group expansion state');
    const secondVisibleValue = host.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value[data-comparison-visible="true"]');
    check(secondVisibleValue, 'The first fitting property value is missing');
    flushSync(() => secondVisibleValue.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    check(host.querySelector<HTMLElement>('[aria-label="Comparison column 2"]')?.getClientRects().length &&
      host.querySelector<HTMLElement>('[aria-label="Comparison column 3"]')?.getClientRects().length,
    'Moving between visible columns must not unexpectedly shift the visible group');
    check(!host.querySelector('[aria-label="Visible comparison column"]'),
      'Resizing must not add a selector for hidden comparison columns');
    await resize(560, 300);
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && !host.querySelector('[aria-label="Visible comparison column"]'),
      'Hiding the preview header must not expose a hidden-column selector');
    flushSync(() => toggle.click());
    check(edits.length === editsBeforeResize && styleWorkbenchHub.current().drafts === savedThreeDrafts,
      'Resizing and toggling the header must not save changes or discard drafts');
    await resize(600, 240);
    const secondShortValue = Array.from(host.querySelectorAll<HTMLElement>(
      '.style-editor-property-row[data-property-name="width"] .style-editor-property-value[data-comparison-visible="true"]'))
      .find((value) => value.closest<HTMLElement>('[data-column-id]')?.dataset.columnId === savedIds[1]);
    check(secondShortValue, 'A short-wide comparison value is missing');
    flushSync(() => secondShortValue.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    const rowState = visiblePreviews()[0].querySelector<HTMLButtonElement>('[aria-label="State for column 2"]');
    check(rowState, 'Short-wide state selector is missing');
    selectDropdown(rowState, 'hover');
    acknowledge();
    check(JSON.parse(styleWorkbenchHub.current().columns).columns[1].state === 'hover' &&
      JSON.parse(styleWorkbenchHub.current().columns).columns[0].state === 'default',
    'A short-wide state selector must update only its own comparison');
    selectDropdown(rowState, 'default');
    acknowledge();
    await resize(600, 300);
    check(host.querySelector<HTMLElement>('[aria-label="Comparison column 2"]')?.getClientRects().length &&
      host.querySelector<HTMLElement>('[aria-label="Comparison column 3"]')?.getClientRects().length,
    'The fitting group must survive widening');
    await resize(818, 300);
    check(Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column')).every((element) => element.getClientRects().length) &&
      !host.querySelector('[aria-label="Visible comparison column"]'),
    'Growing to the exact threshold must restore all columns');
    const selectable = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
    flushSync(() => selectable[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => selectable[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    const selectionLine = host.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-line')!;
    check(selectionLine.getAttribute('data-row-selected') === 'false', 'A row with an unselected visible value must remain partially selected');
    await resize(600, 300);
    check(selectionLine.getAttribute('data-row-selected') === 'true',
      'Hiding the unselected column must promote the remaining selected values to a whole row');
    await resize(818, 300);
    check(selectionLine.getAttribute('data-row-selected') === 'false',
      'Showing an unselected column must return the property to individual value selection');
    flushSync(() => selectable[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const removeThird = host.querySelector<HTMLButtonElement>('[aria-label="Remove comparison column 3"]');
    check(removeThird, 'Third column remove control is missing');
    flushSync(() => removeThird.click());
    acknowledge();
    check(host.querySelector('[aria-label="Copy comparison column 1"]') &&
      host.querySelectorAll('.style-editor-comparison-column').length === 2,
      'Removing a column must restore capacity');
    const secondComponent = headers[1].querySelector<HTMLButtonElement>('[aria-label="Component for column 2"]');
    check(secondComponent, 'Second component selector is missing');
    flushSync(() => secondComponent.focus());
    await resize(560, 241);
    check(headers[0].getClientRects().length > 0 && headers[1].getClientRects().length > 0,
      'Narrow and tall must show both comparison headers when they fit');
    const narrowRemove = headers[1].querySelector<HTMLElement>('[aria-label="Remove comparison column 2"]');
    check(!headers[1].querySelector('[aria-label="Copy comparison column 2"]') && narrowRemove?.getClientRects().length,
      'Tall layouts must retain remove controls while hiding unavailable copy controls');
    check(toggle.getClientRects().length > 0 && toggle.getAttribute('aria-expanded') === 'true',
      'Narrow preview toggle is missing');
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && !divider.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false',
      'Hiding the preview must release its header space');
    await resize(700, 300);
    check(!header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false',
      'A header hidden in the narrow layout must remain hidden when widened');
    await resize(560, 241);
    flushSync(() => toggle.click());
    check(header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'true',
      'Hidden preview could not be restored');
    await resize(560, 240);
    const columnPicker = host.querySelector<HTMLButtonElement>('.style-editor-comparison [aria-label="Compact variant"]');
    check(!header.getClientRects().length && !toggle.getClientRects().length && !toggle.disabled &&
      columnPicker?.getClientRects().length,
      'Narrow and short must show a column selector while hiding the preview toggle');
    check(!divider.getClientRects().length, 'The resize divider must be hidden in short layouts');
    const firstColumnId = JSON.parse(styleWorkbenchHub.current().columns).columns[0].id;
    selectDropdown(columnPicker, firstColumnId);
    widths = host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]');
    check(widths[0].getClientRects().length && !widths[1].getClientRects().length,
      'Narrow and short must show only the selected column value');
    await resize(561, 290);
    widths = host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]');
    check(header.getClientRects().length && !toggle.getClientRects().length && !toggle.disabled && !columnPicker.getClientRects().length &&
      widths[0].getClientRects().length && widths[1].getClientRects().length,
    'Wide and short must show comparison values and an active preview without the preview toggle');
    await resize(561, 291);
    widths = host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]');
    check(headers[0].getClientRects().length && headers[1].getClientRects().length &&
      widths[0].value === 'invalid-value' && widths[1].value === 'invalid-value',
    'Wide and tall must restore both columns and their drafts');
    check(!host.querySelector('[aria-label^="Copy comparison column"]'),
      'Copy buttons must remain hidden while another column would not fit');
    await resize(818, 300);
    check(host.querySelectorAll('[aria-label^="Copy comparison column"]').length === 2,
      'Copy buttons must return when another column fits');
    await resize(700, 300);
    editText(widths[1], 'different-invalid');
    acknowledge();
    check(widths[0].value === 'invalid-value' && String(widths[1].value) === 'different-invalid',
      'Copied column drafts are not independent');
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 2"]');
    check(component, 'Second component selector is missing');
    selectDropdown(component, 'text');
    acknowledge();
    const state = host.querySelector<HTMLButtonElement>('[aria-label="State for column 2"]');
    check(state, 'Second state selector is missing');
    selectDropdown(state, 'hover');
    acknowledge();
    check(host.querySelector('[aria-label="Fray Text Default, Hover preview"]'), 'Independent text hover preview is missing');
    selectDropdown(component, 'button');
    acknowledge();
    selectDropdown(state, 'default');
    acknowledge();
    check(host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]')[1]?.value === 'different-invalid',
      'Switching components discarded a column draft');
    const remove = host.querySelector<HTMLButtonElement>('[aria-label="Remove comparison column 2"]');
    check(remove, 'Remove column control is missing');
    flushSync(() => remove.click());
    acknowledge();
    const history = styleWorkbenchHub.historyState();
    flushSync(() => { check(styleWorkbenchHub.restoreHistory(copied, history.epoch, history.version), 'History restore failed'); });
    check(host.querySelectorAll<HTMLInputElement>('.style-editor-comparison input[aria-label="Fray Button Medium width"]')[1]?.value === 'different-invalid',
      'Restoring a removed column discarded its newer draft');
    const redo = styleWorkbenchHub.historyState();
    flushSync(() => { check(styleWorkbenchHub.restoreHistory(beforeCopy, redo.epoch, redo.version), 'History redo failed'); });
    check(host.querySelectorAll('.style-editor-comparison-column').length === 1, 'History did not remove the column again');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'min-width: 41px'));
    const reset = host.querySelector<HTMLButtonElement>('[aria-label="Reset variant for column 1"]');
    check(reset && !reset.disabled, 'Built-in comparison reset is missing');
    flushSync(() => reset.click());
    let dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    check(dialog, 'Comparison reset confirmation is missing');
    const cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Cancel');
    check(cancel, 'Comparison reset cancellation is missing');
    flushSync(() => cancel.click());
    check(styleWorkbenchHub.current().drafts.includes('different-invalid'), 'Cancelled reset discarded drafts');
    flushSync(() => reset.click());
    dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Reset');
    check(confirm, 'Comparison reset confirmation is missing');
    flushSync(() => confirm.click());
    acknowledge();
    check(!styleWorkbenchHub.current().drafts.includes('invalid'), 'Reset did not clear drafts from all comparison columns');
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium'),
      'Reset did not restore the packaged variant');
    check(!host.querySelector('[aria-label="Reset variant for column 1"]'),
      'Reset must disappear after restoring the built-in and clearing drafts');
    const resetStatePicker = host.querySelector<HTMLButtonElement>('[aria-label="State for column 1"]');
    check(resetStatePicker, 'State selector is missing for state-scoped reset');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'hover', 'width: 33px'));
    check(!host.querySelector('[aria-label="Reset variant for column 1"]'),
      'Editing Hover must not show Reset in an unchanged Default state');
    selectDropdown(resetStatePicker, 'hover');
    acknowledge();
    check(host.querySelector('[aria-label="Reset variant for column 1"]'),
      'The edited Hover state must offer Reset');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'min-width: 41px'));
    const stateDocument = styleWorkbenchHub.current();
    const stateDrafts = new Map(parseComparisonDrafts(stateDocument.drafts));
    const defaultDraftKey = JSON.stringify([firstColumnId, 'button', 'fray-button-medium', 'default', 'width']);
    const hoverDraftKey = JSON.stringify([firstColumnId, 'button', 'fray-button-medium', 'hover', 'width']);
    stateDrafts.set(defaultDraftKey, 'invalid-default-width');
    stateDrafts.set(hoverDraftKey, 'invalid-hover-width');
    flushSync(() => styleWorkbenchHub.update(stateDocument.columns, serializeComparisonDrafts(stateDrafts, stateDocument.drafts)));
    acknowledge();
    /** Confirms the first column's state-only reset. @returns No value. */
    function confirmStateReset(): void {
      const control = host.querySelector<HTMLButtonElement>('[aria-label="Reset variant for column 1"]');
      check(control, 'The changed state must offer Reset');
      flushSync(() => control.click());
      const prompt = host.querySelector<HTMLElement>('[role="dialog"]');
      check(prompt && prompt.textContent?.includes("Only this state's edits"), 'Reset confirmation must describe its state-only scope');
      const confirm = Array.from(prompt.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Reset');
      check(confirm, 'State reset confirmation is missing');
      flushSync(() => confirm.click());
      acknowledge();
    }
    confirmStateReset();
    const afterStateReset = buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium');
    const afterStateDrafts = parseComparisonDrafts(styleWorkbenchHub.current().drafts);
    check(afterStateReset?.styles.hover === '' && afterStateReset.styles.default.includes('41px') &&
      !afterStateDrafts.has(hoverDraftKey) && afterStateDrafts.get(defaultDraftKey) === 'invalid-default-width',
    'Resetting Hover must preserve Default edits and unfinished drafts');
    check(!host.querySelector('[aria-label="Reset variant for column 1"]'),
      'A clean Hover state must not show Reset because Default still has changes');
    selectDropdown(resetStatePicker, 'default');
    acknowledge();
    confirmStateReset();
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium') &&
      !parseComparisonDrafts(styleWorkbenchHub.current().drafts).has(defaultDraftKey),
    'Resetting the last edited state must remove its override and matching drafts');
    let custom = '';
    flushSync(() => { custom = buttonVariantHub.copy('fray-button-medium', 'Comparison reset test'); });
    const variant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 1"]');
    check(variant, 'Comparison variant selector is missing');
    selectDropdown(variant, custom);
    acknowledge();
    check(!host.querySelector('[aria-label="Reset variant for column 1"]'),
      'Reset should be hidden for custom variants');
    selectDropdown(variant, 'fray-button-medium');
    acknowledge();
    flushSync(() => buttonVariantHub.remove(custom));
    const first = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 1"]');
    check(first, 'First component selector is missing');
    selectDropdown(first, 'text');
    acknowledge();
    await resize(480, 300);
    check(host.querySelector('[aria-label="Fray Text Default, Default preview"]')?.getClientRects().length,
      'Resizing did not retain the selected component');
    const currentDocument = JSON.parse(styleWorkbenchHub.current().columns);
    currentDocument.columns.push({ ...currentDocument.columns[0], id: 'missing-column', variant: 'missing-variant' });
    const missingHistory = styleWorkbenchHub.historyState();
    flushSync(() => {
      check(styleWorkbenchHub.restoreHistory(JSON.stringify(currentDocument), missingHistory.epoch, missingHistory.version),
        'Could not restore a workbench with a missing variant');
    });
    await resize(480, 240);
    check(!host.querySelector('[aria-label="Comparison column needing attention"]') && !toggle.getClientRects().length &&
      host.querySelector<HTMLElement>('.style-editor-native-properties')?.getClientRects().length,
      'A hidden missing variant must not block editing or require a selector');
    await resize(560, 240);
    check(host.querySelector<HTMLElement>('[aria-label="Variant for column 2"]')?.getClientRects().length,
      'A visible missing variant must remain repairable in a narrow, short panel');
    await resize(700, 240);
    check(!toggle.getClientRects().length && !toggle.disabled && header.getClientRects().length,
      'A visible missing variant must expose recovery controls while the short-layout toggle remains hidden');
    await resize(700, 40);
    check(header.getClientRects().length && host.querySelector<HTMLElement>('[aria-label="Variant for column 2"]')?.getClientRects().length &&
      JSON.parse(styleWorkbenchHub.current().columns).columns.some((column: { id: string }) => column.id === 'missing-column'),
    'Shrinking must retain the missing comparison and its recovery controls');
    await resize(700, 240);
    check(header.getClientRects().length, 'Growing must restore recovery for the missing comparison');
    const missingVariant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 2"]');
    check(missingVariant?.getClientRects().length, 'Missing variant cannot be repaired in a short panel');
    selectDropdown(missingVariant, 'fray-text-default');
    acknowledge();
    check(host.querySelector<HTMLElement>('.style-editor-native-properties')?.getClientRects().length,
      'Repairing the missing variant did not restore the normal layout');
    await resize(700, 300);
    const componentToMeasure = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 2"]');
    check(componentToMeasure, 'Header component selector is missing');
    for (const kind of Object.keys(nativeComponentCatalog)) {
      selectDropdown(componentToMeasure, kind);
      acknowledge();
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const column = host.querySelector<HTMLElement>('[aria-label="Comparison column 2"]')!;
      const topRect = column.querySelector<HTMLElement>('.style-editor-comparison-top')!.getBoundingClientRect();
      const previewRect = column.querySelector<HTMLElement>('.style-editor-comparison-preview')!.getBoundingClientRect();
      const bottomRect = column.querySelector<HTMLElement>('.style-editor-comparison-bottom')!.getBoundingClientRect();
      const sample = column.querySelector<HTMLElement>('.style-editor-native-preview')!;
      check(topRect.bottom <= previewRect.top + 1 && previewRect.bottom <= bottomRect.top + 1 &&
        sample.scrollHeight <= sample.clientHeight + 1 && header.scrollHeight <= header.clientHeight + 1,
      `The smallest header must fit ${kind} controls and preview: ${JSON.stringify({
        header: header.offsetHeight, headerScroll: header.scrollHeight, preview: previewRect.height,
        sample: sample.clientHeight, sampleScroll: sample.scrollHeight,
      })}`);
    }
    window.platform = 'darwin';
    selectDropdown(componentToMeasure, 'window');
    acknowledge();
    flushSync(() => componentToMeasure.focus());
    check(host.querySelector('[aria-label="Window settings"]'), 'Window settings did not open');
    check(!host.querySelector('[aria-label="State for column 2"]'), 'Window must not expose CSS interaction states');
    const resizable = host.querySelector<HTMLInputElement>('[aria-label="Resizable"]');
    check(resizable, 'Window resizability control is missing');
    const previousMain = windowSettingsHub.current().main;
    const previousLoading = windowSettingsHub.current().loading;
    const mainWidth = host.querySelector<HTMLButtonElement>('button[aria-label="Width"]');
    const mainHeight = host.querySelector<HTMLButtonElement>('button[aria-label="Height"]');
    check(mainWidth && mainHeight && mainWidth.textContent === `${previousMain.width ?? 1280}px` &&
      mainHeight.textContent === `${previousMain.height ?? 720}px`, 'Main dimensions must show their saved or packaged size');
    flushSync(() => mainWidth.click());
    const mainWidthInput = host.querySelector<HTMLInputElement>('input[aria-label="Width"]');
    check(mainWidthInput, 'Main width input is missing');
    editText(mainWidthInput, '1040');
    flushSync(() => mainWidthInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(windowSettingsHub.current().main.width === 1040 && windowSettingsHub.current().loading.width === previousLoading.width,
      'Editing Main width must not change Loading width');
    flushSync(() => windowSettingsHub.update('main', { ...windowSettingsHub.current().main, width: 1110, height: 680 }));
    check(host.querySelector<HTMLButtonElement>('button[aria-label="Width"]')?.textContent === '1110px' &&
      host.querySelector<HTMLButtonElement>('button[aria-label="Height"]')?.textContent === '680px',
    'Window dimensions must update when the registry receives a native resize');
    flushSync(() => resizable.click());
    check(windowSettingsHub.current().main.resizable !== previousMain.resizable &&
      windowSettingsHub.current().loading.resizable === previousLoading.resizable, 'Main edit changed the Loading window');
    const mainVibrancy = host.querySelector<HTMLInputElement>('[aria-label="Vibrancy"]');
    check(mainVibrancy, 'Main vibrancy control is missing');
    flushSync(() => mainVibrancy.click());
    check(windowSettingsHub.current().main.vibrancy !== previousMain.vibrancy &&
      windowSettingsHub.current().loading.vibrancy === previousLoading.vibrancy, 'Main vibrancy changed the Loading window');
    const mainOnly = buttonVariantHub.historyState().contents;
    const windowVariant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 2"]');
    check(windowVariant, 'Window variation selector is missing');
    selectDropdown(windowVariant, 'loading');
    acknowledge();
    const loadingResizable = host.querySelector<HTMLInputElement>('[aria-label="Resizable"]');
    check(loadingResizable && loadingResizable.checked === previousLoading.resizable &&
      host.querySelector<HTMLInputElement>('[aria-label="Vibrancy"]')?.checked === previousLoading.vibrancy &&
      host.querySelector('.style-editor-window-preview')?.textContent?.includes('Loading Window'),
    'Loading must show its own saved settings');
    check(host.querySelector<HTMLButtonElement>('button[aria-label="Width"]')?.textContent === `${previousLoading.width ?? 576}px` &&
      host.querySelector<HTMLButtonElement>('button[aria-label="Height"]')?.textContent === `${previousLoading.height ?? 336}px`,
    'Loading must show its own dimensions');
    flushSync(() => loadingResizable.click());
    check(windowSettingsHub.current().loading.resizable !== previousLoading.resizable &&
      windowSettingsHub.current().main.resizable !== previousMain.resizable, 'Loading edit changed the Main window');
    const both = buttonVariantHub.historyState();
    check(JSON.parse(both.contents).window.main.resizable !== previousMain.resizable &&
      JSON.parse(both.contents).window.loading.resizable !== previousLoading.resizable,
    'Registry must preserve both window variations');
    const historicMainOnly = JSON.parse(mainOnly);
    historicMainOnly.window.main.width = 920;
    historicMainOnly.window.main.height = 620;
    flushSync(() => {
      buttonVariantHub.receive({ save: true, edit: both.edit, epoch: both.epoch, contents: both.contents, before: '', error: '' });
      check(buttonVariantHub.restoreHistory(JSON.stringify(historicMainOnly), both.epoch, both.edit), 'Could not undo Loading window edit');
    });
    check(windowSettingsHub.current().main.resizable !== previousMain.resizable &&
      windowSettingsHub.current().loading.resizable === previousLoading.resizable, 'Undo changed the wrong window');
    check(windowSettingsHub.current().main.width === 1110 && windowSettingsHub.current().main.height === 680,
      'Undo must not restore historical window dimensions');
    const undone = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(both.contents, undone.epoch, undone.edit), 'Could not redo Loading window edit'); });
    check(windowSettingsHub.current().loading.resizable !== previousLoading.resizable, 'Redo did not restore Loading settings');
    check(windowSettingsHub.current().main.width === 1110 && windowSettingsHub.current().main.height === 680,
      'Redo must not restore historical window dimensions');
    selectDropdown(windowVariant, 'main');
    acknowledge();
    check(host.querySelector<HTMLInputElement>('[aria-label="Resizable"]')?.checked !== previousMain.resizable,
      'Returning to Main must restore its own setting');
    flushSync(() => {
      windowSettingsHub.update('main', { ...previousMain });
      windowSettingsHub.update('loading', { ...previousLoading });
    });
  } finally {
    nestedResizeObserver?.disconnect();
    window.platform = previousPlatform;
    window.ResizeObserver = NativeResizeObserver;
    window.removeEventListener('error', captureResizeError);
    flushSync(() => root.unmount());
    host.remove();
    headerSlot.remove();
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Verifies panel edge spacing and the Style Editor's unfurling header controls.
 * The icon and content must fit the shared panel frame without changing its layout.
 * This checks real panel frames; see {@link Panel}.
 */
async function testStyleEditorHeaderControl(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'height: 600px; width: 700px;';
  document.body.appendChild(host);
  const root = createRoot(host);
  let minimum: number | null = null;
  try {
    flushSync(() => root.render(<PanelMinimumHeightContext.Provider value={(value) => { minimum = value; }}><PromptProvider>
      <Panel title="Style Editor" showMenu={false} canFlip={false} front={<StyleEditorFront />}
        onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
        onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
    </PromptProvider></PanelMinimumHeightContext.Provider>));
    const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Toggle Style Editor header"]');
    const handle = host.querySelector<HTMLButtonElement>('[aria-label="Drag Style Editor"]');
    const controls = host.querySelector<HTMLElement>('.panel-controls');
    const title = host.querySelector<HTMLElement>('.panel-title');
    check(toggle && handle && controls && title, 'Style Editor panel header controls are missing');
    const titleStyle = getComputedStyle(title);
    check(titleStyle.paddingTop === '16px' && titleStyle.paddingLeft === '16px' &&
      getComputedStyle(host.querySelector<HTMLElement>('.style-editor-comparison-scroll')!).paddingLeft === '16px',
    'The Style Editor title and content must use 16px panel-edge spacing');
    const closed = toggle.getBoundingClientRect();
    const handleBounds = handle.getBoundingClientRect();
    check(closed.width === handleBounds.width && closed.height === handleBounds.height &&
      Math.abs(closed.top - handleBounds.top) < 1 && closed.right < handleBounds.left &&
      getComputedStyle(toggle).visibility === 'visible' && getComputedStyle(title).visibility === 'visible',
    'The standalone header icon must match the panel controls without hiding the title');
    flushSync(() => controls.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    const opened = toggle.getBoundingClientRect();
    const fullscreen = host.querySelector<HTMLButtonElement>('[aria-label="Enter fullscreen"]');
    check(fullscreen && Math.abs(closed.left - opened.left - 28) < 1 &&
      opened.right < fullscreen.getBoundingClientRect().left && getComputedStyle(toggle).visibility === 'visible',
    'Unfurling the menu must push the visible toggle aside without absorbing it');
    const sample = host.querySelector<HTMLElement>('.style-editor-comparison-column[data-active="true"] .fray-native-button-preview');
    check(sample && minimum !== null, 'The panel must report its active preview minimum');
    sample.style.height = '150px';
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    const largeMinimum = minimum;
    sample.style.height = '20px';
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    check(largeMinimum !== null && minimum !== null && largeMinimum >= minimum + 100,
      `The panel minimum must follow the preview height: ${largeMinimum}, ${minimum}`);
    check(minimum !== null, 'The resized preview must retain a minimum');
    host.style.height = `${minimum}px`;
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    const column = host.querySelector<HTMLElement>('.style-editor-comparison-column[data-active="true"]');
    const preview = column?.querySelector<HTMLElement>('.style-editor-native-preview');
    const bottom = column?.querySelector<HTMLElement>('.style-editor-comparison-bottom');
    check(column && preview && bottom && preview.scrollHeight <= preview.clientHeight + 1 &&
      bottom.getBoundingClientRect().bottom <= column.getBoundingClientRect().bottom + 1,
    'The measured minimum must fit the complete preview and its controls');
    const shortWideMinimum = minimum;
    host.style.height = '270px';
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    check(minimum === shortWideMinimum, 'Changing to short-wide must not change the same preview minimum');
    host.style.width = '480px';
    host.style.height = '260px';
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    check(minimum === null, 'The hidden short-narrow preview must release its content minimum');
    flushSync(() => root.render(<NotificationProvider>
      {[applicationPreferencesPanelType, projectPreferencesPanelType].map((type) => {
        const kind = panelKindOf(type);
        return <Panel key={type} title={kind.title(type)} front={kind.front} canFlip={false} showMenu={false}
          onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
          onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />;
      })}
    </NotificationProvider>));
    const preferencePanels = host.querySelectorAll<HTMLElement>('.panel');
    check(preferencePanels.length === 2, 'Both preferences panels must be rendered');
    for (const panel of preferencePanels) {
      const panelTitle = panel.querySelector<HTMLElement>('.panel-title');
      const content = panel.querySelector<HTMLElement>('.preferences-panel');
      check(panelTitle && content && getComputedStyle(panelTitle).paddingTop === '16px' &&
        getComputedStyle(panelTitle).paddingLeft === '16px' &&
        getComputedStyle(content).paddingTop === '16px' && getComputedStyle(content).paddingLeft === '16px' &&
        getComputedStyle(content).paddingRight === '16px' && getComputedStyle(content).paddingBottom === '0px',
      'Preferences titles and content must have 16px edge spacing and no scroll-end padding');
      const lastSection = content.querySelector<HTMLElement>('section:last-child');
      check(!lastSection || getComputedStyle(lastSection).marginBottom === '0px',
        'The last preferences section must not leave a scroll-end gap');
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies workspace geometry follows a changing preview minimum without persisting it.
 * The fixed workspace and canvas both need the same live size; see {@link StyleComparisonWorkbench}.
 */
async function testWorkspacePreviewMinimum(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; width: 700px; height: 600px;';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<NotificationProvider><PromptProvider><Workspace /></PromptProvider></NotificationProvider>));
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    const panel = host.querySelector<HTMLElement>('[data-panel-id="Style Editor"]');
    const sample = panel?.querySelector<HTMLElement>('.style-editor-comparison-column[data-active="true"] .fray-native-button-preview');
    check(panel && sample, 'The workspace preview minimum fixture is missing');
    sample.style.height = '180px';
    await new Promise<void>((resolve) => setTimeout(resolve, 120));
    host.style.height = '120px';
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    const largeHeight = panel.getBoundingClientRect().height;
    const preview = panel.querySelector<HTMLElement>('.style-editor-native-preview');
    check(preview && largeHeight > 240 && preview.scrollHeight <= preview.clientHeight + 1,
      `The fixed workspace must grow to fit a large preview: ${largeHeight}, ${preview?.scrollHeight}/${preview?.clientHeight}`);
    sample.style.height = '20px';
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    const smallHeight = panel.getBoundingClientRect().height;
    check(largeHeight >= smallHeight + 100 && smallHeight >= 120,
      `The workspace minimum must shrink when the preview shrinks: ${largeHeight}, ${smallHeight}`);
    host.style.width = '480px';
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(Math.abs(panel.getBoundingClientRect().height - 120) < 1 &&
      !panel.querySelector<HTMLElement>('.style-editor-native-preview')?.getClientRects().length,
    'Short-narrow workspace geometry must release the preview minimum');
    workspaceHub.requestMode('canvas');
    await new Promise<void>((resolve) => setTimeout(resolve, 3200));
    host.style.width = '700px';
    host.style.height = '600px';
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    const canvasPanel = host.querySelector<HTMLElement>('[data-panel-id="Style Editor"]');
    const canvasSample = canvasPanel?.querySelector<HTMLElement>('.fray-native-button-preview');
    check(canvasPanel && canvasSample && host.querySelector('.workspace-viewport-canvas'),
      'The canvas preview minimum fixture is missing');
    const east = canvasPanel.querySelector<HTMLElement>('[data-resize-handle="e"]');
    check(east, 'The canvas width handle is missing');
    east.setPointerCapture = () => {};
    east.hasPointerCapture = () => false;
    flushSync(() => east.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 81, button: 0 })));
    flushSync(() => east.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 81, buttons: 1, clientX: 400 })));
    flushSync(() => east.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 81, clientX: 400 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(canvasPanel.offsetWidth > 560, 'The canvas preview must be wide enough to show');
    canvasSample.style.height = '180px';
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(canvasPanel.offsetHeight > 240,
      'The canvas panel must grow when its preview requires more height');
    const south = canvasPanel.querySelector<HTMLElement>('[data-resize-handle="s"]');
    check(south, 'The canvas height handle is missing');
    south.setPointerCapture = () => {};
    south.hasPointerCapture = () => false;
    const scale = canvasPanel.getBoundingClientRect().height / canvasPanel.offsetHeight;
    const wideMinimum = canvasPanel.offsetHeight;
    flushSync(() => south.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 82, button: 0 })));
    flushSync(() => south.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 82, buttons: 1, clientY: -400 * scale })));
    flushSync(() => south.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 82 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    check(canvasPanel.offsetHeight >= wideMinimum - 1, 'Canvas resizing must stop at the live preview minimum');
    const widthDelta = (500 - canvasPanel.offsetWidth) * scale;
    flushSync(() => east.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 83, button: 0 })));
    flushSync(() => east.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 83, buttons: 1, clientX: widthDelta })));
    flushSync(() => east.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 83 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(canvasPanel.offsetWidth < 560 && canvasPanel.offsetHeight > 272,
      'The narrow canvas fixture must start above the compact breakpoint');
    const narrowHeight = canvasPanel.offsetHeight;
    flushSync(() => south.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 84, button: 0 })));
    flushSync(() => south.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 84, buttons: 1, clientY: -20 * scale })));
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    check(canvasPanel.offsetHeight < narrowHeight - 10 && canvasPanel.offsetHeight > 272,
      `Narrow resizing must pass below the preview minimum without snapping: ${narrowHeight} -> ${canvasPanel.offsetHeight}`);
    flushSync(() => south.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 84, buttons: 1, clientY: -300 * scale })));
    flushSync(() => south.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 84 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(canvasPanel.offsetHeight <= 272 && !canvasSample.getClientRects().length,
      'The compact layout must remain small after releasing the resize');
    flushSync(() => east.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 85, button: 0 })));
    flushSync(() => east.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 85, buttons: 1, clientX: 200 * scale })));
    flushSync(() => east.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 85 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(canvasPanel.offsetWidth > 560 && canvasPanel.offsetHeight > 272,
      'Widening the compact panel must restore the preview minimum');
    const corner = canvasPanel.querySelector<HTMLElement>('[data-resize-handle="se"]');
    check(corner, 'The canvas corner handle is missing');
    corner.setPointerCapture = () => {};
    corner.hasPointerCapture = () => false;
    const cornerDx = (500 - canvasPanel.offsetWidth) * scale;
    flushSync(() => corner.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 86, button: 0 })));
    flushSync(() => corner.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerId: 86, buttons: 1,
      clientX: cornerDx, clientY: -300 * scale })));
    flushSync(() => corner.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 86 })));
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    check(canvasPanel.offsetWidth < 560 && canvasPanel.offsetHeight <= 272 && !canvasSample.getClientRects().length,
      'A corner resize must cross into the compact layout in one movement');
  } finally {
    workspaceHub.requestMode('fixed');
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies shared property rows edit independent registries and retain separate column drafts.
 * Color gestures also cover unchanged edits, cancellation, and reset.
 * The existing renderer probe supplies a simulated registry transport; see {@link testStyleEditor}.
 * @param operations Captured registry operations.
 * @param baseline Original registry to restore after the probe.
 */
function testComparisonProperties(operations: ComponentVariantOperation[], baseline: string): void {
  const originalListeners = menuListeners.size;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders independent columns. @param props.switched Changes the first variant. @param props.hidden Removes the first column. @param props.locked Disables edits in the first column. @returns Test property grid. */
  function Probe({ switched, hidden = false, locked = false }: { switched: boolean; hidden?: boolean; locked?: boolean }): React.JSX.Element {
    const buttons = React.useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
    const texts = React.useSyncExternalStore(textVariantHub.subscribe, textVariantHub.current);
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const button = buttons.variants.find((variant) => variant.id === 'fray-button-medium');
    const otherButton = buttons.variants.find((variant) => variant.id === 'fray-button-small');
    const text = texts.variants.find((variant) => variant.id === 'fray-text-default');
    check(button && otherButton && text, 'Comparison variants are unavailable');
    const columns: ComponentPropertyColumn[] = [
      ...hidden ? [] : [{ id: 'first', component: 'button' as const, variant: switched ? otherButton : button, hub: buttonVariantHub,
        builtins: builtInButtonVariants, state: 'default' as const, ready: !locked, hasDraft: () => false, active: true, onPreview: () => {} }],
      { id: 'second', component: 'button', variant: button, hub: buttonVariantHub,
        builtins: builtInButtonVariants, state: 'default', ready: true, hasDraft: () => false, active: false, onPreview: () => {} },
      { id: 'text', component: 'text', variant: text, hub: textVariantHub,
        builtins: builtInTextVariants, state: 'hover', ready: true, hasDraft: () => false, active: false, onPreview: () => {} },
    ];
    return <PromptProvider><button type="button" onClick={() =>
      setDrafts((previous) => copyComponentPropertyDrafts(previous, 'first', 'second'))}>Copy drafts</button>
      <NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub} builtins={builtInButtonVariants}
        ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  try {
    flushSync(() => root.render(<Probe switched={false} />));
    check(!host.querySelector('[title]'), 'Style Editor properties must not expose native tooltips');
    const textBefore = textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!;
    const originalDefault = textBefore.styles.default;
    const originalHover = textBefore.styles.hover;
    flushSync(() => {
      textVariantHub.updateBuiltInState('fray-text-default', 'default',
        `${originalDefault}; box-sizing: border-box; width: 35.25px; padding: 12px`);
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', '');
    });
    const unsetWidth = propertyCell(host, 'Fray Text Default width');
    check(unsetWidth.classList.contains('is-inherited') && unsetWidth.querySelector('.fray-scrubbing-value')?.textContent === 'auto',
      'An unset Hover width must show auto, not the Default-state pixel value');
    const hoverWidthField = propertyCssInput(host, 'Fray Text Default width');
    check(hoverWidthField.value === 'auto', 'CSS mode must also show the selected state default');
    editText(hoverWidthField, '48px');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover,
      'width') === '48px', 'An explicit Hover width must be saved in Hover');
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'default',
      `${originalDefault}; box-sizing: border-box; width: 70px; padding: 12px`));
    check(String(hoverWidthField.value) === '48px', 'Default-state edits must not replace an explicit Hover width');
    togglePropertyMode(host, 'Fray Text Default width');
    const paddingCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Padding and margin')!;
    flushSync(() => paddingCategory.click());
    check(propertyCell(host, 'Fray Text Default padding-top').querySelector('.fray-scrubbing-value')?.textContent === '0px',
      'Unset Hover shorthand components must show their CSS defaults instead of Default-state declarations');
    const stateDimensionsCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Dimensions')!;
    flushSync(() => stateDimensionsCategory.click());
    const inheritedBox = propertyCell(host, 'Fray Text Default box-sizing');
    check(inheritedBox.classList.contains('is-inherited'),
      'An undeclared Hover property must retain its dim implicit appearance');
    const inheritedSegment = inheritedBox.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]');
    check(inheritedSegment?.textContent === 'content-box', 'The segmented control must show the CSS default for the selected state');
    flushSync(() => inheritedSegment.click());
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover,
      'box-sizing') === 'content-box', 'Reselecting an implicit value must save it for the current state');
    flushSync(() => {
      textVariantHub.updateBuiltInState('fray-text-default', 'default', originalDefault);
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', originalHover);
    });
    flushSync(() => {
      buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'width: 10px');
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', 'width: 20px');
    });
    const firstWidthCell = host.querySelector<HTMLElement>('[aria-label="Fray Button Medium width property"]');
    check(firstWidthCell, 'Width property cell is missing');
    flushSync(() => firstWidthCell.focus());
    const widthCells = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
    check(widthCells.length === 3 && widthCells.every((cell) => cell.classList.contains('fray-native-container')),
      'Every property value must have a selectable native container');
    host.classList.add('style-editor');
    const graphicalWidth = widthCells[0].getBoundingClientRect().width;
    host.classList.remove('style-editor');
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    check(widthCells[0].dataset.selected === 'true' && widthCells[1].dataset.selected === 'false' &&
      widthCells[2].dataset.selected === 'true', 'Command-click must add an individual property to the selection');
    const menuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    flushSync(() => widthCells[0].dispatchEvent(menuEvent));
    const copyMenu = menuRequests.at(-1);
    check(menuEvent.defaultPrevented && copyMenu?.text === '10px\n20px' && copyMenu.canPaste && copyMenu.editCss &&
      widthCells[2].dataset.selected === 'true', 'Right-click must preserve selected cells and copy their values in display order');
    flushSync(() => { for (const listener of menuListeners) listener(copyMenu.id, 'toggle-css', ''); });
    check(widthCells[0].dataset.propertyMode === 'css' && widthCells[1].dataset.propertyMode === 'graphical' &&
      widthCells[2].dataset.propertyMode === 'css', 'CSS mode must apply only to the selected values');
    host.classList.add('style-editor');
    const cssField = widthCells[0].querySelector<HTMLInputElement>('.style-editor-property-css-input');
    if (cssField) cssField.style.transition = 'none';
    check(cssField?.dataset.frayVariant === 'fray-text-field-css' &&
      getComputedStyle(cssField).paddingLeft === '24px' && getComputedStyle(cssField).borderRadius === '8px' &&
      getComputedStyle(cssField).fontFamily.includes('monospace') &&
      getComputedStyle(cssField).borderTopColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(cssField).textAlign === 'left' &&
      cssField.getBoundingClientRect().width <= widthCells[0].getBoundingClientRect().width &&
      Math.abs(cssField.getBoundingClientRect().left - widthCells[0].getBoundingClientRect().left) <= 2,
    `Selected CSS inputs must use a left-aligned CSS Text Field within a single selectable outline: ${cssField && JSON.stringify({
      variant: cssField.dataset.frayVariant, padding: getComputedStyle(cssField).paddingLeft,
      radius: getComputedStyle(cssField).borderRadius, border: getComputedStyle(cssField).borderTopColor,
      width: cssField.getBoundingClientRect().width, cellWidth: widthCells[0].getBoundingClientRect().width,
    })}`);
    check(Math.abs(widthCells[0].getBoundingClientRect().width - graphicalWidth) < 1,
      `Switching to CSS mode must preserve the property container width: ${graphicalWidth}, ${widthCells[0].getBoundingClientRect().width}`);
    const originalCssValue = cssField.value;
    for (const text of ['x', 'x'.repeat(20), 'x'.repeat(150), 'x']) {
      editText(cssField, text);
      const bounds = cssField.getBoundingClientRect();
      const container = widthCells[0].getBoundingClientRect();
      check(getComputedStyle(cssField).textAlign === 'left' && Math.abs(bounds.left - container.left) <= 2 &&
        Math.abs(bounds.width - widthCells[0].clientWidth) < 1 && Math.abs(container.width - graphicalWidth) < 1,
      'CSS fields must fill their left-aligned value container without resizing it as text changes');
    }
    editText(cssField, originalCssValue);
    const previousCssFieldOverride = textFieldVariantHub.current().builtInOverrides
      .find((item) => item.id === 'fray-text-field-css')?.styles.default ?? '';
    flushSync(() => textFieldVariantHub.updateBuiltInState('fray-text-field-css', 'default', 'background-color: rgb(7, 8, 9)'));
    check(cssField && getComputedStyle(cssField).backgroundColor === 'rgb(7, 8, 9)',
      'Editing the CSS Text Field variation must update property inputs');
    flushSync(() => textFieldVariantHub.updateBuiltInState('fray-text-field-css', 'default', previousCssFieldOverride));
    host.classList.remove('style-editor');
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    host.classList.add('style-editor');
    const unselectedCssField = widthCells[2].querySelector<HTMLInputElement>('.style-editor-property-css-input');
    check(unselectedCssField, 'Unselected CSS field is missing');
    unselectedCssField.style.transition = 'none';
    widthCells[2].style.transition = 'none';
    check(getComputedStyle(widthCells[2]).borderTopColor === getComputedStyle(widthCells[1]).borderTopColor &&
      getComputedStyle(unselectedCssField).borderTopColor === 'rgba(0, 0, 0, 0)',
    'An unselected CSS value must retain its outer container border without an extra text field border');
    flushSync(() => unselectedCssField.focus());
    check(getComputedStyle(widthCells[2]).borderTopColor === 'rgb(255, 255, 255)',
      'Focusing CSS text must highlight the full property container');
    unselectedCssField.blur();
    host.classList.remove('style-editor');
    togglePropertyMode(host, 'Fray Button Medium width');
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    flushSync(() => widthCells[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.editCss === true, 'A mixed selection must offer CSS mode');
    flushSync(() => { for (const listener of menuListeners) listener(menuRequests.at(-1)!.id, 'toggle-css', ''); });
    check(widthCells[0].dataset.propertyMode === 'css' && widthCells[2].dataset.propertyMode === 'css',
      'A mixed selection must switch all selected values to CSS');
    flushSync(() => widthCells[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.editCss === false, 'An all-CSS selection must offer graphical mode');
    flushSync(() => { for (const listener of menuListeners) listener(menuRequests.at(-1)!.id, 'toggle-css', ''); });
    check(widthCells.every((cell) => cell.dataset.propertyMode === 'graphical'),
      'Graphical mode must apply to the selected values');
    flushSync(() => widthCells[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    const pasteMenu = menuRequests.at(-1)!;
    const beforeMenuPaste = operations.length;
    flushSync(() => {
      for (const listener of menuListeners) listener(pasteMenu.id, 'paste', '12px\n24px');
    });
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '12px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '24px' &&
      operations.length === beforeMenuPaste + 1, 'Menu paste must use the shared validated batch edit');
    flushSync(() => widthCells[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    const resetMenu = menuRequests.at(-1)!;
    check(resetMenu.canReset, 'Selected authored values must enable Reset');
    const beforeReset = operations.length;
    flushSync(() => { for (const listener of menuListeners) listener('stale-menu', 'reset', ''); });
    check(operations.length === beforeReset, 'A stale menu must not reset selected values');
    flushSync(() => { for (const listener of menuListeners) listener(resetMenu.id, 'reset', ''); });
    check(!buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('width:') &&
      !textVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-text-default')?.styles.hover.includes('width:') &&
      operations.length === beforeReset + 1, 'Reset must remove selected values across catalogs as one edit');
    flushSync(() => {
      buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'width: 10px');
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', 'width: 20px');
    });
    const firstWidth = propertyCssInput(host, 'Fray Button Medium width', 0);
    const beforeLinkedEdit = operations.length;
    editText(firstWidth, '20px');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '40px' &&
      operations.length === beforeLinkedEdit + 1 && widthCells[0].dataset.selected === 'true' && widthCells[2].dataset.selected === 'true',
    'Editing selected values must preserve proportions, selection, and one shared history operation');
    const copiedValues = new DataTransfer();
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: copiedValues })));
    check(copiedValues.getData('text/plain') === '20px\n40px', 'Selected values must copy in display order');
    const nativeTextCopy = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    flushSync(() => firstWidth.dispatchEvent(nativeTextCopy));
    check(!nativeTextCopy.defaultPrevented, 'Selected cells must not intercept copy from a focused text input');
    firstWidth.focus();
    firstWidth.setSelectionRange(0, 2);
    const nativeTextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    flushSync(() => firstWidth.dispatchEvent(nativeTextMenu));
    check(nativeTextMenu.defaultPrevented && menuRequests.at(-1)?.textEditing && menuRequests.at(-1)?.editCss === false &&
      document.activeElement === firstWidth && firstWidth.selectionStart === 0 && firstWidth.selectionEnd === 2,
    'Text fields must retain focus and selection while offering editing and CSS mode actions');
    const pastedValues = new DataTransfer();
    pastedValues.setData('text/plain', '15px\nnot-a-width');
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: pastedValues })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '15px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '40px',
    'Paste must skip invalid values without changing linked neighbors');
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const groupTitle = widthCells[0].closest('.style-editor-property-row')?.querySelector<HTMLButtonElement>('.style-editor-property-name');
    check(groupTitle, 'Property title selection is missing');
    const linkWidth = widthCells[0].closest('.style-editor-property-row')?.querySelector<HTMLButtonElement>('[aria-label="Link Width values"]');
    check(linkWidth && getComputedStyle(linkWidth).visibility === 'visible', 'The property link must be visible when the row is not selected');
    const linkSpace = linkWidth.getBoundingClientRect().width;
    flushSync(() => groupTitle.click());
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Property title must select the whole row');
    check(getComputedStyle(linkWidth).visibility === 'hidden' && linkWidth.getBoundingClientRect().width === linkSpace,
      'Selecting the whole property must hide the link without shifting the row');
    const rowMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    flushSync(() => groupTitle.dispatchEvent(rowMenu));
    check(rowMenu.defaultPrevented && menuRequests.at(-1)?.text === '15px\n15px\n40px',
      'Right-clicking a selected property name must copy the selected row in display order');
    flushSync(() => groupTitle.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })));
    check(widthCells.every((cell) => cell.dataset.selected === 'false'), 'Control-click must deselect the whole property');
    check(getComputedStyle(linkWidth).visibility === 'visible', 'Deselecting the property must restore the link');
    flushSync(() => groupTitle.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })));
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Control-click must reselect the whole property');
    flushSync(() => groupTitle.click());
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Clicking a selected property title must keep the row selected');
    flushSync(() => groupTitle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    widthCells[1].style.display = 'none';
    flushSync(() => groupTitle.click());
    check(widthCells[0].dataset.selected === 'true' && widthCells[1].dataset.selected === 'false' &&
      widthCells[2].dataset.selected === 'true', `Property title must select only shown values: ${widthCells.map((cell) => cell.dataset.selected).join(', ')}`);
    flushSync(() => groupTitle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    widthCells[1].style.display = '';
    flushSync(() => linkWidth.click());
    check(linkWidth.getAttribute('aria-pressed') === 'true', 'Property link toggle did not turn on');
    flushSync(() => groupTitle.click());
    check(getComputedStyle(linkWidth).visibility === 'hidden' && linkWidth.getAttribute('aria-pressed') === 'true',
      'Selecting a linked property must hide its link without changing the setting');
    flushSync(() => groupTitle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    check(getComputedStyle(linkWidth).visibility === 'visible' && linkWidth.getAttribute('aria-pressed') === 'true',
      'Deselecting a linked property must restore its active link');
    const beforeRowEdit = operations.length;
    editText(firstWidth, '30px');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '80px' &&
      operations.length === beforeRowEdit + 1, 'Linking a row must update even unselected values in one operation');
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    widthCells[2].style.display = 'none';
    editText(firstWidth, '60px');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '80px',
      'A hidden linked and selected column must not change');
    const visibleCopy = new DataTransfer();
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: visibleCopy })));
    check(visibleCopy.getData('text/plain') === '60px', 'Copy must exclude hidden selected values');
    const visiblePaste = new DataTransfer();
    visiblePaste.setData('text/plain', '30px\n70px');
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: visiblePaste })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '80px',
      'Paste must exclude hidden selected values');
    widthCells[2].style.display = '';
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    togglePropertyMode(host, 'Fray Button Medium width');
    const widthScrubber = widthCells[0].querySelector<HTMLButtonElement>('button.fray-scrubbing-value');
    check(widthScrubber, 'Width scrubber is missing');
    widthScrubber.setPointerCapture = () => {};
    const beforeScrub = buttonVariantHub.historyState().contents;
    const beforeScrubOperations = operations.length;
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 91, clientX: 0 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 91, clientX: 3 })));
    check(operations.length === beforeScrubOperations &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '33px',
    'Scrubbing must update the live registry without saving intermediate pointer movements');
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 91, clientX: 4 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91, clientX: 4 })));
    const scrubOperation = operations.at(-1);
    check(operations.length === beforeScrubOperations + 1 && scrubOperation?.before === beforeScrub &&
      scrubOperation.contents === buttonVariantHub.historyState().contents,
    'A complete scrub must save one revision from the original registry to the final value');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '84px',
      'Linked scrubbing must apply the original gesture delta without accumulating it');
    flushSync(() => buttonVariantHub.receive({ ...scrubOperation, error: '' }));
    const scrubHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.before, scrubHistory.epoch, scrubHistory.edit), 'Scrub undo failed'); });
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '30px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '80px',
    'One undo must restore all values from before the scrub');
    const scrubRedo = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.contents, scrubRedo.epoch, scrubRedo.edit), 'Scrub redo failed'); });
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '84px',
      'Redo must restore the final linked scrub values');
    const beforeCancelledScrub = operations.length;
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 92, clientX: 0 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 92, clientX: 3 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 92 })));
    check(operations.length === beforeCancelledScrub + 1,
      'An interrupted scrub must save its last live value as one revision');
    const cancelledScrub = operations.at(-1)!;
    flushSync(() => buttonVariantHub.receive({ ...cancelledScrub, error: '' }));
    const cancelledHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.contents, cancelledHistory.epoch, cancelledHistory.edit), 'Interrupted scrub undo failed'); });
    const beforeInterleaved = operations.length;
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 93, clientX: 0 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 93, clientX: 3 })));
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'hover', 'color: red'));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 93 })));
    check(operations.length === beforeInterleaved + 2 && operations[beforeInterleaved].before === scrubOperation.contents &&
      operations[beforeInterleaved + 1].before === operations[beforeInterleaved].contents,
    'Another registry edit must first save the scrub and retain a separate history revision');
    flushSync(() => buttonVariantHub.receive({ ...operations[beforeInterleaved + 1], error: '' }));
    const interleavedHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.contents, interleavedHistory.epoch, interleavedHistory.edit), 'Interleaved scrub cleanup failed'); });
    const singlePaste = new DataTransfer();
    singlePaste.setData('text/plain', '9px\n12px');
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: singlePaste })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '9px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '84px',
    'Pasting on one value must not propagate through the link');
    flushSync(() => linkWidth.click());
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true })));
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Shift-click must select a range of property cells');
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    widthCells[1].style.display = 'none';
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true })));
    check(widthCells[0].dataset.selected === 'true' && widthCells[1].dataset.selected === 'false' &&
      widthCells[2].dataset.selected === 'true', 'Range selection must skip hidden property cells');
    widthCells[1].style.display = '';
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const boxLink = host.querySelector<HTMLButtonElement>('[aria-label="Link Dimension calculation method values"]');
    check(boxLink, 'Keyword property link toggle is missing');
    flushSync(() => boxLink.click());
    const boxGroup = propertyCell(host, 'Fray Button Medium box-sizing');
    const boxOption = boxGroup.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="false"]');
    check(boxOption, 'Linked box sizing must offer its other segment');
    const boxChoice = boxOption.textContent!;
    const beforeKeywordEdit = operations.length;
    flushSync(() => boxOption.click());
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'box-sizing') === boxChoice &&
      operations.length === beforeKeywordEdit + 1, 'Linked nonnumeric values must match across components in one operation');
    flushSync(() => boxLink.click());
    flushSync(() => {
      buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'padding: 10px');
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', 'padding: 20px');
    });
    const spacingCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Padding and margin');
    check(spacingCategory, 'Padding category is missing from the comparison workbench');
    flushSync(() => spacingCategory.click());
    const spacingGroups = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-group'));
    const suffixes = ['', '-top', '-right', '-bottom', '-left', '-inline', '-inline-start', '-inline-end',
      '-block', '-block-start', '-block-end'];
    check(spacingGroups.length === 2, 'Padding and margin must have two accordion groups');
    for (const [index, base] of ['padding', 'margin'].entries()) {
      const group = spacingGroups[index];
      const heading = group.querySelector<HTMLButtonElement>('.fray-native-accordion-title');
      const rows = Array.from(group.querySelectorAll<HTMLElement>('.style-editor-property-row'), (row) => row.dataset.propertyName);
      check(heading?.textContent === (base === 'padding' ? 'Padding' : 'Margin') &&
        heading.getAttribute('aria-expanded') === String(base === 'padding') &&
        JSON.stringify(rows) === JSON.stringify(suffixes.filter((suffix) =>
          suffix !== '' && suffix !== '-inline' && suffix !== '-block').map((suffix) => `${base}${suffix}`)) &&
        !!group.querySelector('[inert]') === (base === 'margin'),
      `The ${base} group must show individual sides only and retain its initial expansion`);
    }
    const paddingHeading = spacingGroups[0].querySelector<HTMLButtonElement>('.fray-native-accordion-title')!;
    const marginHeading = spacingGroups[1].querySelector<HTMLButtonElement>('.fray-native-accordion-title')!;
    flushSync(() => marginHeading.click());
    check(marginHeading.getAttribute('aria-expanded') === 'true' && paddingHeading.getAttribute('aria-expanded') === 'true',
      'Opening Margin must not close Padding');
    flushSync(() => paddingHeading.click());
    check(paddingHeading.getAttribute('aria-expanded') === 'false' && marginHeading.getAttribute('aria-expanded') === 'true',
      'Closing Padding must not close Margin');
    const dimensionsCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Dimensions');
    check(dimensionsCategory, 'Dimensions category is missing');
    flushSync(() => dimensionsCategory.click());
    flushSync(() => spacingCategory.click());
    const restoredHeadings = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'));
    check(restoredHeadings[0]?.getAttribute('aria-expanded') === 'false' &&
      restoredHeadings[1]?.getAttribute('aria-expanded') === 'true',
    'Spacing groups must retain independent expansion across category changes');
    flushSync(() => restoredHeadings[0].click());
    const paddingLink = host.querySelector<HTMLButtonElement>('[aria-label="Link padding-top values"]');
    const paddingTop = host.querySelector<HTMLButtonElement>('button[aria-label="Fray Button Medium padding-top"]');
    check(paddingLink && paddingTop, 'Linked padding component controls are missing');
    flushSync(() => paddingLink.click());
    paddingTop.setPointerCapture = () => {};
    const beforePaddingScrub = buttonVariantHub.historyState().contents;
    const paddingOperations = operations.length;
    flushSync(() => paddingTop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 94, clientX: 0 })));
    flushSync(() => paddingTop.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 94, clientX: 3 })));
    flushSync(() => paddingTop.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 94, clientX: 4 })));
    flushSync(() => paddingTop.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 94, clientX: 4 })));
    const paddingOperation = operations.at(-1);
    check(operations.length === paddingOperations + 1 && paddingOperation?.before === beforePaddingScrub &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'padding-top') === '14px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'padding-top') === '24px',
    'Linked padding scrubbing must apply the same delta and save one history revision');
    flushSync(() => buttonVariantHub.receive({ ...paddingOperation, error: '' }));
    const paddingHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(paddingOperation.before, paddingHistory.epoch, paddingHistory.edit), 'Padding scrub undo failed'); });
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'padding-top') === '20px',
      'Undo must restore linked shorthand components');
    const paddingRedo = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(paddingOperation.contents, paddingRedo.epoch, paddingRedo.edit), 'Padding scrub redo failed'); });
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'padding-top') === '24px',
      'Redo must restore linked shorthand components');
    const dimensionsButton = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Dimensions');
    check(dimensionsButton, 'Dimensions category is missing');
    flushSync(() => dimensionsButton.click());
    const sizeLimits = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'))
      .find((button) => button.textContent === 'Size limits');
    check(sizeLimits?.getAttribute('aria-expanded') === 'false', 'Size limits should start collapsed');
    flushSync(() => sizeLimits.click());
    check(sizeLimits.getAttribute('aria-expanded') === 'true', 'Size limits must open independently');
    propertyCssInput(host, 'Fray Button Medium max-width', 0);
    propertyCssInput(host, 'Fray Button Medium max-width', 1);
    const buttonInputs = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    const textInput = propertyCssInput(host, 'Fray Text Default max-width');
    check(buttonInputs.length === 2 && textInput, 'Comparison property columns are missing');
    editText(buttonInputs[0], 'invalid-first');
    const copy = host.querySelector<HTMLButtonElement>('button');
    check(copy, 'Copy draft control is missing');
    flushSync(() => copy.click());
    check(String(buttonInputs[1].value) === 'invalid-first', 'Copied column did not receive its property draft');
    editText(buttonInputs[1], 'invalid-second');
    check(buttonInputs[0].value === 'invalid-first' && buttonInputs[1].value === 'invalid-second',
      'Drafts in duplicate variant columns must remain independent');
    editText(textInput, '17px');
    check(textVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-text-default')?.styles.hover.includes('17px'),
      'Text column did not update its own registry and state');
    check(!buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('17px'),
      'Text column changed the button registry');
    flushSync(() => root.render(<Probe switched />));
    flushSync(() => root.render(<Probe switched={false} />));
    const restored = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    check(restored.length === 2 && restored[0].value === 'invalid-first' && restored[1].value === 'invalid-second',
      'Changing a column selection discarded its draft');
    const firstDraftCell = restored[0].closest<HTMLElement>('.style-editor-property-value')!;
    const secondDraftCell = restored[1].closest<HTMLElement>('.style-editor-property-value')!;
    flushSync(() => firstDraftCell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => firstDraftCell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => secondDraftCell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })));
    const beforeDraftRevert = operations.length;
    togglePropertyMode(host, 'Fray Button Medium max-width', 0);
    check(firstDraftCell.dataset.propertyMode === 'graphical' && secondDraftCell.dataset.propertyMode === 'graphical' &&
      operations.length === beforeDraftRevert, 'Switching selected invalid CSS values must revert both without saving');
    togglePropertyMode(host, 'Fray Button Medium max-width', 0);
    const reverted = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    check(reverted.length === 2 && reverted[0].value !== 'invalid-first' && reverted[1].value !== 'invalid-second',
      'Returning selected values to CSS must show their last valid values');
    flushSync(() => firstDraftCell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    editText(reverted[0], 'invalid-first');
    editText(reverted[1], 'invalid-second');
    const staleCell = reverted[0].closest<HTMLElement>('.style-editor-property-value')!;
    flushSync(() => staleCell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => staleCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    const staleReset = menuRequests.at(-1)!;
    check(staleReset.canReset, 'An unfinished property draft must enable Reset');
    flushSync(() => root.render(<Probe switched />));
    const beforeStaleReset = operations.length;
    flushSync(() => { for (const listener of menuListeners) listener(staleReset.id, 'reset', ''); });
    check(operations.length === beforeStaleReset, 'A menu opened for another variant must not reset its replacement');
    flushSync(() => root.render(<Probe switched={false} />));
    flushSync(() => root.render(<Probe switched={false} locked />));
    const lockedInput = host.querySelector<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    check(lockedInput?.disabled, 'Synchronization must disable editing');
    const lockedCell = lockedInput.closest<HTMLElement>('.style-editor-property-value')!;
    flushSync(() => lockedCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.canReset === false, 'Reset must be disabled when a selected column is locked');
    togglePropertyMode(host, 'Fray Button Medium max-width', 0);
    check(propertyCell(host, 'Fray Button Medium max-width', 0).dataset.propertyMode === 'graphical' &&
      host.querySelector<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]')?.value === 'invalid-second',
    'Switching a locked column must discard its invalid draft and leave other columns unchanged');
    togglePropertyMode(host, 'Fray Button Medium max-width', 0);
    check(host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]')[0]?.value !== 'invalid-first',
      'A locked column must restore its last valid value when returning to CSS');
    flushSync(() => root.render(<Probe switched={false} />));
    editText(propertyCssInput(host, 'Fray Button Medium max-width', 0), 'invalid-first');
    flushSync(() => root.render(<Probe switched={false} hidden />));
    flushSync(() => root.render(<Probe switched={false} />));
    const restoredAfterRemoval = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    check(restoredAfterRemoval.length === 2 && restoredAfterRemoval[0].value === 'invalid-first',
      'Removing and restoring a column discarded its draft');
    const draftCell = restoredAfterRemoval[0].closest<HTMLElement>('.style-editor-property-value')!;
    flushSync(() => draftCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.canPaste === false, 'Menu paste must be disabled when it would overwrite an unfinished property draft');
    resetProperty(host, 'Fray Button Medium max-width');
    check(restoredAfterRemoval[0].value !== 'invalid-first' && restoredAfterRemoval[1].value === 'invalid-second',
      'Reset must discard only selected property drafts');
    const allCells = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-value'));
    const hiddenCell = allCells[1];
    hiddenCell.style.display = 'none';
    const targetCell = allCells.findLast((cell) => !cell.closest('[inert]'))!;
    flushSync(() => targetCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(allCells.filter((cell) => cell.dataset.selected === 'true').length === 1 && targetCell.dataset.selected === 'true',
      'Right-click on an unselected cell must select only that cell');
    const selectAllMenu = menuRequests.at(-1)!;
    flushSync(() => {
      for (const listener of menuListeners) listener('another-menu', 'select-all', '');
    });
    check(hiddenCell.dataset.selected === 'false', 'Menu actions for another grid must be ignored');
    flushSync(() => {
      for (const listener of menuListeners) listener(selectAllMenu.id, 'select-all', '');
    });
    check(allCells.every((cell) => cell.dataset.selected === (cell === hiddenCell || cell.closest('[inert]') ? 'false' : 'true')),
      'Menu Select All must include only visible properties in the current category');
    check(Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row')).filter((row) => !row.closest('[inert]')).every((row) =>
      row.querySelector<HTMLElement>('.style-editor-property-line')?.dataset.rowSelected === 'true'),
    'Select All must promote fully selected visible properties to whole-row selection');
    const bordersCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Borders');
    check(bordersCategory, 'Borders category is missing');
    flushSync(() => bordersCategory.click());
    const borderGroups = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-group'));
    /** Lists the editable parts of each side. @param sides CSS side names. @returns Longhand property names. */
    const borderParts = (sides: readonly string[]): string[] =>
      sides.flatMap((side) => ['width', 'style', 'color'].map((part) => `border-${side}-${part}`));
    const expectedBorderGroups: readonly [string, readonly string[], boolean][] = [
      ['Physical borders', borderParts(['top', 'right', 'bottom', 'left']), true],
      ['Logical borders', borderParts(['inline-start', 'inline-end', 'block-start', 'block-end']), false],
      ['Border image', ['border-image-source', 'border-image-slice', 'border-image-width', 'border-image-outset', 'border-image-repeat'], false],
      ['Table borders', ['border-collapse'], false],
    ];
    check(borderGroups.length === expectedBorderGroups.length, 'Borders must have four accordion groups');
    for (const [index, [name, properties, expanded]] of expectedBorderGroups.entries()) {
      const group = borderGroups[index];
      const heading = group.querySelector<HTMLButtonElement>('.fray-native-accordion-title');
      const rows = Array.from(group.querySelectorAll<HTMLElement>('.style-editor-property-row'), (row) => row.dataset.propertyName);
      check(heading?.textContent === name && heading.getAttribute('aria-expanded') === String(expanded) &&
        JSON.stringify(rows) === JSON.stringify(properties) && !!group.querySelector('[inert]') === !expanded,
      `Border group ${name} has incorrect properties or initial expansion: ${JSON.stringify(rows)}`);
    }
    const borderHeadings = borderGroups.map((group) => group.querySelector<HTMLButtonElement>('.fray-native-accordion-title')!);
    const beforeBorderGroups = operations.length;
    flushSync(() => borderHeadings[0].click());
    flushSync(() => borderHeadings[1].click());
    flushSync(() => borderHeadings[2].click());
    check(borderHeadings.map((heading) => heading.getAttribute('aria-expanded')).join(',') === 'false,true,true,false',
      'Border accordion groups must expand independently');
    flushSync(() => dimensionsCategory.click());
    flushSync(() => bordersCategory.click());
    const restoredBorders = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'));
    check(restoredBorders.map((heading) => heading.getAttribute('aria-expanded')).join(',') === 'false,true,true,false' &&
      operations.length === beforeBorderGroups, 'Border expansion must persist across categories without saving CSS');
    const logicalBorder = 'Fray Button Medium border-inline-start-width';
    editText(propertyCssInput(host, logicalBorder), '5px');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
      .styles.default, 'border-inline-start-width') === '5px', 'Logical border properties must remain editable');
    resetProperty(host, logicalBorder);
    flushSync(() => restoredBorders[0].click());
    flushSync(() => restoredBorders[1].click());
    flushSync(() => restoredBorders[2].click());
    const backgroundCategory = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Background');
    check(backgroundCategory, 'Background category is missing');
    flushSync(() => backgroundCategory.click());
    const backgroundRows = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row'));
    check(!host.querySelector('.style-editor-property-group') &&
      JSON.stringify(backgroundRows.map((row) => row.dataset.propertyName)) === JSON.stringify([
        'background-image', 'background-position-x', 'background-position-y', 'background-size',
        'background-repeat', 'background-attachment', 'background-origin', 'background-clip', 'background-blend-mode',
        'background-color',
      ]) && backgroundRows.every((row) => !row.closest('[inert]')),
    'Background properties must remain ungrouped and accessible without showing shorthand rows');
    const attachmentLabel = 'Fray Button Medium background-attachment';
    editText(propertyCssInput(host, attachmentLabel), 'fixed');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
      .styles.default, 'background-attachment') === 'fixed', 'Background properties must remain editable');
    resetProperty(host, attachmentLabel);
    const buttonBackground = 'Fray Button Medium background-color';
    const buttonColorCss = propertyCssInput(host, buttonBackground);
    editText(buttonColorCss, 'rgb(19, 87, 155)');
    togglePropertyMode(host, buttonBackground);
    resetProperty(host, buttonBackground);
    const buttonDefaultBackground = variantDeclarationValue(buttonVariantHub.current().variants
      .find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'background-color');
    check(buttonDefaultBackground === 'rgba(0, 0, 0, 0)' || buttonDefaultBackground === 'transparent',
      `The Button fixture must reset to its transparent packaged background: ${buttonDefaultBackground}`);
    const buttonColor = propertyCell(host, buttonBackground).querySelector<HTMLButtonElement>('.fray-color-picker-trigger');
    check(buttonColor, 'Button background color picker is missing');
    flushSync(() => buttonColor.click());
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
      .styles.default, 'background-color') === buttonDefaultBackground,
    'Opening the reset packaged color must not create an override');
    const buttonHex = document.querySelector<HTMLInputElement>(`[aria-label="${buttonBackground} hex"]`);
    check(buttonHex, 'Button background color HEX input is missing');
    editText(buttonHex, '#2468ac');
    flushSync(() => buttonHex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
      .styles.default, 'background-color') === 'rgb(36, 104, 172)',
    'A transparent packaged background must accept a visible color after reset');
    editText(buttonHex, '#ff0000');
    flushSync(() => buttonHex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    const colorArea = document.querySelector<HTMLElement>(`[aria-label="${buttonBackground} saturation and brightness"]`);
    check(colorArea, 'Button background color plane is missing');
    const bounds = colorArea.getBoundingClientRect();
    check(bounds.width > 0 && bounds.height > 0, 'Button color plane must be visible');
    colorArea.setPointerCapture = () => {};
    colorArea.hasPointerCapture = () => true;
    colorArea.releasePointerCapture = () => {};
    flushSync(() => colorArea.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, pointerId: 94, clientX: bounds.right, clientY: bounds.top,
    })));
    flushSync(() => colorArea.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, pointerId: 94, clientX: bounds.right, clientY: bounds.top,
    })));
    const beforeUnchangedDrag = operations.length;
    flushSync(() => colorArea.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, pointerId: 94, clientX: bounds.left + bounds.width / 2, clientY: bounds.top,
    })));
    flushSync(() => colorArea.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, buttons: 1, pointerId: 94, clientX: bounds.right, clientY: bounds.top,
    })));
    flushSync(() => colorArea.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, pointerId: 94, clientX: bounds.right, clientY: bounds.top,
    })));
    check(operations.length === beforeUnchangedDrag, 'A color gesture returning to its original value must not save again');
    flushSync(() => buttonColor.click());
    resetProperty(host, buttonBackground);
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
      .styles.default, 'background-color') === buttonDefaultBackground,
    'Reset after an unchanged color gesture must restore the packaged value');
    const resetSwatch = propertyCell(host, buttonBackground).querySelector<HTMLElement>('.fray-native-color-field-swatch');
    check(resetSwatch && getComputedStyle(resetSwatch).backgroundColor === 'rgba(0, 0, 0, 0)',
      `The background swatch must reflect reset after an unchanged picker gesture: ${resetSwatch && getComputedStyle(resetSwatch).backgroundColor}`);
    const reopenedColor = propertyCell(host, buttonBackground).querySelector<HTMLButtonElement>('.fray-color-picker-trigger');
    check(reopenedColor, 'Button background picker is missing after the second reset');
    flushSync(() => reopenedColor.click());
    const reopenedHex = document.querySelector<HTMLInputElement>(`[aria-label="${buttonBackground} hex"]`);
    check(reopenedHex, 'Button background HEX input is missing after the second reset');
    editText(reopenedHex, '#ff0000');
    flushSync(() => reopenedHex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
      .styles.default, 'background-color') === 'rgb(255, 0, 0)',
    'Reapplying the same color after reset must update the property');
    for (const ending of ['pointercancel', 'lostpointercapture', 'close'] as const) {
      const activeArea = document.querySelector<HTMLElement>(`[aria-label="${buttonBackground} saturation and brightness"]`);
      check(activeArea, `Button color plane is missing for ${ending}`);
      const activeBounds = activeArea.getBoundingClientRect();
      activeArea.setPointerCapture = () => {};
      activeArea.hasPointerCapture = () => true;
      activeArea.releasePointerCapture = () => {};
      flushSync(() => activeArea.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, button: 0, pointerId: 95, clientX: activeBounds.right, clientY: activeBounds.top,
      })));
      if (ending === 'close') flushSync(() => reopenedColor.click());
      else {
        flushSync(() => activeArea.dispatchEvent(new PointerEvent(ending, { bubbles: true, pointerId: 95 })));
        flushSync(() => reopenedColor.click());
      }
      resetProperty(host, buttonBackground);
      check(getComputedStyle(resetSwatch).backgroundColor === 'rgba(0, 0, 0, 0)',
        `Reset must clear the swatch after ${ending}`);
      flushSync(() => reopenedColor.click());
      const nextHex = document.querySelector<HTMLInputElement>(`[aria-label="${buttonBackground} hex"]`);
      check(nextHex, `Button background HEX input is missing after ${ending}`);
      editText(nextHex, '#ff0000');
      flushSync(() => nextHex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
      check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!
        .styles.default, 'background-color') === 'rgb(255, 0, 0)', `Color must be editable after ${ending} and reset`);
    }
    flushSync(() => reopenedColor.click());
  } finally {
    flushSync(() => root.unmount());
    check(menuListeners.size === originalListeners, 'Property menu subscription must be removed on unmount');
    host.remove();
    const last = operations.at(-1);
    if (last) buttonVariantHub.receive({ ...last, error: '' });
    const captured = buttonVariantHub.historyState();
    check(buttonVariantHub.restoreHistory(baseline, captured.epoch, captured.edit),
      'Could not restore registry after comparison property probe');
    operations.length = 0;
  }
}

/**
 * Checks removal of user values when the property also has packaged defaults.
 * The editor must explain why a built-in row survives while still removing user declarations.
 * This erases the notes without erasing the printed card; see {@link NativeComparisonProperties}.
 * @param operations Captured registry saves.
 */
function testBuiltInCustomPropertyRemoval(operations: ComponentVariantOperation[]): void {
  const baseline = accordionVariantHub.historyState().contents;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders the default Accordion property editor. @returns Isolated property grid. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(accordionVariantHub.subscribe, accordionVariantHub.current);
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = snapshot.variants.find((item) => item.id === 'fray-accordion-default');
    check(variant, 'Default Accordion is unavailable');
    const columns: ComponentPropertyColumn[] = [{
      id: 'accordion', component: 'accordion', variant, hub: accordionVariantHub, builtins: builtInAccordionVariants,
      state: 'default', ready: true, hasDraft: () => false, active: true, onPreview: () => {},
    }];
    return <PromptProvider><NativeComparisonProperties columns={columns} component="accordion" hub={accordionVariantHub} builtins={builtInAccordionVariants}
      ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  try {
    flushSync(() => {
      accordionVariantHub.updateBuiltInState('fray-accordion-default', 'default', '--fray-accordion-title-color: rgb(1, 2, 3)');
      root.render(<Probe />);
    });
    const category = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Custom');
    check(category, 'Custom category is unavailable');
    flushSync(() => category.click());
    for (const property of ['--fray-accordion-title-color', '--fray-accordion-content-padding']) {
      const row = host.querySelector<HTMLElement>(`[data-property-name="${property}"]`);
      check(row?.textContent?.includes('Built-in default (cannot be removed)'),
        `Packaged property ${property} must be identified as non-removable`);
    }
    const remove = host.querySelector<HTMLButtonElement>('[aria-label="Remove user values for --fray-accordion-title-color"]');
    check(remove, 'Built-in property must offer user value removal');
    flushSync(() => remove.click());
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Remove');
    check(dialog?.textContent?.includes('Built-in defaults') && confirm,
      'Removal confirmation must explain that built-in defaults remain');
    flushSync(() => confirm.click());
    check(!accordionVariantHub.current().builtInOverrides.some((item) =>
      item.id === 'fray-accordion-default' && item.styles.default.includes('--fray-accordion-title-color')),
    'Removal must clear the user override');
    const accordion = accordionVariantHub.current().variants.find((item) => item.id === 'fray-accordion-default');
    check(accordion && variantDeclarationValue(accordion.styles.default, '--fray-accordion-title-color') === 'inherit' &&
      host.querySelector('[data-property-name="--fray-accordion-title-color"]'),
    'Removal must retain the packaged default and its property row');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    const last = operations.at(-1);
    if (last) accordionVariantHub.receive({ ...last, error: '' });
    const captured = accordionVariantHub.historyState();
    check(accordionVariantHub.restoreHistory(baseline, captured.epoch, captured.edit),
      'Could not restore registry after built-in property removal probe');
  }
}

/**
 * Exercises the standard severity color controls and their live preview.
 * The icon, flash, and hover border must remain editable without packaged custom properties.
 * This edits the style card like a user; see {@link NativeComparisonProperties}.
 * @param operations Captured registry saves.
 */
function testSeverityVariantProperties(operations: ComponentVariantOperation[]): void {
  const baseline = containerVariantHub.historyState().contents;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders the warning variant and editable states. @returns Isolated severity editor. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
    const [state, setState] = React.useState<'default' | 'hover'>('default');
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = snapshot.variants.find((item) => item.id === 'fray-container-warning');
    check(variant, 'Warning Container is unavailable');
    const columns: ComponentPropertyColumn[] = [{
      id: 'warning', component: 'container', variant, hub: containerVariantHub, builtins: builtInContainerVariants,
      state, ready: true, hasDraft: () => false, active: true, onPreview: () => {},
    }];
    return <PromptProvider><button type="button" onClick={() => setState('hover')}>Hover state</button>
      <NativeComponentPreviews component="container" selected={[variant]} state={state} previewId={variant.id} />
      <NativeComparisonProperties columns={columns} component="container" hub={containerVariantHub} builtins={builtInContainerVariants}
        ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  try {
    for (const variant of builtInContainerVariants.filter((item) =>
      ['fray-container-default', 'fray-container-info', 'fray-container-success', 'fray-container-warning', 'fray-container-error'].includes(item.id))) {
      check(Object.values(variant.styles).every((styles) => !/--fray-container-severity-|--command-(fill|opacity)/.test(styles)),
        `${variant.name} must not use legacy severity or arrival variables`);
    }
    flushSync(() => root.render(<Probe />));
    /** Opens a property category. @param name Category label. */
    const category = (name: string) => {
      const button = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
        .find((item) => item.textContent === name);
      check(button, `Missing ${name} category`);
      flushSync(() => button.click());
    };
    category('Text formatting');
    const colorRow = host.querySelector<HTMLElement>('[data-property-name="color"]');
    check(colorRow?.querySelector('.fray-native-color-field'), 'Severity color must have a graphical color control');
    editText(propertyCssInput(host, 'Fray Container Warning color'), 'unset');
    togglePropertyMode(host, 'Fray Container Warning color');
    check(!host.querySelector('[aria-label="Fray Container Warning color keywords"]') &&
      colorRow?.querySelector('.fray-native-color-field[data-color-keyword]'),
    'A selected color keyword must remain visible without a graphical keyword menu');
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default', 'color: rgb(7, 8, 9)'));
    editText(propertyCssInput(host, 'Fray Container Warning color'), 'rgb(7, 8, 9)');
    const preview = host.querySelector<HTMLElement>('.fray-native-container-preview');
    check(preview && getComputedStyle(preview).color === 'rgb(7, 8, 9)', 'Severity color must update the preview');
    togglePropertyMode(host, 'Fray Container Warning color');
    const colorControl = host.querySelector<HTMLElement>('[data-property-name="color"] .fray-native-color-field');
    check(colorControl, 'Severity color field is missing');
    flushSync(() => colorControl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.colorMenu?.id === colorControl.dataset.colorMenuId &&
      menuRequests.at(-1)?.colorMenu?.format === 'rgb',
    'Color format actions must be added to the existing property context menu');
    selectCssKeyword(host, 'Fray Container Warning color', 'inherit');
    togglePropertyMode(host, 'Fray Container Warning color');
    category('Background');
    category('Text formatting');
    const rememberedField = host.querySelector<HTMLElement>('[data-property-name="color"] .fray-native-color-field[data-color-keyword]');
    const rememberedSwatch = rememberedField?.querySelector<HTMLButtonElement>('button:not(.fray-native-dropdown)');
    check(rememberedSwatch, 'The selected keyword must retain its color across category changes');
    flushSync(() => rememberedSwatch.click());
    check(variantDeclarationValue(containerVariantHub.current().variants.find((item) => item.id === 'fray-container-warning')!.styles.default,
      'color') === 'rgb(7, 8, 9)', 'Clicking a property swatch must restore its remembered custom color');
    flushSync(() => rememberedSwatch.click());
    preview.style.transition = 'none';
    const hover = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent === 'Hover state');
    check(hover, 'Hover state selector is missing');
    flushSync(() => hover.click());
    category('Borders');
    const borderRow = host.querySelector<HTMLElement>('[data-property-name="border-top-color"]');
    check(borderRow?.querySelector('.fray-native-color-field'), 'Hover border must have a graphical color control');
    editText(propertyCssInput(host, 'Fray Container Warning border-top-color'), 'rgb(10, 11, 12)');
    const previewStyle = getComputedStyle(preview);
    check(previewStyle.borderTopColor === 'rgb(10, 11, 12)' && previewStyle.color === 'rgb(7, 8, 9)',
      `Hover border edits must not change the severity color: ${previewStyle.borderTopColor}, ${previewStyle.color}`);
    flushSync(() => containerVariantHub.resetBuiltIn('fray-container-warning'));
    const legacy = '--fray-container-severity-color: rgb(21, 22, 23); --fray-container-severity-border: rgb(24, 25, 26); --command-fill: 100%';
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default', legacy));
    const saved = operations.at(-1);
    check(saved, 'Legacy severity override was not saved');
    flushSync(() => {
      containerVariantHub.receive({ ...saved, error: '' });
      containerVariantHub.receive({ ...saved, save: false, error: '' });
    });
    check(containerVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-container-warning')?.styles.default === legacy &&
      getComputedStyle(preview).color === 'rgb(21, 22, 23)' &&
      getComputedStyle(preview).borderColor === 'rgb(24, 25, 26)' &&
      getComputedStyle(preview).animationName === 'console-command-flash' && !preview.hasAttribute('data-fray-arrival'),
    'Legacy severity and animation overrides must survive reload and retain their appearance');
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'hover', 'border-color: rgb(30, 31, 32)'));
    check(getComputedStyle(preview).borderColor === 'rgb(30, 31, 32)',
      'A new hover border must override the legacy value');
    flushSync(() => containerVariantHub.resetBuiltIn('fray-container-warning'));
    let copyId = '';
    flushSync(() => { copyId = containerVariantHub.copy('fray-container-warning', 'Severity arrival copy'); });
    const copyHost = document.createElement('div');
    document.body.appendChild(copyHost);
    const copyRoot = createRoot(copyHost);
    try {
      flushSync(() => copyRoot.render(<NativeContainer variant={copyId}>Copy</NativeContainer>));
      const copy = copyHost.querySelector<HTMLElement>('.fray-native-container');
      check(copy?.hasAttribute('data-fray-arrival') && getComputedStyle(copy, '::before').animationName === 'fray-container-flash',
        'Copied severity variants must retain the arrival overlay');
    } finally {
      flushSync(() => copyRoot.unmount());
      copyHost.remove();
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    const last = operations.at(-1);
    if (last) containerVariantHub.receive({ ...last, error: '' });
    const captured = containerVariantHub.historyState();
    check(containerVariantHub.restoreHistory(baseline, captured.epoch, captured.edit),
      'Could not restore registry after severity property probe');
  }
}

let propertySelectionProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; restoreBridge: () => void } | undefined;

/**
 * Compares property rows with a real single-line Console log across control types.
 * The reference avoids guessing the rendered height; narrow columns also exercise long labels.
 * This uses the Console as a sizing ruler; see {@link NativeComparisonProperties}.
 * @returns Completion after the isolated layout checks.
 */
async function testPropertyContainerHeights(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;z-index:9999';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders the property grid and a Console sizing reference. @returns Isolated sizing fixture. */
  function Probe(): React.JSX.Element {
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = builtInButtonVariants.find((item) => item.id === 'fray-button-medium');
    check(variant, 'Sizing variant is missing');
    const columns: ComponentPropertyColumn[] = ['first', 'second'].map((id) => ({
      id, component: 'button', variant, hub: buttonVariantHub, builtins: builtInButtonVariants,
      state: 'default', ready: true, hasDraft: () => false, active: id === 'first', onPreview: () => {},
    }));
    return <PromptProvider>
      <div className="console-terminal"><ConsoleCommandEntry uid="property-height-reference" name="Log entry"
        description="" time="12:00:00" sender={1} status="complete" notification="info"
        columnMode="both" metadataWidth={100} sourceWidth={20} timeWidth={60} /></div>
      <div className="console-terminal" style={{ position: 'absolute', left: '-10000px', width: '500px' }}>
        {(['info', 'success', 'warning', 'error'] as const).map((severity) =>
          <ConsoleCommandEntry key={severity} uid={`severity-${severity}`} name={severity}
            description="" time="12:00:00" sender={1} status="complete" notification={severity}
            columnMode="both" metadataWidth={100} sourceWidth={20} timeWidth={60} />)}
        <ConsoleCommandEntry uid="severity-command" name="command" description="" time="12:00:00" sender={1}
          status="complete" columnMode="both" metadataWidth={100} sourceWidth={20} timeWidth={60} />
      </div>
      <div className="style-editor style-editor-native" style={{ height: '500px' }}>
        <NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub} builtins={builtInButtonVariants}
          ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} />
      </div>
    </PromptProvider>;
  }
  /** Checks uniform rows without clipping their visible input controls. @param context Current category and mode. */
  function checkRows(context: string): void {
    const height = host.querySelector<HTMLElement>('.console-command')!.getBoundingClientRect().height;
    for (const cell of host.querySelectorAll<HTMLElement>('.style-editor-property-value')) {
      if (!cell.getClientRects().length) continue;
      const bounds = cell.getBoundingClientRect();
      check(cell.hasAttribute('data-shorthand-part-named') ? bounds.height >= height - .1 : Math.abs(bounds.height - height) < .1,
        `${context}: ${cell.getAttribute('aria-label')} height ${bounds.height} must accommodate its controls and match Console ${height} for ordinary rows`);
      const input = cell.querySelector<HTMLElement>('.style-editor-property-input')!.getBoundingClientRect();
      check(input.top >= bounds.top && input.bottom <= bounds.bottom,
        `${context}: property controls must fit inside the normalized row`);
    }
  }
  try {
    flushSync(() => root.render(<Probe />));
    for (const severity of ['info', 'success', 'warning', 'error'] as const) {
      const entry = host.querySelector<HTMLElement>(`[data-entry-uid="severity-${severity}"]`);
      check(entry?.dataset.frayVariant === `fray-container-${severity}` &&
        containerVariantHub.current().variants.some((variant) => variant.id === `fray-container-${severity}`),
      `The ${severity} Console entry must use its registered Container variant`);
    }
    check(host.querySelector<HTMLElement>('[data-entry-uid="severity-command"]')?.dataset.frayVariant === 'fray-container-default',
      'Console commands must keep the monochrome default Container');
    const warning = host.querySelector<HTMLElement>('[data-entry-uid="severity-warning"]')!;
    const success = host.querySelector<HTMLElement>('[data-entry-uid="severity-success"]')!;
    const titleColor = getComputedStyle(warning.querySelector<HTMLElement>('.console-command-title')!).color;
    const processColor = getComputedStyle(warning.querySelector<HTMLElement>('.console-command-source')!).color;
    const previousWarning = containerVariantHub.current().builtInOverrides
      .find((variant) => variant.id === 'fray-container-warning')?.styles.default ?? '';
    const successColor = getComputedStyle(success).color;
    try {
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default',
        '--fray-container-severity-color: rgb(1, 2, 3); background: rgb(4, 5, 6); border-radius: 17px'));
      check(getComputedStyle(warning).color === 'rgb(1, 2, 3)' &&
        getComputedStyle(warning).backgroundColor === 'rgb(4, 5, 6)' && getComputedStyle(warning).borderRadius === '17px' &&
        getComputedStyle(success).borderRadius === '8px' &&
        getComputedStyle(success).color === successColor &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-type')!).color === 'rgb(1, 2, 3)',
      'Saved legacy severity colors must still update only matching Console entries');
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default',
        '--fray-container-severity-color: rgb(1, 2, 3); color: rgb(7, 8, 9); background: rgb(4, 5, 6)'));
      check(getComputedStyle(warning).color === 'rgb(7, 8, 9)' &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-type')!).color === 'rgb(7, 8, 9)' &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-title')!).color === titleColor &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-source')!).color === processColor,
      'An explicit color must override a legacy severity color without recoloring Console text or process indicators');
      const sample = document.createElement('span');
      sample.style.background = 'color-mix(in srgb, rgb(7, 8, 9) 55%, #111)';
      document.body.appendChild(sample);
      check(getComputedStyle(warning, '::before').backgroundColor === getComputedStyle(sample).backgroundColor,
        'The arrival flash must use the editable severity color');
      sample.remove();
    } finally {
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default', previousWarning));
    }
    const multiValueProperties = new Set(['background-repeat', 'mask-position']);
    for (const width of [800, 480]) {
      host.style.width = `${width}px`;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const categories = host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button');
      for (const category of categories) {
        flushSync(() => category.click());
        checkRows(`${width}px ${category.textContent} graphical`);
        if (width === 800) {
          for (const row of host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-property-name]')) {
            const name = row.dataset.propertyName!;
            const style = document.createElement('span').style;
            style.setProperty(name, 'initial');
            check(style.length <= 1 || multiValueProperties.has(name),
              `Shorthand ${name} must not appear as a Style Editor row`);
          }
        }
        const cells = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-value'))
          .filter((cell) => !cell.closest('[inert]') && cell.getClientRects().length &&
            (!cell.classList.contains('style-editor-shorthand-component') ||
              cell === cell.parentElement?.querySelector('.style-editor-shorthand-component')));
        for (const cell of cells) {
          const label = cell.getAttribute('aria-label')?.replace(/ property(?:, selected)?$/, '');
          check(label, 'Property label is missing');
          const index = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-value'))
            .filter((item) => item.getAttribute('aria-label')?.replace(/, selected$/, '') === `${label} property`).indexOf(cell);
          propertyCssInput(host, label, index);
        }
        checkRows(`${width}px ${category.textContent} CSS`);
        for (const cell of cells) {
          const label = cell.getAttribute('aria-label')?.replace(/ property(?:, selected)?$/, '');
          check(label, 'Property label is missing');
          const index = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-value'))
            .filter((item) => item.getAttribute('aria-label')?.replace(/, selected$/, '') === `${label} property`).indexOf(cell);
          if (cell.dataset.propertyMode === 'css') togglePropertyMode(host, label, index);
        }
      }
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts property cells for real pointer and hover selection checks.
 * The isolated editor tests hit areas and styling without saving registry changes.
 * It provides a small workbench; see {@link NativeComparisonProperties}.
 */
export function mountPropertySelectionProbe(): void {
  const restoreBridge = installPropertyMenuProbe();
  const host = document.createElement('div');
  host.id = 'property-selection-probe';
  host.className = 'style-editor';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px;overflow:auto';
  document.body.appendChild(host);
  const root = createRoot(host);
  propertySelectionProbe = { host, root, restoreBridge };
  /** Renders two independently selectable columns. @returns Test property grid. */
  function Probe(): React.JSX.Element {
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = builtInButtonVariants.find((item) => item.id === 'fray-button-medium');
    check(variant, 'Button variant is unavailable');
    const columns: ComponentPropertyColumn[] = ['first', 'second'].map((id) => ({
      id, component: 'button', variant, hub: buttonVariantHub, builtins: builtInButtonVariants,
      state: 'default', ready: true, hasDraft: () => false, active: id === 'first', onPreview: () => {},
    }));
    return <PromptProvider><NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub} builtins={builtInButtonVariants}
      ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  flushSync(() => root.render(<Probe />));
}

/**
 * Switches a selection probe property between CSS and graphical modes.
 * The simulated native menu preserves the actual selection; see {@link togglePropertyMode}.
 * @param label Property label.
 * @param index Matching column index.
 */
export function togglePropertySelectionProbeMode(label: string, index = 0): void {
  if (!propertySelectionProbe) throw new Error('Property selection probe is not mounted.');
  togglePropertyMode(propertySelectionProbe.host, label, index);
}

/**
 * Removes the isolated property selection workbench.
 * No fixture or focus should leak into subsequent interaction tests.
 * This clears the test desk; see {@link mountPropertySelectionProbe}.
 */
export function unmountPropertySelectionProbe(): void {
  if (!propertySelectionProbe) throw new Error('Property selection probe is not mounted.');
  flushSync(() => propertySelectionProbe!.root.unmount());
  propertySelectionProbe.host.remove();
  propertySelectionProbe.restoreBridge();
  propertySelectionProbe = undefined;
}

/**
 * Checks selected numeric scrubs across independent states without changing selected colors.
 * Deltas preserve units and zero-valued peers, like moving several independent dials together.
 * See {@link NativeComparisonProperties} for selection and gesture batching.
 * @param operations Captured registry operations used to check one save per drag.
 */
function testSelectedPropertyScrubbing(operations: ComponentVariantOperation[]): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const states = ['default', 'hover', 'pressed'] as const;
  const original = buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium');
  /** Renders independent states of one variant. @returns The selected-property test grid. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
    const variant = snapshot.variants.find((item) => item.id === 'fray-button-medium');
    check(variant, 'Selected scrub variant is unavailable');
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const columns: ComponentPropertyColumn[] = states.map((state) => ({
      id: state, component: 'button', variant, hub: buttonVariantHub, builtins: builtInButtonVariants,
      state, ready: true, hasDraft: () => false, active: state === 'default', onPreview: () => {},
    }));
    return <PromptProvider><NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub}
      builtins={builtInButtonVariants} ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts}
      resetSignal={null} /></PromptProvider>;
  }
  /** Reads the current authored state value. @param state State to read. @param property Property to read. @returns Its CSS value. */
  function value(state: (typeof states)[number], property: string): string {
    const variant = buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium');
    check(variant, 'Selected scrub variant disappeared');
    return variantDeclarationValue(variant.styles[state], property);
  }
  /** Drags the selected width in one state. @param index Column position. @param pointerId Gesture identity. */
  function scrub(index: number, pointerId: number): void {
    const control = host.querySelectorAll<HTMLButtonElement>('[data-property-name="border-top-width"] button.fray-scrubbing-value')[index];
    check(control, 'Selected width scrubber is missing');
    control.setPointerCapture = () => {};
    const count = operations.length;
    flushSync(() => control.dispatchEvent(new PointerEvent('pointerdown',
      { bubbles: true, button: 0, buttons: 1, pointerId, clientX: 0 })));
    for (const clientX of [3, 4]) {
      flushSync(() => control.dispatchEvent(new PointerEvent('pointermove',
        { bubbles: true, buttons: 1, pointerId, clientX })));
      check(operations.length === count, 'Selected scrubbing must not save intermediate movements');
    }
    flushSync(() => control.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId })));
    check(operations.length === count + 1, 'Selected scrubbing must save all numeric peers in one revision');
  }
  try {
    flushSync(() => {
      for (const state of states) buttonVariantHub.updateBuiltInState('fray-button-medium', state,
        `border-top-width:${state === 'default' ? '5px' : '0px'};` +
        `border-right-width:${state === 'default' ? '12em' : '0px'};border-top-color:red`);
    });
    flushSync(() => root.render(<Probe />));
    const borders = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Borders');
    check(borders, 'Borders category is missing');
    flushSync(() => borders.click());
    togglePropertyMode(host, 'Fray Button Medium border-top-color');
    for (const [index, property] of ['border-top-width', 'border-right-width', 'border-top-color'].entries()) {
      const name = host.querySelector<HTMLButtonElement>(`[data-property-name="${property}"] .style-editor-property-name`);
      check(name, 'Selected border property is missing');
      flushSync(() => name.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: index > 0 })));
    }
    scrub(0, 191);
    check(value('default', 'border-top-width') === '9px' && value('hover', 'border-top-width') === '4px' &&
      value('pressed', 'border-top-width') === '4px' && value('default', 'border-right-width') === '16em' &&
      value('hover', 'border-right-width') === '4px' && states.every((state) => value(state, 'border-top-color') === 'red'),
    'Dragging the first column must change all selected numbers, preserving units and colors');
    scrub(1, 192);
    check(value('default', 'border-top-width') === '13px' && value('hover', 'border-top-width') === '8px' &&
      value('pressed', 'border-top-width') === '8px' && value('default', 'border-right-width') === '20em' &&
      value('hover', 'border-right-width') === '8px',
    'Dragging another column must apply the same delta to the full numeric selection');
    const color = host.querySelector<HTMLInputElement>('input[aria-label="Fray Button Medium border-top-color"]');
    check(color, 'Selected CSS color input is missing');
    editText(color, 'inherit');
    check(states.every((state) => value(state, 'border-top-color') === 'inherit') &&
      value('default', 'border-top-width') === '13px' && value('hover', 'border-top-width') === '8px',
    'Editing selected colors must not overwrite selected numeric values, even with a CSS-wide keyword');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    flushSync(() => {
      for (const state of states)
        buttonVariantHub.updateBuiltInState('fray-button-medium', state, original?.styles[state] ?? '');
    });
  }
}

/**
 * Verifies that duplicate comparison previews maintain independent interactive sample values.
 * Matching variants in different columns must not share temporary preview input.
 * Each preview is a separate sample card; see {@link NativeComponentPreviews}.
 */
function testComparisonPreviews(): void {
  const variant = textFieldVariantHub.current().variants.find((item) => item.id === 'fray-text-field-default');
  check(variant, 'Text field preview variant is unavailable');
  const selectedVariant = variant;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders two independent copies with a selectable first interaction state. @param props.hover Whether the first preview simulates hover. @returns Preview pair. */
  function Pair({ hover }: { hover: boolean }): React.JSX.Element {
    return <>
      <NativeComponentPreviews component="text-field" selected={[selectedVariant]} state={hover ? 'hover' : 'focused'} previewId={selectedVariant.id} />
      <NativeComponentPreviews component="text-field" selected={[selectedVariant]} state="default" previewId={selectedVariant.id} />
    </>;
  }
  try {
    flushSync(() => root.render(<Pair hover />));
    const first = host.querySelector<HTMLInputElement>('input[aria-label="Fray Text Field Default, Hover preview"]');
    const second = host.querySelector<HTMLInputElement>('input[aria-label="Fray Text Field Default, Default preview"]');
    check(first && second, 'Independent text field previews are missing');
    check(first.hasAttribute('data-preview-hover') && !second.hasAttribute('data-preview-hover'),
      'Preview interaction states are not independent');
    editText(first, 'First column');
    check(first.value === 'First column' && second.value === 'Text',
      'Editing a preview changed another column');
    flushSync(() => root.render(<Pair hover={false} />));
    const focused = host.querySelector<HTMLInputElement>('input[aria-label="Fray Text Field Default, Focused preview"]');
    check(focused?.value === 'First column', 'Changing preview state discarded its sample value');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies panel content receives its own fullscreen state without being remounted.
 * The comparison workbench must switch surfaces without losing mounted drafts; see {@link PanelHeaderContext}.
 */
function testPanelFullscreenContext(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const missingTargets: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    if (args.some((arg) => String(arg).includes('GSAP target'))) missingTargets.push(args.map(String).join(' '));
    else originalWarn(...args);
  };
  /** Exposes the current context and preserves a local edit across fullscreen transitions. @returns Test panel content. */
  function Probe(): React.JSX.Element {
    const panel = React.useContext(PanelHeaderContext);
    const [value, setValue] = React.useState('');
    return <><output data-fullscreen={panel?.fullscreen} /><input aria-label="Fullscreen draft"
      value={value} onChange={(event) => setValue(event.target.value)} /></>;
  }
  /** Renders the same panel in the requested mode. @param fullscreen Whether the panel is fullscreen. */
  function render(fullscreen: boolean): void {
    flushSync(() => root.render(<Panel title="Fullscreen context probe" fullscreen={fullscreen} front={<Probe />}
      onHandlePointerDown={() => {}} onHandlePointerMove={() => {}} onHandlePointerUp={() => {}}
      onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />));
  }
  try {
    render(false);
    const input = host.querySelector<HTMLInputElement>('[aria-label="Fullscreen draft"]');
    check(input && host.querySelector('output')?.dataset.fullscreen === 'false', 'Panel did not report normal mode');
    editText(input, 'draft');
    render(true);
    check(host.querySelector('output')?.dataset.fullscreen === 'true' && input.value === 'draft',
      'Fullscreen transition lost the mounted panel state');
    render(false);
    check(host.querySelector('output')?.dataset.fullscreen === 'false' && input.value === 'draft',
      'Leaving fullscreen lost the mounted panel state');
    flushSync(() => root.render(<Panel title="Single panel" showMenu={false} canFlip={false} canFullscreen={false}
      onHandlePointerDown={() => {}} onHandlePointerMove={() => {}} onHandlePointerUp={() => {}}
      onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />));
    check(!missingTargets.length, `A panel without extra controls must not animate missing targets: ${missingTargets.join(', ')}`);
  } finally {
    flushSync(() => root.unmount());
    console.warn = originalWarn;
    host.remove();
  }
}

let interactivePreviewProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; id: string } | undefined;

let scrollableProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let sliderProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let colorFieldProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let dropdownProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let autocompleteProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let menuScrollProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let accordionProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; closeFirst: () => void } | undefined;

/**
 * Mounts independent groups for real pointer and keyboard interaction.
 * The native headings and animated panels must remain usable together.
 * This places three drawers on a test rack; see {@link NativeAccordion}.
 */
export function mountAccordionProbe(): void {
  const host = document.createElement('div');
  host.id = 'accordion-probe';
  host.style.cssText = 'position:fixed;inset:30px auto auto 30px;width:300px;z-index:999;background:#222;color:white';
  document.body.appendChild(host);
  const root = createRoot(host);
  let setFirst: React.Dispatch<React.SetStateAction<boolean>> | undefined;
  /** Owns the first group's expansion while leaving the second independent. @returns Test groups. */
  function Probe(): React.JSX.Element {
    const [expanded, setExpanded] = React.useState(false);
    setFirst = setExpanded;
    return <>
      <NativeAccordion title="First group" expanded={expanded} onExpandedChange={setExpanded}><button type="button">First content</button></NativeAccordion>
      <NativeAccordion title="Second group"><span>Second content</span></NativeAccordion>
      <NativeAccordion title="Disabled group" disabled><span>Disabled content</span></NativeAccordion>
    </>;
  }
  accordionProbe = { host, root, closeFirst: () => {
    if (!setFirst) throw new Error('Accordion probe state is unavailable.');
    flushSync(() => setFirst!(false));
  } };
  flushSync(() => root.render(<Probe />));
}

/**
 * Closes the controlled group while its content may own focus.
 * The group must return focus before hiding its content; see {@link NativeAccordion}.
 */
export function closeAccordionProbe(): void {
  if (!accordionProbe) throw new Error('Accordion probe is not mounted.');
  accordionProbe.closeFirst();
}

/**
 * Removes the isolated accordion rack and its animations.
 * Later probes require an unobstructed page; see {@link mountAccordionProbe}.
 */
export function unmountAccordionProbe(): void {
  if (!accordionProbe) throw new Error('Accordion probe is not mounted.');
  flushSync(() => accordionProbe!.root.unmount());
  accordionProbe.host.remove();
  accordionProbe = undefined;
}

/**
 * Exercises independent expansion and editable Accordion Group variants.
 * Controlled callers, preview states, and persisted copies must stay independent.
 * This tests both drawers and their style cards; see {@link NativeAccordion}.
 */
export function testAccordionVariants(): void {
  const operations: ComponentVariantOperation[] = [];
  accordionVariantHub.setSender((operation) => operations.push(operation));
  accordionVariantHub.receive({ ...accordionVariantHub.loadOperation(), epoch: 1, error: '' });
  check(accordionVariantHub.current().ready, 'Older registry did not load Accordion Group defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let requested: boolean | undefined;
  let copy = '';
  /** Renders controlled and uncontrolled groups alongside the editor. @returns Test rack. */
  function Probe(): React.JSX.Element {
    const [controlled, setControlled] = React.useState(false);
    return <PromptProvider>
      <NativeAccordion title={<span>Uncontrolled</span>}><span>First body</span></NativeAccordion>
      <NativeAccordion title="Controlled" expanded={controlled} onExpandedChange={(value) => { requested = value; }}>
        <span>Second body</span>
      </NativeAccordion>
      <button type="button" onClick={() => setControlled(true)}>Open controlled</button>
      <CompactEditorProbe />
    </PromptProvider>;
  }
  try {
    flushSync(() => root.render(<Probe />));
    const titles = host.querySelectorAll<HTMLButtonElement>('.fray-native-accordion-title');
    const [uncontrolled, controlled, opener] = [titles[0], titles[1],
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Open controlled')];
    check(uncontrolled && controlled && opener, 'Accordion probe headings are missing');
    const panel = document.getElementById(uncontrolled.getAttribute('aria-controls') ?? '');
    check(panel?.inert && panel.getAttribute('aria-hidden') === 'true', 'Collapsed content must be inert and hidden');
    flushSync(() => uncontrolled.click());
    check(uncontrolled.getAttribute('aria-expanded') === 'true' && !panel.inert &&
      controlled.getAttribute('aria-expanded') === 'false', 'Groups must expand independently');
    const headingText = uncontrolled.querySelector<HTMLElement>('span');
    const contentText = panel.querySelector<HTMLElement>('.fray-native-accordion-content > span');
    const group = uncontrolled.closest<HTMLElement>('.fray-native-accordion');
    const headingIcon = uncontrolled.querySelector<SVGSVGElement>('.fray-native-accordion-icon');
    check(headingText && contentText && group &&
      Math.abs(headingText.getBoundingClientRect().left - contentText.getBoundingClientRect().left) < 1,
    'Default accordion content must align with its title text');
    const iconBounds = headingIcon?.getBoundingClientRect();
    check(iconBounds && Math.abs((iconBounds.left + iconBounds.right) / 2 - group.getBoundingClientRect().left - 16) < .1,
      'Accordion chevrons must use the same 8px inset as property row text');
    group.style.setProperty('--fray-accordion-icon-size', '24px');
    check(Math.abs(headingText.getBoundingClientRect().left - contentText.getBoundingClientRect().left) < 1,
      'The default content inset must follow the icon size');
    group.style.removeProperty('--fray-accordion-icon-size');
    flushSync(() => controlled.click());
    check(requested === true && controlled.getAttribute('aria-expanded') === 'false', 'Controlled groups must wait for their owner');
    flushSync(() => opener.click());
    check(controlled.getAttribute('aria-expanded') === 'true', 'Controlled expansion did not update');
    flushSync(() => accordionVariantHub.updateBuiltInState('fray-accordion-default', 'default',
      '--fray-accordion-title-color: rgb(7, 8, 9); --fray-accordion-content-padding: 7px'));
    check(getComputedStyle(uncontrolled).color === 'rgb(7, 8, 9)' &&
      getComputedStyle(panel.firstElementChild!).paddingTop === '7px', 'Accordion styles did not reach the live group');
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'accordion');
    const workbench = host.querySelector<HTMLElement>('[data-component-editor="accordion"] .style-editor-native');
    check(workbench, 'Accordion workbench is missing');
    workbench.style.cssText = 'width: 900px; height: 600px';
    const preview = host.querySelector<HTMLButtonElement>('[aria-label="Fray Accordion Group Default, Default preview"]');
    check(preview && getComputedStyle(preview).color === 'rgb(7, 8, 9)', 'Accordion preview did not use the edited appearance');
    flushSync(() => accordionVariantHub.updateBuiltInState('fray-accordion-default', 'hover',
      '--fray-accordion-title-color: rgb(10, 11, 12); --fray-accordion-title-background: rgb(30, 40, 50)'));
    const state = host.querySelector<HTMLButtonElement>('[aria-label="Accordion Group variant state"]');
    check(state, 'Accordion state selector is missing');
    selectDropdown(state, 'hover');
    check(getComputedStyle(preview).color === 'rgb(10, 11, 12)' &&
      getComputedStyle(preview).backgroundColor === 'rgb(30, 40, 50)',
    'Accordion preview must simulate its customized hover appearance');
    selectDropdown(state, 'disabled');
    check(preview.disabled, 'Disabled accordion preview must not activate');
    flushSync(() => { copy = accordionVariantHub.copy('fray-accordion-default', 'Copied accordion'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).accordion.variants.some((item: { id: string }) => item.id === copy),
      'Accordion copy was not saved');
    accordionVariantHub.receive({ ...saved, error: '' });
    accordionVariantHub.receive({ ...saved, save: false, error: '' });
    check(accordionVariantHub.current().variants.some((item) => item.id === copy), 'Accordion copy did not reload');
    const invalid = JSON.parse(saved.contents);
    invalid.accordion.variants = [{}];
    accordionVariantHub.receive({ ...saved, save: false, contents: JSON.stringify(invalid), error: '' });
    check(!accordionVariantHub.current().ready && accordionVariantHub.current().error.includes('Invalid'),
      'Malformed Accordion Group catalog was not reported');
    accordionVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => accordionVariantHub.resetBuiltIn('fray-accordion-default'));
    check(accordionVariantHub.current().variants.find((item) => item.id === copy)?.styles.default.includes('rgb(7, 8, 9)'),
      'Reset must not change copied Accordion Group variants');
    flushSync(() => root.render(<NativeAccordion title="Copied" variant={copy}><span>Body</span></NativeAccordion>));
    const copied = host.querySelector<HTMLButtonElement>('.fray-native-accordion-title');
    check(copied && getComputedStyle(copied).color === 'rgb(7, 8, 9)', 'Copied Accordion Group style did not apply');
    const previousError = console.error;
    let reported = false;
    try {
      console.error = (...args) => { if (args.some((arg) => String(arg).includes(`Unknown accordion variant: ${copy}`))) reported = true; };
      flushSync(() => accordionVariantHub.remove(copy));
      check(copied.closest('.fray-native-accordion')?.getAttribute('data-fray-variant') === 'fray-accordion-default' && reported,
        'Missing Accordion Group variants must report and fall back');
      copy = '';
    } finally {
      console.error = previousError;
    }
  } finally {
    if (copy && accordionVariantHub.current().variants.some((item) => item.id === copy))
      flushSync(() => accordionVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) accordionVariantHub.receive({ ...last, error: '' });
    accordionVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts an autocomplete near the viewport edge for real input testing.
 * The portaled list must remain reachable above a clipped parent.
 * This places the suggestions at a panel boundary; see {@link NativeAutocomplete}.
 */
export function mountAutocompleteProbe(): void {
  const host = document.createElement('div');
  host.id = 'autocomplete-probe';
  host.style.cssText = 'position:fixed;inset:auto 10px 10px auto;z-index:999;overflow:hidden';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the probe text. @returns Controlled autocomplete. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('');
    return <NativeAutocomplete label="Autocomplete probe" value={value}
      options={['Arial', 'Roboto', 'Verdana']} onChange={setValue} onSelect={setValue} />;
  }
  autocompleteProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated autocomplete and its portal.
 * Later probes need a clean document; see {@link mountAutocompleteProbe}.
 */
export function unmountAutocompleteProbe(): void {
  if (!autocompleteProbe) throw new Error('Autocomplete probe is not mounted.');
  flushSync(() => autocompleteProbe!.root.unmount());
  autocompleteProbe.host.remove();
  autocompleteProbe = undefined;
}

/**
 * Exercises shared Autocomplete list styles, windowing, and old per-input overrides.
 * The property editor and a long list must agree on each row's actual size.
 * This edits the shared list cards and then reloads an older card; see {@link NativeAutocomplete}.
 * @param operations Captured registry operations.
 * @returns Completion after popup layout updates.
 */
async function testAutocompleteListStyles(operations: ComponentVariantOperation[]): Promise<void> {
  const listId = 'fray-container-autocomplete-list';
  const optionId = 'fray-container-autocomplete-option';
  const previousList = containerVariantHub.current().builtInOverrides.find((item) => item.id === listId);
  const previousOption = containerVariantHub.current().builtInOverrides.find((item) => item.id === optionId);
  const previousAutocomplete = autocompleteVariantHub.current().builtInOverrides
    .find((item) => item.id === 'fray-autocomplete-default')?.styles.default ?? '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const options = Array.from({ length: 5000 }, (_, index) => `Font ${index}`);
  let copied = '';
  /** Renders the list with the same property controls used by the Style Editor. @returns Test fixture. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
    const [target, setTarget] = React.useState(listId);
    const [state, setState] = React.useState<'default' | 'hover' | 'pressed'>('default');
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = snapshot.variants.find((item) => item.id === target);
    check(variant, 'Autocomplete Container variant is missing');
    const columns: ComponentPropertyColumn[] = [{
      id: target, component: 'container', variant, hub: containerVariantHub, builtins: builtInContainerVariants,
      state, ready: true, hasDraft: () => false, active: true, onPreview: () => {},
    }];
    return <PromptProvider>
      <NativeAutocomplete label="Styled autocomplete" value="" options={options} onChange={() => {}} onSelect={() => {}} />
      <NativeDropdown label="Shared dropdown" value="one" onChange={() => {}} options={[
        { value: 'one', label: 'One' }, { value: 'two', label: 'Two' },
        { value: 'disabled', label: 'Disabled', disabled: true },
        ...Array.from({ length: 50 }, (_, index) => ({ value: `extra-${index}`, label: `Extra ${index}` })),
      ]} />
      <button onClick={() => setTarget(optionId)}>Option</button>
      <button onClick={() => setState('hover')}>Hover</button>
      <button onClick={() => setState('pressed')}>Pressed</button>
      <NativeComponentPreviews component="container" selected={[variant]} state={state} previewId={variant.id} />
      <NativeComparisonProperties columns={columns} component="container" hub={containerVariantHub} builtins={builtInContainerVariants}
        ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} />
    </PromptProvider>;
  }
  /** Opens a property category. @param name Category label. */
  function category(name: string): void {
    const button = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((item) => item.textContent === name);
    check(button, `Missing ${name} category`);
    flushSync(() => button.click());
  }
  /** Waits for popup measurement and windowing to settle. @returns Completion after layout. */
  async function settle(): Promise<void> {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }
  try {
    check(Object.values(builtInAutocompleteVariants[0].styles).every((styles) => !styles.includes('--fray-autocomplete-')),
      'Packaged Autocomplete styles must not declare list custom properties');
    flushSync(() => root.render(<Probe />));
    const input = host.querySelector<HTMLInputElement>('[aria-label="Styled autocomplete"]');
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Shared dropdown"]');
    check(input && dropdown, 'Shared menu controls are missing');
    check(getComputedStyle(input).backgroundColor === getComputedStyle(dropdown).backgroundColor &&
      getComputedStyle(input).borderColor === getComputedStyle(dropdown).borderColor,
    'The idle Autocomplete must match the Dropdown trigger appearance');
    flushSync(() => { input.click(); dropdown.click(); });
    await new Promise<void>((resolve) => setTimeout(resolve, 600));
    await settle();
    const list = document.getElementById(input.getAttribute('aria-controls') ?? '');
    const dropdownList = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
    check(list?.dataset.frayVariant === listId, 'Suggestions must use the shared list Container');
    check(dropdownList?.dataset.frayVariant === listId &&
      dropdownList.querySelector<HTMLElement>('[data-value="two"]')?.dataset.frayVariant === optionId,
    'Dropdowns must use the same list and option Containers as Autocomplete');
    let option = list.querySelector<HTMLElement>('[role="option"]');
    check(option?.dataset.frayVariant === optionId && option.offsetHeight === 28 &&
      getComputedStyle(list).backgroundColor === 'rgb(34, 34, 34)' &&
      getComputedStyle(list).color === 'rgb(238, 238, 238)' &&
      getComputedStyle(list).padding === '0px' && getComputedStyle(dropdownList).padding === '0px' &&
      getComputedStyle(list).scrollbarWidth === 'none' && getComputedStyle(dropdownList).scrollbarWidth === 'none',
    'Default menus must retain their colors without list padding or visible scrollbars');
    dropdownList.scrollTop = 100;
    check(dropdownList.scrollTop > 0, 'Dropdown options must remain scrollable without a visible scrollbar');
    dropdownList.scrollTop = 0;
    list.scrollTop = 100;
    check(list.scrollTop > 0, 'Autocomplete options must remain scrollable without a visible scrollbar');
    list.scrollTop = 0;
    category('Overflow and scrolling');
    selectCssKeyword(host, 'Fray Container Menu List scrollbar-width', 'auto');
    check(getComputedStyle(list).scrollbarWidth === 'auto' && getComputedStyle(dropdownList).scrollbarWidth === 'auto',
      'Menu scrollbar visibility must be editable for both controls');
    flushSync(() => containerVariantHub.updateBuiltInState(listId, 'default', previousList?.styles.default ?? ''));
    check(getComputedStyle(list).scrollbarWidth === 'none' && getComputedStyle(dropdownList).scrollbarWidth === 'none',
      'Resetting the scrollbar override must restore the shared default');
    category('Background');
    editText(propertyCssInput(host, 'Fray Container Menu List background-color'), 'rgb(11, 12, 13)');
    check(getComputedStyle(list).backgroundColor === 'rgb(11, 12, 13)' &&
      getComputedStyle(dropdownList).backgroundColor === 'rgb(11, 12, 13)',
    'List property edits must reach both open popups');
    category('Text formatting');
    editText(propertyCssInput(host, 'Fray Container Menu List color'), 'rgb(61, 62, 63)');
    category('Padding and margin');
    editText(propertyCssInput(host, 'Fray Container Menu List padding-top'), '120px');
    const optionButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Option');
    check(optionButton, 'Option style selector is missing');
    flushSync(() => optionButton.click());
    const optionPreview = host.querySelector<HTMLElement>('.fray-native-container-preview');
    const dropdownOption = dropdownList.querySelector<HTMLElement>('[data-value="two"]');
    check(optionPreview && dropdownOption && optionPreview.firstChild?.nodeType === Node.TEXT_NODE &&
      getComputedStyle(optionPreview).color === 'rgb(61, 62, 63)' &&
      getComputedStyle(optionPreview).color === getComputedStyle(dropdownOption).color,
    'Option preview text must inherit the same list color as a real menu option');
    category('Text formatting');
    flushSync(() => containerVariantHub.updateBuiltInState(optionId, 'default',
      updateVariantDeclaration(previousOption?.styles.default ?? '', 'color', 'rgb(71, 72, 73)')));
    editText(propertyCssInput(host, 'Fray Container Menu Option color'), 'rgb(71, 72, 73)');
    check(getComputedStyle(optionPreview).color === 'rgb(71, 72, 73)' &&
      getComputedStyle(dropdownOption).color === 'rgb(71, 72, 73)',
    'Default option color must apply to preview text and real option text');
    category('Background');
    flushSync(() => {
      const current = containerVariantHub.current().builtInOverrides.find((item) => item.id === optionId)?.styles.default ?? '';
      containerVariantHub.updateBuiltInState(optionId, 'default', updateVariantDeclaration(current, 'background', 'rgb(14, 15, 16)'));
    });
    editText(propertyCssInput(host, 'Fray Container Menu Option background-color'), 'rgb(14, 15, 16)');
    check(getComputedStyle(list.querySelector<HTMLElement>('[role="option"]')!).backgroundColor === 'rgb(14, 15, 16)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="two"]')!).backgroundColor === 'rgb(14, 15, 16)',
    'Default option background edits must reach both menus');
    category('Dimensions');
    editText(propertyCssInput(host, 'Fray Container Menu Option height'), '42px');
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"]');
    check(option?.offsetHeight === 42 && Math.abs(list.scrollHeight - 5000 * 42) < 42 * 8,
      `Editable option height must resize virtualized rows: ${option?.offsetHeight}, ${list.scrollHeight}`);
    check(dropdownList.querySelector<HTMLElement>('[data-value="two"]')?.offsetHeight === 42,
      'Option height edits must reach Dropdown menus too');
    category('Transforms');
    flushSync(() => {
      const current = containerVariantHub.current().builtInOverrides.find((item) => item.id === optionId)?.styles.default ?? '';
      containerVariantHub.updateBuiltInState(optionId, 'default', updateVariantDeclaration(current, 'transform', 'scale(2)'));
    });
    editText(propertyCssInput(host, 'Fray Container Menu Option transform'), 'scale(2)');
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"]');
    check(option?.offsetHeight === 42 && Math.abs(list.scrollHeight - 5000 * 42) < 42 * 8,
      'A visual transform must not change the virtualized row spacing');
    editText(propertyCssInput(host, 'Fray Container Menu Option transform'), 'none');
    await settle();
    list.scrollTop = 42 * 2500 + 120;
    list.dispatchEvent(new Event('scroll'));
    await settle();
    check(list.querySelector('[role="option"]')?.getAttribute('aria-posinset') === '2495',
      'Windowing must account for list padding after the option height changes');
    list.scrollTop = 0;
    list.dispatchEvent(new Event('scroll'));
    const hoverButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Hover');
    check(hoverButton, 'Option hover selector is missing');
    flushSync(() => hoverButton.click());
    category('Background');
    flushSync(() => containerVariantHub.updateBuiltInState(optionId, 'hover', 'background: rgb(21, 22, 23)'));
    editText(propertyCssInput(host, 'Fray Container Menu Option background-color'), 'rgb(21, 22, 23)');
    flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })));
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"][data-active]');
    check(option && getComputedStyle(option).backgroundColor === 'rgb(21, 22, 23)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="one"]')!).backgroundColor === 'rgb(21, 22, 23)',
    'Option hover styles must highlight active items in both menus');
    category('Text formatting');
    editText(propertyCssInput(host, 'Fray Container Menu Option color'), 'rgb(81, 82, 83)');
    check(getComputedStyle(optionPreview).color === 'rgb(81, 82, 83)' && getComputedStyle(option).color === 'rgb(81, 82, 83)',
      'Hover option color must match the preview text');
    flushSync(() => {
      containerVariantHub.updateBuiltInState(optionId, 'pressed', 'background: rgb(24, 25, 26); color: rgb(91, 92, 93)');
      containerVariantHub.updateBuiltInState(optionId, 'disabled', 'opacity: 0.3');
      dropdown.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    });
    check(getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="one"]')!).backgroundColor === 'rgb(24, 25, 26)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="two"]')!).backgroundColor === 'rgb(21, 22, 23)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="disabled"]')!).opacity === '0.3',
    'Dropdowns must use the shared pressed, hover, and disabled option states');
    const pressedButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Pressed');
    check(pressedButton, 'Option pressed selector is missing');
    flushSync(() => pressedButton.click());
    check(getComputedStyle(optionPreview).color === 'rgb(91, 92, 93)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="one"]')!).color === 'rgb(91, 92, 93)',
    'Selected option color must match the pressed preview text');
    const legacy = [
      'color: rgb(7, 8, 9)', '--fray-autocomplete-list-background: rgb(31, 32, 33)',
      '--fray-autocomplete-list-color: rgb(34, 35, 36)', '--fray-autocomplete-list-border: rgb(37, 38, 39)',
      '--fray-autocomplete-list-radius: 9px', '--fray-autocomplete-option-highlight: rgb(40, 41, 42)',
      '--fray-autocomplete-option-padding: 5px 10px', '--fray-autocomplete-row-height: 36px',
    ].join('; ');
    flushSync(() => autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', legacy));
    const saved = operations.at(-1);
    check(saved, 'Legacy Autocomplete overrides were not saved');
    flushSync(() => {
      autocompleteVariantHub.receive({ ...saved, error: '' });
      autocompleteVariantHub.receive({ ...saved, save: false, error: '' });
    });
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"][data-active]');
    check(autocompleteVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-autocomplete-default')?.styles.default === legacy &&
      getComputedStyle(list).backgroundColor === 'rgb(31, 32, 33)' && getComputedStyle(list).color === 'rgb(34, 35, 36)' &&
      getComputedStyle(list).borderColor === 'rgb(37, 38, 39)' && getComputedStyle(list).borderRadius === '9px' &&
      option && getComputedStyle(option).backgroundColor === 'rgb(40, 41, 42)' &&
      getComputedStyle(option).padding === '5px 10px' && option.offsetHeight === 36 &&
      Math.abs(list.scrollHeight - 5000 * 36) < 36 * 8,
    `Reloaded legacy overrides must retain list and virtualized option styling: ${JSON.stringify({
      saved: autocompleteVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-autocomplete-default')?.styles.default,
      background: getComputedStyle(list).backgroundColor, color: getComputedStyle(list).color,
      border: getComputedStyle(list).borderColor, radius: getComputedStyle(list).borderRadius,
      optionBackground: option && getComputedStyle(option).backgroundColor,
      padding: option && getComputedStyle(option).padding, height: option?.offsetHeight, scrollHeight: list.scrollHeight,
    })}`);
    flushSync(() => { copied = autocompleteVariantHub.copy('fray-autocomplete-default', 'Legacy autocomplete copy'); });
    check(autocompleteVariantHub.current().variants.find((item) => item.id === copied)?.styles.default.includes('--fray-autocomplete-row-height: 36px'),
      'Copied legacy Autocomplete variants must retain their overrides');
    flushSync(() => autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', previousAutocomplete));
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"][data-active]');
    check(getComputedStyle(list).backgroundColor === 'rgb(11, 12, 13)' && option?.offsetHeight === 42 &&
      getComputedStyle(option).backgroundColor === 'rgb(21, 22, 23)',
    'Removing legacy overrides must reveal the shared Container styles');
    const copyHost = document.createElement('div');
    document.body.appendChild(copyHost);
    const copyRoot = createRoot(copyHost);
    try {
      flushSync(() => copyRoot.render(<NativeAutocomplete label="Legacy autocomplete copy" variant={copied}
        value="" options={options} onChange={() => {}} onSelect={() => {}} />));
      const copyInput = copyHost.querySelector<HTMLInputElement>('[aria-label="Legacy autocomplete copy"]');
      check(copyInput, 'Copied Autocomplete input is missing');
      flushSync(() => copyInput.click());
      await settle();
      const copyList = document.getElementById(copyInput.getAttribute('aria-controls') ?? '');
      check(copyList && getComputedStyle(copyList).backgroundColor === 'rgb(31, 32, 33)' &&
        copyList.querySelector<HTMLElement>('[role="option"]')?.offsetHeight === 36 &&
        getComputedStyle(list).backgroundColor === 'rgb(11, 12, 13)',
      'A copied legacy variant must retain its own popup overrides independently of the shared styles');
    } finally {
      flushSync(() => copyRoot.unmount());
      copyHost.remove();
    }
  } finally {
    flushSync(() => {
      if (copied) autocompleteVariantHub.remove(copied);
      autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', previousAutocomplete);
      containerVariantHub.resetBuiltIn(listId);
      containerVariantHub.resetBuiltIn(optionId);
      if (previousList) for (const state of ['default', 'enabled', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled'] as const)
        if (previousList.styles[state]) containerVariantHub.updateBuiltInState(listId, state, previousList.styles[state]);
      if (previousOption) for (const state of ['default', 'enabled', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled'] as const)
        if (previousOption.styles[state]) containerVariantHub.updateBuiltInState(optionId, state, previousOption.styles[state]);
      root.unmount();
    });
    host.remove();
  }
}

/**
 * Exercises installed-font suggestions and editable Autocomplete variants.
 * Font selections and free-form CSS must both update the shared registry.
 * The probe checks the picker and its style card together; see {@link NativeAutocomplete}.
 */
let fontTypingCleanup: (() => void) | undefined;
const fontTypingOperations: ComponentVariantOperation[] = [];

/**
 * Checks that property controls inherit editable Text typography without replacing their inputs.
 * Graphical and numeric values share the same text card; CSS keeps its own field family.
 * This compares the controls with a reference label; see {@link NativeComparisonProperties}.
 */
export function testPropertyValueTextStyles(): void {
  const restoreBridge = installPropertyMenuProbe();
  const operations: ComponentVariantOperation[] = [];
  textVariantHub.setSender((operation) => operations.push(operation));
  textVariantHub.receive({ ...textVariantHub.loadOperation(), epoch: 1, error: '' });
  const original = textVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-text-default')?.styles.default ?? '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let activeCategory = '';
  /** Opens a category in the property fixture. @param name Category label. */
  const category = (name: string): void => {
    const button = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((item) => item.textContent === name);
    check(button, `Missing property category: ${name}`);
    flushSync(() => button.click());
    activeCategory = name;
  };
  /** Compares inherited typography with the native Text reference. @param control Visible property value. */
  const checkText = (control: HTMLElement | null): void => {
    const reference = host.querySelector<HTMLElement>('[data-property-text-reference]')!;
    check(control && control.closest('.style-editor-property-input.fray-native-text'),
      `Property values must use a NativeText surface in ${activeCategory}: ${control?.outerHTML ?? 'missing control'}`);
    const expected = getComputedStyle(reference);
    const actual = getComputedStyle(control);
    check(actual.fontFamily === expected.fontFamily && actual.fontSize === expected.fontSize &&
      actual.fontWeight === expected.fontWeight,
    `Property typography must follow NativeText: ${actual.fontFamily}, ${actual.fontSize}, ${actual.fontWeight}`);
  };
  try {
    flushSync(() => {
      textVariantHub.updateBuiltInState('fray-text-default', 'default',
        'font-family: serif; font-size: 18px; font-weight: 700');
      root.render(<PromptProvider><NativeText data-property-text-reference="">Reference</NativeText>
        <CompactEditorProbe /></PromptProvider>);
    });
    const workbench = host.querySelector<HTMLElement>('.style-editor-native')!;
    workbench.style.cssText = 'width: 1000px; height: 600px';
    category('Typography');
    checkText(host.querySelector('[aria-label="Fray Button Medium font-family"]'));
    checkText(host.querySelector('[aria-label="Fray Button Medium font-size"]'));
    checkText(propertyCell(host, 'Fray Button Medium font-kerning').querySelector('.style-editor-property-graphic-empty'));
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'default',
      'font-family: monospace; font-size: 14px; font-weight: 500'));
    checkText(host.querySelector('[aria-label="Fray Button Medium font-family"]'));
    checkText(host.querySelector('[aria-label="Fray Button Medium font-size"]'));
    const size = host.querySelector<HTMLButtonElement>('button[aria-label="Fray Button Medium font-size"]')!;
    flushSync(() => size.click());
    checkText(host.querySelector('input[aria-label="Fray Button Medium font-size"]'));
    flushSync(() => host.querySelector<HTMLInputElement>('input[aria-label="Fray Button Medium font-size"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    category('Outline');
    checkText(host.querySelector('[aria-label="Fray Button Medium outline-offset"]'));
    category('Typography');
    togglePropertyMode(host, 'Fray Button Medium font-family');
    const css = propertyCssInput(host, 'Fray Button Medium font-family');
    check(css.closest('.style-editor-property-input.fray-native-text') &&
      getComputedStyle(css).fontSize === '14px' && getComputedStyle(css).fontWeight === '500' &&
      getComputedStyle(css).fontFamily.includes('monospace'),
    'CSS value fields must inherit Text size and weight while retaining their CSS Text Field family');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'default', original));
    const last = operations.at(-1);
    if (last) textVariantHub.receive({ ...last, error: '' });
    textVariantHub.setSender(null);
    restoreBridge();
  }
}

/**
 * Checks opening positions, live keyboard previews and one final registry save.
 * Long lists expose virtual scrolling errors that short menus hide.
 * This follows one edit ticket from browsing to filing; see {@link NativeAutocomplete}.
 */
export async function testMenuSelectionPreviews(): Promise<void> {
  const operations: ComponentVariantOperation[] = [];
  const workbenchEdits: StyleWorkbenchEdit[] = [];
  buttonVariantHub.setSender((operation) => operations.push(operation));
  buttonVariantHub.receive({ ...buttonVariantHub.loadOperation(), epoch: 1, error: '' });
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:30px;left:30px;width:400px';
  document.body.appendChild(host);
  const root = createRoot(host);
  const fonts = Array.from({ length: 5000 }, (_, index) => `Font ${index}`);
  const choices = Array.from({ length: 100 }, (_, index) => ({
    value: `Choice ${index}`, label: `Choice ${index}`, disabled: index === 71,
  }));
  /** Couples menu choices to a real styled component without saving until close. @returns Menu fixture. */
  function Probe(): React.JSX.Element {
    const [font, setFont] = React.useState('Font 2500');
    const [choice, setChoice] = React.useState('Choice 70');
    return <>
      <NativeDropdown label="Scrolling selection" value={choice} options={choices} onChange={(next) => {
        setChoice(next);
        updateComponentProperties([{ component: 'button', variantId: 'fray-button-medium', state: 'default',
          property: 'letter-spacing', value: `${Number(next.split(' ')[1])}px` }]);
      }} />
      <NativeAutocomplete label="Scrolling font" value={font} options={fonts} preserveInputWhileFocused
        onChange={setFont} onSelect={(next) => {
          setFont(next);
          updateComponentProperties([{ component: 'button', variantId: 'fray-button-medium', state: 'default',
            property: 'font-family', value: JSON.stringify(next) }]);
        }} />
      <NativeButton variant="fray-button-medium">Menu preview</NativeButton>
    </>;
  }
  /** Sends a key to the control. @param control Dropdown or autocomplete. @param key Keyboard key. */
  const press = (control: HTMLElement, key: string): void => {
    flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })));
  };
  /** Checks that the current option is visible within its list. @param control Open menu control. */
  const checkVisible = (control: HTMLElement): void => {
    const menu = document.getElementById(control.getAttribute('aria-controls') ?? '');
    const option = document.getElementById(control.getAttribute('aria-activedescendant') ?? '');
    check(menu && option, 'Opening must mount and identify the current choice');
    const bounds = option.getBoundingClientRect();
    const viewport = menu.getBoundingClientRect();
    check(menu.scrollTop > 0 && bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1,
      `Current choice must be visible after opening: ${menu.scrollTop}, ${bounds.top}, ${bounds.bottom}, ${viewport.top}, ${viewport.bottom}`);
  };
  try {
    flushSync(() => root.render(<Probe />));
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Scrolling selection"]')!;
    const font = host.querySelector<HTMLInputElement>('[aria-label="Scrolling font"]')!;
    const preview = host.querySelector<HTMLButtonElement>('button.fray-native-button')!;
    flushSync(() => dropdown.click());
    await new Promise((resolve) => setTimeout(resolve, 300));
    checkVisible(dropdown);
    press(dropdown, 'ArrowDown');
    check(dropdown.textContent?.includes('Choice 72') && getComputedStyle(preview).letterSpacing === '72px' &&
      operations.length === 0 && dropdown.getAttribute('aria-expanded') === 'true',
    'ArrowDown must skip disabled choices and preview without saving or closing');
    press(dropdown, 'ArrowDown');
    press(dropdown, 'ArrowUp');
    check(getComputedStyle(preview).letterSpacing === '72px' && operations.length === 0,
      'Repeated arrow movements must remain live unsaved previews');
    press(dropdown, 'Escape');
    check(Number(operations.length) === 1, 'Closing the dropdown must save exactly one final edit');
    flushSync(() => dropdown.click());
    await new Promise((resolve) => setTimeout(resolve, 300));
    checkVisible(dropdown);
    press(dropdown, 'Escape');
    check(Number(operations.length) === 1, 'Reopening and closing without changes must not save');
    flushSync(() => { font.focus(); font.click(); });
    await new Promise((resolve) => setTimeout(resolve, 300));
    checkVisible(font);
    check(document.getElementById(font.getAttribute('aria-activedescendant') ?? '')?.textContent === 'Font 2500',
      'Autocomplete must open at the current value deep in its virtual list');
    press(font, 'ArrowDown');
    press(font, 'ArrowDown');
    press(font, 'ArrowUp');
    check(font.value === 'Font 2501' && getComputedStyle(preview).fontFamily.includes('Font 2501') &&
      Number(operations.length) === 1 && font.getAttribute('aria-expanded') === 'true',
    'Arrow keys must preview the font immediately without saving or closing');
    checkVisible(font);
    flushSync(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    check(Number(operations.length) === 2 && operations.at(-1)?.contents.includes('Font 2501') &&
      font.getAttribute('aria-expanded') === 'false', 'Clicking off the font menu must save its final choice once');
    flushSync(() => font.click());
    press(font, 'ArrowUp');
    flushSync(() => font.blur());
    check(Number(operations.length) === 3 && operations.at(-1)?.contents.includes('Font 2500'),
      'Blurring the menu must save the live selection once');
    flushSync(() => { font.focus(); font.click(); });
    press(font, 'ArrowDown');
    flushSync(() => root.render(<NativeButton>Replacement control</NativeButton>));
    check(Number(operations.length) === 4 && operations.at(-1)?.contents.includes('Font 2501'),
      'Removing an open menu must commit its final preview once');
    styleWorkbenchHub.initialize(initialStyleWorkbenchColumns);
    styleWorkbenchHub.reset();
    styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '{"version":1,"properties":[]}',
      epoch: 1, edit: 0, error: '' });
    styleWorkbenchHub.setSender((edit) => workbenchEdits.push(edit));
    /** Previews a column choice through the real optimistic workbench. @returns Layout dropdown. */
    function ColumnProbe(): React.JSX.Element {
      const [value, setValue] = React.useState('Choice 70');
      return <NativeDropdown label="Layout selection" value={value} options={choices} onChange={(next) => {
        setValue(next);
        const document = JSON.parse(initialStyleWorkbenchColumns);
        document.columns[0].variant = next;
        styleWorkbenchHub.update(JSON.stringify(document), '{"version":1,"properties":[]}');
      }} />;
    }
    flushSync(() => root.render(<ColumnProbe />));
    const layout = host.querySelector<HTMLButtonElement>('[aria-label="Layout selection"]')!;
    flushSync(() => layout.click());
    press(layout, 'ArrowDown');
    press(layout, 'ArrowDown');
    check(workbenchEdits.length === 0 && styleWorkbenchHub.current().columns.includes('Choice 73') &&
      styleWorkbenchHub.current().pending.length === 1,
    'Layout choices must preview locally under one guarded unsent edit');
    press(layout, 'Enter');
    check(Number(workbenchEdits.length) === 1 && workbenchEdits[0].before === initialStyleWorkbenchColumns &&
      workbenchEdits[0].columns.includes('Choice 73'),
    'Closing a layout selector must send its final choice against the original baseline');
    styleWorkbenchHub.announce({ ...workbenchEdits[0], error: '' });
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    const last = operations.at(-1);
    if (last) buttonVariantHub.receive({ ...last, error: '' });
    buttonVariantHub.setSender(null);
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Mounts the real property editor for Chromium keyboard input.
 * The retained fixture lets the Electron driver send native keys; see {@link readFontTypingProbe}.
 */
export function mountFontTypingProbe(): void {
  const restoreBridge = installPropertyMenuProbe();
  buttonVariantHub.setSender((operation) => fontTypingOperations.push(operation));
  buttonVariantHub.receive({ ...buttonVariantHub.loadOperation(), epoch: 1, error: '' });
  systemFontsHub.receive(['Arial', 'Open Sans']);
  const host = document.createElement('div');
  host.id = 'font-typing-probe';
  document.body.appendChild(host);
  const root = createRoot(host);
  flushSync(() => {
    buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'font-family: Arial');
    root.render(<PromptProvider><CompactEditorProbe /></PromptProvider>);
  });
  const typography = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
    .find((button) => button.textContent === 'Typography');
  check(typography, 'Typography category is missing from font typing probe');
  flushSync(() => typography.click());
  const font = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
  check(font, 'Font typing probe input is missing');
  flushSync(() => { font.focus(); font.select(); });
  fontTypingOperations.length = 0;
  fontTypingCleanup = () => {
    flushSync(() => root.unmount());
    host.remove();
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    const last = fontTypingOperations.at(-1);
    if (last) buttonVariantHub.receive({ ...last, error: '' });
    buttonVariantHub.setSender(null);
    systemFontsHub.receive([]);
    restoreBridge();
  };
}

/**
 * Reads the current input and saved declaration from the retained keyboard fixture.
 * Separating them exposes unintended saves; see {@link mountFontTypingProbe}.
 * @returns Current draft, validity and persisted CSS value.
 */
export function readFontTypingProbe(): { value: string; invalid: string | null; saved: string; saves: number } {
  const font = document.querySelector<HTMLInputElement>('#font-typing-probe [aria-label="Fray Button Medium font-family"]');
  check(font, 'Font typing probe input is missing');
  const styles = buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default;
  return { value: font.value, invalid: font.getAttribute('aria-invalid'),
    saved: variantDeclarationValue(styles, 'font-family'), saves: fontTypingOperations.length };
}

/** Removes the keyboard fixture and restores its shared state; see {@link mountFontTypingProbe}. */
export function unmountFontTypingProbe(): void {
  fontTypingCleanup?.();
  fontTypingCleanup = undefined;
}

export async function testAutocompleteVariants(): Promise<void> {
  const restoreBridge = installPropertyMenuProbe();
  const operations: ComponentVariantOperation[] = [];
  autocompleteVariantHub.setSender((operation) => operations.push(operation));
  autocompleteVariantHub.receive({ ...autocompleteVariantHub.loadOperation(), epoch: 1, error: '' });
  systemFontsHub.receive(['Arial', 'Font "Quoted"', 'Roboto']);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  try {
    flushSync(() => root.render(<PromptProvider><CompactEditorProbe /></PromptProvider>));
    const workbench = host.querySelector<HTMLElement>('.style-editor-native');
    check(workbench, 'Style workbench is missing');
    workbench.style.cssText = 'width: 900px; height: 600px';
    const typography = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Typography');
    check(typography, 'Typography category is missing');
    flushSync(() => typography.click());
    const font = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(font?.getAttribute('role') === 'combobox', 'Font family autocomplete is missing');
    const fontCell = font.closest<HTMLElement>('.style-editor-property-value');
    check(fontCell, 'Font family property container is missing');
    const cellBounds = fontCell.getBoundingClientRect();
    const fontBounds = font.getBoundingClientRect();
    check(Math.abs(fontBounds.left - cellBounds.left) < 2 && Math.abs(fontBounds.right - cellBounds.right) < 2 &&
      Math.abs(fontBounds.top - cellBounds.top) < 2 && Math.abs(fontBounds.bottom - cellBounds.bottom) < 2 &&
      getComputedStyle(font).borderColor === 'rgba(0, 0, 0, 0)',
    'The font autocomplete must fill the property container without a second inset border');
    flushSync(() => font.click());
    const fontMenu = document.getElementById(font.getAttribute('aria-controls') ?? '');
    check(fontMenu && Math.abs(fontMenu.getBoundingClientRect().width - cellBounds.width) < 2,
      'The font suggestion menu must match the full property container width');
    const original = buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default;
    flushSync(() => font.focus());
    editText(font, 'Font ');
    check(String(font.value) === 'Font ' && font.getAttribute('aria-invalid') === 'true' &&
      getComputedStyle(fontCell).borderTopColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(fontCell).borderLeftColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(fontMenu).borderLeftColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(font).outlineStyle === 'none' && getComputedStyle(font).borderTopColor === 'rgba(0, 0, 0, 0)' &&
      buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default === original,
    `Incomplete family: value=${font.value}, invalid=${font.getAttribute('aria-invalid')}, ` +
      `cell=${getComputedStyle(fontCell).borderTopColor}, outline=${getComputedStyle(font).outlineStyle}, ` +
      `border=${getComputedStyle(font).borderTopColor}, saved=${buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default === original}`);
    flushSync(() => font.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    check(font.getAttribute('aria-expanded') === 'false' &&
      getComputedStyle(fontCell).borderLeftColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(font).outlineStyle === 'none',
    'Closing suggestions must leave a single red border on the invalid font cell');
    flushSync(() => font.click());
    editText(font, 'Arial ');
    check(String(font.value) === 'Arial ' && font.getAttribute('aria-invalid') === 'false',
      'A space after a matching family must remain visible while editing');
    const reopenedFontMenu = document.getElementById(font.getAttribute('aria-controls') ?? '');
    check(getComputedStyle(fontCell).borderLeftColor !== 'rgb(242, 5, 5)' &&
      reopenedFontMenu && getComputedStyle(reopenedFontMenu).borderLeftColor === getComputedStyle(fontCell).borderLeftColor,
    'A valid font must restore the matching selection and menu borders');
    editText(font, 'quoted');
    const list = document.getElementById(font.getAttribute('aria-controls') ?? '');
    const choices = list?.querySelectorAll<HTMLElement>('[role="option"]');
    check(choices?.length === 1 && choices[0].textContent === 'Font "Quoted"', `Installed fonts did not filter: ${font.value}, ${font.getAttribute('aria-expanded')}, ${list?.textContent}`);
    flushSync(() => choices[0].click());
    check(String(font.value) === 'Font "Quoted"', 'Selected font must display without surrounding CSS quotes or escapes');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
      'font-family') === '"Font \\"Quoted\\""', 'Selected font did not reach the registry');
    editText(font, 'Font "Quoted" Extra');
    check(String(font.value) === 'Font "Quoted" Extra' && font.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font \\"Quoted\\""', 'An unmatched graphical font must remain an unsaved draft');
    flushSync(() => font.blur());
    check(String(font.value) === 'Font "Quoted"' && font.getAttribute('aria-invalid') === 'false',
      'Blurring an unmatched graphical font must restore the previous family');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'font-family: "Font, Special"'));
    editText(font, 'Font, Special Extra');
    check(String(font.value) === 'Font, Special Extra' && font.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font, Special"', 'An unmatched comma-containing family must not overwrite saved CSS');
    editText(font, 'serif');
    check(font.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font, Special"', 'Uninstalled generic names must remain drafts in graphical mode');
    flushSync(() => font.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    flushSync(() => systemFontsHub.receive([]));
    editText(font, 'Roboto');
    check(font.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font, Special"', 'A font typed before the list arrives must remain an unsaved draft');
    flushSync(() => systemFontsHub.receive(['Arial', 'Font "Quoted"', 'Roboto']));
    check(font.getAttribute('aria-invalid') === 'false',
      `The newly arrived font was not recognized: ${font.value}, ${font.getAttribute('aria-invalid')}`);
    flushSync(() => font.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default
      .includes('font-family: "Roboto"'), 'A draft matching a newly arrived font must save on blur');
    editText(font, '');
    check(font.getAttribute('aria-invalid') === 'true', 'An empty font draft must be marked invalid');
    flushSync(() => font.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(String(font.value) === 'Roboto' && font.getAttribute('aria-invalid') === 'false',
      'Blurring an empty font draft must restore the last saved family');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'font-family: "Font \\"Quoted\\""'));
    editText(font, 'serif,');
    check(font.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font \\"Quoted\\""', 'Invalid font CSS must not replace the last valid value');
    check(!font.closest('.style-editor-property-value')?.querySelector('[role="alert"]') &&
      getComputedStyle(fontCell).borderTopColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(font).outlineStyle === 'none', 'Invalid graphical font input must show one red border');
    flushSync(() => font.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(String(font.value) === 'Font "Quoted"' && font.getAttribute('aria-invalid') === 'false',
      'Blurring an invalid font must restore its last valid value');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', "font-family: 'Open\\20 Sans'"));
    check(font.value === 'Open Sans', 'Single-quoted font families must display decoded CSS escapes');
    togglePropertyMode(host, 'Fray Button Medium font-family');
    const rawSingleFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(rawSingleFont?.value === '"Open Sans"' &&
      buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes("'Open\\20 Sans'"),
    'CSS mode must expose the parsed CSS without changing the saved declaration');
    togglePropertyMode(host, 'Fray Button Medium font-family');
    const graphicalFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(graphicalFont?.value === 'Open Sans', 'Returning to graphical mode must display the unquoted font');
    togglePropertyMode(host, 'Fray Button Medium font-family');
    const cssFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]')!;
    const cssFontCell = cssFont.closest<HTMLElement>('.style-editor-property-value')!;
    const cssFontRow = cssFont.closest<HTMLElement>('.style-editor-property-line')!;
    flushSync(() => cssFont.click());
    editText(cssFont, 'serif,');
    const cssFontMenu = document.getElementById(cssFont.getAttribute('aria-controls') ?? '');
    check(cssFontMenu && cssFont.getAttribute('aria-invalid') === 'true' &&
      getComputedStyle(cssFont).outlineStyle === 'none' &&
      getComputedStyle(cssFontCell).borderLeftColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(cssFontMenu).borderLeftColor === 'rgb(242, 5, 5)',
    'Invalid CSS must replace the selected cell and open menu borders with red');
    cssFontRow.dataset.rowSelected = 'true';
    check(getComputedStyle(cssFontCell).borderLeftColor === 'rgb(242, 5, 5)' &&
      getComputedStyle(cssFontCell).borderTopColor === 'rgb(242, 5, 5)',
    'An invalid CSS field must retain its red border when the entire row is selected');
    cssFontRow.dataset.rowSelected = 'false';
    editText(cssFont, '"Custom Font", serif');
    check(cssFont.getAttribute('aria-invalid') === 'false',
      'CSS mode must accept a valid custom font stack without checking installed fonts');
    check(getComputedStyle(cssFontCell).borderLeftColor !== 'rgb(242, 5, 5)' &&
      getComputedStyle(cssFontMenu).borderLeftColor === getComputedStyle(cssFontCell).borderLeftColor,
    'Valid CSS must restore the selected cell and menu borders');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
      'font-family') === '"Custom Font", serif', 'Free-form font stacks must remain editable');
    const rawFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(rawFont && rawFont.getAttribute('role') === 'combobox' && rawFont.value === '"Custom Font", serif',
      'Font family CSS mode must expose the CSS value with keyword suggestions');
    togglePropertyMode(host, 'Fray Button Medium font-family');
    check(host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]')?.getAttribute('role') === 'combobox',
      'The font family toggle must restore autocomplete');
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'autocomplete');
    const autocompleteWorkbench = host.querySelector<HTMLElement>('[data-component-editor="autocomplete"] .style-editor-native');
    check(autocompleteWorkbench, 'Autocomplete workbench is missing');
    autocompleteWorkbench.style.cssText = 'width: 900px; height: 600px';
    const preview = host.querySelector<HTMLInputElement>('[aria-label="Fray Autocomplete Default, Default preview"]');
    check(preview, 'Autocomplete preview is missing');
    flushSync(() => autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', 'color: rgb(7, 8, 9)'));
    check(getComputedStyle(preview).color === 'rgb(7, 8, 9)', 'Autocomplete style did not reach the preview');
    await testAutocompleteListStyles(operations);
    flushSync(() => { copy = autocompleteVariantHub.copy('fray-autocomplete-default', 'Copied autocomplete'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).autocomplete.variants.some((item: { id: string }) => item.id === copy),
      'Autocomplete copy was not saved');
    autocompleteVariantHub.receive({ ...saved, error: '' });
    autocompleteVariantHub.receive({ ...saved, save: false, error: '' });
    check(autocompleteVariantHub.current().variants.some((item) => item.id === copy), 'Autocomplete copy did not reload');
    const invalid = JSON.parse(saved.contents);
    invalid.autocomplete.variants = [{}];
    autocompleteVariantHub.receive({ ...saved, save: false, contents: JSON.stringify(invalid), error: '' });
    check(!autocompleteVariantHub.current().ready && autocompleteVariantHub.current().error.includes('Invalid'),
      'Malformed Autocomplete catalog was not reported');
    autocompleteVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => autocompleteVariantHub.resetBuiltIn('fray-autocomplete-default'));
    check(autocompleteVariantHub.current().variants.find((item) => item.id === copy)?.styles.default.includes('rgb(7, 8, 9)'),
      'Reset must not change copied Autocomplete variants');
  } finally {
    if (copy && autocompleteVariantHub.current().variants.some((item) => item.id === copy))
      flushSync(() => autocompleteVariantHub.remove(copy));
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    const last = operations.at(-1);
    if (last) autocompleteVariantHub.receive({ ...last, error: '' });
    autocompleteVariantHub.setSender(null);
    systemFontsHub.receive([]);
    flushSync(() => root.unmount());
    host.remove();
    restoreBridge();
  }
}

/**
 * Mounts a dropdown near the viewport edge for real pointer and keyboard input.
 * The portal must flip above it and remain usable outside clipped ancestors.
 * This puts the control at a panel edge; see {@link NativeDropdown}.
 */
export function mountDropdownProbe(): void {
  const host = document.createElement('div');
  host.id = 'dropdown-probe';
  host.style.cssText = 'position:fixed;inset:auto 10px 10px auto;z-index:999;overflow:hidden';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the probe selection. @returns A controlled dropdown. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('one');
    return <NativeDropdown label="Dropdown probe" value={value} onChange={setValue}
      options={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]} />;
  }
  dropdownProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated dropdown after the interaction probe.
 * Later tests need a clear document; see {@link mountDropdownProbe}.
 */
export function unmountDropdownProbe(): void {
  if (!dropdownProbe) throw new Error('Dropdown probe is not mounted.');
  flushSync(() => dropdownProbe!.root.unmount());
  dropdownProbe.host.remove();
  dropdownProbe = undefined;
}

/**
 * Verifies dropdown and numeric autocomplete sizing as options and available space change.
 * Closed controls fit their values or fill their parent without overflowing it.
 * This compares them with measured labels like a tailor checking a garment; see {@link NativeDropdown}.
 */
export function testDropdownSizing(): void {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:40px;left:40px;width:500px;display:flex';
  document.body.appendChild(host);
  const root = createRoot(host);
  const options = [
    { value: 'short', label: 'Short' },
    { value: 'long', label: 'A much wider option label', disabled: true },
    { value: 'other', label: 'Other' },
  ];
  /** Renders a controlled trigger. @param value Selected value. @param iconOnly Whether to hide text. @param widthMode Trigger sizing. */
  function render(value: string, iconOnly = false, widthMode: 'options' | 'fill' = 'options'): void {
    flushSync(() => root.render(<NativeDropdown label="Sizing dropdown" value={value}
      options={options} iconOnly={iconOnly} widthMode={widthMode} onChange={() => {}} />));
  }
  try {
    render('short');
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Sizing dropdown"]');
    check(dropdown, 'Sizing dropdown is missing');
    const selectedLabel = dropdown.querySelector<HTMLElement>('.fray-native-dropdown-value');
    check(selectedLabel, 'Sizing dropdown text is missing');
    const label = document.createElement('span');
    label.textContent = options[0].label;
    label.style.cssText = `position:fixed;visibility:hidden;white-space:nowrap;font:${getComputedStyle(selectedLabel).font}`;
    document.body.appendChild(label);
    try {
      const style = getComputedStyle(dropdown);
      check(style.paddingTop === '4px' && style.paddingBottom === '4px' &&
        style.paddingLeft === '8px' && style.paddingRight === '8px',
      'Default dropdowns must have 4px vertical and 8px horizontal padding');
      const indicator = dropdown.querySelector<HTMLElement>('.fray-native-menu-indicator');
      check(indicator, 'Dropdown indicator is missing');
      for (const expanded of ['false', 'true']) {
        dropdown.setAttribute('aria-expanded', expanded);
        const bounds = dropdown.getBoundingClientRect();
        const arrow = indicator.getBoundingClientRect();
        const left = arrow.left - bounds.left - Number.parseFloat(style.borderLeftWidth);
        check(Math.abs(left - 8) < 0.15,
          `Dropdown chevron must keep 8px edge spacing with expanded=${expanded}: left=${left}`);
      }
      dropdown.setAttribute('aria-expanded', 'false');
      const context = document.createElement('canvas').getContext('2d');
      check(context, 'Dropdown text measurement is unavailable');
      context.font = getComputedStyle(selectedLabel).font;
      const ink = context.measureText(selectedLabel.textContent ?? '');
      const visibleRight = dropdown.getBoundingClientRect().right -
        Number.parseFloat(style.borderRightWidth) -
        (selectedLabel.getBoundingClientRect().left + ink.actualBoundingBoxRight);
      check(Math.abs(visibleRight - 8) < 0.3,
        `Dropdown text ink must be 8px from the inner border: ${visibleRight}`);
      const textStyle = getComputedStyle(selectedLabel);
      const labelBounds = selectedLabel.getBoundingClientRect();
      const triggerBounds = dropdown.getBoundingClientRect();
      const leading = (parseFloat(textStyle.lineHeight) -
        ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) / 2;
      const baseline = labelBounds.top + leading + ink.fontBoundingBoxAscent;
      const topGap = baseline - ink.actualBoundingBoxAscent -
        triggerBounds.top - parseFloat(style.borderTopWidth);
      const bottomGap = triggerBounds.bottom - parseFloat(style.borderBottomWidth) -
        baseline - ink.actualBoundingBoxDescent;
      check(Math.abs(topGap - visibleRight) < 2 && Math.abs(bottomGap - visibleRight) < 2,
        `Dropdown text must have visually balanced insets: top=${topGap}, bottom=${bottomGap}, right=${visibleRight}`);
      const indicatorStyle = getComputedStyle(indicator);
      const content = dropdown.querySelector<HTMLElement>('.fray-native-dropdown-content');
      check(content, 'Dropdown text content is missing');
      const expected = label.getBoundingClientRect().width + 7 + Number.parseFloat(style.columnGap) +
        Number.parseFloat(indicatorStyle.marginLeft) + Number.parseFloat(indicatorStyle.marginRight) +
        Number.parseFloat(getComputedStyle(content).marginRight) +
        Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight) +
        Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth);
      const width = dropdown.getBoundingClientRect().width;
      check(Math.abs(width - expected) < 2,
        `Closed dropdown must fit its selection: got ${width}, expected ${expected}`);
      check(selectedLabel && getComputedStyle(selectedLabel).textAlign === 'left',
        'The selected option must remain left-aligned when the trigger is wider than its value');
      render('other');
      check(Math.abs(dropdown.getBoundingClientRect().width - width) > 0.1 &&
        dropdown.textContent === 'Other', 'Changing the selection must resize the closed trigger');
      const otherInk = context.measureText(selectedLabel.textContent ?? '');
      const otherGap = dropdown.getBoundingClientRect().right - Number.parseFloat(style.borderRightWidth) -
        (selectedLabel.getBoundingClientRect().left + otherInk.actualBoundingBoxRight);
      check(Math.abs(otherGap - 8) < 0.3,
        `Changing the selected label must preserve the visible right inset: ${otherGap}`);
      dropdown.style.paddingRight = '10px';
      const paddedGap = dropdown.getBoundingClientRect().right - Number.parseFloat(style.borderRightWidth) -
        (selectedLabel.getBoundingClientRect().left + otherInk.actualBoundingBoxRight);
      check(Math.abs(paddedGap - 10) < 0.3, `Custom right padding must be preserved: ${paddedGap}`);
      dropdown.style.removeProperty('padding-right');
      const measuredMargin = content.style.marginRight;
      content.style.marginRight = '0px';
      document.fonts.dispatchEvent(new Event('loadingdone'));
      check(content.style.marginRight === measuredMargin,
        'Dropdown text measurements must refresh when fonts finish loading');
      host.style.width = '90px';
      render('long');
      const clipped = dropdown.querySelector<HTMLElement>('.fray-native-dropdown-value');
      check(dropdown.getBoundingClientRect().width <= host.getBoundingClientRect().width + 0.5,
        'Dropdown must shrink to its parent instead of overflowing');
      check(clipped && clipped.scrollWidth > clipped.clientWidth && getComputedStyle(clipped).overflowX === 'hidden',
        'The selected label must be clipped inside the narrow trigger');
      host.style.width = '500px';
      check(dropdown.getBoundingClientRect().width > width,
        'Dropdown must recover its selected-label width when space returns');
      render('short', false, 'fill');
      check(Math.abs(dropdown.getBoundingClientRect().width - host.getBoundingClientRect().width) < 1,
        'Fill-width dropdowns must occupy the available parent width');
      check(content.style.marginRight === '' && selectedLabel.style.paddingRight === '',
        'Fill-width dropdowns must clear content-sized text adjustments');
      host.style.width = '90px';
      check(Math.abs(dropdown.getBoundingClientRect().width - host.getBoundingClientRect().width) < 1,
        'Fill-width dropdowns must shrink with their parent');
      host.style.width = '500px';
      render('short', true);
      check(dropdown.getBoundingClientRect().width < 50, 'Icon-only dropdowns must remain compact');
      render('short');
      options[1] = { value: 'long', label: 'A substantially longer option than the previous label', disabled: true };
      render('short');
      check(Math.abs(dropdown.getBoundingClientRect().width - width) < 1,
        'Updated options must not change the closed selected-label width');
      /** Renders a keyword-enabled numeric control. @param widthMode Control sizing. */
      function renderNumeric(widthMode: 'options' | 'fill'): void {
        flushSync(() => root.render(<NativeScrollableText key={widthMode} aria-label="Sizing numeric autocomplete"
          value="2px" rules={{ units: ['px'], step: 1 }} keywords={[{ value: 'auto', label: 'auto' }]}
          widthMode={widthMode} onChange={() => {}} />));
      }
      renderNumeric('options');
      const numeric = host.querySelector<HTMLButtonElement>('[aria-label="Sizing numeric autocomplete"]');
      check(numeric && numeric.dataset.widthMode === 'options', 'Content-sized numeric autocomplete is missing');
      const numericStyle = getComputedStyle(numeric);
      const numericLabel = numeric.querySelector<HTMLElement>('.fray-native-dropdown-value');
      const numericIndicator = numeric.querySelector<HTMLElement>('.fray-native-menu-indicator');
      check(numericIndicator, 'Numeric dropdown indicator is missing');
      const numericIndicatorStyle = getComputedStyle(numericIndicator);
      check(numericLabel && Math.abs(numeric.getBoundingClientRect().width -
        (numericLabel.getBoundingClientRect().width + 7 + Number.parseFloat(numericStyle.columnGap) +
          Number.parseFloat(numericIndicatorStyle.marginLeft) + Number.parseFloat(numericIndicatorStyle.marginRight) +
          Number.parseFloat(numericStyle.paddingLeft) + Number.parseFloat(numericStyle.paddingRight) +
          Number.parseFloat(numericStyle.borderLeftWidth) + Number.parseFloat(numericStyle.borderRightWidth))) < 2,
      'Content-sized numeric autocomplete must fit its value');
      flushSync(() => numeric.click());
      let numericInput = host.querySelector<HTMLInputElement>('input[aria-label="Sizing numeric autocomplete"]');
      check(numericInput?.parentElement?.dataset.widthMode === 'options' &&
        numericInput.getBoundingClientRect().width < host.getBoundingClientRect().width,
      'Editing must retain content sizing for numeric autocomplete');
      renderNumeric('fill');
      const fillNumeric = host.querySelector<HTMLButtonElement>('[aria-label="Sizing numeric autocomplete"]');
      check(fillNumeric?.dataset.widthMode === 'fill' &&
        Math.abs(fillNumeric.getBoundingClientRect().width - host.getBoundingClientRect().width) < 1,
      'Fill-width numeric autocomplete must occupy its parent');
      flushSync(() => fillNumeric.click());
      numericInput = host.querySelector<HTMLInputElement>('input[aria-label="Sizing numeric autocomplete"]');
      check(numericInput?.parentElement?.dataset.widthMode === 'fill' &&
        Math.abs(numericInput.getBoundingClientRect().width - host.getBoundingClientRect().width) < 1,
      'Editing must retain fill sizing for numeric autocomplete');
    } finally {
      label.remove();
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies the two-stage opening and reversible closing of joined menus.
 * Sampling the timeline checks the snap without relying on frame timing.
 * See {@link useNativeMenuMotion} for the shared motion.
 * @returns Completion of motion and repeated mouse-selection checks.
 */
export async function testNativeMenuMotion(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:50px;left:40px;width:400px';
  document.body.appendChild(host);
  const root = createRoot(host);
  const options = [{ value: 'short', label: 'Short' }, { value: 'long', label: 'A much longer choice' }];
  const originalMatchMedia = window.matchMedia;
  /** Holds a changing selection during menu motion. @returns Motion test controls. */
  function MotionControls(): React.JSX.Element {
    const [value, setValue] = React.useState('short');
    return <>
      <NativeDropdown label="Motion dropdown" value={value} options={options} onChange={setValue} />
      <NativeDropdown label="Motion fill" value="short" widthMode="fill" options={options} onChange={() => {}} />
      <NativeAutocomplete label="Motion autocomplete" value="Short" options={options.map((option) => option.label)}
        onChange={() => {}} onSelect={() => {}} />
    </>;
  }
  try {
    flushSync(() => root.render(<MotionControls />));
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Motion dropdown"]');
    const fill = host.querySelector<HTMLButtonElement>('[aria-label="Motion fill"]');
    const input = host.querySelector<HTMLInputElement>('[aria-label="Motion autocomplete"]');
    check(dropdown && fill && input, 'Motion controls are missing');
    for (const control of [dropdown, input, fill]) {
      const start = control.getBoundingClientRect().width;
      const closedStyle = getComputedStyle(control);
      const closedCorners = [closedStyle.borderBottomLeftRadius, closedStyle.borderBottomRightRadius];
      flushSync(() => control.click());
      const list = document.getElementById(control.getAttribute('aria-controls') ?? '');
      check(list, 'Motion list is missing');
      const animation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === list);
      check(animation, 'Motion timeline is missing');
      animation.pause();
      const content = list.querySelector<HTMLElement>('.fray-native-menu-content');
      check(content, 'Motion content is missing');
      const segment = 0.12;
      const widthDuration = control === fill ? 0 : segment;
      check(Math.abs(animation.duration() - (widthDuration + segment)) < 0.001,
        'Each animated segment must last 120 milliseconds');
      if (widthDuration) {
        animation.time(widthDuration / 2);
        window.dispatchEvent(new Event('resize'));
        const early = control.getBoundingClientRect().width;
        check(early > start && getComputedStyle(list).visibility === 'hidden',
          'The field must begin expanding before the list appears');
        check(!control.dataset.menuSide && !control.dataset.menuJoin &&
          getComputedStyle(control).borderBottomLeftRadius === closedCorners[0] &&
          getComputedStyle(control).borderBottomRightRadius === closedCorners[1],
        'The field must keep its rounded corners while its width animates, including after repositioning');
        animation.time(widthDuration - 0.0001);
        const beforeSnap = control.getBoundingClientRect().width;
        check(getComputedStyle(list).visibility === 'hidden',
          'The list must remain hidden throughout the width ease');
        animation.time(widthDuration + 0.0001);
        const snapped = control.getBoundingClientRect().width;
        animation.time(widthDuration + segment);
        const widest = control.getBoundingClientRect().width;
        check((early - start) / (widest - start) < 0.2 &&
          Math.abs((beforeSnap - start) / (widest - start) - 0.2) < 0.02 &&
          Math.abs(snapped - widest) < 1,
        'The field must ease to 20% and snap directly to its full width');
      } else {
        check(Math.abs(control.getBoundingClientRect().width - start) < 1,
          'Fill-width fields must not animate their width');
      }
      host.style.top = `${innerHeight - (control.getBoundingClientRect().bottom - host.getBoundingClientRect().top) - 8}px`;
      animation.time(widthDuration + 0.001);
      const snappedHeight = list.getBoundingClientRect().height;
      const option = list.querySelector<HTMLElement>('[role="option"]');
      check(option && getComputedStyle(content).opacity === '1' && getComputedStyle(option).opacity === '1' &&
        getComputedStyle(list).pointerEvents !== 'none',
      'Options must appear at full opacity and be interactive as soon as the menu opens');
      check(control.dataset.menuSide === 'above' &&
        getComputedStyle(control).borderTopLeftRadius === '0px' &&
        Math.abs(list.getBoundingClientRect().bottom - control.getBoundingClientRect().top - 1) < 1,
      `An unfolding menu above ${control.getAttribute('aria-label')} must remain joined to it: ${control.dataset.menuSide}, ${list.getBoundingClientRect().bottom}, ${control.getBoundingClientRect().top}`);
      animation.time(widthDuration + segment / 2);
      const interruptedHeight = list.getBoundingClientRect().height;
      check(getComputedStyle(content).opacity === '1' && getComputedStyle(option).opacity === '1',
        'Options must stay at full opacity while the menu opens');
      animation.time(widthDuration + segment);
      const fullHeight = list.getBoundingClientRect().height;
      check(snappedHeight >= fullHeight * 0.79 && snappedHeight < fullHeight &&
        Number(getComputedStyle(content).opacity) === 1,
      'The menu must snap to 80% height and ease to full height');
      host.style.width = '60px';
      animation.time(widthDuration + segment - 0.001);
      check(control.getBoundingClientRect().width <= host.getBoundingClientRect().width + 1 &&
        Math.abs(list.getBoundingClientRect().width - control.getBoundingClientRect().width) < 1,
      'Resizing during motion must keep the menu flush and constrain the field');
      host.style.width = '400px';
      animation.time(widthDuration + segment);
      if (control === dropdown) {
        flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' })));
        check(control.textContent?.includes('A much longer choice'), 'Arrow preview must update the motion label');
      }
      host.style.top = '160px';
      flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
      check(control.getAttribute('aria-expanded') === 'false' && list.getAttribute('aria-hidden') === 'true',
        'A closing menu must immediately stop being accessible');
      animation.pause().time(widthDuration + segment / 2);
      check(control.dataset.menuSide === 'above' &&
        Math.abs(list.getBoundingClientRect().bottom - control.getBoundingClientRect().top - 1) < 1,
      'A menu opened above must close above after its field moves into space below');
      check(Math.abs(list.getBoundingClientRect().height - interruptedHeight) < 1 &&
        getComputedStyle(content).opacity === '1' && getComputedStyle(option).opacity === '1' &&
        getComputedStyle(list).pointerEvents === 'none',
      'Closing must reverse the list height without fading options or allowing interaction');
      if (widthDuration) {
        animation.time(widthDuration - 0.0001);
        window.dispatchEvent(new Event('resize'));
        check(getComputedStyle(list).visibility === 'hidden' && !control.dataset.menuSide && !control.dataset.menuJoin &&
          getComputedStyle(control).borderBottomLeftRadius === closedCorners[0] &&
          getComputedStyle(control).borderBottomRightRadius === closedCorners[1],
        'The menu must snap shut and the field regain its rounded corners before shrinking');
        animation.time(widthDuration + segment / 2);
      }
      host.style.top = `${innerHeight - (control.getBoundingClientRect().bottom - host.getBoundingClientRect().top) - 8}px`;
      flushSync(() => control.click());
      check(control.getAttribute('aria-expanded') === 'true' && Math.abs(list.getBoundingClientRect().height - interruptedHeight) < 1,
        'Reopening must continue from the interrupted position');
      flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
      flushSync(() => { animation.pause().time(0); });
      if (control === dropdown) {
        check(!control.style.width, `Closing must release the animated trigger width: ${control.style.width}`);
        const value = control.querySelector<HTMLElement>('.fray-native-dropdown-value');
        check(value && value.scrollWidth <= value.clientWidth + 1,
          `Closing a changed selection must not truncate it: ${value?.scrollWidth}, ${value?.clientWidth}`);
      }
      host.style.top = '50px';
    }
    for (const scale of [0.5, 2]) {
      host.style.transformOrigin = 'top left';
      host.style.transform = `scale(${scale})`;
      const natural = dropdown.offsetWidth;
      flushSync(() => dropdown.click());
      const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
      const animation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === list);
      check(animation, 'Scaled dropdown motion is missing');
      animation.pause().progress(1);
      flushSync(() => dropdown.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
      animation.pause().time(0.0001);
      check(Math.abs(dropdown.offsetWidth - natural) <= 1,
        `Closing at scale ${scale} must return to its natural CSS width: ${dropdown.offsetWidth}, ${natural}`);
      flushSync(() => { animation.time(0); });
    }
    host.style.transform = '';
    for (const delay of [0, 30, 140, 300, 30, 0]) {
      flushSync(() => dropdown.click());
      await new Promise((resolve) => setTimeout(resolve, delay));
      const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
      const next = dropdown.value === 'long' ? 'short' : 'long';
      const option = list?.querySelector<HTMLElement>(`[data-value="${next}"]`);
      check(option, 'Repeated selection option is missing');
      flushSync(() => option.click());
      await new Promise((resolve) => setTimeout(resolve, 400));
      check(!dropdown.style.width,
        `Repeated mouse selection at ${delay}ms must release animated width: ${dropdown.style.width}`);
      const label = dropdown.querySelector<HTMLElement>('.fray-native-dropdown-value');
      check(label && label.scrollWidth <= label.clientWidth + 1,
        `Repeated mouse selection must fit its label: ${label?.scrollWidth}, ${label?.clientWidth}`);
    }
    host.style.top = `${innerHeight - 40}px`;
    host.style.width = '440px';
    flushSync(() => root.render(<NativeColorField label="Motion color" value="#336699"
      modes={['solid']} recentEnabled={false} onChange={() => {}} />));
    const colorTrigger = host.querySelector<HTMLButtonElement>('.fray-color-picker-trigger');
    const colorField = colorTrigger?.closest<HTMLElement>('.fray-native-color-field');
    check(colorTrigger && colorField, 'Motion color field is missing');
    flushSync(() => colorTrigger.click());
    const colorPicker = document.querySelector<HTMLElement>('[aria-label="Motion color picker"]');
    const colorAnimation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === colorPicker);
    check(colorPicker && colorAnimation, 'Motion color picker timeline is missing');
    colorAnimation.pause().progress(1);
    check(colorField.dataset.menuSide === 'above', 'Color picker must open above near the bottom edge');
    check(getComputedStyle(colorPicker).borderTopLeftRadius === getComputedStyle(colorField).borderBottomLeftRadius &&
      getComputedStyle(colorPicker).borderTopRightRadius === getComputedStyle(colorField).borderBottomRightRadius,
    'A picker opening above must match the field’s exposed corner radii');
    host.style.top = '160px';
    flushSync(() => colorTrigger.click());
    colorAnimation.pause().progress(0.5);
    check(colorField.dataset.menuSide === 'above' &&
      Math.abs(colorPicker.getBoundingClientRect().bottom - colorField.getBoundingClientRect().top - 1) < 1,
    'A color picker opened above must close above after its field moves into space below');
    flushSync(() => { colorAnimation.time(0); });
    host.style.top = '50px';
    flushSync(() => colorTrigger.click());
    const fullPicker = document.querySelector<HTMLElement>('[aria-label="Motion color picker"]');
    const fullAnimation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === fullPicker);
    check(fullPicker && fullAnimation, 'Content-sized color picker is missing');
    fullAnimation.pause().progress(1);
    const pickerHeight = fullPicker.scrollHeight + fullPicker.offsetHeight - fullPicker.clientHeight;
    check(colorField.getAttribute('data-menu-side') === 'below' && fullPicker.clientHeight >= fullPicker.scrollHeight - 1,
      'A color picker with room below must open down at its full content height');
    check(getComputedStyle(fullPicker).borderBottomLeftRadius === getComputedStyle(colorField).borderTopLeftRadius &&
      getComputedStyle(fullPicker).borderBottomRightRadius === getComputedStyle(colorField).borderTopRightRadius,
    'A picker opening below must match the field’s exposed corner radii');
    host.style.top = `${innerHeight - colorField.getBoundingClientRect().height - pickerHeight - 20}px`;
    check(colorField.getBoundingClientRect().top > innerHeight - colorField.getBoundingClientRect().bottom,
      'Color picker placement fixture must have more room above than below');
    window.dispatchEvent(new Event('resize'));
    check(colorField.getAttribute('data-menu-side') === 'below' && fullPicker.clientHeight >= fullPicker.scrollHeight - 1,
      'A color picker must prefer below when its full contents fit, even if there is more room above');
    host.style.top = `${innerHeight - colorField.getBoundingClientRect().height - pickerHeight + 30}px`;
    const belowSpace = innerHeight - colorField.getBoundingClientRect().bottom - 8;
    check(belowSpace > 160 && belowSpace < pickerHeight &&
      colorField.getBoundingClientRect().top - 8 >= pickerHeight,
    `Color picker placement fixture must have only partial space below: ${belowSpace}, ${pickerHeight}`);
    window.dispatchEvent(new Event('resize'));
    check(colorField.dataset.menuSide === 'above' && fullPicker.clientHeight >= fullPicker.scrollHeight - 1,
      'The picker must open above when its full contents fit above but not below');
    flushSync(() => colorTrigger.click());
    flushSync(() => { fullAnimation.time(0); });
    host.style.top = '50px';
    host.style.width = '400px';
    flushSync(() => root.render(<>
      <NativeDropdown label="Motion dropdown" value="short" options={options} onChange={() => {}} />
      <NativeDropdown label="Motion fill" value="short" widthMode="fill" options={options} onChange={() => {}} />
      <NativeAutocomplete label="Motion autocomplete" value="Short" options={options.map((option) => option.label)}
        onChange={() => {}} onSelect={() => {}} />
    </>));
    const reducedDropdown = host.querySelector<HTMLButtonElement>('[aria-label="Motion dropdown"]');
    check(reducedDropdown, 'Reduced-motion dropdown is missing');
    window.matchMedia = (query) => query === '(prefers-reduced-motion: reduce)'
      ? Object.create(originalMatchMedia.call(window, query), { matches: { value: true } }) : originalMatchMedia.call(window, query);
    flushSync(() => reducedDropdown.click());
    const reduced = document.getElementById(reducedDropdown.getAttribute('aria-controls') ?? '');
    check(reduced && getComputedStyle(reduced).visibility !== 'hidden' &&
      Number(getComputedStyle(reduced.querySelector<HTMLElement>('.fray-native-menu-content')!).opacity) === 1,
    'Reduced motion must show the finished menu immediately');
    flushSync(() => reducedDropdown.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    check(!reducedDropdown.dataset.menuSide, 'Reduced motion must close the menu immediately');
    window.matchMedia = originalMatchMedia;
    flushSync(() => root.render(<div className="style-editor">
      {[false, true].map((shorthand) => <React.Fragment key={String(shorthand)}>
        <NativeContainer className={`style-editor-property-value${shorthand ? ' style-editor-shorthand-component' : ''}`} data-dropdown-fill="">
          <div className="style-editor-property-input">
            <NativeDropdown label={`Cell dropdown ${shorthand}`} value="short" widthMode="fill" options={options} onChange={() => {}} />
          </div>
        </NativeContainer>
        <NativeContainer className={`style-editor-property-value${shorthand ? ' style-editor-shorthand-component' : ''}`} data-autocomplete-fill="">
          <div className="style-editor-property-input">
            <NativeAutocomplete label={`Cell autocomplete ${shorthand}`} value="Short" widthMode="fill"
              className="style-editor-property-css-input" textFieldVariant="fray-text-field-css"
              options={options.map((option) => option.label)} onChange={() => {}} onSelect={() => {}} />
          </div>
        </NativeContainer>
      </React.Fragment>)}
    </div>));
    const cellControls = host.querySelectorAll<HTMLElement>('.style-editor-property-value [role="combobox"]');
    check(cellControls.length === 4, 'Style Editor menu controls are missing');
    for (const control of cellControls) {
      host.style.top = '50px';
      const cell = control.closest<HTMLElement>('.style-editor-property-value');
      check(cell, 'Menu control has no value container');
      if (control.classList.contains('style-editor-property-css-input')) {
        const fieldWidth = control.getBoundingClientRect().width;
        const cellWidth = cell.clientWidth;
        check(Math.abs(fieldWidth - cellWidth) < 1,
          `CSS autocomplete fields must fill their property value container: ${fieldWidth}, ${cellWidth}`);
      }
      const closed = getComputedStyle(cell);
      const corners = [closed.borderTopLeftRadius, closed.borderTopRightRadius,
        closed.borderBottomLeftRadius, closed.borderBottomRightRadius];
      check(corners.every((corner) => corner !== '0px'), 'Closed value containers must retain rounded corners');
      flushSync(() => control.click());
      const list = document.getElementById(control.getAttribute('aria-controls') ?? '');
      const animation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === list);
      check(list && animation, 'Style Editor menu timeline is missing');
      animation.pause().time(0.06);
      if (control.classList.contains('style-editor-property-css-input'))
        check(Math.abs(list.getBoundingClientRect().width - cell.getBoundingClientRect().width) < 1,
          'CSS autocomplete suggestions must match their property value container width');
      let style = getComputedStyle(cell);
      const joinsRight = Math.abs(list.getBoundingClientRect().right - cell.getBoundingClientRect().right) < 2;
      check(control.dataset.menuSide === 'below' && control.dataset.menuJoin === 'both' &&
        style.borderBottomLeftRadius === '0px' && style.borderBottomRightRadius === (joinsRight ? '0px' : corners[3]) &&
        style.borderTopLeftRadius === corners[0] && style.borderTopRightRadius === corners[1],
      'An unfolding menu below must flatten only the value-container corners it actually touches');
      check(getComputedStyle(list).borderLeftColor === style.borderLeftColor &&
        getComputedStyle(list).borderLeftWidth === style.borderLeftWidth,
      'A property menu must match its visible value-container outline, not the transparent inner field');
      host.style.top = `${innerHeight - (control.getBoundingClientRect().bottom - host.getBoundingClientRect().top) - 8}px`;
      window.dispatchEvent(new Event('resize'));
      style = getComputedStyle(cell);
      check(control.getAttribute('data-menu-side') === 'above' && control.dataset.menuJoin === 'both' &&
        style.borderTopLeftRadius === '0px' && style.borderTopRightRadius === (joinsRight ? '0px' : corners[1]) &&
        style.borderBottomLeftRadius === corners[2] && style.borderBottomRightRadius === corners[3],
      'Repositioning an unfolding menu above must flatten only the value container\'s upper corners');
      flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
      animation.pause().time(0.06);
      check(getComputedStyle(cell).borderTopLeftRadius === '0px', 'Joined corners must remain flat while the menu closes');
      flushSync(() => { animation.time(0); });
      style = getComputedStyle(cell);
      check(!control.dataset.menuOutlineJoin && [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius,
        style.borderBottomRightRadius].every((corner, index) => corner === corners[index]),
      'The value container must restore its original corners when the menu closes');
    }
    flushSync(() => root.render(<div className="style-editor">
      <div className="style-editor-property-line" data-row-selected="true">
        <NativeContainer className="style-editor-property-value" data-dropdown-fill="" data-selected="true">
          <div className="style-editor-property-input">
            <NativeDropdown label="Selection edge dropdown" value="short" widthMode="fill" options={options} onChange={() => {}} />
          </div>
        </NativeContainer>
      </div>
    </div>));
    host.style.top = '50px';
    const edgeControl = host.querySelector<HTMLButtonElement>('[aria-label="Selection edge dropdown"]');
    const edgeCell = edgeControl?.closest<HTMLElement>('.style-editor-property-value');
    const edgeRow = edgeCell?.closest<HTMLElement>('.style-editor-property-line');
    check(edgeControl && edgeCell && edgeRow, 'Selected dropdown edge fixture is missing');
    edgeCell.style.transition = 'none';
    flushSync(() => edgeControl.click());
    const edgeList = document.getElementById(edgeControl.getAttribute('aria-controls') ?? '');
    const edgeAnimation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === edgeList);
    check(edgeList && edgeAnimation, 'Selected dropdown animation is missing');
    edgeAnimation.pause().time(0.06);
    check(edgeControl.dataset.menuSide && getComputedStyle(edgeCell).borderLeftColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(edgeCell).borderRightColor === 'rgb(255, 255, 255)', 'Selected open dropdown edges must be bright');
    edgeCell.dataset.selected = 'false';
    edgeRow.dataset.rowSelected = 'false';
    const deselectedEdges = getComputedStyle(edgeCell);
    check(edgeControl.dataset.menuSide && deselectedEdges.borderLeftColor === deselectedEdges.borderTopColor &&
      deselectedEdges.borderRightColor === deselectedEdges.borderTopColor &&
      deselectedEdges.borderLeftColor !== 'rgb(255, 255, 255)',
    'Deselecting must dim both dropdown edges without waiting for the menu to close');
  } finally {
    window.matchMedia = originalMatchMedia;
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Checks adjoining menu geometry and placement with constrained long option labels.
 * The portaled list must match controls above or below while remaining within the viewport.
 * This moves controls like sliding hinges; see {@link positionNativeMenu}.
 * @returns Completion after popup measurement.
 */
export async function testNativeMenuGeometry(): Promise<void> {
  const listId = 'fray-container-autocomplete-list';
  const previousList = containerVariantHub.current().builtInOverrides.find((item) => item.id === listId)?.styles.default ?? '';
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:40px;left:40px;z-index:999;font:italic 600 15px/1.5 system-ui,sans-serif';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Waits for resize observers and menu layout. @returns Completion after layout. */
  async function settle(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 550));
  }
  try {
    flushSync(() => root.render(<>
      <NativeDropdown label="Geometry dropdown" value="one" widthMode="fill" onChange={() => {}} options={[
        { value: 'one', label: 'One' }, { value: 'long', label: 'A much longer option that needs room' },
      ]} />
      <NativeAutocomplete label="Geometry autocomplete" value="" widthMode="fill" options={['One', 'A much longer suggestion that needs room']} onChange={() => {}} onSelect={() => {}} />
    </>));
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Geometry dropdown"]');
    const input = host.querySelector<HTMLInputElement>('[aria-label="Geometry autocomplete"]');
    check(dropdown && input, 'Geometry controls are missing');
    dropdown.style.fontVariantNumeric = 'tabular-nums';
    input.style.fontVariantNumeric = 'tabular-nums';
    dropdown.style.width = '300px';
    input.style.width = '300px';
    check(getComputedStyle(input).borderTopLeftRadius === '8px' &&
      input.nextElementSibling?.classList.contains('fray-native-menu-indicator'),
    'Autocomplete must have a rounded border and leading indicator');
    for (const control of [dropdown, input]) {
      flushSync(() => control.click());
      await settle();
      const menu = document.getElementById(control.getAttribute('aria-controls') ?? '');
      const option = menu?.querySelector<HTMLElement>('[role="option"]');
      check(menu && control.dataset.menuSide === 'below' && control.dataset.menuJoin === 'both' &&
        menu.dataset.menuJoin === 'both' &&
        getComputedStyle(control).borderBottomLeftRadius === '0px' &&
        getComputedStyle(menu).borderTopLeftRadius === '0px' &&
        Math.abs(menu.getBoundingClientRect().top - control.getBoundingClientRect().bottom + 1) < 1,
      'An aligned menu must join both corners below its control');
      const fieldOutline = getComputedStyle(control);
      const menuOutline = getComputedStyle(menu);
      check(menuOutline.borderLeftColor === fieldOutline.borderLeftColor &&
        menuOutline.borderLeftWidth === fieldOutline.borderLeftWidth &&
        menuOutline.borderLeftStyle === fieldOutline.borderLeftStyle,
      'Default dropdown and autocomplete menu outlines must match their fields');
      check(option && ['font-family', 'font-size', 'font-style', 'font-weight', 'font-variant-numeric', 'line-height']
        .every((property) => getComputedStyle(option).getPropertyValue(property) === getComputedStyle(control).getPropertyValue(property)),
      'Portaled dropdown and autocomplete options must inherit the trigger typography');
      host.style.top = `${innerHeight - host.offsetHeight - 10}px`;
      window.dispatchEvent(new Event('resize'));
      await settle();
      check(control.getAttribute('data-menu-side') === 'above' &&
        getComputedStyle(control).borderTopLeftRadius === '0px' &&
        getComputedStyle(menu).borderBottomLeftRadius === '0px' &&
        Math.abs(menu.getBoundingClientRect().bottom - control.getBoundingClientRect().top - 1) < 1,
      'An aligned menu must join both corners above its control');
      flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      await settle();
      check(!control.dataset.menuSide && !control.dataset.menuJoin, 'Closing a menu must restore rounded corners');
      host.style.top = '40px';
    }
    input.style.width = '90px';
    flushSync(() => input.click());
    await settle();
    const narrowSuggestions = document.getElementById(input.getAttribute('aria-controls') ?? '');
    const longSuggestion = Array.from(narrowSuggestions?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
      .find((option) => option.textContent === 'A much longer suggestion that needs room');
    check(narrowSuggestions && longSuggestion &&
      Math.abs(narrowSuggestions.getBoundingClientRect().width - input.getBoundingClientRect().width) < 1 &&
      input.dataset.menuJoin === 'both' && longSuggestion.scrollWidth > longSuggestion.clientWidth &&
      getComputedStyle(longSuggestion).overflowX === 'hidden',
    'Narrow autocomplete suggestions must match the input and clip long labels');
    flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle();
    dropdown.style.width = '90px';
    flushSync(() => dropdown.click());
    await settle();
    const wideMenu = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
    const longOption = wideMenu?.querySelector<HTMLElement>('[data-value="long"]');
    check(wideMenu && longOption && Math.abs(wideMenu.getBoundingClientRect().width - dropdown.getBoundingClientRect().width) < 1 &&
      dropdown.dataset.menuJoin === 'both' && longOption.scrollWidth > longOption.clientWidth &&
      getComputedStyle(longOption).overflowX === 'hidden',
    'A narrow menu must match its trigger and clip long option labels');
    flushSync(() => containerVariantHub.updateBuiltInState(listId, 'default', 'border-radius: 17px'));
    await settle();
    check(getComputedStyle(wideMenu).borderTopLeftRadius === '0px' &&
      getComputedStyle(wideMenu).borderTopRightRadius === '0px' &&
      getComputedStyle(wideMenu).borderBottomLeftRadius === '17px',
    'Shared list radius edits must remain effective on the non-joining corners');
    host.style.left = `${innerWidth - 100}px`;
    window.dispatchEvent(new Event('resize'));
    await settle();
    check(wideMenu.getBoundingClientRect().right <= innerWidth - 7,
      'A matched menu must remain within the viewport when its control fits');
    dropdown.style.border = '2px solid rgb(12, 34, 56)';
    window.dispatchEvent(new Event('resize'));
    await settle();
    const changedGap = dropdown.dataset.menuSide === 'above'
      ? wideMenu.getBoundingClientRect().bottom - dropdown.getBoundingClientRect().top
      : dropdown.getBoundingClientRect().bottom - wideMenu.getBoundingClientRect().top;
    check(getComputedStyle(wideMenu).borderLeftColor === 'rgb(12, 34, 56)' &&
      getComputedStyle(wideMenu).borderLeftWidth === '2px' &&
      Math.abs(changedGap - 2) < 1,
    'A menu must match a changed field outline and overlap its full border width');
    flushSync(() => containerVariantHub.updateBuiltInState(listId, 'default', 'border: 3px dotted rgb(98, 76, 54)'));
    await settle();
    check(getComputedStyle(wideMenu).borderLeftColor === 'rgb(98, 76, 54)' &&
      getComputedStyle(wideMenu).borderLeftStyle === 'dotted' && getComputedStyle(wideMenu).borderLeftWidth === '3px',
    'Explicit menu border overrides must remain independent of the default field outline');
  } finally {
    flushSync(() => containerVariantHub.updateBuiltInState(listId, 'default', previousList));
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Checks that a menu scrolls in its container without JavaScript following its control.
 * Sticky headers cover the local menu layer like the top sheet on a desk.
 * See {@link NativeDropdown} for one consumer of the shared scroll listener.
 * @returns Completion after each menu has been tested.
 */
export async function testNativeMenuScrolling(): Promise<void> {
  const host = document.createElement('div');
  const unrelated = document.createElement('div');
  host.style.cssText = 'position:fixed;top:80px;left:40px;width:300px;height:300px;overflow:auto;z-index:999';
  document.body.append(host, unrelated);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<><div data-scroll-header style={{ position: 'sticky', top: 0, zIndex: 1, height: 50, background: '#000' }}>Header</div><div style={{ height: 900, paddingTop: 40 }}>
      <NativeDropdown label="Scroll dropdown" value="one" onChange={() => {}} options={[{ value: 'one', label: 'One' }]} />
      <NativeAutocomplete label="Scroll autocomplete" value="" options={['One']} onChange={() => {}} onSelect={() => {}} />
      <NativeColorField label="Scroll color" value="#336699" modes={['solid']} recentEnabled={false} onChange={() => {}} />
    </div></>));
    for (const [label, selector] of [
      ['Scroll dropdown', '[aria-label="Scroll dropdown"][role="listbox"]'],
      ['Scroll autocomplete', '[aria-label="Scroll autocomplete"][role="listbox"]'],
      ['Scroll color:', '[aria-label="Scroll color picker"]'],
    ]) {
      host.scrollTop = 0;
      const control = host.querySelector<HTMLElement>(`[aria-label^="${label}"]`);
      check(control, `${label} control is missing`);
      flushSync(() => control.click());
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
      const menu = document.querySelector<HTMLElement>(selector);
      check(menu, `${label} menu is missing`);
      check(menu.parentElement?.parentElement === host && getComputedStyle(menu).position === 'absolute',
        `${label} menu must belong to the scroll container`);
      const anchor = label === 'Scroll color:' ? control.closest<HTMLElement>('.fray-native-color-field') : control;
      check(anchor, `${label} anchor is missing`);
      const originalRect = anchor.getBoundingClientRect;
      const originalStyle = window.getComputedStyle;
      let measurements = 0;
      let styleReads = 0;
      anchor.getBoundingClientRect = function (): DOMRect { measurements++; return originalRect.call(this); };
      window.getComputedStyle = function (element, pseudo): CSSStyleDeclaration {
        if (element === anchor || element === menu) styleReads++;
        return originalStyle.call(window, element, pseudo);
      };
      try {
        unrelated.dispatchEvent(new Event('scroll'));
        check(measurements === 0 && styleReads === 0, `${label} reacted to an unrelated scroll`);
        host.scrollTop = 35;
        host.dispatchEvent(new Event('scroll'));
        check(measurements === 0 && styleReads === 0, `${label} must scroll without measuring or restyling the control`);
      } finally {
        anchor.getBoundingClientRect = originalRect;
        window.getComputedStyle = originalStyle;
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const bounds = anchor.getBoundingClientRect();
      const menuBounds = menu.getBoundingClientRect();
      const gap = anchor.dataset.menuSide === 'above' ? menuBounds.bottom - bounds.top : menuBounds.top - bounds.bottom;
      check(Math.abs(gap - (anchor.dataset.menuSide === 'above' ? 1 : -1)) < 1,
        `${label} menu did not follow its scrolling control by the next frame`);
      const hostBounds = host.getBoundingClientRect();
      host.scrollTop += menuBounds.top - hostBounds.top - 10;
      const overlap = menu.getBoundingClientRect();
      check(Math.abs(overlap.top - hostBounds.top - 10) < 1 &&
        document.elementFromPoint(overlap.left + 5, hostBounds.top + 15)?.closest('[data-scroll-header]'),
      `${label} menu must scroll underneath the sticky header`);
      flushSync(() => control.click());
      await new Promise<void>((resolve) => setTimeout(resolve, 200));
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    unrelated.remove();
  }
}

/**
 * Verifies that a full-height color picker uses existing panel content for its placement.
 * The picker scrolls with the panel without adding space at its content edge.
 * Like a note attached to a page, it flips when the page ends; see {@link NativeColorField}.
 */
export function testColorPickerContentPlacement(): void {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:50px;left:40px;width:300px;height:250px;overflow:auto;z-index:999';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<div style={{ position: 'relative', height: 1000 }}>
      {[70, 900].map((top) => <div key={top} style={{ position: 'absolute', top, width: '100%' }}>
        <NativeColorField label={`Content color ${top}`} value="linear-gradient(90deg, red, blue)"
          recentEnabled={false} onChange={() => {}} />
      </div>)}
    </div>));
    const originalHeight = host.scrollHeight;
    for (const [top, expected] of [[70, 'below'], [900, 'above']] as const) {
      host.scrollTop = top === 70 ? 0 : 700;
      const trigger = host.querySelector<HTMLButtonElement>(`[aria-label^="Content color ${top}:"]`);
      const field = trigger?.closest<HTMLElement>('.fray-native-color-field');
      check(trigger && field, 'Content placement color field is missing');
      flushSync(() => trigger.click());
      const picker = document.querySelector<HTMLElement>(`[aria-label="Content color ${top} picker"]`);
      const animation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === picker);
      check(picker && animation, 'Content placement picker is missing');
      animation.pause().progress(1);
      const bounds = picker.getBoundingClientRect();
      const contentTop = host.getBoundingClientRect().top + host.clientTop - host.scrollTop;
      check(field.dataset.menuSide === expected && picker.clientHeight >= picker.scrollHeight - 1 &&
        bounds.height > host.clientHeight && host.scrollHeight === originalHeight &&
        bounds.top >= contentTop - 1 && bounds.bottom <= contentTop + originalHeight + 1,
      `Full-height picker must open ${expected} without extending panel content: ${JSON.stringify({
        side: field.dataset.menuSide, height: picker.clientHeight, content: picker.scrollHeight,
        panel: host.clientHeight, scrollHeight: host.scrollHeight, originalHeight,
        top: bounds.top - contentTop, bottom: bounds.bottom - contentTop,
      })}`);
      const before = picker.getBoundingClientRect().height;
      host.scrollTop += top === 70 ? 100 : -100;
      check(Math.abs(picker.getBoundingClientRect().height - before) < 0.1 &&
        picker.clientHeight >= picker.scrollHeight - 1,
      'Scrolling the panel must not crop the color picker');
      flushSync(() => trigger.click());
      flushSync(() => { animation.time(0); });
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts scrollable controls for wheel-driven menu alignment checks.
 * The real input path complements the positioning checks in {@link testNativeMenuScrolling}.
 */
export function mountNativeMenuScrollProbe(): void {
  const host = document.createElement('div');
  host.id = 'menu-scroll-probe';
  host.style.cssText = 'position:fixed;top:80px;left:40px;width:300px;height:300px;overflow:auto;z-index:999;background:#222';
  document.body.appendChild(host);
  const root = createRoot(host);
  menuScrollProbe = { host, root };
  flushSync(() => root.render(<><div style={{ position: 'sticky', top: 0, height: 30, zIndex: 1, background: '#000' }}>Scroll here</div><div style={{ height: 900, paddingTop: 110 }}>
    <NativeDropdown label="Wheel dropdown" value="one" onChange={() => {}} options={[{ value: 'one', label: 'One' }]} />
    <NativeAutocomplete label="Wheel autocomplete" value="" options={['One']} onChange={() => {}} onSelect={() => {}} />
    <NativeColorField label="Wheel color" value="#336699" modes={['solid']} recentEnabled={false} onChange={() => {}} />
  </div></>));
}

/**
 * Removes the wheel-driven menu fixture after its checks.
 * The matching mount is {@link mountNativeMenuScrollProbe}.
 */
export function unmountNativeMenuScrollProbe(): void {
  if (!menuScrollProbe) throw new Error('Menu scroll probe is not mounted.');
  flushSync(() => menuScrollProbe!.root.unmount());
  menuScrollProbe.host.remove();
  menuScrollProbe = undefined;
}

/**
 * Verifies editable dropdowns, keyboard selection, and independently saved variants.
 * The property editor and preview must share a usable, unclipped menu.
 * This exercises the trigger and its portaled choices like two parts of one control; see {@link NativeDropdown}.
 */
export function testDropdownVariants(): void {
  const operations: ComponentVariantOperation[] = [];
  dropdownVariantHub.setSender((operation) => operations.push(operation));
  const load = dropdownVariantHub.loadOperation();
  dropdownVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(dropdownVariantHub.current().ready, 'Older registry did not load dropdown defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  /** Keeps a selected value for the interaction probe. @returns Controlled dropdown and editor. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('one');
    const [values, setValues] = React.useState<string[]>(['one']);
    return <PromptProvider>
      <NativeDropdown label="Live dropdown" value={value} onChange={setValue} options={[
        { value: 'one', label: 'One' }, { value: 'disabled', label: 'Disabled', disabled: true }, { value: 'two', label: 'Two' },
      ]} />
      <NativeDropdown label="Multi dropdown" multiple value={values} onChange={setValues} options={[
        { value: 'one', label: 'One' }, { value: 'disabled', label: 'Disabled', disabled: true }, { value: 'two', label: 'Two' },
      ]} />
      <CompactEditorProbe />
    </PromptProvider>;
  }
  try {
    check(Object.values(builtInDropdownVariants[0].styles).every((styles) => !styles.includes('--fray-dropdown-')),
      'Packaged Dropdown styles must not declare list custom properties');
    flushSync(() => root.render(<Probe />));
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'dropdown');
    const activeComponent = host.querySelector<HTMLButtonElement>('[data-component-editor="dropdown"] [aria-label="Style component"]');
    check(activeComponent && document.activeElement === activeComponent,
      'Switching components must move focus to the newly visible selector');
    const live = host.querySelector<HTMLButtonElement>('[aria-label="Live dropdown"]');
    const multi = host.querySelector<HTMLButtonElement>('[aria-label="Multi dropdown"]');
    const preview = host.querySelector<HTMLButtonElement>('[aria-label="Fray Dropdown Menu Default, Default preview"]');
    check(live && multi && preview, 'Dropdown control or preview is missing');
    check(getComputedStyle(live).borderTopWidth === '1px' && getComputedStyle(live).borderTopLeftRadius === '8px' &&
      getComputedStyle(live).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      live.firstElementChild?.classList.contains('fray-native-menu-indicator'),
    'Default dropdown trigger should have a rounded border and leading indicator');
    flushSync(() => multi.click());
    const multiList = document.getElementById(multi.getAttribute('aria-controls') ?? '');
    check(multiList?.getAttribute('aria-multiselectable') === 'true', 'Multi-select list must expose its selection mode');
    flushSync(() => multi.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    flushSync(() => multi.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    check(multi.getAttribute('aria-expanded') === 'true' && multi.textContent?.includes('One, Two') &&
      multiList.querySelector('[data-value="two"]')?.getAttribute('aria-selected') === 'true',
    'Keyboard selection must add an option without closing the list');
    flushSync(() => multiList.querySelector<HTMLElement>('[data-value="one"]')!.click());
    check(multi.textContent?.includes('Two') && !multi.textContent.includes('One') &&
      multiList.querySelector('[data-value="one"]')?.getAttribute('aria-selected') === 'false',
    'Pointer selection must toggle an existing selection');
    flushSync(() => multiList.querySelector<HTMLElement>('[data-value="disabled"]')!.click());
    check(!multi.textContent?.includes('Disabled'), 'Disabled options must not be selectable');
    flushSync(() => multiList.querySelector<HTMLElement>('[data-value="two"]')!.click());
    check(multi.textContent?.includes('Select') &&
      multiList.querySelectorAll('[aria-selected="true"]').length === 0,
    'Removing the final selection must leave an empty multi-select');
    flushSync(() => multi.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    check(multi.getAttribute('aria-expanded') === 'false' && multi.textContent?.includes('Select'),
      'Escape must close a multi-select without discarding changes');
    flushSync(() => dropdownVariantHub.updateBuiltInState('fray-dropdown-default', 'default',
      'min-width: 123px; --fray-dropdown-list-background: rgb(20, 40, 60)'));
    check(getComputedStyle(live).minWidth === '123px' && getComputedStyle(preview).minWidth === '123px',
      'Dropdown variant edit did not reach both controls');
    flushSync(() => live.click());
    const menu = document.querySelector<HTMLElement>('[role="listbox"][aria-label="Live dropdown"]');
    check(menu && getComputedStyle(menu).backgroundColor === 'rgb(20, 40, 60)',
      'Portaled dropdown list did not inherit editable styling');
    const legacy = [
      'min-width: 123px', '--fray-dropdown-list-background: rgb(30, 50, 70)',
      '--fray-dropdown-list-color: rgb(31, 32, 33)', '--fray-dropdown-list-border: rgb(34, 35, 36)',
      '--fray-dropdown-list-radius: 9px', '--fray-dropdown-list-padding: 7px 8px',
      '--fray-dropdown-list-shadow: 0 1px 2px rgb(1, 2, 3)', '--fray-dropdown-option-padding: 5px 11px',
      '--fray-dropdown-option-color: rgb(37, 38, 39)', '--fray-dropdown-option-highlight: rgb(40, 41, 42)',
      '--fray-dropdown-option-selected: rgb(43, 44, 45)', '--fray-dropdown-option-disabled-opacity: 0.25',
    ].join('; ');
    flushSync(() => dropdownVariantHub.updateBuiltInState('fray-dropdown-default', 'default', legacy));
    const legacySave = operations.at(-1);
    check(legacySave, 'Legacy Dropdown overrides were not saved');
    flushSync(() => {
      dropdownVariantHub.receive({ ...legacySave, error: '' });
      dropdownVariantHub.receive({ ...legacySave, save: false, error: '' });
    });
    const activeOption = menu.querySelector<HTMLElement>('[data-value="one"]');
    const disabledOption = menu.querySelector<HTMLElement>('[data-value="disabled"]');
    check(dropdownVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-dropdown-default')?.styles.default === legacy &&
      getComputedStyle(menu).backgroundColor === 'rgb(30, 50, 70)' && getComputedStyle(menu).color === 'rgb(31, 32, 33)' &&
      getComputedStyle(menu).borderColor === 'rgb(34, 35, 36)' && getComputedStyle(menu).borderRadius === '9px' &&
      getComputedStyle(menu).padding === '7px 8px' && getComputedStyle(menu).boxShadow.includes('rgb(1, 2, 3)') &&
      activeOption && getComputedStyle(activeOption).backgroundColor === 'rgb(40, 41, 42)' &&
      getComputedStyle(activeOption).color === 'rgb(37, 38, 39)' && getComputedStyle(activeOption).padding === '5px 11px' &&
      disabledOption && getComputedStyle(disabledOption).opacity === '0.25',
    'Reloaded legacy Dropdown overrides must retain list and option styling');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    check(document.getElementById(live.getAttribute('aria-activedescendant') ?? '')?.textContent === 'Two' &&
      live.textContent?.includes('Two') &&
      menu.querySelector('[data-value="two"]')?.getAttribute('aria-selected') === 'true' &&
      activeOption.getAttribute('aria-selected') === 'false',
    'Arrow navigation must skip disabled options and immediately move the selected style');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(live.textContent?.includes('Two') && live.getAttribute('aria-expanded') === 'false',
      'Keyboard selection did not commit and close');
    flushSync(() => live.click());
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    check(live.textContent?.includes('Two') && live.getAttribute('aria-expanded') === 'false',
      'Escape did not close without changing the selection');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true })));
    check(live.getAttribute('aria-expanded') === 'true' &&
      document.getElementById(live.getAttribute('aria-activedescendant') ?? '')?.textContent === 'One',
    'Typing did not find and highlight a matching option');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    flushSync(() => dropdownVariantHub.updateBuiltInState('fray-dropdown-default', 'hover', 'opacity: 0.4'));
    const state = host.querySelector<HTMLButtonElement>('[aria-label="Dropdown Menu variant state"]');
    check(state, 'Dropdown state selector is missing');
    selectDropdown(state, 'hover');
    check(getComputedStyle(preview).opacity === '0.4', 'Selected dropdown preview state did not apply');
    flushSync(() => { copy = dropdownVariantHub.copy('fray-dropdown-default', 'Copied dropdown'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).dropdown.variants.some((item: { id: string }) => item.id === copy),
      'Dropdown copy was not included in the shared registry');
    dropdownVariantHub.receive({ ...saved, error: '' });
    dropdownVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => dropdownVariantHub.resetBuiltIn('fray-dropdown-default'));
    check(getComputedStyle(live).minWidth !== '123px' &&
      dropdownVariantHub.current().variants.find((item) => item.id === copy)?.styles.default.includes('123px'),
    'Reset did not preserve the independent dropdown copy');
    const copyHost = document.createElement('div');
    document.body.appendChild(copyHost);
    const copyRoot = createRoot(copyHost);
    try {
      flushSync(() => copyRoot.render(<NativeDropdown label="Legacy dropdown copy" variant={copy}
        value="one" onChange={() => {}} options={[{ value: 'one', label: 'One' }]} />));
      const copyTrigger = copyHost.querySelector<HTMLButtonElement>('[aria-label="Legacy dropdown copy"]');
      check(copyTrigger, 'Copied Dropdown trigger is missing');
      flushSync(() => { live.click(); copyTrigger.click(); });
      const copyList = document.getElementById(copyTrigger.getAttribute('aria-controls') ?? '');
      const resetList = document.getElementById(live.getAttribute('aria-controls') ?? '');
      check(copyList && resetList && getComputedStyle(copyList).backgroundColor === 'rgb(30, 50, 70)' &&
        getComputedStyle(resetList).backgroundColor === 'rgb(34, 34, 34)' &&
        getComputedStyle(copyList.querySelector<HTMLElement>('[role="option"]')!).backgroundColor === 'rgb(40, 41, 42)',
      'Copied legacy Dropdown overrides must remain independent after the built-in is reset');
      flushSync(() => live.click());
    } finally {
      flushSync(() => copyRoot.unmount());
      copyHost.remove();
    }
    const reset = operations.at(-1);
    check(reset, 'Dropdown reset was not saved');
    dropdownVariantHub.receive({ ...reset, error: '' });
    dropdownVariantHub.receive({ ...reset, save: false, contents: '{"version":1,"variants":[],"dropdown":{}}', error: '' });
    check(!dropdownVariantHub.current().ready && dropdownVariantHub.current().error.includes('Invalid'),
      'Malformed dropdown registry did not surface an error');
    dropdownVariantHub.receive({ ...reset, save: false, error: '' });
  } finally {
    if (copy && dropdownVariantHub.current().variants.some((item) => item.id === copy))
      flushSync(() => dropdownVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) dropdownVariantHub.receive({ ...last, error: '' });
    dropdownVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies Color Field variants, matching picker outlines, persistence, reset, and the interactive editor preview.
 * The editable trigger and actual property controls share one registry.
 * This compares both surfaces like two uses of one style card; see {@link NativeColorField}.
 */
export function testColorFieldVariants(): void {
  const operations: ComponentVariantOperation[] = [];
  colorFieldVariantHub.setSender((operation) => operations.push(operation));
  const load = colorFieldVariantHub.loadOperation();
  colorFieldVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(colorFieldVariantHub.current().ready, 'Older registry did not load Color Field defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  try {
    flushSync(() => root.render(<PromptProvider>
      <div className="style-editor-property-input">
        <NativeColorField label="Live color" value="#33669980" onChange={() => {}} modes={['solid']} />
      </div>
      <div className="style-editor"><div className="style-editor-property-line">
        <NativeContainer className="style-editor-property-value" data-color-fill="" data-selected="false">
          <div className="style-editor-property-input">
            <NativeColorField label="Property color" value="#336699" onChange={() => {}} modes={['solid']} />
          </div>
        </NativeContainer>
      </div></div>
      <CompactEditorProbe />
    </PromptProvider>));
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'color-field');
    const live = host.querySelector<HTMLButtonElement>('[aria-label^="Live color:"]')?.closest<HTMLElement>('.fray-native-color-field');
    const preview = host.querySelector<HTMLButtonElement>('[aria-label^="Fray Color Field Default, Default preview:"]')
      ?.closest<HTMLElement>('.fray-native-color-field');
    const propertyField = host.querySelector<HTMLButtonElement>('[aria-label^="Property color:"]')
      ?.closest<HTMLElement>('.fray-native-color-field');
    const propertyCell = propertyField?.closest<HTMLElement>('.style-editor-property-value');
    check(live && preview && propertyField && propertyCell, 'Color Field control or preview is missing');
    propertyField.style.transition = 'none';
    check(getComputedStyle(live).height === '32px', 'Color Field default height changed');
    flushSync(() => colorFieldVariantHub.updateBuiltInState('fray-color-field-default', 'default',
      'height: 43px; background: rgb(12, 34, 56); border: 2px solid rgb(78, 90, 123); border-radius: 13px 15px 17px 19px'));
    check(getComputedStyle(live).height === '43px' && getComputedStyle(preview).height === '43px',
      'Color Field edit did not reach the live control and preview');
    check(getComputedStyle(propertyField).backgroundColor === 'rgb(12, 34, 56)' &&
      getComputedStyle(propertyField).borderTopColor === 'rgb(78, 90, 123)' &&
      getComputedStyle(propertyCell).borderTopColor === 'rgba(0, 0, 0, 0)',
    'Property color fields must retain their variant background and border without an extra container border');
    propertyCell.style.transition = 'none';
    propertyCell.dataset.selected = 'true';
    check(getComputedStyle(propertyField).backgroundColor === 'rgb(12, 34, 56)' &&
      getComputedStyle(propertyField).borderTopColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(propertyCell).borderTopColor === 'rgb(255, 255, 255)',
    'Selecting a color property must preserve its background and show only the selection border');
    const propertyLine = propertyCell.closest<HTMLElement>('.style-editor-property-line');
    check(propertyLine, 'Property color row is missing');
    for (const [selected, rowSelected] of [[false, false], [true, false], [true, true]]) {
      propertyCell.dataset.selected = String(selected);
      propertyLine.dataset.rowSelected = String(rowSelected);
      flushSync(() => propertyField.querySelector<HTMLButtonElement>('.fray-color-picker-trigger')!.click());
      const picker = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Property color picker"]');
      const animation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === picker);
      check(picker && animation, 'Property color picker timeline is missing');
      animation.pause().time(0.06);
      const outline = getComputedStyle(selected ? propertyCell : propertyField);
      const pickerStyle = getComputedStyle(picker);
      const expectedBorderColor = selected && outline.borderTopColor === 'rgba(0, 0, 0, 0)'
        ? 'rgb(255, 255, 255)' : outline.borderTopColor;
      check(pickerStyle.borderTopColor === expectedBorderColor &&
        pickerStyle.borderTopWidth === outline.borderTopWidth && pickerStyle.borderTopStyle === outline.borderTopStyle,
      'The color picker must match the visible field or selected-property outline');
      const fieldStyle = getComputedStyle(propertyField);
      const above = propertyField.dataset.menuSide === 'above';
      check((above ? pickerStyle.borderTopLeftRadius : pickerStyle.borderBottomLeftRadius) ===
        (above ? fieldStyle.borderBottomLeftRadius : fieldStyle.borderTopLeftRadius) &&
        (above ? pickerStyle.borderTopRightRadius : pickerStyle.borderBottomRightRadius) ===
        (above ? fieldStyle.borderBottomRightRadius : fieldStyle.borderTopRightRadius),
      'The picker must retain the color field’s outer radii when its property row is selected');
      if (rowSelected) check((above ? outline.borderBottomLeftRadius : outline.borderTopLeftRadius) === '0px' &&
        (above ? pickerStyle.borderTopLeftRadius : pickerStyle.borderBottomLeftRadius) !== '0px',
      'A square selected-row outline must not square the picker’s exposed corner');
      const outlineBounds = (selected ? propertyCell : propertyField).getBoundingClientRect();
      const pickerBounds = picker.getBoundingClientRect();
      const overlap = propertyField.dataset.menuSide === 'above'
        ? pickerBounds.bottom - outlineBounds.top : outlineBounds.bottom - pickerBounds.top;
      check(Math.abs(pickerBounds.left - outlineBounds.left) < 0.1 &&
        Math.abs(pickerBounds.right - outlineBounds.right) < 0.1 &&
        Math.abs(overlap - Number.parseFloat(outline.borderTopWidth)) < 1,
      `Color picker edges must align with the visible outline: ${JSON.stringify({
        selected, left: pickerBounds.left - outlineBounds.left, right: pickerBounds.right - outlineBounds.right, overlap,
      })}`);
      flushSync(() => picker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      flushSync(() => { animation.time(0); });
    }
    flushSync(() => colorFieldVariantHub.updateBuiltInState('fray-color-field-default', 'hover', 'opacity: 0.4'));
    const state = host.querySelector<HTMLButtonElement>('[aria-label="Color Field variant state"]');
    check(state, 'Color Field state selector is missing');
    selectDropdown(state, 'hover');
    check(getComputedStyle(preview).opacity === '0.4', 'Selected Color Field preview state was not applied');
    flushSync(() => { copy = colorFieldVariantHub.copy('fray-color-field-default', 'Copied color field'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).colorField.variants.some((variant: { id: string }) => variant.id === copy),
      'Color Field copy was not included in the shared registry');
    colorFieldVariantHub.receive({ ...saved, error: '' });
    colorFieldVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => colorFieldVariantHub.resetBuiltIn('fray-color-field-default'));
    check(getComputedStyle(live).height === '32px' &&
      colorFieldVariantHub.current().variants.find((variant) => variant.id === copy)?.styles.default.includes('43px'),
    'Color Field reset did not preserve the independent copy');
    const reset = operations.at(-1);
    check(reset, 'Color Field reset was not saved');
    colorFieldVariantHub.receive({ ...reset, error: '' });
    colorFieldVariantHub.receive({ ...reset, save: false, contents: '{"version":1,"variants":[],"colorField":{}}', error: '' });
    check(!colorFieldVariantHub.current().ready && colorFieldVariantHub.current().error.includes('Invalid'),
      'Malformed Color Field registry did not surface an error');
    colorFieldVariantHub.receive({ ...reset, save: false, error: '' });
    check(colorFieldVariantHub.current().ready, 'Valid Color Field registry did not recover');
  } finally {
    if (copy && colorFieldVariantHub.current().variants.some((variant) => variant.id === copy))
      flushSync(() => colorFieldVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) colorFieldVariantHub.receive({ ...last, error: '' });
    colorFieldVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Exercises responsive channels, format menus, and remembered keyword colors.
 * The stored note is reloaded after unmount to represent an application restart.
 * See {@link NativeColorField} for the shared control.
 */
export function testResponsiveColorField(): void {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'frayBridge');
  const listeners = new Set<(id: string, format: 'rgb' | 'hsl') => void>();
  let menu: { id: string; format: 'rgb' | 'hsl' } | undefined;
  const bridge: Pick<FrayBridge, 'onColorFieldFormat' | 'showColorFieldFormatMenu'> = {
    onColorFieldFormat: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    showColorFieldFormatMenu: (id, format) => { menu = { id, format }; },
  };
  Object.defineProperty(window, 'frayBridge', { configurable: true, value: bridge });
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:40px;left:40px;width:120px;font:15px/1.5 system-ui,sans-serif';
  document.body.appendChild(host);
  const root = createRoot(host);
  const key = JSON.stringify(['button', 'variant', 'hover', 'color']);
  const otherKey = JSON.stringify(['button', 'variant', 'default', 'color']);
  let value = '#33669980';
  let stored = '';
  /** Renders a controlled field backed by a serialized color note. @returns Test color field. */
  function Probe(): React.JSX.Element {
    const [current, setCurrent] = React.useState(value);
    const [document, setDocument] = React.useState(stored);
    return <NativeColorField label="Responsive color" value={current} keywords={[{ value: 'inherit', label: 'inherit' }]}
      rememberedColor={parseComparisonColors(document).get(key)}
      onRememberColor={(next) => {
        const colors = new Map(parseComparisonColors(document));
        colors.set(key, next);
        stored = serializeComparisonDrafts(parseComparisonDrafts(document), document, colors);
        setDocument(stored);
      }}
      onChange={(next) => { value = next; setCurrent(next); }} modes={['solid']} recentEnabled={false} />;
  }
  try {
    flushSync(() => root.render(<Probe />));
    const field = host.querySelector<HTMLElement>('.fray-native-color-field');
    const trigger = field?.querySelector<HTMLButtonElement>('.fray-color-picker-trigger');
    check(field && trigger && !field.querySelector('input'), 'Color fields must show a preview without inline channels');
    const additionalHost = document.createElement('div');
    document.body.appendChild(additionalHost);
    const additionalRoot = createRoot(additionalHost);
    try {
      flushSync(() => additionalRoot.render(<>{Array.from({ length: 12 }, (_, index) =>
        <NativeColorField key={index} label={`Additional color ${index}`} value="#123456" onChange={() => {}} />)}</>));
      const fields = Array.from(additionalHost.querySelectorAll<HTMLElement>('.fray-native-color-field'));
      check(fields.length === 12 && listeners.size === 1,
        `Color fields must share one format listener, not ${listeners.size}`);
      const target = fields[5];
      flushSync(() => { for (const listener of listeners) listener(target.dataset.colorMenuId!, 'hsl'); });
      check(target.dataset.colorFormat === 'hsl' && field.dataset.colorFormat === 'rgb' &&
        fields.filter((item) => item !== target).every((item) => item.dataset.colorFormat === 'rgb'),
      'A format response must update only its matching field');
      flushSync(() => additionalRoot.render(<>{Array.from({ length: 6 }, (_, index) =>
        <NativeColorField key={index} label={`Additional color ${index}`} value="#123456" onChange={() => {}} />)}</>));
      check(listeners.size === 1, 'Unmounting some color fields must retain the shared listener');
      flushSync(() => { for (const listener of listeners) listener(fields[8].dataset.colorMenuId!, 'hsl'); });
      check(target.dataset.colorFormat === 'hsl' && field.dataset.colorFormat === 'rgb',
        'A response for an unmounted field must not affect surviving fields');
    } finally {
      flushSync(() => additionalRoot.unmount());
      additionalHost.remove();
    }
    check(listeners.size === 1, 'The format listener must remain while a field is mounted');
    const indicator = trigger.querySelector<HTMLElement>('.fray-native-menu-indicator');
    const keywordIndicator = field.querySelector<HTMLElement>('.fray-native-dropdown .fray-native-menu-indicator');
    check(indicator && keywordIndicator && ['width', 'height', 'transform'].every((property) =>
      getComputedStyle(indicator).getPropertyValue(property) === getComputedStyle(keywordIndicator).getPropertyValue(property)),
    'Color picker chevrons must match dropdown chevrons');
    const closedTransform = getComputedStyle(indicator).transform;
    host.style.width = '200px';
    host.style.width = '340px';
    flushSync(() => trigger.click());
    check(getComputedStyle(indicator).transform !== closedTransform, 'The color picker chevron must reflect its open state');
    const hex = document.querySelector<HTMLInputElement>('.fray-native-color-picker [aria-label="Responsive color hex"]');
    check(hex?.value === '#336699', 'The color field must show its hexadecimal channels');
    const hexLabel = hex.closest('.fray-color-picker-hex-row')?.querySelector('span');
    check(hexLabel && getComputedStyle(hexLabel).userSelect === 'none', 'The HEX label must not be selectable');
    check(hex.dataset.frayVariant === 'fray-text-field-default' && getComputedStyle(hex).color === 'rgb(138, 138, 138)' &&
      getComputedStyle(hex).borderTopStyle === 'solid', 'HEX must use a dim default Text Field');
    const marker = document.querySelector<HTMLElement>('.fray-color-picker-area > span');
    const picker = hex.closest<HTMLElement>('.fray-native-color-picker');
    check(marker && picker && getComputedStyle(marker).width === getComputedStyle(picker).getPropertyValue('--fray-gradient-stop-size').trim() &&
      getComputedStyle(marker).height === getComputedStyle(marker).width && getComputedStyle(marker).borderTopWidth === '1px',
    'The saturation marker must match the gradient stop outline size');
    const formatDropdown = document.querySelector<HTMLButtonElement>('[aria-label="Responsive color channel format"]');
    const alphaControl = document.querySelector<HTMLElement>('[aria-label="Responsive color opacity"]');
    check(formatDropdown && alphaControl && formatDropdown.textContent?.includes('RGB') &&
      hex.closest('.fray-color-picker-hex-row') &&
      alphaControl.closest('.fray-color-picker-row') === formatDropdown.parentElement,
    'RGB and opacity must accompany the separate HEX field');
    const pickerAnimation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === picker);
    check(pickerAnimation, 'Color picker animation is missing');
    pickerAnimation.progress(1);
    hex.style.transition = 'none';
    flushSync(() => hex.focus());
    check(getComputedStyle(hex).color === 'rgb(255, 255, 255)' && getComputedStyle(hex).borderTopColor === 'rgb(255, 255, 255)',
      `The HEX field must brighten when focused: ${getComputedStyle(hex).color}, ${getComputedStyle(hex).borderTopColor}, ${hex.matches(':focus')}`);
    editText(hex, '#123456');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase() === '#12345680', `Hex edits must preserve opacity: ${value}`);
    flushSync(() => hex.focus());
    editText(hex, 'fed');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase() === '#ffeedd80' && hex.value.toLowerCase() === '#ffeedd',
      `Typed HEX without a hash must normalize and preserve opacity: ${value}, ${hex.value}`);
    for (const [text, expected] of [
      ['abc', '#aabbcc80'], ['aabbcc', '#aabbcc80'], ['abc8', '#aabbcc88'], ['12345640', '#12345640'],
    ]) {
      flushSync(() => { hex.focus(); hex.select(); });
      const clipboard = new DataTransfer();
      clipboard.setData('text/plain', text);
      const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard });
      flushSync(() => hex.dispatchEvent(paste));
      check(paste.defaultPrevented && hex.value === `#${text}`, `Pasting ${text} must add the hash immediately: ${hex.value}`);
      flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
      check(value.toLowerCase() === expected, `Pasting ${text} must apply the color and opacity: ${value}`);
    }
    flushSync(() => hex.focus());
    editText(hex, 'bad12');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(hex.getAttribute('aria-invalid') === 'true' && value.toLowerCase() === '#12345640',
      'Invalid HEX must remain editable without changing the color');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => hex.focus());
    editText(hex, '#12345640');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase() === '#12345640' && String(alphaControl.textContent) === '25%',
      `Eight-digit HEX must update opacity: ${value}, ${alphaControl.textContent}, ${hex.value}`);
    flushSync(() => hex.focus());
    editText(hex, '#abc8');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase() === '#aabbcc88' && String(alphaControl.textContent) === '53%',
      `Four-digit HEX must update opacity: ${value}, ${alphaControl.textContent}, ${hex.value}`);
    flushSync(() => hex.focus());
    editText(hex, 'rgba(18, 52, 86, 0.5)');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase() === '#12345680' && String(alphaControl.textContent) === '50%',
      `RGBA input must update color and opacity: ${value}, ${alphaControl.textContent}, ${hex.value}`);
    flushSync(() => field.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    check(menu?.format === 'rgb', 'The color format context menu did not open');
    flushSync(() => { for (const listener of listeners) listener(menu!.id, 'rgb'); });
    const redButton = document.querySelector<HTMLButtonElement>('.fray-native-color-picker [aria-label="Responsive color red"]');
    check(redButton?.textContent === '18', 'RGB format must expose the red channel as Scrollable Text');
    check(document.querySelector('[aria-label="Responsive color hex"]') &&
      redButton.closest('.fray-color-picker-row') === formatDropdown.parentElement &&
      alphaControl.closest('.fray-color-picker-row') === formatDropdown.parentElement,
    'RGB channels and opacity must remain visible alongside HEX');
    flushSync(() => redButton.click());
    const red = document.querySelector<HTMLInputElement>('.fray-native-color-picker input[aria-label="Responsive color red"]');
    check(red, 'RGB Scrollable Text must allow typing');
    editText(red, '128');
    flushSync(() => red.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase().startsWith('#80') || /^rgba?\(128[, ]/.test(value), `Editing an RGB channel must update the color: ${value}`);
    const opacityButton = document.querySelector<HTMLButtonElement>('.fray-native-color-picker button[aria-label="Responsive color opacity"]');
    check(opacityButton && opacityButton.classList.contains('fray-scrubbing-value'), 'Opacity must use Scrollable Text');
    flushSync(() => opacityButton.click());
    const opacity = document.querySelector<HTMLInputElement>('.fray-native-color-picker input[aria-label="Responsive color opacity"]');
    check(opacity, 'Opacity input is missing');
    editText(opacity, '70%');
    flushSync(() => opacity.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.includes('0.7') || value.toLowerCase().endsWith('b3'), 'Editing opacity must update the color alpha');
    flushSync(() => { for (const listener of listeners) listener(menu!.id, 'hsl'); });
    check(document.querySelector('.fray-native-color-picker [aria-label="Responsive color hue channel"]') &&
      document.querySelector('.fray-native-color-picker [aria-label="Responsive color saturation"]'),
      'HSL format must expose hue and saturation');
    selectDropdown(formatDropdown, 'rgb');
    const selectedHex = document.querySelector<HTMLInputElement>('[aria-label="Responsive color hex"]');
    check(selectedHex && formatDropdown.textContent?.includes('RGB') &&
      !document.querySelector('[aria-label="Responsive color hue channel"]'),
    'Switching to RGB must retain the separate HEX field');
    flushSync(() => selectedHex.focus());
    editText(selectedHex, '#fedcba');
    flushSync(() => selectedHex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(value.toLowerCase() === '#fedcbab3', `HEX edits after switching formats must preserve opacity: ${value}`);
    flushSync(() => trigger.click());
    const beforeKeyword = value;
    const keywords = field.querySelector<HTMLButtonElement>('[aria-label="Responsive color keywords"]');
    check(keywords, 'Color keyword menu is missing');
    check(getComputedStyle(keywords).borderTopStyle === 'none' &&
      getComputedStyle(keywords).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(keywords).paddingLeft === '0px',
    'The color keyword chevron must not have a separate container');
    flushSync(() => keywords.click());
    const keywordList = document.getElementById(keywords.getAttribute('aria-controls') ?? '');
    const keywordOption = keywordList?.querySelector<HTMLElement>('[role="option"]');
    check(keywordOption && ['font-family', 'font-size', 'font-weight', 'font-variant-numeric', 'line-height']
      .every((property) => getComputedStyle(keywordOption).getPropertyValue(property) === getComputedStyle(keywords).getPropertyValue(property)),
    'Color keyword options must use the same typography as their dropdown trigger');
    flushSync(() => keywords.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    selectDropdown(keywords, 'inherit');
    check(value === 'inherit' && parseComparisonColors(stored).get(key) === beforeKeyword &&
      field.hasAttribute('data-color-keyword') && getComputedStyle(keywords).borderTopStyle === 'none',
    'Selecting a keyword must save the custom color');
    const savedColors = new Map(parseComparisonColors(stored));
    savedColors.set(otherKey, '#ff0000');
    stored = serializeComparisonDrafts(parseComparisonDrafts(stored), stored, savedColors);
    check(parseComparisonColors(stored).get(key) === beforeKeyword && parseComparisonColors(stored).get(otherKey) === '#ff0000',
      'Remembered colors must stay independent across property states');
    const withRecent = JSON.stringify({ ...JSON.parse(stored), recentColors: ['#ff0000', '#12345680'] });
    const retainedRecent = serializeComparisonDrafts(parseComparisonDrafts(withRecent), withRecent);
    check(parseRecentColors(retainedRecent).join(',') === '#ff0000,#12345680' &&
      parseComparisonColors(retainedRecent).get(key) === beforeKeyword,
    'Updating property drafts must retain the shared recent palette and remembered colors');
    let invalidRecentRejected = false;
    try { parseRecentColors('{"version":1,"recentColors":["not-a-color"]}'); } catch { invalidRecentRejected = true; }
    check(invalidRecentRejected, 'Malformed recent colors must be reported rather than silently discarded');
    flushSync(() => root.render(<React.Fragment />));
    flushSync(() => root.render(<Probe />));
    const restored = host.querySelector<HTMLElement>('.fray-native-color-field');
    const swatch = restored?.querySelector<HTMLButtonElement>('button:not(.fray-native-dropdown)');
    check(restored?.hasAttribute('data-color-keyword') && swatch && parseComparisonColors(stored).get(key) === beforeKeyword,
      'A reloaded keyword field must retain its own custom color');
    flushSync(() => swatch.click());
    check(value === beforeKeyword && !restored?.hasAttribute('data-color-keyword'),
      'Clicking the dimmed swatch must restore the remembered custom color');
    flushSync(() => root.render(null));
    check(Number(listeners.size) === 0, 'The shared format listener must be removed after the last field unmounts');
    flushSync(() => root.render(<Probe />));
    check(listeners.size === 1, 'A later color field must reinstall the format listener');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    if (descriptor) Object.defineProperty(window, 'frayBridge', descriptor);
    else Reflect.deleteProperty(window, 'frayBridge');
  }
}

/**
 * Exercises the shared recent palette through the Engine-backed workbench boundary.
 * A saved snapshot is loaded again to represent a fresh renderer session.
 * See {@link NativeColorField} for the picker that consumes the palette.
 * @returns A promise that resolves after the palette interactions finish.
 */
export async function testSharedRecentColors(): Promise<void> {
  const edits: StyleWorkbenchEdit[] = [];
  styleWorkbenchHub.initialize(initialStyleWorkbenchColumns);
  styleWorkbenchHub.reset();
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders two independently controlled fields sharing the workbench palette. @returns Test fields. */
  function Probe(): React.JSX.Element {
    const [first, setFirst] = React.useState('#11223380');
    const [second, setSecond] = React.useState('#ffffff');
    return <>
      <NativeColorField label="Recent first" value={first} modes={['solid']} onChange={setFirst} />
      <NativeColorField label="Recent second" value={second} modes={['solid']} onChange={setSecond} />
    </>;
  }
  try {
    flushSync(() => root.render(<Probe />));
    const first = host.querySelector<HTMLButtonElement>('[aria-label^="Recent first:"]');
    check(first, 'First recent-color field is missing');
    flushSync(() => first.click());
    flushSync(() => first.click());
    check(edits.length === 0, 'Opening and closing an unchanged picker must not save a recent color');
    flushSync(() => first.click());
    const hex = document.querySelector<HTMLInputElement>('[aria-label="Recent first hex"]');
    check(hex, 'Recent-color hex input is missing');
    flushSync(() => hex.focus());
    editText(hex, '#445566');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(edits.length === 0, 'Changing a color must not update recent colors while the picker is open');
    flushSync(() => hex.focus());
    editText(hex, '#abcdef');
    flushSync(() => hex.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(edits.length === 0, 'Further color changes must not save intermediate recent colors');
    flushSync(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    const saved = edits.at(-1);
    check(saved && parseRecentColors(saved.drafts)[0].toLowerCase() === '#abcdef80',
      'Closing a changed picker must send its final color to the Engine with alpha preserved');
    flushSync(() => styleWorkbenchHub.announce({ ...saved, error: '' }));
    flushSync(() => root.render(<React.Fragment />));
    styleWorkbenchHub.reset();
    styleWorkbenchHub.announce({ columns: saved.columns, drafts: saved.drafts, epoch: 1, edit: 0, error: '' });
    flushSync(() => root.render(<Probe />));
    const second = host.querySelector<HTMLButtonElement>('[aria-label^="Recent second:"]');
    check(second, 'Second recent-color field is missing');
    flushSync(() => second.click());
    await new Promise((resolve) => setTimeout(resolve, 200));
    const recent = document.querySelector<HTMLButtonElement>('[aria-label="Recent color #abcdef80"]');
    check(recent, 'Saved recent colors must be shared with another field after reload');
    const picker = recent.closest<HTMLElement>('.fray-native-color-picker');
    check(picker, 'Recent color picker is missing');
    const recentRow = picker.querySelector<HTMLElement>('[aria-label="Recent second recent colors"]');
    const themeRow = picker.querySelector<HTMLElement>('[aria-label="Recent second theme colors"]');
    check(recentRow && themeRow && recentRow.contains(recent) && recentRow.querySelector('.fray-color-picker-empty-swatch') &&
      themeRow.querySelector('.fray-color-picker-empty-swatch') && !themeRow.querySelector('button') &&
      picker.textContent?.includes('Recent') && picker.textContent?.includes('Theme'),
    'Recent and Theme palettes must include labeled empty slots without interactive theme colors');
    const empty = themeRow.querySelector<HTMLElement>('.fray-color-picker-empty-swatch');
    check(empty && getComputedStyle(recent).borderTopStyle === 'none' && getComputedStyle(empty).borderTopStyle === 'none',
      'Color presets and empty palette slots must not have borders');
    recentRow.style.width = '120px';
    const narrow = recent.getBoundingClientRect();
    recentRow.style.width = '360px';
    const wide = recent.getBoundingClientRect();
    recentRow.style.width = '';
    check(wide.width > narrow.width && narrow.height === 16 && wide.height === 16,
      'Recent color slots must stretch in width while retaining their height');
    flushSync(() => recent.click());
    check(host.querySelector('[aria-label^="Recent second: #abcdef80"]'),
      'Choosing a shared recent color must update the second field');
    check(edits.at(-1) === saved, 'Selecting a recent color must not save it again before closing the picker');
    const last = edits.at(-1);
    if (last && last !== saved) flushSync(() => styleWorkbenchHub.announce({ ...last, error: '' }));
    const manyColors = Array.from({ length: 18 }, (_, index) => `#${index.toString(16).padStart(6, '0')}`);
    const current = styleWorkbenchHub.current();
    const drafts = JSON.stringify({ ...JSON.parse(current.drafts), recentColors: manyColors });
    flushSync(() => styleWorkbenchHub.update(current.columns, drafts));
    recentRow.style.width = '120px';
    const allRecent = recentRow.querySelectorAll<HTMLButtonElement>('button');
    check(allRecent.length === 6 && [...allRecent].every((item, index) =>
      item.getAttribute('aria-label') === `Recent color ${manyColors[index]}`) &&
      parseRecentColors(styleWorkbenchHub.current().drafts).length === manyColors.length,
    'Only the six newest recent colors should be displayed without deleting older saved colors');
    recentRow.style.width = '';
    const expanded = edits.at(-1);
    if (expanded) flushSync(() => styleWorkbenchHub.announce({ ...expanded, error: '' }));
    styleWorkbenchHub.setSender(null);
    flushSync(() => second.click());
    check(host.querySelector('[role="alert"]')?.textContent?.includes('Style workbench messaging is unavailable'),
      'A recent-color save failure must remain visible after the picker closes');
    let recovery = 0;
    styleWorkbenchHub.setSender((edit) => edits.push(edit));
    styleWorkbenchHub.setRequester((id = 0) => { recovery = id; });
    flushSync(() => styleWorkbenchHub.retry());
    const retained = styleWorkbenchHub.current();
    flushSync(() => styleWorkbenchHub.announce({ columns: retained.columns, drafts: retained.drafts,
      epoch: retained.epoch, edit: 0, snapshotId: recovery, error: '' }));
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.setRequester(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Mounts color fields for pointer and picker-mode interaction.
 * The recorded callbacks distinguish live movement from completed changes.
 * See {@link NativeColorField} for the controlled value contract.
 * @param initialGradient Initial gradient value.
 */
export function mountColorFieldProbe(initialGradient = 'linear-gradient(90deg, red, blue)'): void {
  const host = document.createElement('div');
  host.id = 'color-field-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:999;background:#000;padding:40px;font:italic 15px/1.6 monospace';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds color values and callback counts for the interaction probe. @returns Test fields. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('#33669980');
    const [gradient, setGradient] = React.useState(initialGradient);
    const [live, setLive] = React.useState(0);
    const [commits, setCommits] = React.useState(0);
    return <div data-live={live} data-commits={commits} data-value={value} data-gradient={gradient}>
      <NativeContainer id="color-picker-list-reference" variant="fray-container-autocomplete-list">Menu</NativeContainer>
      <NativeColorField label="Solid probe" value={value} modes={['solid']} recentEnabled={false}
        onLiveChange={() => setLive((count) => count + 1)}
        onChange={(next) => { setValue(next); setCommits((count) => count + 1); }} />
      <NativeColorField label="Gradient probe" value={gradient} recentEnabled={false} onChange={setGradient} />
    </div>;
  }
  colorFieldProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Verifies that an open color picker follows the shared menu Container and its field's font.
 * The portaled picker should receive registry updates like a dropdown list; see {@link NativeColorField}.
 */
export function testColorPickerContainer(): void {
  const picker = document.querySelector<HTMLElement>('.fray-native-color-picker');
  const reference = document.querySelector<HTMLElement>('#color-picker-list-reference');
  const field = document.querySelector<HTMLElement>('#color-field-probe .fray-native-color-field');
  check(picker && reference && field, 'Color picker or menu reference is missing');
  check(picker.dataset.frayVariant === 'fray-container-autocomplete-list',
    'Color picker must use the shared dropdown list Container variant');
  check(getComputedStyle(picker).borderLeftColor === getComputedStyle(field).borderLeftColor &&
    getComputedStyle(picker).borderLeftWidth === getComputedStyle(field).borderLeftWidth &&
    getComputedStyle(picker).borderLeftStyle === getComputedStyle(field).borderLeftStyle,
  'The default color picker outline must match its field');
  check(['font-family', 'font-size', 'font-style', 'font-weight', 'line-height'].every((property) =>
    getComputedStyle(picker).getPropertyValue(property) === getComputedStyle(field).getPropertyValue(property)) &&
    getComputedStyle(picker).backgroundColor === getComputedStyle(reference).backgroundColor &&
    getComputedStyle(picker).color === getComputedStyle(reference).color,
  `Color picker must match the field font and shared menu Container: ${JSON.stringify({
    pickerFont: getComputedStyle(picker).font, fieldFont: getComputedStyle(field).font,
    pickerBackground: getComputedStyle(picker).backgroundColor, referenceBackground: getComputedStyle(reference).backgroundColor,
    pickerColor: getComputedStyle(picker).color, referenceColor: getComputedStyle(reference).color,
  })}`);
  const original = containerVariantHub.current().builtInOverrides
    .find((item) => item.id === 'fray-container-autocomplete-list')?.styles.default ?? '';
  const operations: ComponentVariantOperation[] = [];
  containerVariantHub.setSender((operation) => operations.push(operation));
  try {
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-autocomplete-list', 'default',
      'background: rgb(17, 34, 51); color: rgb(221, 204, 187); font-family: serif'));
    check(getComputedStyle(picker).backgroundColor === 'rgb(17, 34, 51)' &&
      getComputedStyle(picker).backgroundColor === getComputedStyle(reference).backgroundColor &&
      getComputedStyle(picker).color === getComputedStyle(reference).color &&
      getComputedStyle(picker).fontFamily === getComputedStyle(reference).fontFamily,
    'Color picker must respond to edits of the shared menu Container variant');
  } finally {
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-autocomplete-list', 'default', original));
    const restored = operations.at(-1);
    if (restored) containerVariantHub.receive({ ...restored, error: '' });
    containerVariantHub.setSender(null);
  }
}

/**
 * Removes the isolated color field probe and any open picker.
 * Later probes need a clear page; see {@link mountColorFieldProbe}.
 */
export function unmountColorFieldProbe(): void {
  if (!colorFieldProbe) throw new Error('Color Field probe is not mounted.');
  flushSync(() => colorFieldProbe!.root.unmount());
  colorFieldProbe.host.remove();
  colorFieldProbe = undefined;
}

/**
 * Checks Icon Button variants in the editor and their live controls.
 * The registry must preserve separate built-ins and copies across saves.
 * This compares a live control with its style card; see {@link StyleEditorFront}.
 */
export function testIconButtonVariants(): void {
  const operations: ComponentVariantOperation[] = [];
  iconButtonVariantHub.setSender((operation) => operations.push(operation));
  const load = iconButtonVariantHub.loadOperation();
  iconButtonVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(iconButtonVariantHub.current().ready && iconButtonVariantHub.current().variants.length === 5,
    'An older registry must load Icon Button defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  try {
    flushSync(() => root.render(<PromptProvider>
      <NativeIconButton variant="fray-icon-button-panel" aria-label="Live icon">+</NativeIconButton>
      <CompactEditorProbe />
    </PromptProvider>));
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'icon-button');
    const live = host.querySelector<HTMLButtonElement>('[aria-label="Live icon"]');
    const preview = host.querySelector<HTMLButtonElement>('[aria-label="Fray Icon Button Panel, Default preview"]');
    check(live && preview, 'Icon Button live control or preview is missing');
    check(getComputedStyle(live).width === '28px' && getComputedStyle(live).height === '36px',
      'Panel icon button did not retain its dimensions');
    check(getComputedStyle(preview.querySelector('svg')!).fontSize === '19px',
      'Panel icon preview did not use the variant icon size');
    flushSync(() => iconButtonVariantHub.updateBuiltInState('fray-icon-button-panel', 'default', 'width: 43px'));
    check(getComputedStyle(live).width === '43px' && getComputedStyle(preview).width === '43px',
      'Icon Button edit did not reach the live control and preview');
    flushSync(() => { copy = iconButtonVariantHub.copy('fray-icon-button-panel', 'Copied icon button'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).iconButton.variants.some((variant: { id: string }) => variant.id === copy),
      'Icon Button copy was not included in the shared registry');
    iconButtonVariantHub.receive({ ...saved, error: '' });
    iconButtonVariantHub.receive({ ...saved, save: false, error: '' });
    check(iconButtonVariantHub.current().variants.some((variant) => variant.id === copy), 'Icon Button copy did not reload');
    flushSync(() => iconButtonVariantHub.resetBuiltIn('fray-icon-button-panel'));
    check(getComputedStyle(live).width === '28px' &&
      iconButtonVariantHub.current().variants.find((variant) => variant.id === copy)?.styles.default.includes('43px'),
    'Reset did not restore the built-in independently of its copy');
    const reset = operations.at(-1);
    check(reset, 'Icon Button reset was not saved');
    iconButtonVariantHub.receive({ ...reset, error: '' });
    iconButtonVariantHub.receive({ ...reset, save: false, contents: '{"version":1,"variants":[],"iconButton":{}}', error: '' });
    check(!iconButtonVariantHub.current().ready && iconButtonVariantHub.current().error.includes('Invalid'),
      'Malformed Icon Button data did not surface an error');
    iconButtonVariantHub.receive({ ...reset, save: false, error: '' });
    check(iconButtonVariantHub.current().ready, 'Valid Icon Button registry did not recover');
  } finally {
    if (copy && iconButtonVariantHub.current().variants.some((variant) => variant.id === copy))
      flushSync(() => iconButtonVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) iconButtonVariantHub.receive({ ...last, error: '' });
    iconButtonVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts the existing slider-with-value composition for real range input.
 * The workbench keeps the bar and Scrollable Text synchronized; see {@link FraySlider}.
 */
export function mountSliderProbe(): void {
  const host = document.createElement('div');
  host.id = 'slider-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;padding:100px';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the test value like a caller. @returns Controlled slider and value. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('40%');
    return <div style={{ width: 240 }}><FraySlider variant="bar-value" aria-label="Slider probe"
      value={value} rules={{ units: ['%'], min: 0, max: 100, step: 1 }} onValueChange={setValue} />
      <div style={{ marginTop: 30 }}><NativeSlider aria-label="Unfilled slider probe" value={40} strip={false} onValueChange={() => {}} /></div>
    </div>;
  }
  sliderProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated slider workbench.
 * Subsequent probes need an unobstructed document; see {@link mountSliderProbe}.
 */
export function unmountSliderProbe(): void {
  if (!sliderProbe) throw new Error('Slider probe is not mounted.');
  flushSync(() => sliderProbe!.root.unmount());
  sliderProbe.host.remove();
  sliderProbe = undefined;
}

/**
 * Mounts a controlled Scrollable Text value for real pointer and keyboard input.
 * The isolated workbench verifies the same control used in the Style Editor; see {@link NativeScrollableText}.
 */
export function mountScrollableTextProbe(): void {
  const host = document.createElement('div');
  host.id = 'scrollable-text-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;padding:100px';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the test value like a caller of the control. @returns Controlled Scrollable Text. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('50px');
    return <NativeScrollableText aria-label="Scrubbing probe" value={value}
      rules={{ units: ['px', '%'], min: 0, max: 100, step: 1 }} onChange={setValue} />;
  }
  scrollableProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Exercises drag and click on the isolated value, whose hidden Electron window cannot reliably retain pointer capture.
 * The same synthetic-pointer setup is used by existing Style Editor tests; see {@link mountScrollableTextProbe}.
 */
export async function scrubScrollableTextProbe(): Promise<void> {
  const button = scrollableProbe?.host.querySelector<HTMLButtonElement>('button');
  check(button, 'Scrollable Text button is missing');
  button.setPointerCapture = () => {};
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 10 })));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 1, clientX: 18 })));
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 18 })));
  check(button.textContent === '58px', `Dragging Scrollable Text did not increase its value: ${button.textContent}`);
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: 10 })));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 3, buttons: 1, clientX: 200 })));
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3, clientX: 200 })));
  check(String(button.textContent) === '100px', 'Dragging Scrollable Text must respect the maximum');
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 10 })));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: 10 })));
  const input = scrollableProbe?.host.querySelector<HTMLInputElement>('input');
  check(input && input.selectionStart === 0 && input.selectionEnd === 5,
    'Clicking Scrollable Text did not select its value for editing');
}

/**
 * Removes the isolated Scrollable Text test workbench.
 * The following probes must not inherit its controls; see {@link mountScrollableTextProbe}.
 */
export function unmountScrollableTextProbe(): void {
  if (!scrollableProbe) throw new Error('Scrollable Text probe is not mounted.');
  flushSync(() => scrollableProbe!.root.unmount());
  scrollableProbe.host.remove();
  scrollableProbe = undefined;
}

/**
 * Mounts an interactive preview with distinct state styles for real Chromium input.
 * The selected state and physical interactions must combine without changing saved variant behavior.
 * This supplies a small test workbench; see {@link NativeComponentEditor}.
 * @returns Nothing.
 */
export function mountInteractivePreviewProbe(): void {
  buttonVariantHub.setSender(() => {});
  const id = buttonVariantHub.copy('fray-button-medium', `Preview probe ${crypto.randomUUID()}`);
  const variant = buttonVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Interactive preview variant is missing');
  buttonVariantHub.update(id, variant.name, {
    ...variant.styles,
    default: `${variant.styles.default}; transition: none; background: rgb(10, 10, 10)`,
    hover: 'background: rgb(30, 40, 50)',
    pressed: 'opacity: .3',
    focused: 'border-left-color: rgb(1, 200, 3)',
    keyboardFocus: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'interactive-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor />
  </PromptProvider></NotificationProvider>));
  const inputs = host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input');
  flushSync(() => {
    for (const input of inputs) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
  const state = host.querySelector<HTMLButtonElement>('[aria-label="Button variant state"]');
  check(state, 'Interactive preview state selector is missing');
  const preview = host.querySelector<HTMLButtonElement>('.fray-native-button-preview');
  check(preview, 'Interactive preview is missing');
  host.dataset.activations = '0';
  preview.addEventListener('click', () => { host.dataset.activations = String(Number(host.dataset.activations) + 1); });
}

/**
 * Removes the isolated interactive preview and its temporary registry entry.
 * Probe changes must not affect later component tests.
 * This clears the test workbench; see {@link mountInteractivePreviewProbe}.
 */
export function unmountInteractivePreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Interactive preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  buttonVariantHub.remove(probe.id);
  buttonVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts a Status Icon preview with distinct interaction styles.
 * The sample must respond to real input as well as the editor's selected state.
 * This supplies an isolated workbench; see {@link NativeComponentEditor}.
 */
export function mountStatusIconPreviewProbe(): void {
  statusIconVariantHub.setSender(() => {});
  const id = statusIconVariantHub.copy('fray-status-icon-default', `Status preview ${crypto.randomUUID()}`);
  const variant = statusIconVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Status preview variant is missing');
  statusIconVariantHub.update(id, variant.name, {
    ...variant.styles, default: `${variant.styles.default}; width: 30px; height: 30px; background: rgb(10, 10, 10)`,
    hover: 'background: rgb(30, 40, 50)', pressed: 'opacity: .3', focused: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'status-icon-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor component="status-icon" />
  </PromptProvider></NotificationProvider>));
  flushSync(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input')) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
}

/**
 * Removes the isolated Status Icon preview and its temporary variant.
 * Test edits must not affect later component probes.
 * This clears the workbench; see {@link mountStatusIconPreviewProbe}.
 */
export function unmountStatusIconPreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Status Icon preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  statusIconVariantHub.remove(probe.id);
  statusIconVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts a Process Indicator preview with distinct live interaction styles.
 * The sample must respond to actual pointer and focus input as well as a selected state.
 * This supplies an isolated workbench; see {@link NativeComponentEditor}.
 */
export function mountProcessIndicatorPreviewProbe(): void {
  processIndicatorVariantHub.setSender(() => {});
  const id = processIndicatorVariantHub.copy('fray-process-indicator-engine', `Process preview ${crypto.randomUUID()}`);
  const variant = processIndicatorVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Process preview variant is missing');
  processIndicatorVariantHub.update(id, variant.name, {
    ...variant.styles, default: `${variant.styles.default}; width: 40px`,
    hover: 'width: 50px', focused: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'process-indicator-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor component="process-indicator" />
  </PromptProvider></NotificationProvider>));
  flushSync(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input')) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
}

/**
 * Removes the isolated Process Indicator preview and its temporary variant.
 * Test edits must not affect later component probes.
 * This clears the workbench; see {@link mountProcessIndicatorPreviewProbe}.
 */
export function unmountProcessIndicatorPreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Process Indicator preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  processIndicatorVariantHub.remove(probe.id);
  processIndicatorVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts a Link preview with distinct live interaction styles.
 * Actual pointer and focus input must apply the same styles as the selected state.
 * This supplies an isolated workbench; see {@link NativeComponentEditor}.
 */
export function mountLinkPreviewProbe(): void {
  linkVariantHub.setSender(() => {});
  const id = linkVariantHub.copy('fray-link-default', `Link preview ${crypto.randomUUID()}`);
  const variant = linkVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Link preview variant is missing');
  linkVariantHub.update(id, variant.name, {
    ...variant.styles, default: `${variant.styles.default}; color: rgb(10, 10, 10)`,
    hover: 'color: rgb(30, 40, 50)', focused: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'link-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor component="link" />
  </PromptProvider></NotificationProvider>));
  flushSync(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input')) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
}

/**
 * Removes the isolated Link preview and its temporary variant.
 * Test edits must not affect later component probes.
 * This clears the workbench; see {@link mountLinkPreviewProbe}.
 */
export function unmountLinkPreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Link preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  linkVariantHub.remove(probe.id);
  linkVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts hover and click menus with multiple independently clickable items.
 * Real pointer and keyboard input must be able to reach them after they unfurl.
 * This supplies an isolated interaction fixture; see {@link NativeStatusIconMenu}.
 */
export function mountStatusMenuProbe(): void {
  const host = document.createElement('div');
  host.id = 'status-menu-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  host.dataset.activations = '0';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id: '' };
  /** Records an item activation. */
  function activate(): void { host.dataset.activations = String(Number(host.dataset.activations) + 1); }
  flushSync(() => root.render(<>
    <div style={{ position: 'absolute', top: 100, left: 250 }}>
      <NativeStatusIconMenu presentation="beside" triggerLabel="Hover menu">
        <button type="button" onClick={activate}>Hover first</button>
        <button type="button" onClick={activate}>Hover second</button>
      </NativeStatusIconMenu>
    </div>
    <div style={{ position: 'absolute', top: 200, left: 250 }}>
      <NativeStatusIconMenu presentation="beside" activation="click" triggerLabel="Click menu">
        <button type="button" onClick={activate}>Click first</button>
        <button type="button" onClick={activate}>Click second</button>
      </NativeStatusIconMenu>
    </div>
  </>));
}

/**
 * Removes the isolated status menu interaction fixture.
 * Temporary React roots must not affect later component probes.
 * This clears the workbench; see {@link mountStatusMenuProbe}.
 */
export function unmountStatusMenuProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Status menu interaction probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  interactivePreviewProbe = undefined;
}

/**
 * Exercises the native Style Editor and its shared variant registry.
 * The workbench must keep previews and saved edits synchronized; see {@link NativeComponentEditor}.
 * @returns Probe completion.
 */
export async function testStyleEditor(): Promise<void> {
  testBackgroundLayerModel();
  testBackgroundLayerBoard();
  testBackgroundSlotDocuments();
  await testNativeDragDropList();
  const restoreBridge = installPropertyMenuProbe();
  testPanelFullscreenContext();
  testWorkbenchRecovery();
  const panelHost = document.createElement('div');
  panelHost.style.cssText = 'height: 300px; width: 480px;';
  document.body.appendChild(panelHost);
  const panelRoot = createRoot(panelHost);
  try {
    const kind = panelKindOf(styleEditorPanelType);
    check(kind.canFlip === false && !kind.back, 'Style Editor must not expose the removed MUI stylesheet');
    flushSync(() => panelRoot.render(<NotificationProvider><PromptProvider>
      <Panel title={kind.title('Style Editor')} showMenu={kind.showMenu} canFlip={kind.canFlip}
        front={<CompactEditorProbe />} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
        onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
    </PromptProvider></NotificationProvider>));
    const panel = panelHost.querySelector<HTMLElement>('.panel')!;
    const consoleSearch = document.querySelector<HTMLElement>('[aria-label="Search console"]');
    const older = document.querySelector<HTMLElement>('.console-older:not(.console-scroll-down)');
    const scrollDown = document.querySelector<HTMLElement>('.console-scroll-down');
    check(consoleSearch && older && scrollDown, 'Console controls are missing');
    const consolePanel = consoleSearch.closest<HTMLElement>('.panel');
    const consoleEntries = consolePanel?.querySelector<HTMLElement>('.console-entries');
    const consoleFooter = consolePanel?.querySelector<HTMLElement>('.console-footer');
    const consoleTitle = consolePanel?.querySelector<HTMLElement>('.panel-title');
    check(consoleEntries && consoleFooter && consoleTitle &&
      getComputedStyle(consoleTitle).paddingTop === '16px' && getComputedStyle(consoleTitle).paddingLeft === '16px' &&
      getComputedStyle(consoleEntries).paddingLeft === '16px' && getComputedStyle(consoleEntries).paddingRight === '16px' &&
      getComputedStyle(consoleEntries).paddingBottom === '8px' &&
      getComputedStyle(consoleFooter).paddingLeft === '16px' && getComputedStyle(consoleFooter).paddingRight === '16px' &&
      getComputedStyle(consoleFooter).paddingBottom === '16px',
    'Console title and content must have 16px edge spacing and 8px below the entries');
    check(older.classList.contains('fray-native-button') && scrollDown.classList.contains('fray-native-button'),
      'Console controls must use native buttons');
    check(older.dataset.frayVariant === 'fray-button-contained-medium' &&
      scrollDown.dataset.frayVariant === 'fray-button-contained-medium',
    'Console paging controls must use the contained medium button variant');
    check(getComputedStyle(scrollDown).position === 'absolute' &&
      getComputedStyle(scrollDown).pointerEvents === 'none' && scrollDown.getAttribute('tabindex') === '-1',
    'Hidden Scroll down must remain a noninteractive overlay');
    const variantOperations: ComponentVariantOperation[] = [];
    buttonVariantHub.setSender((operation) => { variantOperations.push(operation); });
    let variantLoad = buttonVariantHub.loadOperation();
    buttonVariantHub.receive({ ...variantLoad, epoch: 1, error: '' });
    testBackgroundLayerCoordination(variantOperations);
    await testBackgroundLayerEditor(variantOperations);
    variantLoad = buttonVariantHub.loadOperation();
    const retiredHeader = {
      id: 'fray-container-style-editor-header',
      styles: { default: 'background: rgb(1, 2, 3)', enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '' },
    };
    const retiredRegistry = JSON.stringify({ version: 1, variants: [],
      container: { version: 1, variants: [], builtins: [retiredHeader] } });
    containerVariantHub.receive({ ...variantLoad, contents: retiredRegistry, epoch: 1, error: '' });
    check(containerVariantHub.current().ready &&
      !containerVariantHub.current().variants.some((variant) => variant.id === retiredHeader.id) &&
      containerVariantHub.current().builtInOverrides.some((item) => item.id === retiredHeader.id),
    'Retired header overrides must load without exposing the removed variant');
    containerVariantHub.updateBuiltInState('fray-container-notification', 'default', 'background: rgb(4, 5, 6)');
    const retiredSave = variantOperations[variantOperations.length - 1];
    const savedRetired = JSON.parse(retiredSave.contents).container.builtins
      .find((item: { id: string }) => item.id === retiredHeader.id);
    check(JSON.stringify(savedRetired) === JSON.stringify(retiredHeader), 'Unrelated saves must preserve retired overrides');
    containerVariantHub.receive({ ...retiredSave, error: '' });
    containerVariantHub.receive({ ...retiredSave, save: false, error: '' });
    check(containerVariantHub.current().ready &&
      containerVariantHub.current().builtInOverrides.some((item) => item.id === retiredHeader.id),
    'Retired overrides must survive a registry reload');
    for (const invalid of [
      { ...retiredHeader, id: 'fray-container-unrecognized' },
      { ...retiredHeader, styles: { ...retiredHeader.styles, default: 'not-a-css-property: value' } },
    ]) {
      const contents = JSON.stringify({ version: 1, variants: [],
        container: { version: 1, variants: [], builtins: [invalid] } });
      containerVariantHub.receive({ ...retiredSave, contents, save: false, error: '' });
      check(!containerVariantHub.current().ready && containerVariantHub.current().error.includes('Invalid'),
        'Unknown overrides and invalid retired declarations must remain rejected');
    }
    containerVariantHub.receive({ ...retiredSave, contents: variantLoad.contents, save: false, error: '' });
    check(containerVariantHub.current().ready, 'The original registry must reload after compatibility checks');
    const previousButtonOverride = buttonVariantHub.current().builtInOverrides
      .find((item) => item.id === 'fray-button-contained-medium')?.styles.default ?? '';
    const previousTransition = scrollDown.style.transition;
    scrollDown.style.transition = 'none';
    const consolePosition = getComputedStyle(scrollDown).position;
    const consoleWidth = scrollDown.getBoundingClientRect().width;
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-contained-medium', 'default', 'background-color: rgb(17, 34, 51)'));
    check(getComputedStyle(scrollDown).position === consolePosition && consolePosition === 'absolute' &&
      Math.abs(scrollDown.getBoundingClientRect().width - consoleWidth) < 1 &&
      getComputedStyle(scrollDown).backgroundColor === 'rgb(17, 34, 51)',
    'A button color override changed the Console overlay layout or did not reach the button');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-contained-medium', 'default', previousButtonOverride));
    scrollDown.style.transition = previousTransition;
    testSparseBuiltInOverrides();
    testBuiltInCustomPropertyRemoval(variantOperations);
    testSeverityVariantProperties(variantOperations);
    await testResponsiveWorkbench();
    await testPropertyContainerHeights();
    styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
    try {
      await testStyleEditorHeaderControl();
      await testWorkspacePreviewMinimum();
    } finally {
      styleWorkbenchHub.reset();
    }
    testComparisonProperties(variantOperations, variantLoad.contents);
    testSelectedPropertyScrubbing(variantOperations);
    testComparisonPreviews();
    check(statusIconVariantHub.current().ready &&
      statusIconVariantHub.current().variants.some((variant) => variant.id === 'fray-status-icon-default'),
    'Older registries without Status Icon data must load the packaged default');
    check(statusIconMenuVariantHub.current().ready &&
      statusIconMenuVariantHub.current().variants.some((variant) => variant.id === 'fray-status-icon-menu-default'),
    'Older registries without Status Icon Menu data must load the packaged default');
    check(processIndicatorVariantHub.current().ready &&
      processIndicatorVariantHub.current().variants.length === 5,
    'Process Indicator registry must load its five packaged variants');
    check(linkVariantHub.current().ready &&
      linkVariantHub.current().variants.some((variant) => variant.id === 'fray-link-default'),
    'Older registries without Link data must load the packaged default');
    check(textFieldVariantHub.current().ready && textFieldVariantHub.current().variants.length === 4,
      'Older registries without Text Field data must load all three packaged variants');
    check(scrollableTextVariantHub.current().ready &&
      scrollableTextVariantHub.current().variants.some((variant) => variant.id === 'fray-scrollable-text-default'),
    'Older registries must load the packaged Scrollable Text default');
    check(sliderVariantHub.current().ready && sliderVariantHub.current().variants.some((variant) => variant.id === 'fray-slider-default'),
      'Older registries must load the packaged Slider default');
    check(!panel.querySelector('[aria-label="Button editor"]') && !panel.querySelector('[aria-label="Search style parameters"]'),
      'The production Style Editor should open native variants without an MUI switch');
    const native = panel.querySelector<HTMLElement>('.style-editor-native');
    check(native && native.querySelectorAll('.style-editor-native-variant').length === 3,
      'Native editor did not show the built-in variants');
    panelHost.style.height = '700px';
    panelHost.style.width = '700px';
    const previews = Array.from(native.querySelectorAll<HTMLElement>('.style-editor-native-preview-item'));
    const previewArea = native.querySelector<HTMLElement>('.style-editor-native-preview');
    const widthRow = native.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"]');
    check(previews.length === 3 && previewArea && widthRow, 'Native preview or property rows are missing');
    check(previews.every((preview) => preview.getBoundingClientRect().width > 0) &&
      Math.abs(previews[0].getBoundingClientRect().top - previews[1].getBoundingClientRect().top) < 1,
    'Wide, tall panels should show previews side by side');
    const previewLabel = previews[0].querySelector<HTMLElement>(':scope > .fray-native-text');
    const labeledPreview = previews[0].querySelector<HTMLElement>('.fray-native-button-preview');
    check(previewLabel && labeledPreview &&
      Math.abs(labeledPreview.getBoundingClientRect().top - previewLabel.getBoundingClientRect().bottom - 16) < 1 &&
      previews[0].getBoundingClientRect().bottom - labeledPreview.getBoundingClientRect().bottom >= 15.5,
    'Labeled previews must retain at least 16px above and below the component');
    const widthValues = Array.from(widthRow.querySelectorAll<HTMLElement>('.style-editor-property-value'));
    check(widthValues.every((value) => value.getBoundingClientRect().width > 0) &&
      Math.abs(widthValues[0].getBoundingClientRect().top - widthValues[1].getBoundingClientRect().top) < 1,
    'Wide, tall panels should show property columns side by side');
    const nativeContent = native.querySelector<HTMLElement>('.style-editor-native-content');
    const header = native.querySelector<HTMLElement>('.style-editor-native-header');
    const toolbar = native.querySelector<HTMLElement>('.style-editor-native-toolbar');
    check(nativeContent && header && toolbar && header.contains(toolbar) && header.contains(previewArea),
      'Style Editor controls and preview must share a header');
    const contentBounds = nativeContent.getBoundingClientRect();
    const headerBounds = header.getBoundingClientRect();
    const headerStyle = getComputedStyle(header);
    check(Math.abs(headerBounds.top - contentBounds.top) < 1 &&
      Math.abs(headerBounds.left - contentBounds.left) < 1 && Math.abs(headerBounds.right - contentBounds.right) < 1 &&
      headerStyle.borderTopWidth === '0px' && headerStyle.borderLeftWidth === '0px' &&
      headerStyle.borderRightWidth === '0px' && headerStyle.borderBottomWidth === '1px',
    'Header should meet the scroll area edges without doubling the panel border');
    nativeContent.scrollTop = nativeContent.scrollHeight;
    check(Math.abs(header.getBoundingClientRect().top - nativeContent.getBoundingClientRect().top) < 1 &&
      toolbar.getBoundingClientRect().top >= header.getBoundingClientRect().top &&
      previewArea.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom,
    'Header controls and preview should remain visible while scrolling through properties');
    nativeContent.scrollTop = 0;
    const widthOverhead = panelHost.clientWidth - native.clientWidth;
    panelHost.style.width = `${widthOverhead + 561}px`;
    check(native.clientWidth > 560 && previews.every((preview) => preview.getBoundingClientRect().width > 0) &&
      Math.abs(previews[0].getBoundingClientRect().top - previews[2].getBoundingClientRect().top) < 1,
    'All three preview columns should fit just above the narrow breakpoint');
    panelHost.style.width = `${widthOverhead + 560}px`;
    check(native.clientWidth === 560 && previews.filter((preview) => preview.getBoundingClientRect().width > 0).length === 1,
      'The narrow preview should start at the 560px editor width');
    panelHost.style.width = '390px';
    check(previews.filter((preview) => preview.getBoundingClientRect().width > 0).length === 1 &&
      widthValues[1].getBoundingClientRect().top > widthValues[0].getBoundingClientRect().top,
    'Narrow, tall panels should show one preview and stacked values');
    flushSync(() => widthValues[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(previews[0].getBoundingClientRect().width > 0 && previews[1].getBoundingClientRect().width === 0,
      `Narrow preview did not follow the hovered variant: ${previews.map((preview) => `${preview.dataset.active}:${preview.getBoundingClientRect().width}`).join(',')}`);
    flushSync(() => widthValues[0].dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    check(previews[0].getBoundingClientRect().width > 0, 'Narrow preview did not retain the last hovered variant');
    const previewFocus = widthValues[2];
    check(previewFocus && getComputedStyle(previewFocus).display !== 'none', 'Keyboard preview control is missing');
    flushSync(() => previewFocus.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    check(previews[2].getBoundingClientRect().width > 0, 'Narrow preview did not follow keyboard focus');
    const previewToggle = native.querySelector<HTMLButtonElement>('.style-editor-native-preview-toggle');
    check(previewToggle && previewToggle.getAttribute('aria-expanded') === 'true', 'Preview toggle is missing');
    flushSync(() => previewToggle.click());
    check(previewToggle.textContent === 'Show preview' && previews.every((preview) => preview.getBoundingClientRect().width === 0),
      'Hiding the preview did not leave a way to restore it');
    panelHost.style.width = '700px';
    check(previews.every((preview) => preview.getBoundingClientRect().width > 0),
      'Hiding the narrow preview should not hide wide previews');
    panelHost.style.width = '390px';
    check(previews.every((preview) => preview.getBoundingClientRect().width === 0),
      'Narrow preview visibility should survive resizing');
    flushSync(() => previewToggle.click());
    check(previews[2].getBoundingClientRect().width > 0, 'Restoring the preview lost the last focused variant');
    panelHost.style.width = '700px';
    const heightOverhead = panelHost.clientHeight - native.clientHeight;
    panelHost.style.height = `${heightOverhead + 241}px`;
    check(Math.abs(native.clientHeight - 241) < .1 && getComputedStyle(previewArea).display !== 'none',
      'The tall layout should remain active above the height breakpoint');
    panelHost.style.height = `${heightOverhead + 240}px`;
    const compactProperty = native.querySelector<HTMLButtonElement>('[aria-label="Compact property"]');
    const compactCategory = native.querySelector<HTMLButtonElement>('[aria-label="Compact property category"]');
    const compactVariant = native.querySelector<HTMLButtonElement>('[aria-label="Compact variant"]');
    check(compactProperty && compactCategory && compactVariant &&
      native.clientHeight === 240 && getComputedStyle(previewArea).display === 'none' && compactProperty.getBoundingClientRect().width > 0,
    'Wide, short panels should show compact property selectors instead of previews');
    check(widthValues.every((value) => value.getBoundingClientRect().width > 0) &&
      compactVariant.getBoundingClientRect().width === 0,
    'Wide, short panels should retain all variant columns');
    selectDropdown(compactProperty, 'height');
    check(widthRow.getBoundingClientRect().height === 0 &&
      native.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"]')?.textContent?.includes('Height'),
    'Compact property selection did not change the visible row');
    selectDropdown(compactCategory, 'Background');
    check(dropdownOptions(compactProperty).some((option) => option.value === 'background-image'),
      'The compact category selector did not expose background properties');
    selectDropdown(compactCategory, 'Dimensions');
    check(compactProperty.value === 'height', 'Compact property choice should survive switching categories');
    panelHost.style.width = '390px';
    check(compactVariant.getBoundingClientRect().width > 0, 'Narrow, short panels need a variant selector');
    const heightValues = Array.from(native.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
    check(heightValues.filter((value) => value.getBoundingClientRect().width > 0).length === 1 &&
      heightValues[2].getBoundingClientRect().width > 0, 'Narrow, short panels should show only the selected variant');
    selectDropdown(compactVariant, 'fray-button-small');
    check(heightValues[0].getBoundingClientRect().width > 0 && heightValues[2].getBoundingClientRect().width === 0,
      'Compact variant selection did not change the visible field');
    panelHost.style.height = '700px';
    check(previews[0].getBoundingClientRect().width > 0 &&
      native.querySelector<HTMLElement>('.style-editor-property-row')!.getBoundingClientRect().height > 0,
      'Growing the panel did not restore the full layout and selected preview');
    panelHost.style.width = '230px';
    const management = native.querySelector<HTMLDetailsElement>('.style-editor-native-management');
    check(nativeContent && management, 'Native editor management is missing');
    management.open = true;
    check(nativeContent.scrollWidth <= nativeContent.clientWidth + 1, 'Variant management overflows a narrow panel');
    check(header.scrollHeight > header.clientHeight, 'Expanded management should scroll inside the constrained sticky header');
    header.scrollTop = header.scrollHeight;
    check(header.scrollTop > 0, 'Expanded header controls should remain reachable');
    management.open = false;
    header.scrollTop = 0;
    panelHost.style.width = '480px';
    const visibleInputs = native.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input');
    check(visibleInputs.length === 9 && Array.from(visibleInputs).every((input, index) => input.checked === (index < 3)),
      'The existing three built-ins should remain visible while six new presets are available');
    flushSync(() => visibleInputs[2].click());
    check(native.querySelectorAll('.style-editor-native-variant').length === 2, 'Visible variant selection did not update');
    const builtInCss = native.querySelector<HTMLTextAreaElement>('[aria-label="Fray Button Medium Default CSS"]');
    check(builtInCss && !builtInCss.readOnly && builtInCss.value === '', 'Built-in overrides should be editable');
    const builtInWidth = propertyCssInput(native, 'Fray Button Medium width');
    check(builtInWidth && !builtInWidth.disabled, 'Built-in property control should be editable');
    const containedWidths = [getComputedStyle(older).width, getComputedStyle(scrollDown).width];
    editText(builtInWidth, '101px');
    check(buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('101px'),
      'Built-in property edit was not saved as an override');
    resetProperty(native, 'Fray Button Medium width');
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium'),
      'Resetting a built-in property did not remove its override');
    editText(builtInWidth, '102px');
    editText(builtInCss, 'color: rgb(17, 18, 19); width: 102px');
    check(buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('17, 18, 19'),
      'Built-in state CSS overrides were not saved');
    check(getComputedStyle(older).width === containedWidths[0] && getComputedStyle(scrollDown).width === containedWidths[1],
      'Outlined button edits must not change the contained Console controls');
    editText(builtInCss, 'width: invalid-value');
    check(builtInCss.getAttribute('aria-invalid') === 'true' &&
      buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('102px'),
      'Invalid built-in CSS must remain a draft without replacing valid overrides');
    const blockedCell = propertyCell(native, 'Fray Button Medium width');
    flushSync(() => blockedCell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => blockedCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.canReset === false, 'Unfinished raw CSS must disable property Reset');
    const resetVariant = Array.from(native.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Reset to defaults');
    check(resetVariant, 'Built-in variant reset is missing');
    flushSync(() => resetVariant.click());
    const resetDialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const confirmResetVariant = Array.from(resetDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Reset');
    check(confirmResetVariant, 'Built-in variant reset confirmation is missing');
    flushSync(() => confirmResetVariant.click());
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium'),
      'Resetting a built-in variant did not restore its defaults');
    check(builtInCss.value === '' && builtInCss.getAttribute('aria-invalid') === 'false',
      'Resetting a built-in variant must discard its invalid CSS draft');
    variantOperations.length = 0;
    const name = native.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    check(name, 'Variant copy name field is missing');
    editText(name, 'Test variant');
    const create = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Create copy');
    check(create, 'Create copy button is missing');
    flushSync(() => create.click());
    const created = buttonVariantHub.current().variants.find((variant) => variant.name === 'Test variant');
    check(created && variantOperations.length === 1 && native.querySelector('[aria-label="Test variant"]'),
      'Creating a copy did not register, save, and show it');
    check(management, 'Variant management is missing');
    management.open = true;
    const managedVariant = native.querySelector<HTMLButtonElement>('[aria-label="Variant to manage"]');
    check(managedVariant, 'Variant management dropdown is missing');
    selectDropdown(managedVariant, 'fray-button-small');
    check(!native.querySelector('[aria-label="Rename variant"]'), 'Selecting a built-in must hide custom rename');
    selectDropdown(managedVariant, created.id);
    check(native.querySelector('[aria-label="Rename variant"]'), 'Selecting the copy must restore custom rename');
    management.open = false;
    const customCss = native.querySelector<HTMLTextAreaElement>('[aria-label="Test variant Default CSS"]');
    check(customCss && !customCss.readOnly, 'Custom variant declarations are not editable');
    const defaultCss = customCss.value;
    const state = native.querySelector<HTMLButtonElement>('[aria-label="Button variant state"]');
    check(state, 'State selector is missing');
    check(dropdownOptions(state).map((option) => option.label).join(',') ===
      'Default,Hover,Pressed,Focused,Keyboard focus,Disabled,Enabled', 'State selector options are incorrect');
    const sampleVariant = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
    flushSync(() => buttonVariantHub.update(sampleVariant.id, sampleVariant.name, {
      ...sampleVariant.styles,
      default: `${sampleVariant.styles.default}; transition: none; background-color: rgb(10, 10, 10)`,
      enabled: 'color: rgb(1, 2, 3) !important',
      hover: 'background-color: rgb(20, 30, 40); color: rgb(7, 8, 9)',
      pressed: 'background-color: rgb(30, 40, 50)',
      focused: 'outline: 2px solid rgb(4, 5, 6) !important',
      keyboardFocus: 'outline: 5px solid red; border-left-width: 7px',
      disabled: 'opacity: .25; color: rgb(12, 13, 14)',
    }));
    panelHost.style.width = '700px';
    const preview = native.querySelector<HTMLButtonElement>(`.fray-native-button-preview[data-fray-variant="${created.id}"]`);
    check(preview, 'Custom variant preview is missing');
    const actual = document.createElement('button');
    actual.className = 'fray-native-button';
    actual.dataset.frayVariant = created.id;
    actual.dataset.frayCustom = '';
    document.body.append(actual);
    try {
      const chooseState = (value: string) => selectDropdown(state, value);
      check(getComputedStyle(preview).color === getComputedStyle(actual).color &&
        getComputedStyle(preview).backgroundColor === getComputedStyle(actual).backgroundColor,
      'Default preview did not match the enabled native button');
      chooseState('hover');
      check(getComputedStyle(preview).backgroundColor === 'rgb(20, 30, 40)' &&
        getComputedStyle(preview).color === 'rgb(1, 2, 3)',
      'Hover preview did not apply its state or preserve enabled !important priority');
      chooseState('pressed');
      check(getComputedStyle(preview).backgroundColor === 'rgb(30, 40, 50)', 'Pressed preview did not apply its state');
      chooseState('focused');
      check(getComputedStyle(preview).outlineWidth === '2px', 'Focused preview did not apply its state');
      chooseState('keyboardFocus');
      check(getComputedStyle(preview).outlineWidth === '2px' && getComputedStyle(preview).borderLeftWidth === '7px',
        'Keyboard focus must include focused rules and respect !important');
      chooseState('disabled');
      actual.disabled = true;
      check(preview.disabled && getComputedStyle(preview).opacity === getComputedStyle(actual).opacity &&
        getComputedStyle(preview).color === getComputedStyle(actual).color,
      'Disabled preview did not match the disabled native button');
      chooseState('enabled');
      actual.disabled = false;
      check(!preview.disabled && getComputedStyle(preview).color === getComputedStyle(actual).color,
        'Enabled preview did not match the enabled native button');
      check(preview.getAttribute('aria-label') === 'Test variant, Enabled preview' && preview.tabIndex === 0,
        'The selected preview state is not available to assistive technology');
    } finally {
      actual.remove();
    }
    flushSync(() => buttonVariantHub.update(sampleVariant.id, sampleVariant.name, sampleVariant.styles));
    selectDropdown(state, 'default');
    panelHost.style.width = '480px';
    const declarations = '/* retained */ padding: 2px 4px !important; color: red; padding-left: 9px;';
    const updated = updateVariantDeclaration(declarations, 'padding-left', '12px');
    check(updated.includes('/* retained */') && updated.includes('padding: 2px 4px !important') &&
      updated.includes('color: red') && updated.includes('padding-left: 9px') &&
      variantDeclarationValue(updated, 'padding-left') === '12px' && updated.includes('12px !important'),
    `Property edit did not preserve the shorthand, priority, duplicates, and unrelated CSS: ${updated}; value=${variantDeclarationValue(updated, 'padding-left')}`);
    const removed = updateVariantDeclaration(updated, 'padding-left', '');
    check(!removed.includes('padding-left:') && variantDeclarationValue(removed, 'padding-left') === '4px' &&
      removed.includes('/* retained */'), 'Reset did not expose the preserved shorthand');
    check(updateVariantDeclaration('width: 20px; /* trailing */', 'height', '10px').includes('/* trailing */'),
      'Adding a property discarded a trailing comment');
    editText(customCss, `${defaultCss}; ${declarations}`);
    const categories = native.querySelector<HTMLElement>('[aria-label="Property categories"]');
    check(categories, 'Native property categories are missing');
    const categoryNames = Array.from(categories.querySelectorAll('button'), (button) => button.textContent);
    check(categoryNames.join(',') === [
      'Dimensions','Padding and margin','Background','Borders','Corner radius','Outline','Typography',
      'Text formatting','Shadows and effects','Positioning','Layout and alignment','Transforms',
      'Clipping and masking','Transitions','Animation','Cursor and interaction','Overflow and scrolling',
      'Generated content','Rendering and performance','Specialized layout properties','Custom',
    ].join(','), 'Native property catalog categories are incomplete');
    for (const name of ['Borders', 'Typography', 'Transforms', 'Specialized layout properties']) {
      const categoryButton = categoryNames.indexOf(name);
      check(categoryButton >= 0, `Missing ${name} property category`);
    }
    const paddingCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Padding and margin');
    check(paddingCategory, 'Padding and margin category is missing');
    flushSync(() => paddingCategory.click());
    const paddingSlider = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant padding-left"]');
    check(paddingSlider?.textContent === '4px' && paddingSlider.dataset.frayVariant === 'fray-scrollable-text-default',
      'Padding shorthand must use the Scrollable Text control');
    flushSync(() => paddingSlider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const paddingSliderInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant padding-left"]');
    check(paddingSliderInput, 'Keyboard editing did not open the scrubbing control');
    check(paddingSliderInput.dataset.frayVariant === 'fray-text-field-scrollable-text' &&
      getComputedStyle(paddingSliderInput).userSelect === 'text', 'Graphical scrubbing must support selecting and editing text');
    editText(paddingSliderInput, '6px');
    flushSync(() => paddingSliderInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'padding-left') === '6px', 'Graphical scrubbing control did not save its value');
    const paddingCell = propertyCell(native, 'Test variant padding-left');
    check(!paddingCell.querySelector('.style-editor-property-mode, .fray-native-status-icon-menu'),
      'Property values must not show a status circle or inline CSS toggle');
    const paddingInput = propertyCssInput(native, 'Test variant padding-left');
    check(paddingInput.value === '6px', 'CSS mode must retain the graphical value');
    editText(paddingInput, '12px');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'padding-left') === '12px', 'Property control did not update the variant');
    togglePropertyMode(native, 'Test variant padding-left');
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant padding-left"]')?.textContent === '12px',
      'Returning to graphical mode must preserve the edited value');
    check(!native.querySelector('[data-property-name="padding"]') &&
      !native.querySelector('[data-property-name="margin"]') &&
      !native.querySelector('[data-property-name="border"]') &&
      !native.querySelector('[data-property-name="background"]'),
    'Shorthand properties must not be shown as Style Editor rows');
    editText(customCss, `${defaultCss}; padding: 2px 4px; padding-left: 9px;`);
    check(propertyCssInput(native, 'Test variant padding-left').value === '9px',
      'A later longhand must win when shorthand and longhand declarations have equal priority');
    editText(customCss, `${defaultCss}; padding-left: 9px; padding: 2px 4px;`);
    check(propertyCssInput(native, 'Test variant padding-left').value === '4px',
      'A later shorthand must win when shorthand and longhand declarations have equal priority');
    editText(customCss, `${defaultCss}; ${declarations}`);
    togglePropertyMode(native, 'Test variant padding-left');
    let shorthandCss = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default;
    check(propertyCell(native, 'Test variant padding-top').querySelector('.fray-scrubbing-value')?.textContent === '2px' &&
      propertyCell(native, 'Test variant padding-left').querySelector('.fray-scrubbing-value')?.textContent === '4px',
    'Individual fields must resolve the effective shorthand values');
    const paddingLeft = propertyCssInput(native, 'Test variant padding-left');
    check(paddingLeft.value === '4px', 'CSS mode must show the winning value from shorthand and longhand declarations');
    editText(paddingLeft, '12px');
    shorthandCss = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default;
    check(shorthandCss.includes('padding: 2px 4px !important') &&
      variantDeclarationValue(shorthandCss, 'padding-left') === '12px' && shorthandCss.includes('12px !important'),
    'Editing an individual field must preserve the authored shorthand and its priority');
    resetProperty(native, 'Test variant padding-left');
    shorthandCss = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default;
    check(shorthandCss.includes('padding: 2px 4px !important') &&
      variantDeclarationValue(shorthandCss, 'padding-left') === '4px',
    'Resetting the individual field must reveal the shorthand cascade');
    editText(customCss, `${defaultCss}; padding: var(--space) !important; color: red;`);
    const unresolvedTop = propertyCell(native, 'Test variant padding-top').querySelector<HTMLInputElement>('input[placeholder="Unresolved"]');
    check(unresolvedTop, 'An unresolved shorthand value must be represented by its individual property field');
    editText(unresolvedTop, '7px');
    shorthandCss = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default;
    check(shorthandCss.includes('padding: var(--space) !important') &&
      variantDeclarationValue(shorthandCss, 'padding-top') === '7px' && shorthandCss.includes('7px !important'),
    'Editing an unresolved longhand must preserve the source shorthand and write an individual override');
    const backgroundButton = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Background');
    check(backgroundButton, 'Background category is missing');
    flushSync(() => backgroundButton.click());
    check(!native.querySelector('[data-property-name="background"]') &&
      native.querySelector('[data-property-name="background-color"]'),
    'Background shorthands must resolve through individual property rows');
    flushSync(() => paddingCategory.click());
    const customCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Custom');
    check(customCategory, 'Custom property category is missing');
    flushSync(() => customCategory.click());
    const customName = native.querySelector<HTMLInputElement>('[aria-label="Custom property name"]');
    const addProperty = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Add property');
    check(customName && addProperty, 'Custom property form is missing');
    editText(customName, '--accent');
    flushSync(() => addProperty.click());
    const customDefault = propertyCell(native, 'Test variant --accent');
    check(customDefault.textContent === 'inherit' && !customDefault.querySelector('[role="combobox"]'),
      'A custom property must show its implicit default without a graphical keyword menu');
    editText(customCss, updateVariantDeclaration(customCss.value, '--accent', 'tomato'));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      '--accent') === 'tomato', 'Custom property was not saved');
    selectCssKeyword(native, 'Test variant --accent', 'inherit');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      '--accent') === 'inherit', 'A custom CSS-wide keyword must save without changing other declarations');
    editText(customCss, updateVariantDeclaration(customCss.value, '--accent', 'tomato'));
    const currentForRemoval = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
    flushSync(() => buttonVariantHub.update(created.id, created.name, {
      ...currentForRemoval.styles, hover: '--accent: blue; color: var(--accent)',
    }));
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'disabled', '--accent: green; opacity: .8'));
    let hiddenId = '';
    flushSync(() => { hiddenId = buttonVariantHub.copy(created.id, 'Hidden property variant'); });
    const removeProperty = native.querySelector<HTMLButtonElement>('[aria-label="Remove user values for --accent"]');
    check(removeProperty, 'Custom property removal is missing');
    flushSync(() => removeProperty.click());
    let propertyDialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const cancelProperty = Array.from(propertyDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Cancel');
    check(cancelProperty, 'Custom property removal needs a cancel action');
    flushSync(() => cancelProperty.click());
    check(buttonVariantHub.current().variants.find((variant) => variant.id === hiddenId)?.styles.hover.includes('--accent: blue'),
      'Cancelled custom property removal changed a hidden variant');
    flushSync(() => removeProperty.click());
    propertyDialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const confirmProperty = Array.from(propertyDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Remove');
    check(confirmProperty, 'Custom property removal confirmation is missing');
    flushSync(() => confirmProperty.click());
    for (const id of [created.id, hiddenId]) {
      const variant = buttonVariantHub.current().variants.find((item) => item.id === id)!;
      check(!variant.styles.default.includes('--accent:') && !variant.styles.hover.includes('--accent:') &&
        variant.styles.hover.includes('var(--accent)'), 'Removal must cover hidden variants and all states without changing references');
    }
    const builtInAfterRemoval = buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium');
    check(builtInAfterRemoval?.styles.disabled.includes('opacity: .8') && !builtInAfterRemoval.styles.disabled.includes('--accent:'),
      'Removing a custom property must include built-in overrides without deleting other declarations');
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    check(!native.querySelector('[aria-label="Remove user values for --accent"]'), 'Removed property row remained visible');
    flushSync(() => buttonVariantHub.remove(hiddenId));
    editText(customName, '--accent');
    flushSync(() => addProperty.click());
    check(propertyCell(native, 'Test variant --accent'), 'Removed custom property could not be added again');
    editText(customCss, updateVariantDeclaration(customCss.value, '--accent', 'tomato'));
    const dimensionsCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Dimensions');
    const backgroundCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Background');
    check(dimensionsCategory && backgroundCategory, 'Dimensions or Background category is missing');
    flushSync(() => dimensionsCategory.click());
    for (const property of ['width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
      'aspect-ratio', 'inline-size', 'block-size', 'min-inline-size', 'max-inline-size', 'min-block-size', 'max-block-size']) {
      check(native.querySelector(`button.fray-scrubbing-value[aria-label="Test variant ${property}"]`),
        `Unset ${property} must default to scrollable text`);
    }
    const unsetDrag = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant min-inline-size"]')!;
    unsetDrag.setPointerCapture = () => {};
    const initialUnset = unsetDrag.textContent;
    const beforeUnsetDrag = variantOperations.length;
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 30, clientX: 10 })));
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 30, buttons: 1, clientX: 12 })));
    check(unsetDrag.textContent === initialUnset && variantOperations.length === beforeUnsetDrag,
      'Pointer down and movement below the drag threshold must not set an unset value');
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 30, buttons: 1, clientX: 15 })));
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 30, clientX: 15 })));
    flushSync(() => unsetDrag.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    check(String(unsetDrag.textContent) === '5px' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'min-inline-size') === '5px' && !native.querySelector('input[aria-label="Test variant min-inline-size"]'),
    'Dragging an unset length must start at zero with the default unit without opening text entry');
    const dimension = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant max-inline-size"]')!;
    check(!variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size'), 'Displaying unset dimensions must not fabricate a declaration');
    dimension.setPointerCapture = () => {};
    flushSync(() => dimension.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 32, clientX: 10 })));
    flushSync(() => dimension.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 32, clientX: 10 })));
    let dimensionInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant max-inline-size"]');
    check(dimensionInput && !variantDeclarationValue(
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'max-inline-size'),
    'Clicking an unset dimension must open its input without saving');
    editText(dimensionInput, '12');
    flushSync(() => dimensionInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size') === '12px', 'A dimension without a unit must default to pixels');
    const sizedDimension = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant max-inline-size"]')!;
    flushSync(() => sizedDimension.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    dimensionInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant max-inline-size"]');
    check(dimensionInput, 'Keyboard must open an existing dimension');
    editText(dimensionInput, '2cm');
    flushSync(() => dimensionInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size') === '2cm', 'A valid CSS length unit must be saved');
    const dragDimension = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant max-inline-size"]')!;
    dragDimension.setPointerCapture = () => {};
    flushSync(() => dragDimension.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 31, clientX: 10 })));
    flushSync(() => dragDimension.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 31, buttons: 1, clientX: 13 })));
    flushSync(() => dragDimension.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 31, clientX: 13 })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size') === '5cm', 'Dragging a dimension must retain its unit');
    const aspect = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant aspect-ratio"]')!;
    flushSync(() => aspect.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const aspectInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant aspect-ratio"]');
    check(aspectInput, 'Keyboard must open an unset aspect ratio');
    editText(aspectInput, '2px');
    flushSync(() => aspectInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(aspectInput.getAttribute('aria-invalid') === 'true' &&
      !variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'aspect-ratio'),
    'Aspect ratio must reject units without changing saved CSS');
    flushSync(() => aspectInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    const restoredAspect = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant aspect-ratio"]');
    check(restoredAspect && !variantDeclarationValue(
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'aspect-ratio'),
    'Invalid unset values must revert without creating a declaration');
    flushSync(() => restoredAspect.click());
    const validAspectInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant aspect-ratio"]')!;
    editText(validAspectInput, '1.5');
    flushSync(() => validAspectInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const savedRatio = variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'aspect-ratio');
    check(savedRatio === '1.5 / 1' &&
      native.querySelector<HTMLButtonElement>('button[aria-label="Test variant aspect-ratio"]')?.textContent === '1.5',
    `A numeric aspect ratio must be saved and remain editable: ${savedRatio}`);
    editText(customCss, `${customCss.value}; aspect-ratio: 1 / 2`);
    check(native.querySelector('[aria-label="No graphical control available for Test variant aspect-ratio"]'),
      'An unsupported ratio must default to an empty graphical side');
    const ratioCss = propertyCssInput(native, 'Test variant aspect-ratio');
    check(ratioCss.value === '1 / 2', 'The graphical default must retain unsupported CSS');
    const outlineCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Outline')!;
    editText(customCss, `${customCss.value}; outline-width: 2px`);
    flushSync(() => outlineCategory.click());
    const outline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]');
    check(outline, 'Numeric outline width must use scrollable text');
    flushSync(() => outline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const outlineInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]');
    check(outlineInput, 'Outline width input missing');
    editText(outlineInput, '20%');
    check(outlineInput.getAttribute('aria-invalid') === 'true',
      'Invalid graphical input must be outlined while typing, before Enter');
    flushSync(() => outlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(outlineInput.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'outline-width') === '2px', 'Property-invalid units must not overwrite the saved value');
    check(getComputedStyle(outlineInput).outlineStyle === 'solid' &&
      !outlineInput.closest('.style-editor-property-value')?.querySelector('[role="alert"]'),
    'Invalid numeric input must show only the red outline');
    flushSync(() => outlineInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    const restoredOutline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]');
    check(restoredOutline?.textContent === '2px', 'Invalid numeric input must revert to its last valid value on blur');
    flushSync(() => restoredOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const validBlurOutline = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(validBlurOutline, '4px');
    flushSync(() => validBlurOutline.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')?.textContent === '4px',
      'Valid graphical input must still commit on blur');
    const validBlurValue = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')!;
    flushSync(() => validBlurValue.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const leavingOutline = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(leavingOutline, '-2px');
    check(leavingOutline.getAttribute('aria-invalid') === 'true',
      'Invalid negative lengths must not be made valid by clamping');
    flushSync(() => dimensionsCategory.click());
    flushSync(() => outlineCategory.click());
    propertyCssInput(native, 'Test variant outline-width');
    const outlineCss = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    check(outlineCss.value === '4px' && outlineCss.getAttribute('aria-invalid') === 'false',
      'Leaving an invalid graphical input must restore the saved value');
    editText(outlineCss, '3px');
    togglePropertyMode(native, 'Test variant outline-width');
    const validOutline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')!;
    flushSync(() => validOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const cancelledOutline = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(cancelledOutline, '5%');
    flushSync(() => cancelledOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')?.textContent === '3px',
      'Escape must cancel a graphical draft');
    const resettableOutline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')!;
    flushSync(() => resettableOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const resetDraft = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(resetDraft, 'bad-unit');
    resetProperty(native, 'Test variant outline-width');
    const resetOutlineValue = propertyCssInput(native, 'Test variant outline-width').value;
    check(resetOutlineValue === variantDeclarationValue(
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'outline-width'),
    `Resetting a property must discard its unfinished graphical draft: ${resetOutlineValue}`);
    flushSync(() => dimensionsCategory.click());
    const boxSegment = Array.from(propertyCell(native, 'Test variant box-sizing')
      .querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((button) => button.textContent === 'content-box');
    check(boxSegment, 'Dimension calculation segments are missing');
    flushSync(() => boxSegment.click());
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'box-sizing') === 'content-box', 'Segment selection did not save box sizing');
    let width: HTMLInputElement | null = propertyCssInput(native, 'Test variant width');
    check(width, 'Width control is missing');
    editText(width, '71px');
    const beforeInvalidProperty = variantOperations.length;
    editText(width, 'not-a-width');
    check(width.getAttribute('aria-invalid') === 'true' && variantOperations.length === beforeInvalidProperty,
      'Invalid property text should remain local without saving');
    check(getComputedStyle(width).outlineStyle === 'none' &&
      getComputedStyle(width.closest<HTMLElement>('.style-editor-property-value')!).borderTopColor === 'rgb(242, 5, 5)' &&
      !width.closest('.style-editor-property-value')?.querySelector('[role="alert"]'),
    'Invalid CSS input must show only the red outline');
    flushSync(() => width!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(width.value === 'not-a-width', 'CSS mode must retain its invalid draft on blur');
    togglePropertyMode(native, 'Test variant width');
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant width"]')?.textContent === '71px' &&
      variantOperations.length === beforeInvalidProperty,
    'Switching invalid CSS to graphical mode must restore the last valid value without saving');
    togglePropertyMode(native, 'Test variant width');
    width = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
    check(width?.value === '71px' && width.getAttribute('aria-invalid') === 'false',
      'Switching back to CSS must show the last valid value');
    editText(width, 'not-a-width');
    const focusedWidth = width;
    flushSync(() => focusedWidth.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    panelHost.style.height = '250px';
    check(width.getBoundingClientRect().width > 0 && String(width.value) === 'not-a-width',
      'Shrinking the panel hid the focused property or discarded its draft');
    panelHost.style.height = '700px';
    flushSync(() => backgroundCategory.click());
    const image = propertyCssInput(native, 'Test variant background-image');
    editText(image, '');
    flushSync(() => image.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    togglePropertyMode(native, 'Test variant background-image');
    const emptyImagePicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background-image:"]');
    check(emptyImagePicker, 'Empty background image picker is missing');
    flushSync(() => emptyImagePicker.click());
    let modes = document.querySelector<HTMLButtonElement>('[aria-label="Test variant background-image fill type"]');
    check(modes, 'Background image gradient type is missing');
    check(!dropdownOptions(modes).some((option) => option.value === 'solid'), 'Background images must only offer gradient modes');
    selectDropdown(modes, 'radial');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'background-image').startsWith('radial-gradient('), 'Creating a gradient did not save the background image');
    check(getComputedStyle(preview).backgroundImage.startsWith('radial-gradient(') &&
      variantOperations.at(-1)?.contents.includes('radial-gradient('),
    'Gradient did not reach the preview and registry save');
    flushSync(() => emptyImagePicker.click());
    let imageInput = propertyCssInput(native, 'Test variant background-image');
    editText(imageInput, 'linear-gradient(red, blue), url("example.png")');
    check(imageInput.value.includes('url('), 'Complex backgrounds must retain their CSS');
    const beforeUnsupportedToggle = variantOperations.length;
    togglePropertyMode(native, 'Test variant background-image');
    check(native.querySelector('[aria-label="No graphical control available for Test variant background-image"]') &&
      !native.querySelector('input[aria-label="Test variant background-image"]') &&
      variantOperations.length === beforeUnsupportedToggle,
    'Unsupported CSS must leave the graphical side empty without changing the saved value');
    togglePropertyMode(native, 'Test variant background-image');
    imageInput = propertyCssInput(native, 'Test variant background-image');
    check(imageInput.value === 'linear-gradient(red, blue), url("example.png")',
      'Returning to CSS must preserve a complex background');
    editText(imageInput, 'linear-gradient(red, blue)');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'background-image').includes('linear-gradient'), 'Background property was not saved');
    togglePropertyMode(native, 'Test variant background-image');
    const gradientPicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background-image:"]');
    check(gradientPicker, 'Existing gradient picker is missing');
    flushSync(() => gradientPicker.click());
    modes = document.querySelector<HTMLButtonElement>('[aria-label="Test variant background-image fill type"]');
    check(modes?.textContent?.includes('linear'), 'Existing gradient was not loaded into the picker');
    flushSync(() => gradientPicker.click());
    editText(customCss, updateVariantDeclaration(customCss.value, 'background', 'linear-gradient(red, blue)'));
    const shorthandImage = propertyCssInput(native, 'Test variant background-image');
    check(shorthandImage.value.includes('linear-gradient') &&
      !native.querySelector('[data-property-name="background"]'),
    'Raw shorthand CSS must resolve to the individual background-image field without a shorthand row');
    editText(propertyCssInput(native, 'Test variant background-color'), 'rgb(10, 11, 12)');
    togglePropertyMode(native, 'Test variant background-color');
    const colorPicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background-color:"]');
    check(colorPicker, 'Solid background color picker is missing');
    flushSync(() => colorPicker.click());
    check(!document.querySelector('[aria-label="Test variant background-color fill type"]') &&
      document.querySelector('[aria-label="Test variant background-color opacity"]'),
    'Background color must retain alpha while excluding gradient modes');
    flushSync(() => colorPicker.click());
    flushSync(() => dimensionsCategory.click());
    width = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
    check(width?.value === 'not-a-width', 'Switching categories discarded an invalid property draft');
    editText(width, '100px');
    selectDropdown(state, 'hover');
    const inheritedWidth = native.querySelector<HTMLElement>('[aria-label="Test variant width"]')?.closest('.style-editor-property-value');
    check(inheritedWidth?.classList.contains('is-inherited') && !inheritedWidth.hasAttribute('title'),
      'An absent state value should show a dimmed CSS default');
    const hoverWidth = propertyCssInput(native, 'Test variant width');
    check(hoverWidth.value === 'auto', 'An unconfigured Hover width must not display the Default-state width');
    editText(hoverWidth, '110px');
    const afterHover = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
    check(variantDeclarationValue(afterHover.styles.hover, 'width') === '110px' &&
      variantDeclarationValue(afterHover.styles.default, 'width') === '100px',
    'Editing a state changed its default declaration');
    check(!native.querySelector<HTMLElement>('[aria-label="Test variant width"]')?.closest('.style-editor-property-value')?.classList.contains('is-inherited'),
      'An edited state value should no longer be dimmed');
    selectDropdown(state, 'default');
    flushSync(() => customCategory.click());
    editText(customCss, `${defaultCss}; min-width: 93px`);
    check(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)?.styles.default.includes('93px'),
      'Valid custom CSS was not applied');
    const validOperations = variantOperations.length;
    editText(customCss, 'min-width: invalid-value');
    check(customCss.getAttribute('aria-invalid') === 'true' && variantOperations.length === validOperations &&
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)?.styles.default.includes('93px'),
    'Invalid CSS should remain a draft without replacing the last valid variant');
    check(propertyCssInput(native, 'Test variant --accent').disabled,
      'A custom property CSS field must remain disabled while the raw CSS draft is invalid');
    selectDropdown(state, 'hover');
    check(native.querySelector('[aria-label="Test variant Hover CSS"]'), 'Hover state declarations are missing');
    selectDropdown(state, 'default');
    check(native.querySelector<HTMLTextAreaElement>('[aria-label="Test variant Default CSS"]')?.value === 'min-width: invalid-value',
      'Switching states discarded the invalid draft');
    const componentPicker = native.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(componentPicker, 'Component selector is missing');
    selectDropdown(componentPicker, 'text');
    const textEditor = panel.querySelector<HTMLElement>('[data-component-editor="text"]');
    check(textEditor && !textEditor.hidden && native.closest<HTMLElement>('[data-component-editor="button"]')?.hidden,
      'Switching to Text did not show its editor');
    const textCss = textEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Default Default CSS"]');
    check(textCss && !textCss.disabled, 'Default Text CSS override is not editable');
    const textCategories = textEditor.querySelector<HTMLElement>('[aria-label="Property categories"]');
    check(textCategories, 'Text property categories are missing');
    /** Opens a property category in the Text fixture. @param name Category label. */
    function chooseTextCategory(name: string): void {
      const button = Array.from(textCategories!.querySelectorAll<HTMLButtonElement>('button'))
        .find((candidate) => candidate.textContent === name);
      check(button, `Missing Text category ${name}`);
      flushSync(() => button.click());
    }
    panelHost.style.letterSpacing = '3px';
    chooseTextCategory('Text formatting');
    const defaultSpacing = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default letter-spacing"]');
    check(defaultSpacing?.textContent === 'inherit' && textCss.value === '',
      'An undeclared inherited property must show inherit without saving');
    panelHost.style.letterSpacing = '5px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultSpacing.textContent === 'inherit', 'Preview context must not alter abstract CSS defaults');
    panelHost.style.width = '390px';
    const textPreviewToggle = textEditor.querySelector<HTMLButtonElement>('.style-editor-native-preview-toggle');
    check(textPreviewToggle, 'Text preview toggle is missing');
    flushSync(() => textPreviewToggle.click());
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultSpacing.textContent === 'inherit', 'Hiding the preview must not alter CSS defaults');
    flushSync(() => textPreviewToggle.click());
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultSpacing.textContent === 'inherit', 'Showing the preview must not alter CSS defaults');
    panelHost.style.width = '480px';
    panelHost.style.letterSpacing = '';
    chooseTextCategory('Dimensions');
    const defaultTextWidth = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default width"]');
    check(defaultTextWidth?.textContent === 'auto' && textCss.value === '',
      'Undeclared width must show auto rather than the preview width');
    check(stylePropertyDefault('opacity') === '1' && stylePropertyDefault('position') === 'static' &&
      stylePropertyDefault('color') === 'inherit' && stylePropertyDefault('--sample') === 'inherit' &&
      CSS.supports('margin', stylePropertyDefault('margin')),
    'CSS defaults must represent initial values, inheritance, custom properties, and valid shorthands');
    const defaultWidthInput = propertyCssInput(textEditor, 'Fray Text Default width');
    check(defaultWidthInput.value === 'auto' && textCss.value === '', 'CSS mode must show the abstract default without saving');
    selectCssKeyword(textEditor, 'Fray Text Default width', 'auto');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'width') === 'auto', 'Selecting the displayed implicit value must create an explicit declaration');
    resetProperty(textEditor, 'Fray Text Default width');
    togglePropertyMode(textEditor, 'Fray Text Default width');
    flushSync(() => textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default width"]')!.click());
    const graphicalWidth = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default width"]');
    check(graphicalWidth && graphicalWidth.getAttribute('role') !== 'combobox',
      'Graphical numeric values must use a plain text input without a dropdown');
    editText(graphicalWidth, '42px');
    flushSync(() => graphicalWidth.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    flushSync(() => textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default width"]')!.click());
    const keywordWidth = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default width"]');
    check(keywordWidth, 'Graphical width input is missing');
    editText(keywordWidth, 'AUTO');
    flushSync(() => keywordWidth.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'width') === 'auto', 'Graphical width must accept valid keywords case-insensitively');
    resetProperty(textEditor, 'Fray Text Default width');
    const textBox = propertyCell(textEditor, 'Fray Text Default box-sizing');
    check(textBox.querySelector('[aria-checked="true"]')?.textContent === 'content-box' &&
      !textBox.querySelector('[role="combobox"]') && textCss.value === '',
      'Unset box sizing must show the implicit segment without saving an override');
    const boxCss = propertyCssInput(textEditor, 'Fray Text Default box-sizing');
    check(boxCss.value === 'content-box' && textCss.value === '', 'CSS mode must show the implicit value without saving');
    selectCssKeyword(textEditor, 'Fray Text Default box-sizing', 'content-box');
    check(textVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-text-default')?.styles.default.includes('box-sizing: content-box'),
      'Selecting box sizing must save the chosen value');
    check(!textEditor.querySelector('[aria-label="Remove Fray Text Default box-sizing declarations"]') &&
      !textEditor.querySelector('[aria-label="Edit CSS for Fray Text Default box-sizing"]'),
    'Dropdown property controls should not show the reset or mode buttons');
    resetProperty(textEditor, 'Fray Text Default box-sizing');
    const unsetNumeric: Record<string, string[]> = {
      'Padding and margin': ['padding-top', 'margin-left'],
      Background: ['background-position-x', 'background-position-y', 'background-size'],
      Borders: ['border-top-width'],
      'Corner radius': ['border-top-left-radius'],
      Outline: ['outline-width', 'outline-offset'],
      'Text formatting': ['letter-spacing', 'word-spacing', 'text-decoration-thickness', 'text-indent'],
      'Shadows and effects': ['opacity'],
      Positioning: ['top', 'right', 'bottom', 'left', 'z-index'],
      'Layout and alignment': ['row-gap', 'column-gap'],
      Transforms: ['transform-origin', 'perspective', 'perspective-origin'],
      'Clipping and masking': ['mask-position', 'mask-size', 'object-position'],
      Transitions: ['transition-duration', 'transition-delay'],
      Animation: ['animation-duration', 'animation-delay', 'animation-iteration-count'],
      'Rendering and performance': ['contain-intrinsic-width', 'contain-intrinsic-height'],
      'Specialized layout properties': ['grid-template-rows', 'grid-template-columns', 'grid-auto-rows', 'grid-auto-columns',
        'flex-basis', 'flex-grow', 'flex-shrink', 'order', 'column-count', 'column-width'],
    };
    const multiValueAxes: Readonly<Record<string, readonly string[]>> = {
      'background-size': ['width', 'height'], 'mask-size': ['width', 'height'],
      'mask-position': ['x position', 'y position'], 'object-position': ['x position', 'y position'],
      'perspective-origin': ['x origin', 'y origin'],
      'transform-origin': ['x origin', 'y origin', 'z origin'],
    };
    for (const [category, properties] of Object.entries(unsetNumeric)) {
      chooseTextCategory(category);
      if (category === 'Padding and margin') {
        const margin = Array.from(textEditor.querySelectorAll<HTMLButtonElement>('.style-editor-property-group .fray-native-accordion-title'))
          .find((button) => button.textContent === 'Margin');
        check(margin, 'Text Margin group is missing');
        flushSync(() => margin.click());
      }
      for (const property of properties) {
        if (multiValueAxes[property]) {
          check(multiValueAxes[property].every((axis) => textEditor.querySelector(
            `button.fray-scrubbing-value[aria-label="Fray Text Default ${property} ${axis}"]`)),
          `Unset ${property} must expose its separate scrollable value components`);
          continue;
        }
        const group = textEditor.querySelector<HTMLElement>(`.style-editor-shorthand-group[aria-label="Fray Text Default ${property} property"]`);
        if (group && property !== 'inset' && property !== 'gap') {
          check(group.querySelector('.style-editor-shorthand-component'), `Unset ${property} must show component controls`);
          continue;
        }
        if (property === 'inset' || property === 'gap') {
          const parts = property === 'inset' ? ['top', 'right', 'bottom', 'left'] : ['row-gap', 'column-gap'];
          check(parts.every((part) => textEditor.querySelector(`button.fray-scrubbing-value[aria-label="Fray Text Default ${property} ${part}"]`)),
            `Unset ${property} in ${category} must offer scrollable component controls`);
          continue;
        }
        const control = textEditor.querySelector<HTMLButtonElement>(`button.fray-scrubbing-value[aria-label="Fray Text Default ${property}"]`);
        check(control, `Unset ${property} in ${category} must offer scrollable text`);
      }
    }
    chooseTextCategory('Background');
    const sizeLabel = 'Fray Text Default background-size';
    const backgroundSizeWidth = textEditor.querySelector<HTMLButtonElement>(
      `button.fray-scrubbing-value[aria-label="${sizeLabel} width"]`);
    const backgroundSizeHeight = textEditor.querySelector<HTMLButtonElement>(
      `button.fray-scrubbing-value[aria-label="${sizeLabel} height"]`);
    check(backgroundSizeWidth?.textContent === 'auto' && backgroundSizeHeight?.textContent === 'auto',
      'Implicit background-size must show its width and height defaults');
    const sizeComponents = propertyCell(textEditor, sizeLabel).querySelector<HTMLElement>('.style-editor-multi-value-input');
    const sizeAxes = sizeComponents ? Array.from(sizeComponents.querySelectorAll<HTMLElement>(':scope > .style-editor-multi-value-part')) : [];
    const initialAxisLink = sizeComponents?.querySelector<HTMLButtonElement>(`[aria-label="Link ${sizeLabel} components"]`);
    check(sizeComponents && sizeAxes.length === 2 && initialAxisLink?.getAttribute('aria-pressed') === 'false' &&
      !sizeComponents.querySelector('.fray-native-menu-indicator, [role="combobox"], [data-has-keywords]') &&
      getComputedStyle(sizeComponents).gap === '8px' &&
      sizeAxes[0].getBoundingClientRect().right <= initialAxisLink.getBoundingClientRect().left &&
      initialAxisLink.getBoundingClientRect().right <= sizeAxes[1].getBoundingClientRect().left &&
      sizeAxes.every((axis) => {
        const label = axis.querySelector<HTMLElement>(':scope > span');
        const control = axis.querySelector<HTMLElement>(':scope > .fray-scrubbing-value');
        return label && control && getComputedStyle(axis).gap === '8px' &&
          label.getBoundingClientRect().right < control.getBoundingClientRect().left &&
          Math.abs((label.getBoundingClientRect().top + label.getBoundingClientRect().bottom) / 2 -
            (control.getBoundingClientRect().top + control.getBoundingClientRect().bottom) / 2) < 1;
      }),
    'W/H labels and scrollable values must share one inline row with color-component spacing and no dropdowns');
    const axisLinkOpacity = Number(getComputedStyle(initialAxisLink).opacity);
    flushSync(() => backgroundSizeWidth.click());
    const widthPartInput = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} width"]`);
    check(widthPartInput && widthPartInput.getAttribute('role') !== 'combobox',
      'Background-size width must use a plain text input without dropdown suggestions');
    editText(widthPartInput, '32px');
    flushSync(() => widthPartInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} height"]`)!.click());
    const heightPartInput = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} height"]`);
    check(heightPartInput, 'Background-size height input is missing');
    editText(heightPartInput, 'auto');
    flushSync(() => heightPartInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'background-size') === '32px auto',
    'The graphical H value must still accept auto without exposing a dropdown');
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} height"]`)!.click());
    const finalHeightInput = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} height"]`);
    check(finalHeightInput, 'Background-size height input did not reopen');
    editText(finalHeightInput, '18px');
    flushSync(() => finalHeightInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'background-size') === '32px 18px',
    'Scrubbing background-size W and H must preserve the sibling component in one CSS declaration');
    flushSync(() => initialAxisLink.click());
    check(initialAxisLink.getAttribute('aria-pressed') === 'true' && Number(getComputedStyle(initialAxisLink).opacity) === axisLinkOpacity &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'background-size') === '32px 18px',
    'Linking unequal axes must not change their values until the next edit');
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} height"]`)!.click());
    const linkedHeight = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} height"]`);
    check(linkedHeight, 'Linked height input is missing');
    editText(linkedHeight, '24px');
    flushSync(() => linkedHeight.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'background-size') === '24px 24px', 'Linked axes must match the edited value');
    flushSync(() => initialAxisLink.click());
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} width"]`)!.click());
    const wideKeyword = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} width"]`);
    check(wideKeyword, 'Width input for a whole-property keyword is missing');
    editText(wideKeyword, 'initial');
    flushSync(() => wideKeyword.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const forcedLink = sizeComponents.querySelector<HTMLButtonElement>(`[aria-label="Unlink ${sizeLabel} components"]`);
    check(forcedLink?.disabled && forcedLink.getAttribute('aria-pressed') === 'true' &&
      Number(getComputedStyle(forcedLink).opacity) < axisLinkOpacity &&
      textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} width"]`)?.textContent === 'initial' &&
      textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} height"]`)?.textContent === 'initial' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'background-size') === 'initial',
    'A CSS-wide keyword must apply to the whole property and lock the link');
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} height"]`)!.click());
    const afterWide = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} height"]`);
    check(afterWide, 'Input after a CSS-wide keyword is missing');
    editText(afterWide, '28px');
    flushSync(() => afterWide.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(!forcedLink.disabled && forcedLink.getAttribute('aria-pressed') === 'true' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'background-size') === '28px 28px',
    'Editing a whole-property keyword must update both axes and leave the link enabled');
    flushSync(() => forcedLink.click());
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} width"]`)!.click());
    const coverInput = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${sizeLabel} width"]`);
    check(coverInput, 'Input for a whole-property size keyword is missing');
    editText(coverInput, 'cover');
    flushSync(() => coverInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(forcedLink.disabled &&
      textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${sizeLabel} height"]`)?.textContent === 'cover' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'background-size') === 'cover',
    'Whole-property size keywords must also appear on every axis and lock the link');
    togglePropertyMode(textEditor, sizeLabel);
    const invalidSizeInput = propertyCssInput(textEditor, sizeLabel);
    flushSync(() => invalidSizeInput.focus());
    editText(invalidSizeInput, 'initial');
    editText(invalidSizeInput, 'initial ');
    check(invalidSizeInput.value === 'initial ', 'A valid CSS prefix must remain editable when followed by whitespace');
    editText(invalidSizeInput, 'initial initial');
    check(String(invalidSizeInput.value) === 'initial initial' && invalidSizeInput.getAttribute('aria-invalid') === 'true' &&
      getComputedStyle(invalidSizeInput.closest<HTMLElement>('.style-editor-property-value')!).borderTopColor === 'rgb(242, 5, 5)' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'background-size') === 'initial',
    'CSS mode must retain arbitrary text beyond a valid prefix without replacing the last valid value');
    togglePropertyMode(textEditor, sizeLabel);
    resetProperty(textEditor, sizeLabel);
    check(textCss.value === '', 'Showing unset graphical controls must not create CSS declarations');
    chooseTextCategory('Transforms');
    const originLabel = 'Fray Text Default transform-origin';
    const originControl = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${originLabel} z origin"]`);
    check(originControl, 'Transform origin Z control is missing');
    flushSync(() => originControl.click());
    const originInput = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${originLabel} z origin"]`);
    check(originInput, 'Transform origin Z input is missing');
    editText(originInput, 'inherit');
    flushSync(() => originInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const originLink = textEditor.querySelector<HTMLButtonElement>(`[aria-label="Unlink ${originLabel} components"]`);
    check(originLink?.disabled && ['x origin', 'y origin', 'z origin'].every((axis) =>
      textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${originLabel} ${axis}"]`)?.textContent === 'inherit') &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'transform-origin') === 'inherit',
    'A CSS-wide keyword must apply to and link all three transform-origin axes');
    flushSync(() => textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${originLabel} x origin"]`)!.click());
    const linkedOriginInput = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${originLabel} x origin"]`);
    check(linkedOriginInput, 'Linked transform origin input is missing');
    editText(linkedOriginInput, '10%');
    check(linkedOriginInput.getAttribute('aria-invalid') === 'true',
      'A linked value invalid for the Z axis must be rejected');
    editText(linkedOriginInput, '10px');
    flushSync(() => linkedOriginInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(!originLink.disabled && originLink.getAttribute('aria-pressed') === 'true' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
        .styles.default, 'transform-origin') === '10px 10px 10px',
    'Editing a CSS-wide keyword must update all three axes and retain linking');
    resetProperty(textEditor, originLabel);
    const keywordSamples: [string, string, string][] = [
      ['Dimensions', 'box-sizing', 'border-box'], ['Padding and margin', 'margin-left', 'auto'],
      ['Background', 'background-repeat', 'no-repeat'], ['Borders', 'border-top-style', 'dashed'],
      ['Corner radius', 'border-top-left-radius', 'inherit'], ['Outline', 'outline-style', 'dotted'],
      ['Typography', 'font-style', 'italic'], ['Text formatting', 'text-align', 'center'],
      ['Shadows and effects', 'isolation', 'isolate'], ['Positioning', 'position', 'sticky'],
      ['Layout and alignment', 'display', 'grid'], ['Transforms', 'transform-style', 'flat'],
      ['Clipping and masking', 'object-fit', 'cover'], ['Transitions', 'transition-behavior', 'normal'],
      ['Animation', 'animation-direction', 'alternate'], ['Cursor and interaction', 'cursor', 'pointer'],
      ['Overflow and scrolling', 'overflow-x', 'scroll'], ['Generated content', 'content', 'none'],
      ['Rendering and performance', 'visibility', 'hidden'], ['Specialized layout properties', 'flex-direction', 'column'],
    ];
    for (const [category, property, expected] of keywordSamples) {
      chooseTextCategory(category);
      const label = `Fray Text Default ${property}`;
      const input = propertyCssInput(textEditor, label);
      check(input.getAttribute('role') === 'combobox', `CSS autocomplete missing for ${property}`);
      flushSync(() => input.focus());
      for (const value of [expected, 'inherit', 'initial', 'unset', 'revert', 'revert-layer']) {
        editText(input, value.slice(0, -1));
        const list = document.getElementById(input.getAttribute('aria-controls') ?? '');
        const options = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [], (option) => option.textContent ?? '');
        check(options.includes(value) && options.every((option) => CSS.supports(property, option)),
          `CSS suggestions for ${property} must include supported ${value}`);
      }
      togglePropertyMode(textEditor, label);
    }
    let catalogDefaults = 0;
    const missingDefaults: string[] = [];
    for (const category of Array.from(textCategories.querySelectorAll<HTMLButtonElement>('button'), (button) => button.textContent ?? '')) {
      chooseTextCategory(category);
      for (const cell of textEditor.querySelectorAll<HTMLElement>('.style-editor-property-value.is-inherited')) {
        const property = cell.closest<HTMLElement>('.style-editor-property-row')?.dataset.propertyName;
        if (!property) continue;
        const label = `Fray Text Default ${property}`;
        if (!cell.getAttribute('aria-label')?.startsWith(`${label} property`)) continue;
        if (cell.querySelector(':scope > .style-editor-property-input > .style-editor-shorthand-components')) continue;
        const defaultValue = stylePropertyDefault(property);
        if (!getStylePropertyKeywords(property).includes(defaultValue)) {
          if (/^[a-z][a-z0-9-]*$/i.test(defaultValue) && CSS.supports(property, defaultValue))
            missingDefaults.push(`${property}: ${defaultValue}`);
          continue;
        }
        const display = cell.querySelector<HTMLElement>('.style-editor-property-graphic-empty, button.fray-scrubbing-value')?.textContent ??
          cell.querySelector<HTMLInputElement>('input.fray-native-autocomplete')?.value;
        if (display === undefined) continue;
        check(display === defaultValue, `Implicit ${property} in ${category} must show ${defaultValue}`);
        catalogDefaults++;
      }
      check(missingDefaults.length === 0, `Keyword defaults missing from menus: ${missingDefaults.join(', ')}`);
    }
    check(catalogDefaults >= 40, 'Catalog-wide implicit keyword defaults must be checked');
    check(textCss.value === '', 'Inspecting keyword menus must not save CSS');
    chooseTextCategory('Animation');
    const animationOptions = getStylePropertyKeywords('animation-direction');
    check(animationOptions.includes('alternate') &&
      !animationOptions.some((option) => ['steps', 'jump-start', 'cubic-bezier'].includes(option)),
    'Referenced grammar keywords must be included without function names or arguments');
    chooseTextCategory('Shadows and effects');
    for (const property of ['filter', 'backdrop-filter']) {
      const label = `Fray Text Default ${property}`;
      selectCssKeyword(textEditor, label, 'blur(4px)');
      togglePropertyMode(textEditor, label);
      const radius = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${label} blur radius"]`);
      check(radius?.textContent === '4px', `${property} blur must expose its initial radius`);
      flushSync(() => radius.click());
      const input = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${label} blur radius"]`);
      check(input, `${property} blur radius input is missing`);
      editText(input, '8px');
      flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
        property) === 'blur(8px)', `${property} must save an adjusted blur radius`);
      const adjusted = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${label} blur radius"]`);
      check(adjusted, `${property} adjusted radius control is missing`);
      flushSync(() => adjusted.click());
      const invalidRadius = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${label} blur radius"]`);
      check(invalidRadius, `${property} radius input is missing`);
      editText(invalidRadius, '10%');
      flushSync(() => invalidRadius.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      check(invalidRadius.getAttribute('aria-invalid') === 'true' &&
        variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
          property) === 'blur(8px)', `${property} must reject percentage blur radii`);
      flushSync(() => invalidRadius.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      const draggable = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${label} blur radius"]`);
      check(draggable, `${property} draggable radius is missing`);
      draggable.setPointerCapture = () => {};
      flushSync(() => draggable.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 36, clientX: 10 })));
      flushSync(() => draggable.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 36, buttons: 1, clientX: 13 })));
      flushSync(() => draggable.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 36, clientX: 13 })));
      check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
        property) === 'blur(11px)', `${property} blur radius must be draggable`);
      const css = propertyCssInput(textEditor, label);
      check(css.value === 'blur(11px)', `${property} CSS mode must retain the blur value`);
      editText(css, 'blur(8px) brightness(50%)');
      togglePropertyMode(textEditor, label);
      check(!textEditor.querySelector(`button[aria-label="${label} blur radius"]`) &&
        variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
          property) === 'blur(8px) brightness(50%)',
      `${property} filter chains must remain intact instead of being simplified`);
      selectCssKeyword(textEditor, label, 'none');
      check(!textEditor.querySelector(`[aria-label="Remove ${label} declarations"]`),
        `${property} dropdown should not show a reset button`);
      editText(textCss, updateVariantDeclaration(textCss.value, property, ''));
    }
    chooseTextCategory('Background');
    const emptyColor = textEditor.querySelector<HTMLButtonElement>('[aria-label^="Fray Text Default background-color:"]');
    check(emptyColor, 'Unset background color must offer a color picker');
    flushSync(() => emptyColor.click());
    check(document.querySelector('.fray-native-color-picker [aria-label$=" opacity"]') && textCss.value === '',
      'Opening an unset color picker must not save a value');
    let backgroundHex = document.querySelector<HTMLInputElement>('[aria-label="Fray Text Default background-color hex"]');
    check(backgroundHex, 'Background color HEX input is missing');
    editText(backgroundHex, '#ff0000ff');
    flushSync(() => backgroundHex!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'background-color') === 'rgb(255, 0, 0)', 'The first background color was not saved');
    const textColorArea = document.querySelector<HTMLElement>('[aria-label="Fray Text Default background-color saturation and brightness"]');
    check(textColorArea, 'Text background color plane is missing');
    const textColorBounds = textColorArea.getBoundingClientRect();
    textColorArea.setPointerCapture = () => {};
    textColorArea.hasPointerCapture = () => true;
    textColorArea.releasePointerCapture = () => {};
    flushSync(() => textColorArea.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, pointerId: 96, clientX: textColorBounds.right, clientY: textColorBounds.top,
    })));
    flushSync(() => textColorArea.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 96 })));
    flushSync(() => emptyColor.click());
    resetProperty(textEditor, 'Fray Text Default background-color');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'background-color') === '', 'Reset must remove the background color');
    const colorPreview = textEditor.querySelector<HTMLElement>('.fray-native-text-preview[data-fray-variant="fray-text-default"]');
    const textColorSwatch = propertyCell(textEditor, 'Fray Text Default background-color')
      .querySelector<HTMLElement>('.fray-native-color-field-swatch');
    check(colorPreview && textColorSwatch && getComputedStyle(colorPreview).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(textColorSwatch).backgroundColor === 'rgba(0, 0, 0, 0)',
    'Reset after an unchanged color gesture must update both the preview and swatch');
    const resetColor = textEditor.querySelector<HTMLButtonElement>('[aria-label^="Fray Text Default background-color:"]');
    check(resetColor, 'Background color picker is missing after reset');
    flushSync(() => resetColor.click());
    backgroundHex = document.querySelector<HTMLInputElement>('[aria-label="Fray Text Default background-color hex"]');
    check(backgroundHex, 'Background color HEX input is missing after reset');
    check(document.querySelector('[aria-label="Fray Text Default background-color opacity"]')?.textContent === '100%',
      'An unset transparent background must open the picker with an opaque editable color');
    editText(backgroundHex, '#ff0000');
    flushSync(() => backgroundHex!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    const reappliedBackground = variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!
      .styles.default, 'background-color');
    check(reappliedBackground === 'rgb(255, 0, 0)' && colorPreview &&
      getComputedStyle(colorPreview).backgroundColor === 'rgb(255, 0, 0)',
    `The background color must save and affect the preview after reset: ${reappliedBackground}`);
    editText(backgroundHex, '#11223300');
    flushSync(() => backgroundHex!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    flushSync(() => resetColor.click());
    flushSync(() => resetColor.click());
    check(document.querySelector('[aria-label="Fray Text Default background-color opacity"]')?.textContent === '0%',
      'An explicitly transparent color must retain its opacity when the picker reopens');
    flushSync(() => resetColor.click());
    resetProperty(textEditor, 'Fray Text Default background-color');
    chooseTextCategory('Positioning');
    const zIndex = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')!;
    flushSync(() => zIndex.click());
    const zInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default z-index"]')!;
    editText(zInput, '2px');
    flushSync(() => zInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(zInput.getAttribute('aria-invalid') === 'true' && textCss.value === '', 'Unitless properties must reject CSS lengths');
    editText(zInput, '2.5');
    check(zInput.getAttribute('aria-invalid') === 'true' && textCss.value === '',
      'Invalid fractional integers must not be made valid by rounding');
    editText(zInput, '-2');
    flushSync(() => zInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'z-index') === '-2', 'Negative integers must be accepted for z-index');
    const zValue = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]');
    check(zValue, 'Numeric properties must offer their scrollable value');
    selectCssKeyword(textEditor, 'Fray Text Default z-index', 'auto');
    togglePropertyMode(textEditor, 'Fray Text Default z-index');
    const keywordZ = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')!;
    check(keywordZ.textContent === 'auto' &&
      keywordZ.classList.contains('fray-scrubbing-value'), 'Selected keywords must use the scrollable value appearance');
    keywordZ.setPointerCapture = () => {};
    check(!keywordZ.querySelector('.fray-native-menu-indicator'), 'Graphical numeric values must not show a keyword indicator');
    flushSync(() => keywordZ.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 35, clientX: 10 })));
    flushSync(() => keywordZ.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 35, buttons: 1, clientX: 14 })));
    flushSync(() => keywordZ.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 35, clientX: 14 })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'z-index') === '4', 'Dragging a keyword must start at zero');
    selectCssKeyword(textEditor, 'Fray Text Default z-index', 'inherit');
    togglePropertyMode(textEditor, 'Fray Text Default z-index');
    check(textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')?.textContent === 'inherit',
      'Numeric menus must include CSS-wide keywords');
    const zCss = propertyCssInput(textEditor, 'Fray Text Default z-index');
    editText(zCss, 'auto');
    togglePropertyMode(textEditor, 'Fray Text Default z-index');
    check(textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')?.textContent === 'auto' &&
      propertyCssInput(textEditor, 'Fray Text Default z-index').value === 'auto',
    'Supported keywords must remain intact when switching graphical modes');
    chooseTextCategory('Layout and alignment');
    const gap = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default row-gap"]')!;
    flushSync(() => gap.click());
    const gapInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default row-gap"]')!;
    editText(gapInput, '2fr');
    flushSync(() => gapInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(gapInput.getAttribute('aria-invalid') === 'true' &&
      !variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default, 'row-gap'),
    'Gap must reject units that are valid only for grid tracks');
    editText(gapInput, '2rem');
    flushSync(() => gapInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'row-gap') === '2rem', 'Gap components must accept CSS length units');
    chooseTextCategory('Transitions');
    const delay = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default transition-delay"]')!;
    flushSync(() => delay.click());
    const delayInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default transition-delay"]')!;
    editText(delayInput, '-200ms');
    flushSync(() => delayInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const savedDelay = variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'transition-delay');
    check(savedDelay === '-0.2s' || savedDelay === '-200ms', `Transition delays must accept negative CSS time units: ${savedDelay}`);
    chooseTextCategory('Specialized layout properties');
    const order = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default order"]')!;
    order.setPointerCapture = () => {};
    flushSync(() => order.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 33, clientX: 10 })));
    flushSync(() => order.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 33, buttons: 1, clientX: 6 })));
    flushSync(() => order.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 33, clientX: 6 })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'order') === '-4', 'Dragging an unset unitless property left must start at zero');
    const gridRow = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default grid-row-start"]')!;
    gridRow.setPointerCapture = () => {};
    flushSync(() => gridRow.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 34, clientX: 10, clientY: 10 })));
    flushSync(() => gridRow.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 34, buttons: 1, clientX: 14, clientY: 14 })));
    flushSync(() => gridRow.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 34, clientX: 14, clientY: 14 })));
    flushSync(() => gridRow.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    check(gridRow.textContent !== '0' && !textEditor.querySelector('input[aria-label="Fray Text Default grid-row-start"]') &&
      !variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default, 'grid-row-start'),
    'A drag must not save an invalid zero or open text entry when no valid value was produced');
    const gridTrack = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default grid-template-columns"]')!;
    flushSync(() => gridTrack.click());
    const gridInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default grid-template-columns"]')!;
    editText(gridInput, '2fr');
    flushSync(() => gridInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'grid-template-columns') === '2fr', 'Grid tracks must accept fractional units');
    editText(textCss, `${textCss.value}; font-stretch: 87.5%; font-size-adjust: .5; font-weight: 400.5; line-height: 1.25em`);
    chooseTextCategory('Typography');
    for (const [property, value] of [['font-stretch', '87.5%'], ['font-size-adjust', '0.5'],
      ['font-weight', '400.5'], ['line-height', '1.25em']]) {
      check(textEditor.querySelector<HTMLButtonElement>(`button[aria-label="Fray Text Default ${property}"]`)?.textContent === value,
        `Numeric ${property} should use scrollable text`);
    }
    flushSync(() => textVariantHub.resetBuiltIn('fray-text-default'));
    editText(textCss, 'font-size: 15px; color: rgb(7, 8, 9)');
    const textPreview = textEditor.querySelector<HTMLElement>('.fray-native-text-preview[data-fray-variant="fray-text-default"]');
    check(textPreview && getComputedStyle(textPreview).fontSize === '15px',
      'Text preview did not apply the built-in override');
    const editorLabels = [
      textEditor.querySelector<HTMLElement>('label .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-native-management summary .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-property-categories button[aria-pressed="false"] .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-property-title .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-native-variant h4 .fray-native-text'),
    ];
    check(editorLabels.every((label) => label && getComputedStyle(label).fontSize === '15px' &&
      getComputedStyle(label).color === 'rgb(7, 8, 9)'),
    'Style Editor labels and headings must follow changes to the default Text variant');
    check(panel.querySelector<HTMLElement>('.panel-title')?.dataset.frayVariant === 'fray-text-panel-title',
      'The panel title must retain its separate Panel Titles variant');
    const textTypography = Array.from(textEditor.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Typography');
    check(textTypography, 'Text typography category is missing');
    flushSync(() => textTypography.click());
    resetProperty(textEditor, 'Fray Text Default font-size');
    check(getComputedStyle(textPreview).fontSize === '12px', 'Text property reset did not restore the packaged font size');
    const textName = textEditor.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    const textCreate = Array.from(textEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Create copy');
    check(textName && textCreate, 'Text variant creation controls are missing');
    editText(textName, 'Custom text');
    flushSync(() => textCreate.click());
    const createdText = textVariantHub.current().variants.find((variant) => variant.name === 'Custom text');
    check(createdText && textEditor.querySelector('[aria-label="Custom text"]'), 'Text copy was not created and shown');
    flushSync(() => textVariantHub.resetBuiltIn('fray-text-default'));
    const textPicker = textEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(textPicker, 'Text component selector is missing');
    selectDropdown(textPicker, 'container');
    const containerEditor = panel.querySelector<HTMLElement>('[data-component-editor="container"]');
    check(containerEditor && !containerEditor.hidden && textEditor.hidden, 'Switching to Container did not show its editor');
    const containerVariants = containerEditor.querySelector<HTMLButtonElement>('[aria-label="Variant to manage"]');
    check(containerVariants && ['info', 'success', 'warning', 'error'].every((severity) =>
      dropdownOptions(containerVariants).some((option) => option.value === `fray-container-${severity}`)),
    'Severity Container variants must be available in the Style Editor');
    const containerCss = containerEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Container Default Default CSS"]');
    const containerPreview = containerEditor.querySelector<HTMLElement>('.fray-native-container-preview');
    check(containerCss && containerPreview, 'Container controls or preview are missing');
    const monochrome = document.createElement('span');
    monochrome.style.background = 'color-mix(in srgb, #fff 55%, #111)';
    document.body.appendChild(monochrome);
    containerPreview.style.setProperty('--entry-color', '#f00');
    check(getComputedStyle(containerPreview, '::before').backgroundColor === getComputedStyle(monochrome).backgroundColor,
      'The default Container flash must remain monochrome even when an entry color is present');
    monochrome.remove();
    containerPreview.style.removeProperty('--entry-color');
    editText(containerCss, 'border-radius: 19px');
    check(getComputedStyle(containerPreview).borderRadius === '19px', 'Container preview did not apply the override');
    const containerState = containerEditor.querySelector<HTMLButtonElement>('[aria-label="Container variant state"]');
    check(containerState, 'Container state selector is missing');
    selectDropdown(containerState, 'hover');
    const hoverCss = containerEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Container Default Hover CSS"]');
    check(hoverCss, 'Container hover editor is missing');
    editText(hoverCss, 'border-radius: 24px');
    check(getComputedStyle(containerPreview).borderRadius === '24px', 'Container preview did not show the selected hover state');
    selectDropdown(containerState, 'default');
    const containerName = containerEditor.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    const containerCreate = Array.from(containerEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Create copy');
    check(containerName && containerCreate, 'Container variant creation controls are missing');
    editText(containerName, 'Custom container');
    flushSync(() => containerCreate.click());
    const createdContainer = containerVariantHub.current().variants.find((variant) => variant.name === 'Custom container');
    check(createdContainer && createdContainer.styles.default.includes('19px') &&
      containerEditor.querySelector('[aria-label="Custom container"]'), 'Container copy did not preserve the edited appearance');
    const savedComponents = JSON.parse(variantOperations[variantOperations.length - 1].contents);
    check(savedComponents.variants.some((variant: { id: string }) => variant.id === created.id) &&
      savedComponents.text.variants.some((variant: { id: string }) => variant.id === createdText.id) &&
      savedComponents.container.variants.some((variant: { id: string }) => variant.id === createdContainer.id),
    'Saving Container must retain Button and Text variants');
    const containerOperation = variantOperations[variantOperations.length - 1];
    containerVariantHub.receive({ ...containerOperation, error: '' });
    containerVariantHub.receive({ ...containerOperation, save: false, error: '' });
    check(containerVariantHub.current().variants.some((variant) => variant.id === createdContainer.id) &&
      textVariantHub.current().variants.some((variant) => variant.id === createdText.id),
    'Container and Text variants did not survive reloading the shared registry');
    const invalidContainer = JSON.parse(containerOperation.contents);
    invalidContainer.container.variants = [{}];
    containerVariantHub.receive({ ...containerOperation, save: false, contents: JSON.stringify(invalidContainer), error: '' });
    check(!containerVariantHub.current().ready && containerVariantHub.current().error.includes('Invalid saved component variants'),
      'Malformed Container data must be reported instead of discarded');
    containerVariantHub.receive({ ...containerOperation, save: false, error: '' });
    flushSync(() => containerVariantHub.resetBuiltIn('fray-container-default'));
    check(getComputedStyle(containerPreview).borderRadius === '8px' &&
      containerVariantHub.current().variants.find((variant) => variant.id === createdContainer.id)?.styles.default.includes('19px'),
    'Resetting Container must restore the default without changing copies');
    const containerHost = document.createElement('div');
    document.body.appendChild(containerHost);
    const containerRoot = createRoot(containerHost);
    const previousContainerError = console.error;
    let missingContainerReported = false;
    try {
      flushSync(() => containerRoot.render(<NativeContainer as="article" variant={createdContainer.id}>In use</NativeContainer>));
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown container variant: ${createdContainer.id}`))) missingContainerReported = true;
      };
      flushSync(() => containerVariantHub.remove(createdContainer.id));
      check(containerHost.firstElementChild?.tagName === 'ARTICLE' &&
        containerHost.firstElementChild.getAttribute('data-fray-variant') === 'fray-container-default' && missingContainerReported,
      'A deleted Container variant must retain semantics, report the missing reference, and fall back');
    } finally {
      console.error = previousContainerError;
      flushSync(() => containerRoot.unmount());
      containerHost.remove();
    }
    const containerPicker = containerEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(containerPicker, 'Container component selector is missing');
    selectDropdown(containerPicker, 'panel');
    const panelEditor = panel.querySelector<HTMLElement>('[data-component-editor="panel"]');
    const panelCss = panelEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Panel Default Default CSS"]');
    const panelPreview = panelEditor?.querySelector<HTMLElement>('.fray-native-panel-preview');
    check(panelEditor && !panelEditor.hidden && containerEditor.hidden && panelCss && panelPreview,
      'Switching to Panel did not show its editor and preview');
    check(panel.tagName === 'SECTION' && panel.dataset.frayVariant === 'fray-panel-default' &&
      getComputedStyle(panel).borderRadius === '8px' && getComputedStyle(panel).backgroundColor === 'rgb(0, 0, 0)' &&
      getComputedStyle(panel).backgroundImage.startsWith('linear-gradient'),
    'The default Panel variant must retain the existing panel surface and semantics');
    editText(panelCss, 'border-radius: 14px; border-color: rgb(7, 8, 9)');
    check(getComputedStyle(panel).borderRadius === '14px' && getComputedStyle(panel).borderTopColor === 'rgb(7, 8, 9)' &&
      getComputedStyle(panelPreview).borderRadius === '14px',
    'Panel edits must update both the workspace panel and its preview');
    const panelState = panelEditor.querySelector<HTMLButtonElement>('[aria-label="Panel variant state"]');
    check(panelState, 'Panel state selector is missing');
    selectDropdown(panelState, 'hover');
    const panelHover = panelEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Panel Default Hover CSS"]');
    check(panelHover, 'Panel hover editor is missing');
    editText(panelHover, 'border-radius: 21px');
    check(getComputedStyle(panelPreview).borderRadius === '21px', 'Panel preview must show its selected hover state');
    selectDropdown(panelState, 'default');
    const panelName = panelEditor.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    const panelCreate = Array.from(panelEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Create copy');
    check(panelName && panelCreate, 'Panel copy controls are missing');
    let sharedContainer = '';
    flushSync(() => { sharedContainer = containerVariantHub.copy('fray-container-default', 'Panel test container'); });
    editText(panelName, 'Custom panel');
    flushSync(() => panelCreate.click());
    const createdPanel = panelVariantHub.current().variants.find((variant) => variant.name === 'Custom panel');
    check(createdPanel && createdPanel.styles.default.includes('14px') &&
      panelEditor.querySelector('[aria-label="Custom panel"]'), 'Panel copy did not preserve the edited appearance');
    const panelOperation = variantOperations[variantOperations.length - 1];
    const savedPanelComponents = JSON.parse(panelOperation.contents);
    check(savedPanelComponents.variants.some((variant: { id: string }) => variant.id === created.id) &&
      savedPanelComponents.text.variants.some((variant: { id: string }) => variant.id === createdText.id) &&
      savedPanelComponents.container.variants.some((variant: { id: string }) => variant.id === sharedContainer) &&
      savedPanelComponents.panel.variants.some((variant: { id: string }) => variant.id === createdPanel.id),
    'Saving Panel must retain the other component catalogs');
    panelVariantHub.receive({ ...panelOperation, error: '' });
    panelVariantHub.receive({ ...panelOperation, save: false, error: '' });
    check(panelVariantHub.current().variants.some((variant) => variant.id === createdPanel.id) &&
      containerVariantHub.current().variants.some((variant) => variant.id === sharedContainer),
    'Panel and Container variants did not survive reloading the shared registry');
    const invalidPanel = JSON.parse(panelOperation.contents);
    invalidPanel.panel.variants = [{}];
    panelVariantHub.receive({ ...panelOperation, save: false, contents: JSON.stringify(invalidPanel), error: '' });
    check(!panelVariantHub.current().ready && panelVariantHub.current().error.includes('Invalid saved component variants'),
      'Malformed Panel data must be reported instead of discarded');
    panelVariantHub.receive({ ...panelOperation, save: false, error: '' });
    flushSync(() => panelVariantHub.resetBuiltIn('fray-panel-default'));
    check(getComputedStyle(panel).borderRadius === '8px' && getComputedStyle(panelPreview).borderRadius === '8px' &&
      panelVariantHub.current().variants.find((variant) => variant.id === createdPanel.id)?.styles.default.includes('14px'),
    'Resetting Panel must restore the default without changing copies');
    const customPanelHost = document.createElement('div');
    document.body.appendChild(customPanelHost);
    const customPanelRoot = createRoot(customPanelHost);
    const previousPanelError = console.error;
    let missingPanelReported = false;
    try {
      flushSync(() => customPanelRoot.render(
        <Panel title="Custom panel" variant={createdPanel.id} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
          onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
      ));
      const customPanel = customPanelHost.querySelector<HTMLElement>('section.panel');
      check(customPanel && getComputedStyle(customPanel).borderRadius === '14px', 'Custom Panel styling did not apply');
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown panel variant: ${createdPanel.id}`))) missingPanelReported = true;
      };
      flushSync(() => panelVariantHub.remove(createdPanel.id));
      check(customPanel.dataset.frayVariant === 'fray-panel-default' && missingPanelReported,
        'A deleted Panel variant must report the missing reference and fall back');
    } finally {
      console.error = previousPanelError;
      flushSync(() => customPanelRoot.unmount());
      customPanelHost.remove();
    }
    flushSync(() => containerVariantHub.remove(sharedContainer));
    const panelPicker = panelEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(panelPicker, 'Panel component selector is missing');
    selectDropdown(panelPicker, 'status-icon');
    const statusEditor = panel.querySelector<HTMLElement>('[data-component-editor="status-icon"]');
    const statusCss = statusEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Default Default CSS"]');
    const statusPreview = statusEditor?.querySelector<HTMLElement>('.fray-native-status-icon-preview');
    check(statusEditor && !statusEditor.hidden && panelEditor.hidden && statusCss && statusPreview &&
      getComputedStyle(statusPreview).width === '9.5px' && getComputedStyle(statusPreview).backgroundColor === 'rgb(255, 255, 255)',
    'Status Icon editor must preview the existing status marker');
    const iconHost = document.createElement('div');
    document.body.appendChild(iconHost);
    const iconRoot = createRoot(iconHost);
    try {
      flushSync(() => iconRoot.render(<NativeStatusIcon role="img" aria-label="Received" />));
      const icon = iconHost.querySelector<HTMLElement>('[role="img"]');
      check(icon && icon.getAttribute('aria-label') === 'Received' && getComputedStyle(icon).width === '9.5px',
        'Status Icon must preserve native semantics and default appearance');
      editText(statusCss, 'width: 14px; background: rgb(7, 8, 9)');
      check(getComputedStyle(icon).width === '14px' && getComputedStyle(icon).backgroundColor === 'rgb(7, 8, 9)' &&
        getComputedStyle(statusPreview).width === '14px', 'Status Icon edits must reach markers and previews');
      const statusState = statusEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon variant state"]');
      check(statusState, 'Status Icon state selector is missing');
      selectDropdown(statusState, 'hover');
      const statusHover = statusEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Default Hover CSS"]');
      check(statusHover, 'Status Icon hover editor is missing');
      editText(statusHover, 'width: 18px');
      check(getComputedStyle(statusPreview).width === '18px', 'Status Icon preview must show the selected hover state');
      let copiedIcon = '';
      let retainedPanel = '';
      let retainedContainer = '';
      flushSync(() => {
        retainedPanel = panelVariantHub.copy('fray-panel-default', 'Status test panel');
        retainedContainer = containerVariantHub.copy('fray-container-default', 'Status test container');
        copiedIcon = statusIconVariantHub.copy('fray-status-icon-default', 'Custom status icon');
      });
      const statusOperation = variantOperations[variantOperations.length - 1];
      const savedStatusComponents = JSON.parse(statusOperation.contents);
      check(savedStatusComponents.statusIcon.variants.some((variant: { id: string }) => variant.id === copiedIcon) &&
        savedStatusComponents.variants.some((variant: { id: string }) => variant.id === created.id) &&
        savedStatusComponents.text.variants.some((variant: { id: string }) => variant.id === createdText.id) &&
        savedStatusComponents.panel.variants.some((variant: { id: string }) => variant.id === retainedPanel) &&
        savedStatusComponents.container.variants.some((variant: { id: string }) => variant.id === retainedContainer),
      'Status Icon saves must retain other component catalogs');
      statusIconVariantHub.receive({ ...statusOperation, error: '' });
      statusIconVariantHub.receive({ ...statusOperation, save: false, error: '' });
      check(statusIconVariantHub.current().variants.some((variant) => variant.id === copiedIcon),
        'Status Icon copy must survive a registry reload');
      const invalidStatus = JSON.parse(statusOperation.contents);
      invalidStatus.statusIcon.variants = [{}];
      statusIconVariantHub.receive({ ...statusOperation, save: false, contents: JSON.stringify(invalidStatus), error: '' });
      check(!statusIconVariantHub.current().ready && statusIconVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Status Icon data must be reported');
      statusIconVariantHub.receive({ ...statusOperation, save: false, error: '' });
      flushSync(() => statusIconVariantHub.resetBuiltIn('fray-status-icon-default'));
      check(getComputedStyle(icon).width === '9.5px' &&
        statusIconVariantHub.current().variants.find((variant) => variant.id === copiedIcon)?.styles.default.includes('14px'),
      'Reset must restore the default without changing copies');
      flushSync(() => iconRoot.render(<NativeStatusIcon variant={copiedIcon} role="img" aria-label="Received" />));
      check(getComputedStyle(icon).width === '14px', 'Custom Status Icon did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown status icon variant: ${copiedIcon}`))) missingReported = true;
        };
        flushSync(() => statusIconVariantHub.remove(copiedIcon));
        check(icon.dataset.frayVariant === 'fray-status-icon-default' && missingReported &&
          icon.getAttribute('aria-label') === 'Received', 'Deleted Status Icon must report and fall back without losing semantics');
      } finally {
        console.error = previousError;
      }
      flushSync(() => {
        panelVariantHub.remove(retainedPanel);
        containerVariantHub.remove(retainedContainer);
      });
    } finally {
      flushSync(() => iconRoot.unmount());
      iconHost.remove();
    }
    const statusPicker = statusEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(statusPicker, 'Status Icon component selector is missing');
    selectDropdown(statusPicker, 'status-icon-menu');
    const menuEditor = panel.querySelector<HTMLElement>('[data-component-editor="status-icon-menu"]');
    const menuCss = menuEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Menu Default Default CSS"]');
    const menuPreview = menuEditor?.querySelector<HTMLElement>('.fray-native-status-icon-menu-preview');
    check(menuEditor && !menuEditor.hidden && statusEditor.hidden && menuCss && menuPreview,
      'Status Icon Menu editor and preview are missing');
    const previewActivation = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon Menu preview activation"]');
    const previewPresentation = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon Menu preview presentation"]');
    check(previewActivation && previewPresentation, 'Status menu preview options are missing');
    selectDropdown(previewActivation, 'click');
    flushSync(() => menuEditor.querySelector<HTMLButtonElement>('.fray-native-status-icon-menu-preview .fray-status-menu-trigger')!.click());
    check(menuEditor.querySelector('.fray-native-status-icon-menu-preview .fray-status-menu-trigger')?.getAttribute('aria-expanded') === 'true' &&
      menuEditor.querySelectorAll('.fray-native-status-icon-menu-preview .fray-status-menu-items button').length === 2,
    'Menu preview must open interactively with multiple items');
    selectDropdown(previewPresentation, 'replace');
    check(menuEditor.querySelector('.fray-native-status-icon-menu-preview')?.getAttribute('data-presentation') === 'replace',
      'Menu preview must switch presentation');
    selectDropdown(previewActivation, 'hover-focus');
    selectDropdown(previewPresentation, 'beside');
    const activeMenuPreview = menuEditor.querySelector<HTMLElement>('.fray-native-status-icon-menu-preview');
    check(activeMenuPreview, 'Status menu preview is missing after switching modes');
    const menuHost = document.createElement('div');
    document.body.appendChild(menuHost);
    const menuRoot = createRoot(menuHost);
    try {
      flushSync(() => menuRoot.render(<NativeStatusIconMenu presentation="beside" triggerLabel="Test menu">
        <button>First item</button><button>Second item</button>
      </NativeStatusIconMenu>));
      const menu = menuHost.querySelector<HTMLElement>('.fray-native-status-icon-menu');
      check(menu && menu.querySelectorAll('.fray-status-menu-items button').length === 2,
        'Status Icon Menu must accept multiple independent items');
      editText(menuCss, 'border: 2px solid rgb(7, 8, 9)');
      check(getComputedStyle(menu).borderTopWidth === '2px' && getComputedStyle(activeMenuPreview).borderTopColor === 'rgb(7, 8, 9)',
        'Status Icon Menu edits must reach real menus and previews');
      const menuState = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon Menu variant state"]');
      check(menuState, 'Status Icon Menu state selector is missing');
      selectDropdown(menuState, 'hover');
      const menuHover = menuEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Menu Default Hover CSS"]');
      check(menuHover, 'Status Icon Menu hover editor is missing');
      editText(menuHover, 'border-width: 4px');
      check(getComputedStyle(activeMenuPreview).borderTopWidth === '4px', 'Menu preview must show its selected state');
      let copiedMenu = '';
      let retainedIcon = '';
      flushSync(() => {
        retainedIcon = statusIconVariantHub.copy('fray-status-icon-default', 'Menu test icon');
        copiedMenu = statusIconMenuVariantHub.copy('fray-status-icon-menu-default', 'Custom status menu');
      });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.statusIconMenu.variants.some((item: { id: string }) => item.id === copiedMenu) &&
        saved.statusIcon.variants.some((item: { id: string }) => item.id === retainedIcon) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id) &&
        saved.variants.some((item: { id: string }) => item.id === created.id),
      'Menu saves must retain other component catalogs');
      statusIconMenuVariantHub.receive({ ...operation, error: '' });
      statusIconMenuVariantHub.receive({ ...operation, save: false, error: '' });
      check(statusIconMenuVariantHub.current().variants.some((item) => item.id === copiedMenu),
        'Menu copy must survive a registry reload');
      const invalid = JSON.parse(operation.contents);
      invalid.statusIconMenu.variants = [{}];
      statusIconMenuVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!statusIconMenuVariantHub.current().ready && statusIconMenuVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed menu data must be reported');
      statusIconMenuVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => statusIconMenuVariantHub.resetBuiltIn('fray-status-icon-menu-default'));
      check(getComputedStyle(menu).borderTopWidth === '0px' &&
        statusIconMenuVariantHub.current().variants.find((item) => item.id === copiedMenu)?.styles.default.includes('2px'),
      'Reset must restore the menu without altering copies');
      flushSync(() => menuRoot.render(<NativeStatusIconMenu variant={copiedMenu} presentation="beside">
        <button>First item</button><button>Second item</button>
      </NativeStatusIconMenu>));
      check(getComputedStyle(menu).borderTopWidth === '2px', 'Custom menu appearance did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown status icon menu variant: ${copiedMenu}`))) missingReported = true;
        };
        flushSync(() => statusIconMenuVariantHub.remove(copiedMenu));
        check(menu.dataset.frayVariant === 'fray-status-icon-menu-default' && missingReported &&
          menu.querySelectorAll('.fray-status-menu-items button').length === 2,
        'Missing menu variants must report and fall back without losing items');
      } finally {
        console.error = previousError;
      }
      flushSync(() => statusIconVariantHub.remove(retainedIcon));
    } finally {
      flushSync(() => menuRoot.unmount());
      menuHost.remove();
    }
    const menuPicker = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(menuPicker, 'Status Icon Menu component selector is missing');
    selectDropdown(menuPicker, 'process-indicator');
    const processEditor = panel.querySelector<HTMLElement>('[data-component-editor="process-indicator"]');
    const processCss = processEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Process Indicator Engine Default CSS"]');
    const processPreview = processEditor?.querySelector<HTMLElement>('.fray-native-process-indicator-preview');
    const processSelect = processEditor?.querySelector<HTMLButtonElement>('[aria-label="Process Indicator preview process"]');
    check(processEditor && !processEditor.hidden && menuEditor.hidden && processCss && processPreview && !processSelect,
      'Process Indicator editor must show the Engine variant without a process selector');
    const previewBars = Array.from(processPreview.querySelectorAll<HTMLElement>('.fray-native-process-indicator-bar'));
    check(previewBars.length === 5 && previewBars.map((bar) => bar.dataset.active).join(',') === 'false,true,false,false,false' &&
      getComputedStyle(processPreview).width === '24px' && getComputedStyle(processPreview).height === '12px',
    'Process Indicator preview must match the existing Engine indicator');
    const processHost = document.createElement('div');
    document.body.appendChild(processHost);
    const processRoot = createRoot(processHost);
    try {
      const presetVariants = processIndicatorPresets.map(({ id }) =>
        processIndicatorVariantHub.current().variants.find((variant) => variant.id === id)!);
      flushSync(() => processRoot.render(<NativeComponentPreviews component="process-indicator" selected={presetVariants}
        state="default" previewId={presetVariants[0].id} />));
      const presetPreviews = processHost.querySelectorAll<HTMLElement>('.fray-native-process-indicator-preview');
      check(presetPreviews.length === 5 && !processHost.querySelector('[aria-label="Process Indicator preview process"]'),
        'Each process must have its own preview without a process selector');
      presetPreviews.forEach((preview, index) => {
        const bars = Array.from(preview.querySelectorAll<HTMLElement>('.fray-native-process-indicator-bar'));
        check(bars.every((bar, barIndex) => bar.dataset.active === String(index === barIndex)),
          `Process variant ${processIndicatorPresets[index].id} must highlight its own bar`);
      });
      flushSync(() => processRoot.render(<NativeProcessIndicator selectedProcess={1} label="Fray Engine" />));
      const indicator = processHost.querySelector<HTMLElement>('.fray-native-process-indicator');
      check(indicator && indicator.dataset.frayVariant === 'fray-process-indicator-engine' &&
        indicator.getAttribute('role') === 'img' && indicator.getAttribute('aria-label') === 'Fray Engine',
      'Known processes must select their own variant and retain their accessible label');
      editText(processCss, 'width: 48px; --fray-process-indicator-bar-color: rgb(7, 8, 9); --fray-process-indicator-inactive-opacity: .4');
      check(getComputedStyle(indicator).width === '48px' && getComputedStyle(processPreview).width === '48px' &&
        getComputedStyle(previewBars[0]).backgroundColor === 'rgb(7, 8, 9)' &&
        getComputedStyle(previewBars[0]).opacity === '0.4' && getComputedStyle(previewBars[1]).opacity === '1',
      'Indicator edits must reach real indicators, preview bars, and selected states');
      const processState = processEditor.querySelector<HTMLButtonElement>('[aria-label="Process Indicator variant state"]');
      check(processState, 'Process Indicator state selector is missing');
      selectDropdown(processState, 'hover');
      const processHover = processEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Process Indicator Engine Hover CSS"]');
      check(processHover, 'Process Indicator hover editor is missing');
      editText(processHover, 'width: 55px');
      check(getComputedStyle(processPreview).width === '55px', 'Process Indicator preview must show its selected state');
      let copiedProcess = '';
      let copiedMain = '';
      let retainedMenu = '';
      flushSync(() => {
        retainedMenu = statusIconMenuVariantHub.copy('fray-status-icon-menu-default', 'Process test menu');
        copiedProcess = processIndicatorVariantHub.copy('fray-process-indicator-engine', 'Custom process indicator');
        copiedMain = processIndicatorVariantHub.copy('fray-process-indicator-main', 'Custom Main indicator');
      });
      let operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.processIndicator.variants.some((item: { id: string }) => item.id === copiedProcess) &&
        saved.statusIconMenu.variants.some((item: { id: string }) => item.id === retainedMenu) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id) &&
        saved.variants.some((item: { id: string }) => item.id === created.id),
      'Process Indicator saves must retain other component catalogs');
      processIndicatorVariantHub.receive({ ...operation, error: '' });
      processIndicatorVariantHub.receive({ ...operation, save: false, error: '' });
      check(processIndicatorVariantHub.current().variants.some((item) => item.id === copiedProcess),
        'Process Indicator copy must survive a registry reload');
      check(processIndicatorVariantHub.current().variants.find((item) => item.id === copiedMain)?.previewProcess === 3,
        'A copied process variant must retain its preview process after reload');
      const mainCopy = processIndicatorVariantHub.current().variants.find((item) => item.id === copiedMain)!;
      flushSync(() => processIndicatorVariantHub.update(copiedMain, mainCopy.name, mainCopy.styles));
      flushSync(() => updateComponentProperties([{ component: 'process-indicator', variantId: copiedMain,
        state: 'default', property: 'width', value: '31px' }]));
      operation = variantOperations[variantOperations.length - 1];
      processIndicatorVariantHub.receive({ ...operation, error: '' });
      processIndicatorVariantHub.receive({ ...operation, save: false, error: '' });
      check(processIndicatorVariantHub.current().variants.find((item) => item.id === copiedMain)?.previewProcess === 3,
        'Editing a copied variant must retain its preview process');
      const copyHost = document.createElement('div');
      document.body.appendChild(copyHost);
      const copyRoot = createRoot(copyHost);
      try {
        const updatedMain = processIndicatorVariantHub.current().variants.find((item) => item.id === copiedMain)!;
        flushSync(() => copyRoot.render(<NativeComponentPreviews component="process-indicator" selected={[updatedMain]}
          state="default" previewId={copiedMain} />));
        const bars = copyHost.querySelectorAll<HTMLElement>('.fray-native-process-indicator-bar');
        check(bars.length === 5 && bars[2].dataset.active === 'true',
          'Copied Main indicator preview must highlight Main');
      } finally {
        flushSync(() => copyRoot.unmount());
        copyHost.remove();
      }
      const invalid = JSON.parse(operation.contents);
      invalid.processIndicator.variants = [{}];
      processIndicatorVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!processIndicatorVariantHub.current().ready && processIndicatorVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Process Indicator data must be reported');
      processIndicatorVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => processIndicatorVariantHub.resetBuiltIn('fray-process-indicator-engine'));
      check(getComputedStyle(indicator).width === '24px' &&
        processIndicatorVariantHub.current().variants.find((item) => item.id === copiedProcess)?.styles.default.includes('48px'),
      'Reset must restore the indicator without altering copies');
      flushSync(() => processRoot.render(<NativeProcessIndicator variant={copiedProcess} selectedProcess={3} label="Fray Main" />));
      check(getComputedStyle(indicator).width === '48px' &&
        indicator.querySelectorAll('[data-active="true"]').length === 1,
      'Custom Process Indicator appearance or selection did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown process indicator variant: ${copiedProcess}`))) missingReported = true;
        };
        flushSync(() => processIndicatorVariantHub.remove(copiedProcess));
        check(String(indicator.dataset.frayVariant) === 'fray-process-indicator-engine' && missingReported &&
          indicator.getAttribute('aria-label') === 'Fray Main' && indicator.querySelectorAll('[data-active="true"]').length === 1,
        'Missing Process Indicator variants must report and fall back without losing selection');
      } finally {
        console.error = previousError;
      }
      flushSync(() => statusIconMenuVariantHub.remove(retainedMenu));
      flushSync(() => processIndicatorVariantHub.remove(copiedMain));
      flushSync(() => processRoot.render(<NativeProcessIndicator selectedProcess={99} label="Process 99" />));
      check(String(indicator.dataset.frayVariant) === 'fray-process-indicator-engine' &&
        indicator.getAttribute('aria-label') === 'Process 99' && !indicator.querySelector('[data-active="true"]'),
      'Unknown processes must use the Engine appearance without a selected bar');
    } finally {
      flushSync(() => processRoot.unmount());
      processHost.remove();
    }
    const processPicker = processEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(processPicker, 'Process Indicator component selector is missing');
    selectDropdown(processPicker, 'link');
    const linkEditor = panel.querySelector<HTMLElement>('[data-component-editor="link"]');
    const linkCss = linkEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Link Default Default CSS"]');
    const linkPreview = linkEditor?.querySelector<HTMLButtonElement>('.fray-native-link-preview');
    check(linkEditor && !linkEditor.hidden && processEditor.hidden && linkCss && linkPreview,
      'Link editor or preview is missing');
    const linkHost = document.createElement('div');
    linkHost.style.font = '13px/1.5 system-ui, sans-serif';
    document.body.appendChild(linkHost);
    const linkRoot = createRoot(linkHost);
    let activations = 0;
    let submissions = 0;
    try {
      flushSync(() => linkRoot.render(
        <form onSubmit={(event) => { event.preventDefault(); submissions++; }}>
          <NativeLink as="button" onClick={() => { activations++; }}>Action</NativeLink>
          <NativeLink href="#link-probe">Navigation</NativeLink>
        </form>
      ));
      const action = linkHost.querySelector<HTMLButtonElement>('.fray-native-link');
      const anchor = linkHost.querySelector<HTMLAnchorElement>('a.fray-native-link');
      check(action && anchor && anchor.getAttribute('href') === '#link-probe',
        'Link must preserve native action and navigation semantics');
      const defaultColor = getComputedStyle(action).color;
      for (const property of ['color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
        'text-decoration-line', 'text-decoration-color', 'cursor']) {
        check(getComputedStyle(action).getPropertyValue(property) === getComputedStyle(anchor).getPropertyValue(property),
          `Native Link actions and anchors must share ${property}`);
      }
      action.click();
      check(activations === 1 && submissions === 0, 'Link actions must not submit forms by default');
      editText(linkCss, 'color: rgb(7, 8, 9)');
      check(getComputedStyle(action).color === 'rgb(7, 8, 9)' &&
        getComputedStyle(anchor).color === 'rgb(7, 8, 9)' && getComputedStyle(linkPreview).color === 'rgb(7, 8, 9)',
      'Link edits must update actions, anchors, and previews');
      const linkState = linkEditor.querySelector<HTMLButtonElement>('[aria-label="Link variant state"]');
      check(linkState, 'Link state selector is missing');
      selectDropdown(linkState, 'hover');
      const linkHover = linkEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Link Default Hover CSS"]');
      check(linkHover, 'Link hover editor is missing');
      editText(linkHover, 'color: rgb(10, 11, 12)');
      check(getComputedStyle(linkPreview).color === 'rgb(10, 11, 12)', 'Link preview must show its selected state');
      selectDropdown(linkState, 'disabled');
      check(linkPreview.disabled && linkPreview.getAttribute('aria-disabled') === 'true',
        'Disabled Link previews must be non-interactive and expose their state');
      let copiedLink = '';
      let retainedProcess = '';
      flushSync(() => {
        retainedProcess = processIndicatorVariantHub.copy('fray-process-indicator-engine', 'Link test indicator');
        copiedLink = linkVariantHub.copy('fray-link-default', 'Custom link');
      });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.link.variants.some((item: { id: string }) => item.id === copiedLink) &&
        saved.processIndicator.variants.some((item: { id: string }) => item.id === retainedProcess) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id),
      'Link saves must retain other component catalogs');
      linkVariantHub.receive({ ...operation, error: '' });
      linkVariantHub.receive({ ...operation, save: false, error: '' });
      check(linkVariantHub.current().variants.some((item) => item.id === copiedLink), 'Link copy must survive reload');
      const invalid = JSON.parse(operation.contents);
      invalid.link.variants = [{}];
      linkVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!linkVariantHub.current().ready && linkVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Link data must be reported');
      linkVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => linkVariantHub.resetBuiltIn('fray-link-default'));
      check(getComputedStyle(action).color === defaultColor &&
        linkVariantHub.current().variants.find((item) => item.id === copiedLink)?.styles.default.includes('rgb(7, 8, 9)'),
      'Reset must restore the Link without altering copies');
      flushSync(() => linkRoot.render(<NativeLink as="button" variant={copiedLink}>Custom</NativeLink>));
      const custom = linkHost.querySelector<HTMLButtonElement>('.fray-native-link');
      check(custom && getComputedStyle(custom).color === 'rgb(7, 8, 9)', 'Custom Link appearance did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown link variant: ${copiedLink}`))) missingReported = true;
        };
        flushSync(() => linkVariantHub.remove(copiedLink));
        check(custom.dataset.frayVariant === 'fray-link-default' && missingReported && custom.textContent === 'Custom',
          'Missing Link variants must report and fall back without losing content');
      } finally {
        console.error = previousError;
      }
      flushSync(() => processIndicatorVariantHub.remove(retainedProcess));
    } finally {
      flushSync(() => linkRoot.unmount());
      linkHost.remove();
    }
    const linkPicker = linkEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(linkPicker, 'Link component selector is missing');
    selectDropdown(linkPicker, 'text-field');
    const fieldEditor = panel.querySelector<HTMLElement>('[data-component-editor="text-field"]');
    const fieldPicker = fieldEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const fieldCss = fieldEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Field Default Default CSS"]');
    const fieldPreview = fieldEditor?.querySelector<HTMLInputElement>('.fray-native-text-field-preview[data-fray-variant="fray-text-field-default"]');
    check(fieldEditor && !fieldEditor.hidden && fieldPicker && fieldCss && fieldPreview &&
      fieldEditor.querySelector('[data-fray-variant="fray-text-field-scrollable-text"]') &&
      fieldEditor.querySelector('[data-fray-variant="fray-text-field-css"]') &&
      fieldEditor.querySelector('[data-fray-variant="fray-text-field-labeled"]'), 'Text Field variants and previews are missing');
    const fieldHost = document.createElement('div');
    document.body.appendChild(fieldHost);
    const fieldRoot = createRoot(fieldHost);
    try {
      flushSync(() => fieldRoot.render(<>
        <NativeTextField aria-label="Test field" />
        <NativeTextField variant="fray-text-field-css" aria-label="Test CSS field" />
        <NativeLabeledTextField label="Labeled field" defaultValue="Fray" />
      </>));
      const field = fieldHost.querySelector<HTMLInputElement>('input');
      check(field && getComputedStyle(field).height === '34px', 'Default Text Field should match the search field');
      const cssField = fieldHost.querySelector<HTMLInputElement>('[aria-label="Test CSS field"]');
      check(cssField && ['height', 'padding', 'border', 'border-radius', 'background-color', 'color', 'font-size', 'line-height']
        .every((property) => getComputedStyle(cssField).getPropertyValue(property) === getComputedStyle(field).getPropertyValue(property)) &&
        getComputedStyle(cssField).fontFamily.includes('monospace'),
      'CSS Text Field must match the default appearance with a monospace font');
      const labeled = fieldHost.querySelector<HTMLInputElement>('[data-fray-variant="fray-text-field-labeled"]');
      const labeledPreview = fieldEditor.querySelector<HTMLInputElement>('.fray-native-text-field-preview[data-fray-variant="fray-text-field-labeled"]');
      const labeledCss = fieldEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Field Labeled Default CSS"]');
      check(labeled && labeledPreview && labeledCss && labeled.labels?.[0]?.textContent === 'Labeled field',
        'Labeled field, preview, or label association is missing');
      editText(labeledCss, 'height: 47px');
      check(getComputedStyle(labeled).height === '47px' && getComputedStyle(labeledPreview).height === '47px',
        'Labeled field edits did not reach the live field and preview');
      flushSync(() => textFieldVariantHub.resetBuiltIn('fray-text-field-labeled'));
      check(getComputedStyle(labeled).height === '40px', 'Labeled field reset did not restore its default');
      editText(fieldPreview, 'Preview text');
      check(fieldPreview.value === 'Preview text', 'Text Field preview must be editable');
      editText(fieldCss, 'background-color: rgb(7, 8, 9)');
      check(getComputedStyle(field).backgroundColor === 'rgb(7, 8, 9)' &&
        getComputedStyle(fieldPreview).backgroundColor === 'rgb(7, 8, 9)' &&
        consoleSearch.dataset.frayVariant === 'fray-text-field-default' &&
        getComputedStyle(consoleSearch).backgroundColor === 'rgb(7, 8, 9)',
      'Text Field edits must update real inputs and previews');
      const state = fieldEditor.querySelector<HTMLButtonElement>('[aria-label="Text Field variant state"]');
      check(state, 'Text Field state selector is missing');
      selectDropdown(state, 'disabled');
      check(fieldPreview.disabled, 'Disabled Text Field previews must actually be disabled');
      let copied = '';
      flushSync(() => { copied = textFieldVariantHub.copy('fray-text-field-default', 'Custom field'); });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.textField.variants.some((item: { id: string }) => item.id === copied) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id),
      'Text Field saves must preserve other component catalogs');
      textFieldVariantHub.receive({ ...operation, error: '' });
      textFieldVariantHub.receive({ ...operation, save: false, error: '' });
      check(textFieldVariantHub.current().variants.some((item) => item.id === copied), 'Text Field copy must survive reload');
      const invalid = JSON.parse(operation.contents);
      invalid.textField.variants = [{}];
      textFieldVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!textFieldVariantHub.current().ready && textFieldVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Text Field data must be reported');
      textFieldVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => textFieldVariantHub.resetBuiltIn('fray-text-field-default'));
      check(getComputedStyle(field).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        textFieldVariantHub.current().variants.find((item) => item.id === copied)?.styles.default.includes('rgb(7, 8, 9)'),
      'Text Field reset must preserve independent copies');
      flushSync(() => textFieldVariantHub.remove(copied));
    } finally {
      flushSync(() => fieldRoot.unmount());
      fieldHost.remove();
    }
    selectDropdown(fieldPicker, 'scrollable-text');
    const scrollEditor = panel.querySelector<HTMLElement>('[data-component-editor="scrollable-text"]');
    const scrollPicker = scrollEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const scrollCss = scrollEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Scrollable Text Default Default CSS"]');
    let scrollPreview = scrollEditor?.querySelector<HTMLButtonElement>('button.fray-scrollable-text-preview');
    check(scrollEditor && !scrollEditor.hidden && scrollPicker && scrollCss && scrollPreview,
      'Scrollable Text editor and preview are missing');
    const actualHost = document.createElement('div');
    document.body.appendChild(actualHost);
    const actualRoot = createRoot(actualHost);
    flushSync(() => actualRoot.render(<FraySlider variant="value" aria-label="Actual value" value="10px"
      rules={{ units: ['px'], step: 1 }} onValueChange={() => {}} />));
    const actualValue = actualHost.querySelector<HTMLButtonElement>('button.fray-scrubbing-value');
    check(actualValue && actualValue.dataset.frayVariant === 'fray-scrollable-text-default' &&
      getComputedStyle(actualValue).color === 'rgb(138, 138, 138)' &&
      getComputedStyle(actualValue).cursor === 'ew-resize',
    `Existing numeric controls must use the packaged Scrollable Text appearance: ${actualValue ?
      `${actualValue.dataset.frayVariant} ${getComputedStyle(actualValue).color} ${getComputedStyle(actualValue).cursor} disabled=${actualValue.disabled}` : 'missing'}`);
    editText(scrollCss, 'color: rgb(7, 8, 9)');
    check(getComputedStyle(actualValue).color === 'rgb(7, 8, 9)' &&
      getComputedStyle(scrollPreview).color === 'rgb(7, 8, 9)', 'Scrollable Text edits must reach real controls and previews');
    flushSync(() => scrollPreview!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    const scrollInput = scrollEditor.querySelector<HTMLInputElement>('input.fray-scrollable-text-preview');
    check(scrollInput?.dataset.frayVariant === 'fray-text-field-scrollable-text',
      'The preview must open the independently styled Scrollable Text input');
    editText(scrollInput, '75%');
    flushSync(() => scrollInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    scrollPreview = scrollEditor.querySelector<HTMLButtonElement>('button.fray-scrollable-text-preview');
    check(scrollPreview?.textContent === '75%', 'The Scrollable Text preview must accept typed values');
    const scrollState = scrollEditor.querySelector<HTMLButtonElement>('[aria-label="Scrollable Text variant state"]');
    check(scrollState, 'Scrollable Text state selector is missing');
    selectDropdown(scrollState, 'hover');
    check(getComputedStyle(scrollPreview).color === 'rgb(255, 255, 255)', 'Selected hover state must reach the preview');
    selectDropdown(scrollState, 'disabled');
    check(scrollPreview.disabled, 'Disabled Scrollable Text previews must not be interactive');
    let scrollCopy = '';
    flushSync(() => { scrollCopy = scrollableTextVariantHub.copy('fray-scrollable-text-default', 'Custom scrollable text'); });
    const scrollOperation = variantOperations[variantOperations.length - 1];
    const scrollSaved = JSON.parse(scrollOperation.contents);
    check(scrollSaved.scrollableText.variants.some((item: { id: string }) => item.id === scrollCopy) &&
      scrollSaved.textField && scrollSaved.text.variants.some((item: { id: string }) => item.id === createdText.id),
    'Scrollable Text saves must preserve other component catalogs');
    scrollableTextVariantHub.receive({ ...scrollOperation, error: '' });
    scrollableTextVariantHub.receive({ ...scrollOperation, save: false, error: '' });
    check(scrollableTextVariantHub.current().variants.some((item) => item.id === scrollCopy),
      'Scrollable Text copy must survive reload');
    const invalidScrollable = JSON.parse(scrollOperation.contents);
    invalidScrollable.scrollableText.variants = [{}];
    scrollableTextVariantHub.receive({ ...scrollOperation, save: false, contents: JSON.stringify(invalidScrollable), error: '' });
    check(!scrollableTextVariantHub.current().ready && scrollableTextVariantHub.current().error.includes('Invalid saved component variants'),
      'Malformed Scrollable Text data must be reported');
    scrollableTextVariantHub.receive({ ...scrollOperation, save: false, error: '' });
    flushSync(() => scrollableTextVariantHub.resetBuiltIn('fray-scrollable-text-default'));
    check(getComputedStyle(actualValue).color === 'rgb(138, 138, 138)' &&
      scrollableTextVariantHub.current().variants.find((item) => item.id === scrollCopy)?.styles.default.includes('rgb(7, 8, 9)'),
    'Resetting Scrollable Text must preserve independent copies');
    const missingHost = document.createElement('div');
    document.body.appendChild(missingHost);
    const missingRoot = createRoot(missingHost);
    const previousScrollError = console.error;
    let missingScrollReported = false;
    try {
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown scrollable text variant: ${scrollCopy}`))) missingScrollReported = true;
      };
      flushSync(() => missingRoot.render(<NativeScrollableText variant={scrollCopy} value="2px"
        rules={{ units: ['px'], step: 1 }} onChange={() => {}} />));
      flushSync(() => scrollableTextVariantHub.remove(scrollCopy));
      check(missingHost.querySelector('button')?.dataset.frayVariant === 'fray-scrollable-text-default' && missingScrollReported,
        'Missing Scrollable Text variants must be reported and fall back');
    } finally {
      console.error = previousScrollError;
      flushSync(() => missingRoot.unmount());
      missingHost.remove();
    }
    flushSync(() => actualRoot.unmount());
    actualHost.remove();
    selectDropdown(scrollPicker, 'slider');
    const sliderEditor = panel.querySelector<HTMLElement>('[data-component-editor="slider"]');
    const sliderPicker = sliderEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const sliderCss = sliderEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Slider Default Default CSS"]');
    const sliderPreview = sliderEditor?.querySelector<HTMLInputElement>('.fray-native-slider-preview');
    check(sliderEditor && !sliderEditor.hidden && sliderPicker && sliderCss && sliderPreview && sliderPreview.value === '50',
      'Slider editor and interactive preview are missing');
    check(getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-rail-height').trim() === '1px' &&
      getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-thumb-size').trim() === '9.5px',
    'Slider preview must retain the packaged rail and thumb dimensions');
    editText(sliderPreview, '65');
    check(String(sliderPreview.value) === '65' && sliderPreview.style.getPropertyValue('--fray-slider-progress') === '65%',
      'Slider preview must update its value and highlighted progress');
    const sliderHost = document.createElement('div');
    document.body.appendChild(sliderHost);
    const sliderRoot = createRoot(sliderHost);
    try {
      flushSync(() => sliderRoot.render(<NativeSlider aria-label="Real slider" value={40} onValueChange={() => {}} strip={false} />));
      const realSlider = sliderHost.querySelector<HTMLInputElement>('input');
      check(realSlider && realSlider.type === 'range' && realSlider.dataset.strip === 'false' &&
        realSlider.style.getPropertyValue('--fray-slider-progress') === '40%' &&
        getComputedStyle(realSlider).getPropertyValue('--fray-slider-thumb-size').trim() === '9.5px',
      'Slider must retain its native range semantics, optional strip, and packaged dimensions');
      editText(sliderCss, '--fray-slider-thumb-size: 15px; color: rgb(7, 8, 9)');
      check(getComputedStyle(realSlider).getPropertyValue('--fray-slider-thumb-size').trim() === '15px' &&
        getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-thumb-size').trim() === '15px' &&
        getComputedStyle(realSlider).color === 'rgb(7, 8, 9)', 'Slider variant edits must reach real inputs and previews');
      const strip = sliderEditor.querySelector<HTMLInputElement>('.style-editor-native-preview > label input[type="checkbox"]');
      check(strip?.checked, 'Slider preview strip toggle is missing');
      flushSync(() => strip.click());
      check(sliderPreview.dataset.strip === 'false', 'Slider preview must toggle its highlighted strip');
      const sliderState = sliderEditor.querySelector<HTMLButtonElement>('[aria-label="Slider variant state"]');
      check(sliderState, 'Slider state selector is missing');
      selectDropdown(sliderState, 'hover');
      check(getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-thumb-color').trim() === '#fff',
        'Slider preview must show its selected hover state');
      selectDropdown(sliderState, 'disabled');
      check(sliderPreview.disabled, 'Disabled Slider previews must not be interactive');
      let copiedSlider = '';
      flushSync(() => { copiedSlider = sliderVariantHub.copy('fray-slider-default', 'Custom slider'); });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.slider.variants.some((item: { id: string }) => item.id === copiedSlider) &&
        saved.scrollableText && saved.textField, 'Slider saves must preserve other component catalogs');
      sliderVariantHub.receive({ ...operation, error: '' });
      sliderVariantHub.receive({ ...operation, save: false, error: '' });
      check(sliderVariantHub.current().variants.some((item) => item.id === copiedSlider), 'Slider copy must survive reload');
      const invalid = JSON.parse(operation.contents);
      invalid.slider.variants = [{}];
      sliderVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!sliderVariantHub.current().ready && sliderVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Slider data must be reported');
      sliderVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => sliderVariantHub.resetBuiltIn('fray-slider-default'));
      check(getComputedStyle(realSlider).getPropertyValue('--fray-slider-thumb-size').trim() === '9.5px' &&
        sliderVariantHub.current().variants.find((item) => item.id === copiedSlider)?.styles.default.includes('15px'),
      'Slider reset must preserve independent copies');
      const previousSliderError = console.error;
      let missingSliderReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown slider variant: ${copiedSlider}`))) missingSliderReported = true;
        };
        flushSync(() => sliderRoot.render(<NativeSlider variant={copiedSlider} value={40} onValueChange={() => {}} />));
        flushSync(() => sliderVariantHub.remove(copiedSlider));
        check(sliderHost.querySelector<HTMLInputElement>('input')?.dataset.frayVariant === 'fray-slider-default' && missingSliderReported,
          'Missing Slider variants must be reported and fall back');
      } finally {
        console.error = previousSliderError;
      }
    } finally {
      flushSync(() => sliderRoot.unmount());
      sliderHost.remove();
    }
    selectDropdown(sliderPicker, 'angle');
    const angleEditor = panel.querySelector<HTMLElement>('[data-component-editor="angle"]');
    const anglePicker = angleEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const angleCss = angleEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Angle Default Default CSS"]');
    const anglePreview = angleEditor?.querySelector<HTMLButtonElement>('.fray-native-angle-preview');
    check(angleEditor && anglePicker && angleCss && anglePreview && anglePreview.getAttribute('aria-valuenow') === '90',
      'Angle editor and interactive preview are missing');
    flushSync(() => anglePreview.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })));
    check(anglePreview.getAttribute('aria-valuenow') === '91', 'Angle preview keyboard input must update the dial');
    const showValue = angleEditor.querySelector<HTMLInputElement>('.style-editor-native-preview > label input[type="checkbox"]');
    check(showValue?.checked && angleEditor.querySelector('.fray-angle-control .fray-scrubbing-value')?.textContent === '91°',
      'Angle preview must offer its optional value');
    flushSync(() => showValue.click());
    check(!angleEditor.querySelector('.fray-angle-control .fray-scrubbing-value'),
      'Angle preview must allow hiding its value');
    editText(angleCss, 'color: rgb(7, 8, 9)');
    check(getComputedStyle(anglePreview).color === 'rgb(7, 8, 9)', 'Angle variant edits must reach its preview');
    let angleCopy = '';
    flushSync(() => { angleCopy = angleVariantHub.copy('fray-angle-default', 'Custom angle'); });
    const angleOperation = variantOperations[variantOperations.length - 1];
    const angleSaved = JSON.parse(angleOperation.contents);
    check(angleSaved.angle.variants.some((item: { id: string }) => item.id === angleCopy) && angleSaved.slider,
      'Angle saves must preserve other component catalogs');
    angleVariantHub.receive({ ...angleOperation, error: '' });
    angleVariantHub.receive({ ...angleOperation, save: false, error: '' });
    check(angleVariantHub.current().variants.some((item) => item.id === angleCopy), 'Angle copy must survive reload');
    flushSync(() => { angleVariantHub.resetBuiltIn('fray-angle-default'); angleVariantHub.remove(angleCopy); });
    selectDropdown(anglePicker, 'link');
    for (const [editor, name, id] of [
      [containerEditor, 'Fray Container Notification', 'fray-container-notification'],
      [textEditor, 'Fray Text Notification Title', 'fray-text-notification-title'],
      [textEditor, 'Fray Text Notification Description', 'fray-text-notification-description'],
      [textEditor, 'Fray Text Notification Copy Error', 'fray-text-notification-copy-error'],
      [linkEditor, 'Fray Link Notification Description', 'fray-link-notification-description'],
      [linkEditor, 'Fray Link Notification Console', 'fray-link-notification-console'],
      [statusEditor, 'Fray Status Icon Notification', 'fray-status-icon-notification'],
      [menuEditor, 'Fray Status Icon Menu Notification', 'fray-status-icon-menu-notification'],
    ] as const) {
      if (editor.hidden) {
        const currentPicker = panel.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]');
        const target = editor.dataset.componentEditor;
        check(currentPicker && target, 'Visible component selector or target is missing');
        selectDropdown(currentPicker, target);
      }
      const stateSelect = editor.querySelector<HTMLButtonElement>('[aria-label$="variant state"]');
      check(stateSelect, `${name} state selector is missing`);
      if (stateSelect.value !== 'default')
        selectDropdown(stateSelect, 'default');
      const input = Array.from(editor.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input'))
        .find((item) => item.parentElement?.textContent === name);
      check(input, `${name} is missing from variant management`);
      if (!input.checked) flushSync(() => input.click());
      check(editor.querySelector(`[data-fray-variant="${id}"]`) &&
        editor.querySelector(`[aria-label="${name} Default CSS"]`),
      `${name} is missing its preview or editor`);
    }
    const notificationHost = document.createElement('div');
    document.body.appendChild(notificationHost);
    const notificationRoot = createRoot(notificationHost);
    let notify: ((options: NotificationOptions) => void) | undefined;
    let descriptionClicks = 0;
    /** Captures the notification API for this isolated probe. @returns No rendered content. */
    function CaptureNotification(): null {
      notify = useNotifications();
      return null;
    }
    try {
      flushSync(() => notificationRoot.render(<NotificationProvider><CaptureNotification /></NotificationProvider>));
      check(notify, 'Notification probe did not mount');
      flushSync(() => notify!({ type: 'success', title: 'Variant notification', description: 'Open project',
        onDescriptionClick: () => { descriptionClicks++; }, timeoutMs: null, engineReported: true }));
      const card = notificationHost.querySelector<HTMLElement>('.notification');
      const title = card?.querySelector<HTMLElement>('.notification-title');
      const description = card?.querySelector<HTMLElement>('.notification-description');
      const descriptionLink = card?.querySelector<HTMLButtonElement>('.notification-link');
      const consoleLink = card?.querySelector<HTMLButtonElement>('.notification-show-console');
      const statusMenu = card?.querySelector<HTMLElement>('.fray-native-status-icon-menu');
      const statusIcon = statusMenu?.querySelector<HTMLElement>('.fray-native-status-icon');
      check(card && title && description && descriptionLink && consoleLink && statusMenu && statusIcon,
        'Notification native elements are missing');
      check(card.dataset.frayVariant === 'fray-container-notification' &&
        title.dataset.frayVariant === 'fray-text-notification-title' &&
        description.dataset.frayVariant === 'fray-text-notification-description' &&
        descriptionLink.dataset.frayVariant === 'fray-link-notification-description' &&
        consoleLink.dataset.frayVariant === 'fray-link-notification-console' &&
        statusMenu.dataset.frayVariant === 'fray-status-icon-menu-notification' &&
        statusIcon.dataset.frayVariant === 'fray-status-icon-notification',
      'Notification elements must use their respective native variants');
      check(getComputedStyle(card).backgroundColor === 'rgb(0, 0, 0)' &&
        getComputedStyle(card).padding === '14px 12px 16px 16px' &&
        getComputedStyle(title).fontSize === '14px' && getComputedStyle(title).fontWeight === '600' &&
        getComputedStyle(description).fontSize === '13px' &&
        getComputedStyle(descriptionLink).color === 'rgb(13, 242, 5)' &&
        getComputedStyle(consoleLink).opacity === '0.75' && getComputedStyle(consoleLink).marginTop === '6px' &&
        getComputedStyle(statusIcon).width === '9.5px' && getComputedStyle(statusIcon).backgroundColor === 'rgba(255, 255, 255, 0.4)',
      'Notification variants must retain their packaged appearance and severity color');
      descriptionLink.click();
      check(descriptionClicks === 1, 'Notification description action did not fire');
      flushSync(() => {
        containerVariantHub.updateBuiltInState('fray-container-notification', 'default', 'background: rgb(1, 2, 3)');
        textVariantHub.updateBuiltInState('fray-text-notification-title', 'default', 'font-size: 19px; color: rgb(7, 8, 9)');
        textVariantHub.updateBuiltInState('fray-text-notification-description', 'default', 'font-size: 17px; color: rgb(10, 11, 12)');
        linkVariantHub.updateBuiltInState('fray-link-notification-description', 'default', 'color: rgb(4, 5, 6)');
        linkVariantHub.updateBuiltInState('fray-link-notification-console', 'default', 'opacity: .3');
        statusIconVariantHub.updateBuiltInState('fray-status-icon-notification', 'default', 'width: 12px');
        statusIconMenuVariantHub.updateBuiltInState('fray-status-icon-menu-notification', 'default', 'height: 30px');
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      const updated = [getComputedStyle(card).backgroundColor, getComputedStyle(title).fontSize,
        getComputedStyle(title).color, getComputedStyle(description).fontSize, getComputedStyle(description).color,
        getComputedStyle(descriptionLink).color, getComputedStyle(consoleLink).opacity,
        getComputedStyle(statusIcon).width, getComputedStyle(statusMenu).height];
      check(updated.join('|') === 'rgb(1, 2, 3)|19px|rgb(7, 8, 9)|17px|rgb(10, 11, 12)|rgb(4, 5, 6)|0.3|12px|30px',
        `Notification variant edits must update live elements: ${updated.join('|')}`);
      const notificationSave = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(notificationSave.contents);
      check(saved.container.builtins.some((item: { id: string }) => item.id === 'fray-container-notification') &&
        saved.text.builtins.some((item: { id: string }) => item.id === 'fray-text-notification-title') &&
        saved.link.builtins.some((item: { id: string }) => item.id === 'fray-link-notification-console') &&
        saved.statusIconMenu.builtins.some((item: { id: string }) => item.id === 'fray-status-icon-menu-notification'),
      'Notification overrides must persist together');
      linkVariantHub.receive({ ...notificationSave, error: '' });
      linkVariantHub.receive({ ...notificationSave, save: false, error: '' });
      check(getComputedStyle(card).backgroundColor === 'rgb(1, 2, 3)' && getComputedStyle(title).fontSize === '19px',
        'Notification overrides must survive registry reload');
      for (const [builtins, id] of [
        [builtInTextVariants, 'fray-text-notification-title'],
        [builtInContainerVariants, 'fray-container-notification'],
        [builtInLinkVariants, 'fray-link-notification-console'],
        [builtInStatusIconVariants, 'fray-status-icon-notification'],
        [builtInStatusIconMenuVariants, 'fray-status-icon-menu-notification'],
      ] as const) {
        const builtin = builtins.find((item) => item.id === id);
        check(builtin, `Missing ${id}`);
        const duplicate = { ...builtin, id: 'custom-duplicate' };
        let rejected = false;
        try { parseButtonVariants(JSON.stringify({ version: 1, variants: [duplicate] }), builtins); }
        catch { rejected = true; }
        check(rejected, `Custom names must not conflict with ${id}`);
      }
    } finally {
      flushSync(() => {
        containerVariantHub.resetBuiltIn('fray-container-notification');
        textVariantHub.resetBuiltIn('fray-text-notification-title');
        textVariantHub.resetBuiltIn('fray-text-notification-description');
        linkVariantHub.resetBuiltIn('fray-link-notification-description');
        linkVariantHub.resetBuiltIn('fray-link-notification-console');
        statusIconVariantHub.resetBuiltIn('fray-status-icon-notification');
        statusIconMenuVariantHub.resetBuiltIn('fray-status-icon-menu-notification');
        notificationRoot.unmount();
      });
      notificationHost.remove();
    }
    const activePicker = panel.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]');
    check(activePicker, 'Visible component selector is missing');
    selectDropdown(activePicker, 'button');
    check(customCss.value === 'min-width: invalid-value' && !native.closest<HTMLElement>('[data-component-editor="button"]')?.hidden,
      'Switching components discarded the button draft');
    flushSync(() => textVariantHub.remove(createdText.id));
    const rename = native.querySelector<HTMLInputElement>('[aria-label="Rename variant"]');
    check(rename, 'Rename field is missing');
    editText(rename, 'Renamed variant');
    const renameButton = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Rename');
    check(renameButton, 'Rename button is missing');
    flushSync(() => renameButton.click());
    check(buttonVariantHub.current().variants.some((variant) => variant.id === created.id && variant.name === 'Renamed variant'),
      'Renaming did not preserve the variant identity');
    const deleteButton = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Delete');
    check(deleteButton, 'Delete button is missing');
    flushSync(() => deleteButton.click());
    let dialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    check(dialog && dialog.textContent?.includes('fall back to Fray Button Medium'), 'Deletion did not explain the fallback');
    let cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Cancel');
    check(cancel, 'Deletion cancel action is missing');
    flushSync(() => cancel.click());
    check(buttonVariantHub.current().variants.some((variant) => variant.id === created.id), 'Cancelled deletion removed the variant');
    flushSync(() => deleteButton.click());
    dialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => button.textContent === 'Delete');
    check(confirm, 'Deletion confirmation action is missing');
    const referenceHost = document.createElement('div');
    document.body.appendChild(referenceHost);
    const referenceRoot = createRoot(referenceHost);
    let missingReported = false;
    const previousError = console.error;
    try {
      flushSync(() => referenceRoot.render(<NativeButton variant={created.id}>In use</NativeButton>));
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown button variant: ${created.id}`))) missingReported = true;
      };
      flushSync(() => confirm.click());
      check(referenceHost.querySelector('button')?.dataset.frayVariant === 'fray-button-medium' && missingReported,
        'A button using the deleted variant did not fall back and report it');
    } finally {
      console.error = previousError;
      flushSync(() => referenceRoot.unmount());
      referenceHost.remove();
    }
    check(!buttonVariantHub.current().variants.some((variant) => variant.id === created.id) &&
      variantOperations.at(-1)?.contents.includes(created.id) === false, 'Confirmed deletion was not persisted');
  } finally {
    buttonVariantHub.setSender(null);
    flushSync(() => panelRoot.unmount());
    panelHost.remove();
    restoreBridge();
  }
}
