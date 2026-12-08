/**
 * Presents the Engine-backed responsive Style Editor comparison workbench.
 * @module
 */
import React, { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ComponentDraftContext, NativeComponentPreviews, nativeComponentCatalog } from './native_component_editor';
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
import { PanelHeaderContext } from './panel';

/** One independent preview and property column. */
interface ComparisonColumn {
  id: string;
  component: ComponentKind;
  variant: string;
  state: ButtonVariantState;
}

/** Versioned column document retained in Engine history. */
interface ColumnDocument {
  version: 1;
  columns: ComparisonColumn[];
}

/** Versioned unfinished property scratchpad stored separately from history. */
interface DraftDocument {
  version: 1;
  properties: [string, string][];
}

const stateLabels: Record<ButtonVariantState, string> = {
  default: 'Default', hover: 'Hover', pressed: 'Pressed', focused: 'Focused',
  keyboardFocus: 'Keyboard focus', disabled: 'Disabled', enabled: 'Enabled',
};
const columnMinWidth = 240;
const columnGap = 12;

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
function parseColumns(text: string): ColumnDocument {
  const document: unknown = JSON.parse(text);
  if (!document || typeof document !== 'object' || !('version' in document) || document.version !== 1 ||
      !('columns' in document) || !Array.isArray(document.columns) || !document.columns.length)
    throw new Error('Invalid comparison column document.');
  const ids = new Set<string>();
  const columns = document.columns.map((item: unknown): ComparisonColumn => {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || !item.id ||
        ids.has(item.id) || !('component' in item) || typeof item.component !== 'string' ||
        !Object.hasOwn(nativeComponentCatalog, item.component) || !('variant' in item) ||
        typeof item.variant !== 'string' || !item.variant || !('state' in item) ||
        !buttonVariantStates.some((state) => state === item.state))
      throw new Error('Invalid comparison column.');
    ids.add(item.id);
    const component = Object.keys(nativeComponentCatalog).find((key): key is ComponentKind => key === item.component);
    const state = buttonVariantStates.find((candidate) => candidate === item.state);
    if (!component || !state) throw new Error('Invalid comparison selection.');
    return { id: item.id, component, variant: item.variant, state };
  });
  return { version: 1, columns };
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
 * Serializes a scratchpad without dropping drafts belonging to hidden or removed columns.
 * Stable keyed notes survive column history changes; see {@link parseComparisonDrafts}.
 * @param drafts Current property notes.
 * @returns Versioned Engine scratchpad.
 */
export function serializeComparisonDrafts(drafts: ReadonlyMap<string, string>): string {
  const document: DraftDocument = { version: 1, properties: [...drafts] };
  return JSON.stringify(document);
}

/**
 * Renders independently selected previews over one aligned property catalog.
 * Edits use guarded Engine history while unfinished property drafts stay with their columns.
 * Each column is a card over the shared catalog; see {@link styleWorkbenchHub}.
 * @returns Comparison surface.
 */
