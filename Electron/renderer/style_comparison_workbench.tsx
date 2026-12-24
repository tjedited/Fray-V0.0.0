/**
 * Presents the Engine-backed responsive Style Editor comparison workbench.
 * @module
 */
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { parseColor, parseGradient } from '@orshot/colorshot';
import { parseRecentColors } from './color_recent';
import { ComponentDraftContext, NativeComponentPreviews, nativeComponentCatalog } from './native_component_editor';
import { NativeWindowPreview, NativeWindowSettingsEditor, nativeWindowVariants } from './native_window_editor';
import { NativeComparisonProperties, copyComponentPropertyDrafts, type ComponentPropertyColumn } from './native_component_properties';
import { NativeDropdown } from './native_dropdown';
import { NativeButton } from './native_button';
import { NativeIconButton } from './native_icon_button';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import ViewAgendaIcon from '@mui/icons-material/ViewAgenda';
import { buttonVariantHub, type ComponentKind } from './component_variant_hub';
import { buttonVariantStates, type ButtonVariantState } from './component_variants';
import { styleWorkbenchHub } from './style_workbench_hub';
import { initialStyleWorkbenchDrafts } from './style_workbench_state';
import { usePrompts } from './prompts';
import { PanelHeaderContext, PanelMinimumHeightContext } from './panel';
import { parseBackgroundLayerSlots, type BackgroundLayerSlots } from './background_layer_slots';
import { NativeBackgroundLayers } from './native_background_layers';

type StyleComponent = ComponentKind | 'window';

/** One independent preview and property column. */
interface ComparisonColumn {
  id: string;
  component: StyleComponent;
  variant: string;
  state: ButtonVariantState;
}

/** Versioned column document retained in Engine history. */
export interface ColumnDocument {
  version: 1;
  columns: ComparisonColumn[];
  /** Empty rows and per-stack occupancy, kept out of CSS and unfinished drafts. */
  backgroundLayers?: BackgroundLayerSlots;
}

/** Versioned unfinished property scratchpad stored separately from history. */
interface DraftDocument {
  version: 1;
  properties: [string, string][];
  colors?: [string, string][];
  recentColors?: readonly string[];
}

const stateLabels: Record<ButtonVariantState, string> = {
  default: 'Default', hover: 'Hover', pressed: 'Pressed', focused: 'Focused',
  keyboardFocus: 'Keyboard focus', disabled: 'Disabled', enabled: 'Enabled',
};
const columnMinWidth = 240;
const columnGap = 33;

/**
 * Measures the scrollport's usable, unscaled content width.
 * Padding and non-overlay scrollbars cannot hold columns, so they are excluded.
 * This measures the desk rather than its frame; see {@link StyleComparisonWorkbench}.
 * @param element Comparison scrollport.
 * @returns Available width in CSS pixels.
 */
function comparisonWidth(element: HTMLElement): number {
  const style = getComputedStyle(element);
  const borderBox = parseFloat(style.width) - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
  return Math.max(0, Math.min(element.clientWidth, borderBox) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
}

/**
 * Validates the stored column document before exposing controls that could replace it.
 * Invalid saved data must remain recoverable rather than being silently reset.
 * This checks every card on the desk; see {@link StyleComparisonWorkbench}.
 * @param text Serialized document.
 * @returns Validated comparison columns.
 */
export function parseColumns(text: string): ColumnDocument {
  const document: unknown = JSON.parse(text);
  if (!document || typeof document !== 'object' || !('version' in document) || document.version !== 1 ||
      !('columns' in document) || !Array.isArray(document.columns) || !document.columns.length)
    throw new Error('Invalid comparison column document.');
  const ids = new Set<string>();
  const columns = document.columns.map((item: unknown): ComparisonColumn => {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || !item.id ||
        ids.has(item.id) || !('component' in item) || typeof item.component !== 'string' ||
        (item.component !== 'window' && !Object.hasOwn(nativeComponentCatalog, item.component)) || !('variant' in item) ||
        typeof item.variant !== 'string' || !item.variant || !('state' in item) ||
        !buttonVariantStates.some((state) => state === item.state))
      throw new Error('Invalid comparison column.');
    ids.add(item.id);
    const component: StyleComponent | undefined = item.component === 'window' ? 'window' :
      Object.keys(nativeComponentCatalog).find((key): key is ComponentKind => key === item.component);
    const state = buttonVariantStates.find((candidate) => candidate === item.state);
    if (!component || !state) throw new Error('Invalid comparison selection.');
    return { id: item.id, component, variant: item.variant, state };
  });
  return { version: 1, columns, ...('backgroundLayers' in document
    ? { backgroundLayers: parseBackgroundLayerSlots(document.backgroundLayers) } : {}) };
}

