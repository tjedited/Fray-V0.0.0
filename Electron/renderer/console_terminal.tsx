import React, { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import IconButton from '@mui/material/IconButton';
import FilterListAltIcon from '@mui/icons-material/FilterListAlt';
import DateRangeIcon from '@mui/icons-material/DateRange';
import BookIcon from '@mui/icons-material/Book';
import SendIcon from '@mui/icons-material/Send';
import { logHub } from './log_hub';
import { projectClosingHub } from './project_closing_hub';
import { matchesConsoleLine, processName } from './console_filter';
import { PanelHeaderContext } from './panel';

/**
 * Renders the terminal shell and the persisted log lines currently available in the renderer.
 * @returns Search, filters, paged log entries and the disabled future command input.
 */
export default function ConsoleTerminal(): React.JSX.Element {
  const { lines, exhausted } = useSyncExternalStore(logHub.subscribe, logHub.snapshot);
  const { projects: closingProjects } = useSyncExternalStore(projectClosingHub.subscribe, projectClosingHub.snapshot);
  const panelHeader = useContext(PanelHeaderContext);
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [processes, setProcesses] = useState<Set<number>>(new Set());
  const [levels, setLevels] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const previous = useRef<{ first: bigint | undefined; height: number } | null>(null);
  const shown = useRef(false);
  const visible = lines.filter((line) => matchesConsoleLine(line, search, processes, levels));
  const availableProcesses = [...new Set(lines.map((line) => line.process))].sort((a, b) => a - b);
  const availableLevels = [...new Set(lines.map((line) => line.level))].sort();
  const active = panelHeader?.active ?? false;
  const controls = panelHeader?.controls;
  const setControlCount = panelHeader?.setControlCount;
  const setHeaderOpen = panelHeader?.setHeaderOpen;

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
    const nearBottom = old && list.scrollTop + list.clientHeight >= old.height - 32;
    if (!old || nearBottom) list.scrollTop = list.scrollHeight;
    else if (old.first !== undefined && lines[0]?.arrivedUs !== old.first) {
      list.scrollTop += list.scrollHeight - old.height;
    }
    previous.current = { first: lines[0]?.arrivedUs, height: list.scrollHeight };
  }, [lines]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(() => {
      if (!shown.current && list.clientHeight > 0) {
        shown.current = true;
        list.scrollTop = list.scrollHeight;
        previous.current = { first: logHub.snapshot().lines[0]?.arrivedUs, height: list.scrollHeight };
      }
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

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

  return (
    <div className="console-side console-terminal" data-console-side="terminal">
      {active && panelHeader?.header && createPortal(<div className="console-header">
        <input aria-label="Search console" placeholder="Search" value={search}
          onChange={(event) => setSearch(event.target.value)} />
        {filtersOpen && (
          <div className="console-filter" aria-label="Console filters">
            <strong>Sending process</strong>
            <div className="console-filter-options">
              {availableProcesses.map((process) => (
                <label key={process}><input type="checkbox" checked={processes.has(process)}
                  onChange={() => toggle(process, setProcesses)} />{processName(process)}</label>
              ))}
            </div>
            <strong>Log level</strong>
            <div className="console-filter-options">
              {availableLevels.map((level) => (
                <label key={level}><input type="checkbox" checked={levels.has(level)}
                  onChange={() => toggle(level, setLevels)} />{level}</label>
              ))}
            </div>
            <small>Destination and entry-type filters will be available with structured entries.</small>
          </div>
        )}
      </div>, panelHeader.header)}
      {active && controls && createPortal(<>
        <IconButton className="panel-control panel-extra-control" aria-label="Filter logs"
          aria-expanded={filtersOpen} aria-hidden={!panelHeader?.expanded}
          tabIndex={panelHeader?.expanded ? 0 : -1} onClick={() => setFiltersOpen((open) => !open)} disableRipple>
          <FilterListAltIcon />
        </IconButton>
        <IconButton className="panel-control panel-extra-control" aria-label="Session calendar (coming later)"
          aria-hidden={!panelHeader?.expanded} disabled disableRipple>
          <DateRangeIcon />
        </IconButton>
      </>, controls)}
      {closingProjects.length > 0 && <section className="console-closing" aria-label="Projects closing">
        <strong>Projects closing</strong>
        {closingProjects.map((project) => <div key={project.id} title={project.path}>{project.name} — closing</div>)}
      </section>}
      <div className="console-entries" ref={listRef} role="log" aria-label="Console entries">
        {!exhausted && <button className="console-older" type="button" onClick={() => logHub.requestOlder()}>Load previous</button>}
        {visible.map((line) => (
          <div className="console-line" key={line.uid}>
            <span className="console-line-level">[{line.level}]</span>
            <span className="console-line-text">{line.text}</span>
            <time>{new Date(Number(line.arrivedUs / 1000n)).toLocaleTimeString()}</time>
          </div>
        ))}
        {visible.length === 0 && <p className="console-empty">{lines.length ? 'No matching entries.' : 'No log entries yet.'}</p>}
      </div>
      <footer className="console-footer">
        <button type="button" aria-label="Command documentation (coming later)" disabled><BookIcon /></button>
        <input aria-label="Command input (coming later)" placeholder="User input" disabled />
        <button type="button" aria-label="Submit command (coming later)" disabled><SendIcon /></button>
      </footer>
    </div>
  );
}
