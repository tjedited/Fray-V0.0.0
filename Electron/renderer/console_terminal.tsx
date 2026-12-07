/**
 * Renders the Console timeline, including filtering, selection, scrolling, and entry presentation.
 * @module
 */
import React, { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { NativeIconButton as IconButton } from './native_icon_button';
import { NativeButton as Button } from './native_button';
import FilterListAltIcon from '@mui/icons-material/FilterListAlt';
import DateRangeIcon from '@mui/icons-material/DateRange';
import BookIcon from '@mui/icons-material/Book';
import SendIcon from '@mui/icons-material/Send';
import { gsap } from 'gsap';
import { logHub } from './log_hub';
import { consoleScroll, SCROLL_REQUEST_TTL_MS, type ConsoleScrollRequest } from './console_scroll';
import { projectClosingHub } from './project_closing_hub';
import { consoleHub } from './console_hub';
import { ConsoleCommandEntry } from './console_command_entry';
import { ConsoleSessionDivider } from './console_session_divider';
import { clickSelection, rangeBetween } from './console_selection';
import { configureConsoleTextMeasurement, consoleColumns, type ConsoleColumnMode } from './console_columns';
import { matchesConsoleCommand, matchesConsoleLine, processName } from './console_filter';
import { PanelHeaderContext } from './panel';
import { NativeText } from './native_text';
import { NativeTextField } from './native_text_field';
import { textVariantHub } from './component_variant_hub';

/**
 * Maps a log level to the severity a notification-style entry shows.
 * @param level Log level label such as INF, WRN, ERR or FTL.
 * @returns error for ERR and FTL, warning for WRN, otherwise info.
 */
function levelSeverity(level: string): 'info' | 'warning' | 'error' {
  return level === 'ERR' || level === 'FTL' ? 'error' : level === 'WRN' ? 'warning' : 'info';
}

let measureCanvas: HTMLCanvasElement | undefined;

/** Most entries that animate in at once; larger arrivals are history loads and appear without animation. */
const MAX_ANIMATED_ARRIVALS = 8;
/** Limit one visible title's influence on the shared columns. */
const MAX_SHARED_TITLE_WIDTH = 420;

/**
 * Position of an entry's bottom edge inside the visible list, ignoring any running transform.
 * @param element Entry element.
 * @param list Scrolling element holding it.
 * @returns Pixels from the top of the list's scrollport to the entry's bottom edge.
 */
function layoutBottom(element: HTMLElement, list: HTMLElement): number {
  return element.offsetTop + element.offsetHeight - list.scrollTop;
}

/**
 * Largest scroll offset of the list, measured without any running transform so a gliding entry cannot extend it.
 * @param list Scrolling element holding the entries.
 * @returns Scroll offset that shows the end of the last entry.
 */
function pinOffset(list: HTMLElement): number {
  const last = list.lastElementChild as HTMLElement | null;
  if (!last) return 0;
  const padding = parseFloat(getComputedStyle(list).paddingBottom) || 0;
  return Math.max(0, last.offsetTop + last.offsetHeight + padding - list.clientHeight);
}

/** Most entries moved by one arrival glide; entries further up are off screen. */
const MAX_MOVED_ENTRIES = 40;

/**
 * Checks the user's reduced-motion preference.
 * @returns Whether reduced motion is requested.
 */
function reduceMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Replays an entry's arrival flash.
 * @param element Entry element.
 * @sideEffects Restarts the element's CSS animation.
 */
function flashEntry(element: HTMLElement): void {
  element.style.animation = 'none';
  void element.offsetWidth;
  element.style.animation = '';
}

/**
 * Renders the terminal shell and the persisted log lines currently available in the renderer.
 * @returns Search, filters, paged log entries and the disabled future command input.
 */
export default function ConsoleTerminal(): React.JSX.Element {
  const { lines, exhausted } = useSyncExternalStore(logHub.subscribe, logHub.snapshot);
  const { entries: commands } = useSyncExternalStore(consoleHub.subscribe, consoleHub.snapshot);
  const { projects: closingProjects } = useSyncExternalStore(projectClosingHub.subscribe, projectClosingHub.snapshot);
  const panelHeader = useContext(PanelHeaderContext);
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [processes, setProcesses] = useState<Set<number>>(new Set());
  const [levels, setLevels] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const previous = useRef<{ first: bigint | undefined; height: number } | null>(null);
  const shown = useRef(false);
  const [ready, setReady] = useState(false);
  // Set when Scroll down is clicked so the button stays hidden while the scroll to the bottom is under way.
  const returning = useRef(false);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [olderRequestedAt, setOlderRequestedAt] = useState<number | undefined>(undefined);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const previousSelection = useRef<ReadonlySet<string>>(selected);
  const [columns, setColumns] = useState<{ mode: ConsoleColumnMode; reserve: number; sourceWidth: number; timeWidth: number }>(
    { mode: 'source', reserve: 32, sourceWidth: 24, timeWidth: 0 },
  );
  const anchor = useRef<string | undefined>(undefined);
  const dragging = useRef(false);
  const dragTarget = useRef<string | undefined>(undefined);
  const request = useSyncExternalStore(consoleScroll.subscribe, consoleScroll.snapshot);
  const scrollTween = useRef<gsap.core.Tween | null>(null);
  const glide = useRef<gsap.core.Timeline | null>(null);
  const followTween = useRef<gsap.core.Tween | null>(null);
  const knownUids = useRef<Set<string>>(new Set());
  const anchorRef = useRef<{ uid: string; bottom: number } | null>(null);
  const observedContent = useRef(0);
  const observedHeight = useRef(0);
  // Whether the list is at the bottom, so new entries and resizes keep it following the newest entry.
  const following = useRef(true);
  // Log lines and commands share one timeline, ordered by microsecond.
  // Commands and receipts are rebuilt as Console entries, so their technical log rows are not listed as lines.
  const visible = [
    ...lines.filter((line) => line.kind === 'session' ||
      ((!line.kind || line.kind === 'line') && matchesConsoleLine(line, search, processes, levels)))
      .map((line) => ({ at: Number(line.arrivedUs), line, command: undefined })),
    ...commands.filter((entry) => matchesConsoleCommand(entry, search, processes, levels))
      .map((command) => ({ at: command.timestampUs, line: undefined, command })),
  ].sort((a, b) => a.at - b.at);
  const availableProcesses = [...new Set([...lines.filter((line) => line.kind !== 'session').map((line) => line.process), ...commands.map((entry) => entry.sender)])]
    .sort((a, b) => a - b);
  const availableLevels = [...new Set(lines.filter((line) => line.kind !== 'session').map((line) => line.level))].sort();
  const active = panelHeader?.active ?? false;
  const controls = panelHeader?.controls;
  const setControlCount = panelHeader?.setControlCount;
  const setHeaderOpen = panelHeader?.setHeaderOpen;

  useLayoutEffect(() => {
    const previous = previousSelection.current;
    previousSelection.current = selected;
    const list = listRef.current;
    if (!list || !previous.size) return;
    const deselected = Array.from(list.querySelectorAll<HTMLElement>('.console-command[data-selected="false"]'))
      .filter((entry) => entry.dataset.entryUid !== undefined && previous.has(entry.dataset.entryUid));
    if (!deselected.length) return;
    deselected.forEach((entry) => entry.classList.add('console-command-deselecting'));
    // Apply the unselected styles before restoring the normal hover-out transition.
    getComputedStyle(deselected[0]).filter;
    deselected.forEach((entry) => entry.classList.remove('console-command-deselecting'));
  }, [selected]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observedTitles = new Set<Element>();
    const visibleTitles = new Set<Element>();
    const observedIndicators = new Set<Element>();
    let sourceWidth = 0;
    let timeWidth = 0;
    let widthsDirty = true;

    /** Measures the shared columns against the Console width and its rendered metadata. */
    function updateColumns(): void {
      if (!list || list.clientWidth === 0) return;
      const body = list.querySelector<HTMLElement>('.console-command-body');
      if (!body || !body.clientWidth) return;
      const scale = body.getBoundingClientRect().width / body.clientWidth;
      if (!scale) return;
      if (widthsDirty) {
        sourceWidth = Array.from(list.querySelectorAll<HTMLElement>('.console-command-source'))
          .reduce((width, element) => Math.max(width, Math.ceil(element.getBoundingClientRect().width / scale)), 0);
        timeWidth = Array.from(list.querySelectorAll<HTMLElement>('.console-command time'))
          .reduce((width, element) => Math.max(width, Math.ceil(element.getBoundingClientRect().width / scale)), 0);
        widthsDirty = false;
      }
      const inset = Number.parseFloat(getComputedStyle(body).getPropertyValue('--entry-inset'));
      const canvas = measureCanvas ?? (measureCanvas = document.createElement('canvas'));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Cannot measure Console titles.');
      configureConsoleTextMeasurement(context, body.querySelector('.console-command-title') ?? body);
      const view = list.getBoundingClientRect();
      // Only titles in view reserve room, so one long title far up the list cannot collapse the columns.
      const titleWidth = Array.from(visibleTitles)
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return box.bottom > view.top && box.top < view.bottom;
        }).reduce((width, element) => Math.max(width, context.measureText(element.textContent ?? '').width), 0);
      const next = { ...consoleColumns(body.clientWidth, sourceWidth, timeWidth, inset, Math.min(titleWidth, MAX_SHARED_TITLE_WIDTH)), sourceWidth, timeWidth };
      setColumns((current) => current.mode === next.mode && current.reserve === next.reserve &&
        current.sourceWidth === next.sourceWidth && current.timeWidth === next.timeWidth
        ? current : next);
    }

    const resize = new ResizeObserver((entries) => {
      if (entries.some((entry) => observedIndicators.has(entry.target))) widthsDirty = true;
      updateColumns();
    });
    resize.observe(list);
    list.addEventListener('scroll', updateColumns, { passive: true });
    const visibility = new IntersectionObserver((records) => {
      for (const record of records) {
        const title = record.target;
        if (!observedTitles.has(title)) continue;
        if (record.isIntersecting) visibleTitles.add(title);
        else visibleTitles.delete(title);
      }
      updateColumns();
    }, { root: list });
    /** Tracks titles and indicators as entries arrive or leave and invalidates their shared metadata widths. */
    function updateTitles(): void {
      if (!list) return;
      for (const title of observedTitles) {
        if (list.contains(title)) continue;
        visibility.unobserve(title);
        observedTitles.delete(title);
        visibleTitles.delete(title);
      }
      const view = list.getBoundingClientRect();
      for (const title of list.querySelectorAll<HTMLElement>('.console-command-title')) {
        if (observedTitles.has(title)) continue;
        observedTitles.add(title);
        const box = title.getBoundingClientRect();
        if (box.bottom > view.top && box.top < view.bottom) visibleTitles.add(title);
        visibility.observe(title);
      }
      for (const indicator of observedIndicators) {
        if (list.contains(indicator)) continue;
        resize.unobserve(indicator);
        observedIndicators.delete(indicator);
      }
      for (const indicator of list.querySelectorAll<HTMLElement>('.console-command-source')) {
        if (observedIndicators.has(indicator)) continue;
        observedIndicators.add(indicator);
        resize.observe(indicator);
      }
      widthsDirty = true;
      updateColumns();
    }
    /** Invalidates metadata measurements when fonts finish loading. */
    function onFontsLoaded(): void {
      widthsDirty = true;
      updateColumns();
    }
    let styleFrame = 0;
    /**
     * Keeps shared column widths in sync with Text and Process Indicator edits.
     * React must first apply the variant attributes, so one animation frame queues a fresh measurement.
     * The shared registry notifies this listener for all catalogs, like recalibrating a ruler; see {@link onFontsLoaded}.
     */
    function onVariantStylesChanged(): void {
      if (styleFrame) return;
      styleFrame = requestAnimationFrame(() => {
        styleFrame = 0;
        onFontsLoaded();
      });
    }
    const unsubscribe = textVariantHub.subscribe(onVariantStylesChanged);
    const mutations = new MutationObserver(updateTitles);
    mutations.observe(list, { childList: true, characterData: true, subtree: true });
    document.fonts.addEventListener('loadingdone', onFontsLoaded);
    updateTitles();
    return () => {
      resize.disconnect();
      visibility.disconnect();
      list.removeEventListener('scroll', updateColumns);
      mutations.disconnect();
      unsubscribe();
      cancelAnimationFrame(styleFrame);
      document.fonts.removeEventListener('loadingdone', onFontsLoaded);
    };
  }, []);

  useLayoutEffect(() => {
    if (!active || !controls || !setControlCount) return;
    setControlCount(2);
    return () => { setControlCount(0); };
  }, [active, controls, setControlCount]);

  useLayoutEffect(() => {
    if (!setHeaderOpen) return;
    setHeaderOpen(active && filtersOpen);
    return () => { setHeaderOpen(false); };
  }, [active, filtersOpen, setHeaderOpen]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const old = previous.current;
    const scrolling = scrollTween.current !== null;
    // A running follow slide is continued from wherever it has reached.
    const from = list.scrollTop;
    followTween.current?.kill();
    followTween.current = null;
    const elements = Array.from(list.querySelectorAll<HTMLElement>('[data-entry-uid]'));
    // An unfinished glide is completed rather than killed, so no entry is left half-faded or offset.
    glide.current?.progress(1);
    glide.current = null;
    const known = knownUids.current;
    const arrivals = elements.filter((element) => !known.has(element.dataset.entryUid ?? ''));
    knownUids.current = new Set(elements.map((element) => element.dataset.entryUid ?? ''));
    const firstArrival = arrivals.length ? elements.indexOf(arrivals[0]) : -1;
    const appended = firstArrival >= 0 && elements.slice(0, firstArrival).every((element) => known.has(element.dataset.entryUid ?? ''));
    const bottom = (): number => pinOffset(list);
    if (!scrolling) {
      if (!old || following.current) {
        // New entries slide in because the list slides up to the bottom from where it was, while they fade in.
        if (old && appended && arrivals.length <= MAX_ANIMATED_ARRIVALS && !reduceMotion()) {
          list.scrollTop = bottom();
          // Everything the pin moved is started back at its old position and glides into place.
          const anchor = anchorRef.current;
          const anchorElement = anchor && elements.find((element) => element.dataset.entryUid === anchor.uid);
          const shift = anchorElement ? anchor.bottom - layoutBottom(anchorElement, list) : 0;
          const moved = shift > 1 ? elements.slice(-MAX_MOVED_ENTRIES).filter((element) => !arrivals.includes(element)) : [];
          const targets = [...moved, ...arrivals];
          const finish = (): void => { gsap.set(targets, { clearProps: 'opacity,transform' }); };
          glide.current = gsap.timeline({ defaults: { duration: 0.25, ease: 'power2.out' }, onComplete: finish, onInterrupt: finish })
            .fromTo(arrivals, { opacity: 0, y: Math.max(shift, 0) }, { opacity: 1, y: 0 }, 0);
          if (moved.length) glide.current.fromTo(moved, { y: shift }, { y: 0 }, 0);
        } else list.scrollTop = pinOffset(list);
      } else if (old.first !== undefined && lines[0]?.arrivedUs !== old.first) {
        list.scrollTop += list.scrollHeight - old.height;
      }
    }
    previous.current = { first: lines[0]?.arrivedUs, height: list.scrollHeight };
    recordAnchor(list);
  }, [lines, commands]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!request || !ready || !list) return;
    const current: ConsoleScrollRequest = request;
    const expiresIn = current.requestedAt + SCROLL_REQUEST_TTL_MS - Date.now();
    if (expiresIn <= 0) {
      consoleScroll.finish(current);
      return;
    }
    let element: HTMLElement | null = null;
    if (current.kind === 'entry' || current.kind === 'notification') {
      let uid = current.kind === 'entry' ? current.uid : undefined;
      if (current.kind === 'notification') {
        const { type, title, description = '' } = current.target;
        uid = [...commands].reverse().find((entry) => entry.notification === type && entry.title === title && entry.detail === description)?.uid;
      }
      if (uid !== undefined) {
        element = list.querySelector<HTMLElement>(`[data-entry-uid="${uid}"]`);
        // The entry exists but a filter is hiding it.
        if (!element && (search || processes.size || levels.size)) {
          setSearch('');
          setProcesses(new Set());
          setLevels(new Set());
        }
      }
      if (!element) {
        const timer = window.setTimeout(() => consoleScroll.finish(current), expiresIn);
        return () => window.clearTimeout(timer);
      }
    }
    // The target is recomputed every frame because the panel may still be resizing while it is revealed.
    const destination = (): number => {
      const max = Math.max(0, list.scrollHeight - list.clientHeight);
      if (current.kind === 'top') return 0;
      if (current.kind === 'bottom' || !element) return max;
      const offset = element.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      return Math.min(max, Math.max(0, offset - (list.clientHeight - element.offsetHeight) / 2));
    };
    const start = list.scrollTop;
    const finish = (): void => {
      scrollTween.current = null;
      list.scrollTop = destination();
      following.current = list.scrollTop >= pinOffset(list) - 32;
      returning.current = false;
      setAwayFromBottom(pinOffset(list) - list.scrollTop > list.clientHeight);
      previous.current = { first: previous.current?.first, height: list.scrollHeight };
      if (current.flash && element) flashEntry(element);
      consoleScroll.finish(current);
    };
    scrollTween.current?.kill();
    if (reduceMotion() || Math.abs(destination() - start) < 1) {
      finish();
      return;
    }
    const progress = { value: 0 };
    scrollTween.current = gsap.to(progress, {
      value: 1, duration: Math.min(0.8, 0.3 + Math.abs(destination() - start) / 4000), ease: 'power2.inOut',
      onUpdate: () => { list.scrollTop = start + (destination() - start) * progress.value; },
      onComplete: finish,
    });
    return () => {
      scrollTween.current?.kill();
      scrollTween.current = null;
    };
  }, [request, ready, commands, search, processes, levels]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(() => {
      if (!shown.current && list.clientHeight > 0) {
        shown.current = true;
        list.scrollTop = pinOffset(list);
        previous.current = { first: logHub.snapshot().lines[0]?.arrivedUs, height: list.scrollHeight };
      }
      else if (following.current && !scrollTween.current && !followTween.current) list.scrollTop = pinOffset(list);
      observedHeight.current = list.clientHeight;
      observedContent.current = pinOffset(list);
      recordAnchor(list);
      setReady(list.clientHeight > 0);
    });
    observer.observe(list);
    // Entries re-wrap when the width changes, which grows the content without resizing the list itself.
    const observeChildren = (): void => {
      for (const child of Array.from(list.children)) observer.observe(child);
    };
    observeChildren();
    const mutations = new MutationObserver(observeChildren);
    mutations.observe(list, { childList: true });
    const onScroll = (): void => {
      // Offer the way back once the newest entries are more than a screen away.
      const away = pinOffset(list) - list.scrollTop > list.clientHeight;
      if (!away) returning.current = false;
      if (!returning.current) setAwayFromBottom(away);
      // A scroll caused by the list resizing is not the user leaving the bottom; the resize observer re-pins it.
      if (scrollTween.current || followTween.current || list.clientHeight !== observedHeight.current || pinOffset(list) !== observedContent.current) return;
      following.current = list.scrollTop >= pinOffset(list) - 32;
    };
    observedContent.current = pinOffset(list);
    list.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      mutations.disconnect();
      list.removeEventListener('scroll', onScroll);
    };
  }, []);

  /**
   * Remembers where the newest entry sits so the next arrival can tell how far the list moved.
   * @param list Scrolling element holding the entries.
   */
  function recordAnchor(list: HTMLElement): void {
    let last = list.lastElementChild;
    while (last && !last.hasAttribute('data-entry-uid')) last = last.previousElementSibling;
    anchorRef.current = last instanceof HTMLElement
      ? { uid: last.dataset.entryUid ?? '', bottom: layoutBottom(last, list) } : null;
  }

  /**
   * Toggles one value in a filter set without mutating React state.
   * @param value Source or severity to toggle.
   * @param setSelection State setter for the corresponding filter.
   */
  function toggle<T>(value: T, setSelection: React.Dispatch<React.SetStateAction<Set<T>>>): void {
    setSelection((current) => {
      const next = new Set(current);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }

  const selectableIds = visible.filter((item) => item.command || (item.line && item.line.kind !== 'session'))
    .map((item) => (item.command ?? item.line!).uid);
  const columnStyle: React.CSSProperties & { '--console-meta-width': string; '--console-time-width': string } = {
    '--console-meta-width': `${columns.reserve}px`,
    '--console-time-width': `${columns.timeWidth}px`,
  };

  /**
   * Writes the selected entries as plain text, one entry per line in display order.
   * @param chosen Uids to include.
   * @returns The text, or an empty string when nothing is selected.
   */
  function selectionText(chosen: ReadonlySet<string>): string {
    return visible.flatMap(({ at, line, command }) => {
      const entry = command ?? line;
      if (!entry || !chosen.has(entry.uid)) return [];
      const time = new Date(at / 1000).toLocaleTimeString();
      const source = processName(command ? command.sender : line!.process);
      const type = command ? (command.notification ?? 'command') : levelSeverity(line!.level);
      const title = command ? command.title : line!.text;
      const detail = command?.detail ? ` - ${command.detail}` : '';
      return [`${time}  ${source}  ${type}: ${title}${detail}`];
    }).join('\n');
  }

  /**
   * Finds the entry under an event target.
   * @param target Event target or element from a hit test.
   * @returns The entry's uid, or undefined when the target is not inside a selectable entry.
   */
  function entryAt(target: EventTarget | Element | null): string | undefined {
    const uid = target instanceof Element ? target.closest<HTMLElement>('[data-entry-uid]')?.dataset.entryUid : undefined;
    return uid !== undefined && selectableIds.includes(uid) ? uid : undefined;
  }

  const selectAllRef = useRef<() => void>(() => undefined);
  selectAllRef.current = () => setSelected(new Set(selectableIds));
  useEffect(() => window.frayBridge?.onConsoleSelectAll(() => selectAllRef.current()), []);

  /**
   * Starts a selection gesture: click, toggle, range or the beginning of a drag.
   * @param event Pointer press on the list.
   */
  function onListPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    event.currentTarget.parentElement?.focus({ preventScroll: true });
    const uid = entryAt(event.target);
    if (uid === undefined) {
      if (!(event.target instanceof Element && event.target.closest('button'))) setSelected(new Set());
      return;
    }
    const result = clickSelection(selectableIds, selected, anchor.current, uid, { shift: event.shiftKey, toggle: event.metaKey || event.ctrlKey });
    anchor.current = result.anchor;
    setSelected(result.selected);
    dragging.current = !event.shiftKey && !event.metaKey && !event.ctrlKey;
    dragTarget.current = uid;
  }

  /**
   * Extends the selection in sequence while the pointer is held and dragged over entries.
   * @param event Pointer move over the list.
   */
  function onListPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.buttons === 0) dragging.current = false;
    if (!dragging.current || anchor.current === undefined) return;
    const uid = entryAt(document.elementFromPoint(event.clientX, event.clientY));
    if (uid === undefined || uid === dragTarget.current) return;
    dragTarget.current = uid;
    setSelected(rangeBetween(selectableIds, anchor.current, uid));
  }

  /** Ends a drag selection. */
  function onListPointerUp(): void {
    dragging.current = false;
  }

  /**
   * Handles keyboard shortcuts for the selection.
   * @param event Key press while the Console list has focus.
   */
  function onListKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    const command = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') setSelected(new Set());
    else if (command && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelected(new Set(selectableIds));
    } else if (command && event.key.toLowerCase() === 'c' && selected.size) {
      event.preventDefault();
      void navigator.clipboard.writeText(selectionText(selected));
    }
  }

  /**
   * Shows the native menu with Copy for the selected entries, selecting the entry under the cursor first when needed.
   * @param event Context menu request on the list.
   */
  function onListContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    const uid = entryAt(event.target);
    let chosen = selected;
    if (uid !== undefined && !selected.has(uid)) {
      chosen = new Set([uid]);
      anchor.current = uid;
      setSelected(chosen);
    }
    const text = selectionText(chosen);
    window.frayBridge?.showEntryMenu(text);
  }

  return (
    <div className="console-side console-terminal" data-console-side="terminal">
      {active && panelHeader?.header && createPortal(<div className="console-header panel-search">
        <NativeTextField className="panel-search-input" aria-label="Search console" placeholder="Search" value={search}
          onChange={(event) => setSearch(event.target.value)} />
        {filtersOpen && (
          <div className="console-filter" aria-label="Console filters">
            <strong><NativeText>Sending process</NativeText></strong>
            <div className="console-filter-options">
              {availableProcesses.map((process) => (
                <label key={process}><input type="checkbox" checked={processes.has(process)}
                  onChange={() => toggle(process, setProcesses)} /><NativeText>{processName(process)}</NativeText></label>
              ))}
            </div>
            <strong><NativeText>Log level</NativeText></strong>
            <div className="console-filter-options">
              {availableLevels.map((level) => (
                <label key={level}><input type="checkbox" checked={levels.has(level)}
                  onChange={() => toggle(level, setLevels)} /><NativeText>{level}</NativeText></label>
              ))}
            </div>
            <small><NativeText>Destination and entry-type filters will be available with structured entries.</NativeText></small>
          </div>
        )}
      </div>, panelHeader.header)}
      {active && controls && createPortal(<>
        <IconButton variant="fray-icon-button-panel" className="panel-control panel-extra-control" aria-label="Filter logs"
          aria-expanded={filtersOpen} aria-hidden={!panelHeader?.expanded}
          tabIndex={panelHeader?.expanded ? 0 : -1} onClick={() => setFiltersOpen((open) => !open)}>
          <FilterListAltIcon />
        </IconButton>
        <IconButton variant="fray-icon-button-panel" className="panel-control panel-extra-control" aria-label="Session calendar (coming later)"
          aria-hidden={!panelHeader?.expanded} disabled>
          <DateRangeIcon />
        </IconButton>
      </>, controls)}
      {closingProjects.length > 0 && <section className="console-closing" aria-label="Projects closing">
        <strong>Projects closing</strong>
        {closingProjects.map((project) => <div key={project.id} title={project.path}>{project.name} — closing</div>)}
      </section>}
      <div className="console-list" tabIndex={-1} onKeyDown={onListKeyDown}>
      <div className="console-entries" ref={listRef} role="log" aria-label="Console entries" style={columnStyle} onPointerDown={onListPointerDown}
        onPointerMove={onListPointerMove} onPointerUp={onListPointerUp} onPointerCancel={onListPointerUp} onContextMenu={onListContextMenu}>
        {!exhausted && <Button variant="fray-button-contained-medium" className="console-older" type="button" data-hidden={olderRequestedAt === lines.length}
          tabIndex={olderRequestedAt === lines.length ? -1 : 0}
          onClick={() => { setOlderRequestedAt(lines.length); logHub.requestOlder(); }}>Load previous</Button>}
        {visible.map(({ at, line, command }) => command ? (
          <ConsoleCommandEntry key={command.uid} uid={command.uid} name={command.title} description={command.detail}
            time={new Date(at / 1000).toLocaleTimeString()} sender={command.sender} status={command.status} receiptProgress={command.receiptProgress}
            notification={command.notification} selected={selected.has(command.uid)} columnMode={columns.mode} metadataWidth={columns.reserve}
            sourceWidth={columns.sourceWidth} timeWidth={columns.timeWidth} />
        ) : line && line.kind === 'session' ? (
          <ConsoleSessionDivider key={line.uid} uid={line.uid} name={line.text} project={line.project !== ''}
            startedMs={Number(line.arrivedUs / 1000n)} />
        ) : line && (
          <ConsoleCommandEntry key={line.uid} uid={line.uid} name={line.text} description="" time={new Date(at / 1000).toLocaleTimeString()}
            sender={line.process} status="complete" notification={levelSeverity(line.level)} selected={selected.has(line.uid)}
            columnMode={columns.mode} metadataWidth={columns.reserve} sourceWidth={columns.sourceWidth} timeWidth={columns.timeWidth} />
        ))}
        {visible.length === 0 && <p className="console-empty"><NativeText>{lines.length || commands.length ? 'No matching entries.' : 'No log entries yet.'}</NativeText></p>}
      </div>
      <Button variant="fray-button-contained-medium" className="console-older console-scroll-down" type="button" data-visible={awayFromBottom}
        tabIndex={awayFromBottom ? 0 : -1} aria-hidden={!awayFromBottom} onClick={() => { returning.current = true; setAwayFromBottom(false); consoleScroll.toBottom(); }}>Scroll down</Button>
      </div>
      <footer className="console-footer">
        <button type="button" aria-label="Command documentation (coming later)" disabled><BookIcon /></button>
        <NativeTextField className="panel-search-input" aria-label="Command input (coming later)" placeholder="User input" disabled />
        <button type="button" aria-label="Submit command (coming later)" disabled><SendIcon /></button>
      </footer>
    </div>
  );
}