/**
 * Restores a linked registry and slot document only when both local guards still match.
 * Neither side may replace newer edits while its partner remains unchanged.
 * This moves the two local bookmarks together; see styleWorkbenchHub.restoreHistory.
 * @param styles Authoritative restored registry.
 * @param columns Authoritative restored comparison document.
 * @param epoch Captured application database generation.
 * @param styleEdit Captured registry edit generation.
 * @param workbenchVersion Captured comparison document version.
 * @returns Whether both synchronized documents were restored.
 */
export function restoreComparisonHistory(styles: string, columns: string, epoch: number, styleEdit: number,
  workbenchVersion: number): boolean {
  parseColumns(columns);
  if (!buttonVariantHub.canRestoreHistory(styles, epoch, styleEdit) ||
      !styleWorkbenchHub.canRestoreHistory(epoch, workbenchVersion)) return false;
  if (!buttonVariantHub.restoreHistory(styles, epoch, styleEdit) ||
      !styleWorkbenchHub.restoreHistory(columns, epoch, workbenchVersion))
    throw new Error('The linked style and slot history guards changed during restoration.');
  return true;
}

/**
 * Validates saved property drafts without losing notes for removed columns.
 * Malformed scratchpads cannot safely be rewritten by an editor.
 * This checks each note and its address; see {@link copyComponentPropertyDrafts}.
 * @param text Serialized scratchpad, or empty before its first save.
 * @returns Independent keyed property drafts.
 */
export function parseComparisonDrafts(text: string): ReadonlyMap<string, string> {
  const document: unknown = JSON.parse(text || initialStyleWorkbenchDrafts);
  if (!document || typeof document !== 'object' || !('version' in document) || document.version !== 1 ||
      !('properties' in document) || !Array.isArray(document.properties))
    throw new Error('Invalid comparison property scratchpad.');
  const drafts = new Map<string, string>();
  for (const entry of document.properties) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' ||
        typeof entry[1] !== 'string' || drafts.has(entry[0]))
      throw new Error('Invalid comparison property draft.');
    const key: unknown = JSON.parse(entry[0]);
    if (!Array.isArray(key) || key.length !== 5 || key.some((part) => typeof part !== 'string'))
      throw new Error('Invalid comparison property draft key.');
    drafts.set(entry[0], entry[1]);
  }
  return drafts;
}

/**
 * Reads remembered custom colors without treating them as unfinished property edits.
 * The Engine stores these alongside drafts so keyword values can restore their own color after restart.
 * Their four-part identity omits the comparison column; see {@link NativeComparisonProperties}.
 * @param text Serialized scratchpad, or empty before its first save.
 * @returns Remembered colors and gradients keyed by component, variant, state, and property.
 */
export function parseComparisonColors(text: string): ReadonlyMap<string, string> {
  const document: unknown = JSON.parse(text || initialStyleWorkbenchDrafts);
  if (!document || typeof document !== 'object' || !('version' in document) || document.version !== 1)
    throw new Error('Invalid comparison color memory.');
  if (!('colors' in document)) return new Map();
  if (!Array.isArray(document.colors)) throw new Error('Invalid comparison color memory.');
  const colors = new Map<string, string>();
  for (const entry of document.colors) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' ||
        typeof entry[1] !== 'string' || colors.has(entry[0]) ||
        (!parseColor(entry[1]) && !parseGradient(entry[1])))
      throw new Error('Invalid remembered color.');
    const key: unknown = JSON.parse(entry[0]);
    if (!Array.isArray(key) || key.length !== 4 || key.some((part) => typeof part !== 'string'))
      throw new Error('Invalid remembered color key.');
    colors.set(entry[0], entry[1]);
  }
  return colors;
}

/**
 * Serializes a scratchpad without dropping drafts belonging to hidden or removed columns.
 * Stable keyed notes survive column history changes; see {@link parseComparisonDrafts}.
 * @param drafts Current property notes.
 * @param existing Previous serialized scratchpad, preserving remembered colors.
 * @param colors Replacement remembered colors, if changed.
 * @returns Versioned Engine scratchpad.
 */