export function StyleComparisonWorkbench(): React.JSX.Element {
  const workbench = useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.currentIfInitialized);
  useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
  const raw = useContext(ComponentDraftContext);
  const panelHeader = useContext(PanelHeaderContext);
  const showPrompt = usePrompts();
  const [active, setActive] = useState('');
  const [previewShown, setPreviewShown] = useState(true);
  const [error, setError] = useState('');
  const [availableWidth, setAvailableWidth] = useState(0);
  const [shortLayout, setShortLayout] = useState(false);
  const [windowStart, setWindowStart] = useState(0);
  const [headerHeight, setHeaderHeight] = useState<number | null>(null);
  const [headerPercent, setHeaderPercent] = useState(55);
  const scrollport = useRef<HTMLDivElement>(null);
  const headerDrag = useRef<{ pointerId: number; startY: number; height: number; scale: number } | null>(null);
  const headerId = React.useId();
  /** Clears a captured drag if the divider is removed during variant recovery. @param element Mounted divider, or null. */
  const setDividerRef = useCallback((element: HTMLDivElement | null): void => {
    if (!element) headerDrag.current = null;
  }, []);
  const parsed = useMemo(() => {
    if (!workbench) return { document: null, drafts: null, error: '' };
    try {
      return { document: parseColumns(workbench.columns), drafts: parseComparisonDrafts(workbench.drafts), error: '' };
    } catch (problem) {
      return { document: null, drafts: null, error: problem instanceof Error ? problem.message : String(problem) };
    }
  }, [workbench?.columns, workbench?.drafts]);
  const hasLayout = !!workbench && !!parsed.document && !!parsed.drafts && !parsed.error;
  useLayoutEffect(() => {
    const element = scrollport.current;
    if (!element) return;
    /** Updates the usable width when the panel changes size. */
    const measure = (): void => {
      setAvailableWidth(comparisonWidth(element));
      setShortLayout(element.clientHeight <= 240);
      const header = element.querySelector<HTMLElement>('.style-editor-comparison-columns');
      const properties = element.querySelector<HTMLElement>('.style-editor-native-properties');
      if (header?.offsetHeight && properties?.offsetHeight) {
        const percent = Math.round(100 * header.offsetHeight / (header.offsetHeight + properties.offsetHeight));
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
      styleWorkbenchHub.update(JSON.stringify(document), serializeComparisonDrafts(drafts));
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
  if (parsed.error || !parsed.document || !parsed.drafts)
    return <p className="style-editor-error" role="alert">Cannot open comparison workbench: {parsed.error}</p>;

  const { columns } = parsed.document;
  const drafts = parsed.drafts;
  const enabled = !!workbench.epoch && !workbench.error && !workbench.recovery;
  const activeColumn = columns.find((column) => column.id === active) ?? columns[0];
  const activeCatalog = nativeComponentCatalog[activeColumn.component];
  const visibleIds = new Set(columns.slice(visibleStart, visibleStart + visibleCount).map((column) => column.id));
  const template = `repeat(${visibleCount}, minmax(${columnMinWidth}px, 1fr))`;
  const nextColumnsWidth = (columns.length + 1) * columnMinWidth + columns.length * columnGap;
  const canCopy = enabled && availableWidth >= nextColumnsWidth;
  const propertyColumns: ComponentPropertyColumn[] = [];
  for (const column of columns) {
    const catalog = nativeComponentCatalog[column.component];
    const snapshot = catalog.hub.current();
    const variant = snapshot.variants.find((candidate) => candidate.id === column.variant);
    if (!variant) continue;
    propertyColumns.push({
      id: column.id, component: column.component, variant, hub: catalog.hub, builtins: catalog.builtins,
      state: column.state, ready: enabled && snapshot.ready,
      hasDraft: (id, state) => raw?.drafts[column.component]?.has(`${id}:${state}`) ?? false,
      active: column.id === activeColumn.id,
      visible: visibleIds.has(column.id),
      onPreview: () => { setActive(column.id); },
    });
  }
  const missingVariants = propertyColumns.length !== columns.length;
  const anyRawDraft = Object.values(raw?.drafts ?? {}).some((entries) => entries && entries.size > 0);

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
      save({ version: 1, columns: document.columns.map((column) => column.id === id ? { ...column, ...change } : column) },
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
   * Resizes the preview while reserving space for the independently scrolling properties.
   * Bounds use the current layout so a panel resize cannot make the property area disappear.
   * This moves the desk divider; see {@link StyleComparisonWorkbench}.
   * @param requested Desired header height in unscaled CSS pixels.
   */
  function resizeHeader(requested: number): void {
    const header = scrollport.current?.querySelector<HTMLElement>('.style-editor-comparison-columns');
    const properties = scrollport.current?.querySelector<HTMLElement>('.style-editor-native-properties');
    if (!header || !properties) return;
    const maximum = Math.max(0, header.offsetHeight + properties.offsetHeight - 64);
    const minimum = Math.min(80, maximum);
    setHeaderHeight(Math.max(minimum, Math.min(maximum, requested)));
  }

  return <div className="style-editor style-editor-comparison">
    {panelHeader?.active && panelHeader.header && createPortal(
      <div className="style-editor-header-controls">
        <NativeIconButton variant="fray-icon-button-panel" aria-label="Toggle Style Editor header"
          title={shortLayout && !missingVariants ? 'Header unavailable in short panels' : 'Toggle Style Editor header'}
          aria-controls={headerId} aria-expanded={previewShown && (!shortLayout || missingVariants)}
          disabled={shortLayout && !missingVariants} onClick={() => setPreviewShown((shown) => !shown)}>
          <ViewAgendaIcon />
        </NativeIconButton>
      </div>, panelHeader.header)}
    {(!enabled && !workbench.error) && <p role="status">Waiting for the comparison workbench to synchronize...</p>}
    {(error || parsed.error) && <p className="style-editor-error" role="alert">{error || parsed.error}</p>}
    <div className="style-editor-comparison-scroll" ref={scrollport}>
      <div className="style-editor-comparison-content" style={{
        '--comparison-min-width': `${visibleCount * columnMinWidth + (visibleCount - 1) * columnGap}px`,
        '--comparison-column-gap': `${columnGap}px`,
        ...(headerHeight === null ? {} : { '--comparison-header-height': `${headerHeight}px` }),
      } as React.CSSProperties}>
        {missingVariants && <div className="style-editor-comparison-missing-column">
          <NativeDropdown label="Comparison column needing attention" value={activeColumn.id}
            options={columns.map((column, index) => ({
              value: column.id, label: `${index + 1}: ${nativeComponentCatalog[column.component].label}`,
            }))}
            onChange={setActive} />
        </div>}
        <div id={headerId} className="style-editor-comparison-columns" data-preview-shown={previewShown}
          data-missing={missingVariants} style={{ gridTemplateColumns: template }}>
          {columns.map((column, index) => {
            const catalog = nativeComponentCatalog[column.component];
            const snapshot = catalog.hub.current();
            const variant = snapshot.variants.find((candidate) => candidate.id === column.variant);
            return <section className="style-editor-comparison-column" key={column.id}
              aria-label={`Comparison column ${index + 1}`}
              data-column-id={column.id}
              data-active={column.id === activeColumn.id}
              data-visible={visibleIds.has(column.id)}
              onFocusCapture={() => focusColumn(column.id)}>
              <div className="style-editor-comparison-top">
                <div className="style-editor-comparison-selectors">
                  <NativeDropdown label={`Component for column ${index + 1}`} value={column.component} disabled={!enabled}
                    options={Object.entries(nativeComponentCatalog).map(([value, entry]) => ({ value, label: entry.label }))}
                    onChange={(value) => {
                      const component = Object.keys(nativeComponentCatalog).find((key): key is ComponentKind => key === value);
                      if (!component) throw new Error('Unknown comparison component.');
                      changeColumn(column.id, { component, variant: nativeComponentCatalog[component].fallback });
                    }} />
                  <NativeDropdown label={`Variant for column ${index + 1}`} value={column.variant} disabled={!enabled || !snapshot.ready}
                    options={[...(!variant ? [{ value: column.variant, label: `Missing: ${column.variant}`, disabled: true }] : []),
                      ...snapshot.variants.map((item) => ({ value: item.id, label: item.name }))]}
                    onChange={(value) => changeColumn(column.id, { variant: value })} />
                </div>
                <NativeIconButton variant="fray-icon-button-panel" className="style-editor-comparison-icon"
                  disabled={!enabled || columns.length === 1}
                  aria-label={`Remove comparison column ${index + 1}`} onClick={() => {
                    try {
                      const current = styleWorkbenchHub.current();
                      const document = parseColumns(current.columns);
                      if (document.columns.length <= 1 || !document.columns.some((item) => item.id === column.id))
                        throw new Error('The comparison column cannot be removed.');
                      save({ version: 1, columns: document.columns.filter((item) => item.id !== column.id) },
                        parseComparisonDrafts(current.drafts));
                    } catch (problem) {
                      setError(problem instanceof Error ? problem.message : String(problem));
                    }
                  }}><CloseIcon /></NativeIconButton>
              </div>
              <div className="style-editor-comparison-preview">
                {!variant ? <p className="style-editor-error" role="alert">Select an available variant to edit this column.</p> :
                  <NativeComponentPreviews component={column.component} selected={[variant]} state={column.state} previewId={variant.id} />}
                <NativeIconButton variant="fray-icon-button-panel" className="style-editor-comparison-icon style-editor-comparison-copy" disabled={!canCopy}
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
                      save({ version: 1, columns: next }, copyComponentPropertyDrafts(parseComparisonDrafts(current.drafts), column.id, id));
                      setActive(id);
                    } catch (problem) {
                      setError(problem instanceof Error ? problem.message : String(problem));
                    }
                  }}><AddIcon /></NativeIconButton>
              </div>
              <div className="style-editor-comparison-bottom">
                <NativeDropdown label={`State for column ${index + 1}`} value={column.state} disabled={!enabled}
                  options={buttonVariantStates.map((value) => ({ value, label: stateLabels[value] }))}
                  onChange={(value) => {
                    const state = buttonVariantStates.find((candidate) => candidate === value);
                    if (!state) throw new Error('Unknown comparison state.');
                    changeColumn(column.id, { state });
                  }} />
              <NativeButton type="button" variant="fray-button-text-small"
                disabled={!enabled || !snapshot.ready || !variant || variant.id.startsWith('custom-')}
                aria-label={`Reset variant for column ${index + 1}`} onClick={() => {
                  if (!variant) return;
                  showPrompt({
                    title: `Reset ${catalog.label} variant?`,
                    description: `Reset "${variant.name}" to Fray defaults? Its edits and unfinished drafts across all columns will be discarded.`,
                    buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Reset', value: 'reset' }],
                    onResponse: (response) => {
                      if (response !== 'reset') return;
                      try {
                        if (!raw) throw new Error('Style Editor draft management is unavailable.');
                        raw.resetVariant(column.component, variant.id);
                        setError('');
                      } catch (problem) {
                        setError(problem instanceof Error ? problem.message : String(problem));
                      }
                    },
                  });
                }}>Reset</NativeButton>
              </div>
            </section>;
          })}
        </div>
        {!missingVariants && <div className="style-editor-comparison-divider" ref={setDividerRef} role="separator"
          aria-label="Resize preview header" aria-orientation="horizontal"
          aria-controls={headerId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={headerPercent} tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary || headerDrag.current) return;
            const header = scrollport.current?.querySelector<HTMLElement>('.style-editor-comparison-columns');
            if (!header?.offsetHeight) return;
            const scale = header.getBoundingClientRect().height / header.offsetHeight;
            if (!scale) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            headerDrag.current = { pointerId: event.pointerId, startY: event.clientY, height: header.offsetHeight, scale };
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerMove={(event) => {
            const drag = headerDrag.current;
            if (drag?.pointerId === event.pointerId) resizeHeader(drag.height + (event.clientY - drag.startY) / drag.scale);
          }}
          onPointerUp={(event) => { if (headerDrag.current?.pointerId === event.pointerId) headerDrag.current = null; }}
          onPointerCancel={(event) => { if (headerDrag.current?.pointerId === event.pointerId) headerDrag.current = null; }}
          onLostPointerCapture={(event) => { if (headerDrag.current?.pointerId === event.pointerId) headerDrag.current = null; }}
          onKeyDown={(event) => {
            const delta = event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0;
            const header = scrollport.current?.querySelector<HTMLElement>('.style-editor-comparison-columns');
            if (!delta || !header) return;
            event.preventDefault();
            resizeHeader(header.offsetHeight + delta);
          }} />}
        {missingVariants ? <p role="status">Select available variants in all columns to show properties.</p> :
          <NativeComparisonProperties columns={propertyColumns} hasAnyDraft={anyRawDraft} drafts={drafts}
            setDrafts={setDrafts} resetSignal={null} component={activeColumn.component} hub={activeCatalog.hub}
            ready={enabled && activeCatalog.hub.current().ready} columnsTemplate={template} />}
      </div>
    </div>
  </div>;
}