export function serializeComparisonDrafts(drafts: ReadonlyMap<string, string>, existing = '',
  colors = parseComparisonColors(existing)): string {
  const recentColors = parseRecentColors(existing);
  const document: DraftDocument = { version: 1, properties: [...drafts], ...(colors.size ? { colors: [...colors] } : {}),
    ...(recentColors.length ? { recentColors } : {}) };
  return JSON.stringify(document);
}

/**
 * Renders independently selected previews over one aligned property catalog.
 * In short-wide layouts the preview follows the hovered or focused value; edits and drafts stay with their columns.
 * Each column is a card over the shared catalog; see {@link styleWorkbenchHub}.
 * @returns Comparison surface.
 */
export function StyleComparisonWorkbench(): React.JSX.Element {
  const workbench = useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.currentIfInitialized);
  useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
  const raw = useContext(ComponentDraftContext);
  const panelHeader = useContext(PanelHeaderContext);
  const reportMinimum = useContext(PanelMinimumHeightContext);
  const reportMinimumRef = useRef(reportMinimum);
  reportMinimumRef.current = reportMinimum;
  const showPrompt = usePrompts();
  const [active, setActive] = useState('');
  const [previewShown, setPreviewShown] = useState(true);
  const [error, setError] = useState('');
  const [availableWidth, setAvailableWidth] = useState(0);
  const [shortLayout, setShortLayout] = useState(false);
  const [wideLayout, setWideLayout] = useState(false);
  const [windowStart, setWindowStart] = useState(0);
  const [headerHeight, setHeaderHeight] = useState<number | null>(null);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [headerPercent, setHeaderPercent] = useState(55);
  const scrollport = useRef<HTMLDivElement>(null);
  const headerDrag = useRef<{ pointerId: number; start: number; size: number; scale: number; horizontal: boolean } | null>(null);
  const headerId = React.useId();
  /** Clears a captured drag if the divider is removed during variant recovery. @param element Mounted divider, or null. */
  const setDividerRef = useCallback((element: HTMLDivElement | null): void => {
    if (!element) headerDrag.current = null;
  }, []);
  const parsed = useMemo(() => {
    if (!workbench) return { document: null, drafts: null, colors: null, error: '' };
    try {
      return { document: parseColumns(workbench.columns), drafts: parseComparisonDrafts(workbench.drafts),
        colors: parseComparisonColors(workbench.drafts), error: '' };
    } catch (problem) {
      return { document: null, drafts: null, colors: null, error: problem instanceof Error ? problem.message : String(problem) };
    }
  }, [workbench?.columns, workbench?.drafts]);
  const hasLayout = !!workbench && !!parsed.document && !!parsed.drafts && !parsed.error;
  useLayoutEffect(() => {
    const scroll = scrollport.current;
    if (!scroll || !hasLayout || !reportMinimumRef.current) return;
    let frame = 0;
    /**
     * Measures the active preview's natural short-wide height, independent of available panel height.
     * The workspace can then enforce the limit without saving it as a user layout edit.
     */
    function measure(): void {
      if (!scroll) return;
      if (scroll.clientWidth <= 560 && scroll.clientHeight <= 240) {
        reportMinimumRef.current?.(null);
        return;
      }
      const column = scroll.querySelector<HTMLElement>('.style-editor-comparison-column[data-active="true"]');
      const preview = column?.querySelector<HTMLElement>('.style-editor-native-preview');
      const selectors = column?.querySelector<HTMLElement>('.style-editor-comparison-selectors');
      const bottom = column?.querySelector<HTMLElement>('.style-editor-comparison-bottom');
      const panel = scroll.closest<HTMLElement>('.panel');
      const host = scroll.closest<HTMLElement>('.style-editor-host');
      if (!column || !preview || !selectors || !bottom || !panel || !host || !preview.getClientRects().length) {
        reportMinimumRef.current?.(null);
        return;
      }
      const selectorHeights = Array.from(selectors.querySelectorAll<HTMLElement>(':scope > *'), (element) => element.offsetHeight);
      const selectorGap = Number.parseFloat(getComputedStyle(selectors).gap) || 0;
      const topHeight = selectorHeights.reduce((sum, height) => sum + height, 0) +
        selectorGap * Math.max(0, selectorHeights.length - 1);
      const copy = column.querySelector<HTMLElement>('.style-editor-comparison-copy');
      const style = getComputedStyle(column);
      const columnPadding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      const chrome = panel.clientHeight - host.clientHeight;
      reportMinimumRef.current?.(Math.ceil(chrome + columnPadding + topHeight +
        Math.max(preview.scrollHeight, copy?.offsetHeight ?? 0) + bottom.offsetHeight));
    }
    /** Schedules a single measurement after all observed layout changes settle. */
    function schedule(): void {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(scroll);
    for (const element of scroll.querySelectorAll<HTMLElement>(
      '.style-editor-comparison-column[data-active="true"], .style-editor-comparison-column[data-active="true"] .style-editor-native-preview, .style-editor-comparison-column[data-active="true"] .style-editor-native-preview-item, .style-editor-comparison-column[data-active="true"] .style-editor-native-preview-item > *, .style-editor-comparison-column[data-active="true"] .style-editor-comparison-selectors, .style-editor-comparison-column[data-active="true"] .style-editor-comparison-bottom'))
      observer.observe(element);
    schedule();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [hasLayout, active, workbench?.columns, shortLayout, wideLayout, previewShown]);
  useEffect(() => () => reportMinimumRef.current?.(null), []);
  useLayoutEffect(() => {
    const element = scrollport.current;
    if (!element) return;
    /** Updates the usable width when the panel changes size. */
    const measure = (): void => {
      setAvailableWidth(comparisonWidth(element));
      setShortLayout(element.clientHeight <= 240);
      setWideLayout(element.clientWidth > 560 && element.clientHeight <= 290);
      const header = element.querySelector<HTMLElement>('.style-editor-comparison-columns');
      const properties = element.querySelector<HTMLElement>('.style-editor-native-properties');
      const horizontal = element.clientWidth > 560 && element.clientHeight <= 290;
      const size = horizontal ? header?.offsetWidth : header?.offsetHeight;
      const remaining = horizontal ? properties?.offsetWidth : properties?.offsetHeight;
      if (size && remaining) {
        const percent = Math.round(100 * size / (size + remaining));
        setHeaderPercent(percent);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    const header = element.querySelector('.style-editor-comparison-columns');
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [hasLayout]);
  const layoutColumns = parsed.document?.columns ?? [];
  const shortWide = wideLayout;
  const capacity = Math.max(1, Math.floor((availableWidth + columnGap) / (columnMinWidth + columnGap)));
  const visibleCount = Math.min(layoutColumns.length, capacity);
  const activeIndex = Math.max(0, layoutColumns.findIndex((column) => column.id === active));
  const boundedStart = Math.min(windowStart, Math.max(0, layoutColumns.length - visibleCount));
  const visibleStart = !visibleCount ? 0 : activeIndex < boundedStart ? activeIndex :
    Math.max(boundedStart, activeIndex - visibleCount + 1);
  useLayoutEffect(() => {
    setWindowStart(visibleStart);
  }, [visibleStart]);

  /**
   * Saves the next document and scratchpad without waiting for the Engine.
   * Failures remain visible and optimistic notes remain in the hub.
   * This files a guarded work order; see {@link styleWorkbenchHub.update}.
   * @param document Updated column selections.
   * @param drafts Updated unfinished property values.
   */
  const save = useCallback((document: ColumnDocument, drafts: ReadonlyMap<string, string>): void => {
    try {
      styleWorkbenchHub.update(JSON.stringify(document), serializeComparisonDrafts(drafts, styleWorkbenchHub.current().drafts));
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }, []);

  /**
   * Applies property draft changes against the latest hub snapshot.
   * Several events may arrive before React renders the next snapshot.
   * This reads the latest notes before filing; see {@link save}.
   * @param update Replacement draft map or updater.
   */
  const setDrafts = useCallback<React.Dispatch<React.SetStateAction<ReadonlyMap<string, string>>>>((update) => {
    try {
      const current = styleWorkbenchHub.current();
      const drafts = parseComparisonDrafts(current.drafts);
      save(parseColumns(current.columns), typeof update === 'function' ? update(drafts) : update);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }, [save]);

  if (!workbench) return <p role="status">Loading comparison workbench...</p>;
  if (parsed.error || !parsed.document || !parsed.drafts || !parsed.colors)
    return <p className="style-editor-error" role="alert">Cannot open comparison workbench: {parsed.error}</p>;

  const { columns } = parsed.document;
  const drafts = parsed.drafts;
  const enabled = !!workbench.epoch && !workbench.error && !workbench.recovery;
  const visibleIds = new Set(columns.slice(visibleStart, visibleStart + visibleCount).map((column) => column.id));
  const requestedActive = columns.find((column) => column.id === active) ?? columns[0];
  const activeColumn = requestedActive;
  const activeCatalog = activeColumn.component === 'window' ? null : nativeComponentCatalog[activeColumn.component];
  const template = `repeat(${visibleCount}, minmax(0, 1fr))`;
  const nextColumnsWidth = (columns.length + 1) * columnMinWidth + columns.length * columnGap;
  const canCopy = enabled && availableWidth >= nextColumnsWidth;
  const propertyColumns: ComponentPropertyColumn[] = [];
  for (const column of columns) {
    const component = column.component;
    if (component === 'window') continue;
    const catalog = nativeComponentCatalog[component];
    const snapshot = catalog.hub.current();
    const variant = snapshot.variants.find((candidate) => candidate.id === column.variant);
    if (!variant) continue;
    propertyColumns.push({
      id: column.id, component, variant, hub: catalog.hub, builtins: catalog.builtins,
      state: column.state, ready: enabled && snapshot.ready,
      hasDraft: (id, state) => raw?.drafts[component]?.has(`${id}:${state}`) ?? false,
      active: column.id === activeColumn.id,
      visible: visibleIds.has(column.id),
      onPreview: () => { setActive(column.id); },
    });
  }
  const missingVariants = columns.some((column) => visibleIds.has(column.id) &&
    (column.component === 'window' ? !nativeWindowVariants.some((variant) => variant.value === column.variant) :
      !propertyColumns.some((propertyColumn) => propertyColumn.id === column.id)));
  const anyRawDraft = Object.values(raw?.drafts ?? {}).some((entries) => entries && entries.size > 0);

  /**
   * Retains custom colors for ordinary and per-layer controls in the same scratchpad.
   * Shared stack keys keep duplicate previews consistent, like notes attached to the card rather than its window.
   * See parseComparisonColors for validation.
   * @param key Property memory identity.
   * @param color Remembered custom color or gradient.
   */
  function rememberComparisonColor(key: string, color: string): void {
    const current = styleWorkbenchHub.current();
    const colors = new Map(parseComparisonColors(current.drafts));
    colors.set(key, color);
    styleWorkbenchHub.update(current.columns, serializeComparisonDrafts(parseComparisonDrafts(current.drafts), current.drafts, colors));
  }

  /**
   * Changes one selected card while preserving its identity and scratch notes.
   * Selection changes belong to Engine history, not local-only undo.
   * This files the revised card; see {@link save}.
   * @param id Column identity.
   * @param change Replacement fields.
   */
  function changeColumn(id: string, change: Partial<ComparisonColumn>): void {
    try {
      const current = styleWorkbenchHub.current();
      const document = parseColumns(current.columns);
      if (!document.columns.some((column) => column.id === id)) throw new Error('The comparison column is no longer available.');
      save({ ...document, columns: document.columns.map((column) => column.id === id ? { ...column, ...change } : column) },
        parseComparisonDrafts(current.drafts));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  /**
   * Selects the current component of a focused column, including changes made before React rerenders.
   * Dropdowns return focus immediately after dispatching their selection.
   * Reading the hub avoids selecting the old card; see {@link changeColumn}.
   * @param id Focused column identity.
   */
  function focusColumn(id: string): void {
    try {
      const current = parseColumns(styleWorkbenchHub.current().columns).columns.find((column) => column.id === id);
      if (!current) return;
      setActive(id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  /**
   * Renders the component selector for one comparison column.
   * The same selection is editable in the full header and short-wide preview.
   * See {@link changeColumn} for persistence.
   * @param column Selected comparison column.
   * @param index Column position.
   * @returns Controlled component dropdown.
   */
  function componentSelector(column: ComparisonColumn, index: number): React.JSX.Element {
    return <NativeDropdown label={`Component for column ${index + 1}`} value={column.component} disabled={!enabled}
      options={[...Object.entries(nativeComponentCatalog).map(([value, entry]) => ({ value, label: entry.label })),
        { value: 'window', label: 'Window' }]}
      onChange={(value) => {
        if (value === 'window') {
          changeColumn(column.id, { component: 'window', variant: 'main', state: 'default' });
          return;
        }
        const component = Object.keys(nativeComponentCatalog).find((key): key is ComponentKind => key === value);
        if (!component) throw new Error('Unknown comparison component.');
        changeColumn(column.id, { component, variant: nativeComponentCatalog[component].fallback });
      }} />;
  }

  /**
   * Renders the variant selector for one comparison column.
   * Missing variants stay selectable for recovery in each layout.
   * See {@link componentSelector} for the companion control.
   * @param column Selected comparison column.
   * @param index Column position.
   * @returns Controlled variant dropdown.
   */
  function variantSelector(column: ComparisonColumn, index: number): React.JSX.Element {
    if (column.component === 'window')
      return <NativeDropdown label={`Variant for column ${index + 1}`} value={column.variant} disabled={!enabled}
        options={nativeWindowVariants} onChange={(value) => changeColumn(column.id, { variant: value })} />;
    const snapshot = nativeComponentCatalog[column.component].hub.current();
    const variant = snapshot.variants.find((candidate) => candidate.id === column.variant);
    return <NativeDropdown label={`Variant for column ${index + 1}`} value={column.variant} disabled={!enabled || !snapshot.ready}
      options={[...(!variant ? [{ value: column.variant, label: `Missing: ${column.variant}`, disabled: true }] : []),
        ...snapshot.variants.map((item) => ({ value: item.id, label: item.name }))]}
      onChange={(value) => changeColumn(column.id, { variant: value })} />;
  }

  /**
   * Renders the interaction-state selector for one comparison column.
   * All layouts write the same independent column state.
   * See {@link variantSelector} for the companion control.
   * @param column Selected comparison column.
   * @param index Column position.
   * @returns Controlled state dropdown.
   */
  function stateSelector(column: ComparisonColumn, index: number): React.JSX.Element {
    return <NativeDropdown label={`State for column ${index + 1}`} value={column.state} disabled={!enabled}
      options={buttonVariantStates.map((value) => ({ value, label: stateLabels[value] }))}
      onChange={(value) => {
        const state = buttonVariantStates.find((candidate) => candidate === value);
        if (!state) throw new Error('Unknown comparison state.');
        changeColumn(column.id, { state });
      }} />;
  }

  /**
   * Resizes the preview while reserving space for the independently scrolling properties.
   * Bounds use the current layout so a panel resize cannot make the property area disappear.
   * This moves the desk divider; see {@link StyleComparisonWorkbench}.
   * @param requested Desired preview size on the active axis in unscaled CSS pixels.
   */
  function resizeHeader(requested: number): void {
    const header = scrollport.current?.querySelector<HTMLElement>('.style-editor-comparison-columns');
    const properties = scrollport.current?.querySelector<HTMLElement>('.style-editor-native-properties');
    if (!header || !properties) return;
    if (shortWide) {
      const maximum = Math.max(0, header.offsetWidth + properties.offsetWidth - 64);
      setPreviewWidth(Math.max(0, Math.min(maximum, requested)));
      return;
    }
    const maximum = Math.max(0, header.offsetHeight + properties.offsetHeight - 64);
    const minimum = Math.min(80, maximum);
    setHeaderHeight(Math.max(minimum, Math.min(maximum, requested)));
  }

  return <div className="style-editor style-editor-comparison">
    {panelHeader?.active && panelHeader.header && createPortal(
      <div className="style-editor-header-controls">
        <NativeIconButton variant="fray-icon-button-panel" aria-label="Toggle Style Editor header"
          style={{ display: shortLayout || shortWide ? 'none' : undefined }}
          aria-controls={headerId} aria-expanded={previewShown}
          onClick={() => setPreviewShown((shown) => !shown)}>
          <ViewAgendaIcon />
        </NativeIconButton>
      </div>, panelHeader.header)}
    {(!enabled && !workbench.error) && <p role="status">Waiting for the comparison workbench to synchronize...</p>}
    {(error || parsed.error) && <p className="style-editor-error" role="alert">{error || parsed.error}</p>}
    <div className="style-editor-comparison-scroll" ref={scrollport}>
      <div className="style-editor-comparison-content" style={{
        '--comparison-min-width': visibleCount === 1 ? `min(${columnMinWidth}px, 100%)` :
          `${visibleCount * columnMinWidth + (visibleCount - 1) * columnGap}px`,
        '--comparison-column-gap': `${columnGap}px`,
        ...(headerHeight === null ? {} : { '--comparison-header-height': `${headerHeight}px` }),
        ...(previewWidth === null ? {} : { '--comparison-preview-width': `${previewWidth}px` }),
      } as React.CSSProperties}>
        <div id={headerId} className="style-editor-comparison-columns" data-preview-shown={previewShown || (shortLayout && missingVariants)}
          data-missing={missingVariants} style={{ gridTemplateColumns: template }}>
          {columns.map((column, index) => {
            const component = column.component;
            const catalog = component === 'window' ? null : nativeComponentCatalog[component];
            const snapshot = catalog?.hub.current();
            const variant = snapshot?.variants.find((candidate) => candidate.id === column.variant);
            const windowVariant = component === 'window' ? nativeWindowVariants.find((item) => item.value === column.variant) : undefined;
            const resettable = component !== 'window' && snapshot && variant && !variant.id.startsWith('custom-') &&
              (snapshot.builtInOverrides.some((item) => item.id === variant.id && item.styles[column.state].trim()) ||
                raw?.drafts[component]?.has(`${variant.id}:${column.state}`) ||
                [...drafts.keys()].some((key) => {
                  const parts: unknown = JSON.parse(key);
                  return Array.isArray(parts) && parts[1] === column.component && parts[2] === variant.id && parts[3] === column.state;
                }));
            return <section className="style-editor-comparison-column" key={column.id}
              aria-label={`Comparison column ${index + 1}`}
              data-active={column.id === activeColumn.id}
              data-visible={visibleIds.has(column.id)}
              onFocusCapture={() => focusColumn(column.id)}>
              <div className="style-editor-comparison-top">
                <div className="style-editor-comparison-selectors">
                  {componentSelector(column, index)}
                  {variantSelector(column, index)}
                </div>
                {columns.length > 1 && <NativeIconButton variant="fray-icon-button-panel" className="style-editor-comparison-icon"
                  disabled={!enabled}
                  aria-label={`Remove comparison column ${index + 1}`} onClick={() => {
                    try {
                      const current = styleWorkbenchHub.current();
                      const document = parseColumns(current.columns);
                      if (document.columns.length <= 1 || !document.columns.some((item) => item.id === column.id))
                        throw new Error('The comparison column cannot be removed.');
                      save({ ...document, columns: document.columns.filter((item) => item.id !== column.id) },
                        parseComparisonDrafts(current.drafts));
                    } catch (problem) {
                      setError(problem instanceof Error ? problem.message : String(problem));
                    }
                  }}><CloseIcon viewBox="5 5 14 14" /></NativeIconButton>}
              </div>
              <div className="style-editor-comparison-preview">
                {component === 'window' && windowVariant ? <NativeWindowPreview variant={windowVariant.value} /> :
                  component !== 'window' && variant ? <NativeComponentPreviews component={component} selected={[variant]}
                    state={column.state} previewId={variant.id} /> :
                    <p className="style-editor-error" role="alert">Select an available variant to edit this column.</p>}
                {canCopy && <NativeIconButton variant="fray-icon-button-panel" className="style-editor-comparison-icon style-editor-comparison-copy"
                  aria-label={`Copy comparison column ${index + 1}`} onClick={() => {
                    try {
                      const current = styleWorkbenchHub.current();
                      const document = parseColumns(current.columns);
                      if (!scrollport.current || comparisonWidth(scrollport.current) <
                          (document.columns.length + 1) * columnMinWidth + document.columns.length * columnGap)
                        throw new Error('There is not enough room to add another comparison column.');
                      const source = document.columns.findIndex((item) => item.id === column.id);
                      if (source < 0) throw new Error('The comparison column is no longer available.');
                      const id = crypto.randomUUID();
                      const next = [...document.columns];
                      next.splice(source + 1, 0, { ...next[source], id });
                      save({ ...document, columns: next }, copyComponentPropertyDrafts(parseComparisonDrafts(current.drafts), column.id, id));
                      setActive(id);
                    } catch (problem) {
                      setError(problem instanceof Error ? problem.message : String(problem));
                    }
                  }}><AddIcon viewBox="5 5 14 14" /></NativeIconButton>}
              </div>
              <div className="style-editor-comparison-bottom">
                {component !== 'window' && stateSelector(column, index)}
              {resettable && catalog && snapshot && <NativeButton type="button" variant="fray-button-text-small" className="style-editor-comparison-reset"
                disabled={!enabled || !snapshot.ready}
                aria-label={`Reset variant for column ${index + 1}`} onClick={() => {
                  if (!variant) return;
                  showPrompt({
                    title: `Reset ${catalog.label} state?`,
                    description: `Reset "${variant.name}" ${column.state} state to Fray defaults? Only this state's edits and unfinished drafts across matching columns will be discarded.`,
                    buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Reset', value: 'reset' }],
                    onResponse: (response) => {
                      if (response !== 'reset') return;
                      try {
                        if (!raw) throw new Error('Style Editor draft management is unavailable.');
                        raw.resetVariant(component, variant.id, column.state);
                        setError('');
                      } catch (problem) {
                        setError(problem instanceof Error ? problem.message : String(problem));
                      }
                    },
                  });
                }}>Reset</NativeButton>}
              </div>
            </section>;
          })}
        </div>
        {!missingVariants && <div className="style-editor-comparison-divider" ref={setDividerRef} role="separator"
          aria-label={shortWide ? 'Resize preview width' : 'Resize preview header'} aria-orientation={shortWide ? 'vertical' : 'horizontal'}
          aria-controls={headerId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={headerPercent} tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary || headerDrag.current) return;
            const header = scrollport.current?.querySelector<HTMLElement>('.style-editor-comparison-columns');
            const size = shortWide ? header?.offsetWidth : header?.offsetHeight;
            if (!header || !size) return;
            const scale = (shortWide ? header.getBoundingClientRect().width : header.getBoundingClientRect().height) / size;
            if (!scale) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            headerDrag.current = { pointerId: event.pointerId, start: shortWide ? event.clientX : event.clientY,
              size, scale, horizontal: shortWide };
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerMove={(event) => {
            const drag = headerDrag.current;
            if (drag?.pointerId === event.pointerId && drag.horizontal === shortWide)
              resizeHeader(drag.size + ((drag.horizontal ? event.clientX : event.clientY) - drag.start) / drag.scale);
          }}
          onPointerUp={(event) => { if (headerDrag.current?.pointerId === event.pointerId) headerDrag.current = null; }}
          onPointerCancel={(event) => { if (headerDrag.current?.pointerId === event.pointerId) headerDrag.current = null; }}
          onLostPointerCapture={(event) => { if (headerDrag.current?.pointerId === event.pointerId) headerDrag.current = null; }}
          onKeyDown={(event) => {
            const delta = event.key === (shortWide ? 'ArrowLeft' : 'ArrowUp') ? -10
              : event.key === (shortWide ? 'ArrowRight' : 'ArrowDown') ? 10 : 0;
            const header = scrollport.current?.querySelector<HTMLElement>('.style-editor-comparison-columns');
            if (!delta || !header) return;
            event.preventDefault();
            resizeHeader((shortWide ? header.offsetWidth : header.offsetHeight) + delta);
          }} />}
        {missingVariants ? <p role="status">Select available variants in all columns to show properties.</p> :
          activeColumn.component === 'window' ? (() => {
            const variant = nativeWindowVariants.find((item) => item.value === activeColumn.variant);
            return variant ? <NativeWindowSettingsEditor key={`${activeColumn.id}:${variant.value}`} ready={enabled} variant={variant.value} /> :
              <p role="status">Select an available window variation.</p>;
          })() :
          activeCatalog &&
          <NativeComparisonProperties columns={propertyColumns} hasAnyDraft={anyRawDraft} drafts={drafts}
            backgroundEditor={<NativeBackgroundLayers columns={propertyColumns} drafts={drafts} setDrafts={setDrafts}
              shortWide={shortWide} rememberedColors={parsed.colors} onRememberColor={rememberComparisonColor} />}
            setDrafts={setDrafts} resetSignal={raw?.resets[activeColumn.component] ?? null} component={activeColumn.component} hub={activeCatalog.hub} builtins={activeCatalog.builtins}
            rememberedColors={parsed.colors} onRememberColor={rememberComparisonColor}
            ready={enabled && activeCatalog.hub.current().ready} comparison shortWide={shortWide} />}
      </div>
    </div>
  </div>;
}
