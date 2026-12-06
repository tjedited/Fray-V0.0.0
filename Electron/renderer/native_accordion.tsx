/**
 * Renders independently expandable groups with editable native appearances.
 * @module
 */
import React from 'react';
import { gsap } from 'gsap';
import { accordionVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Heading, content, and expansion behavior for one Accordion Group. */
export interface NativeAccordionProps {
  /** Heading shown on the expansion button. */
  title: React.ReactNode;
  /** Content revealed when expanded. */
  children: React.ReactNode;
  /** Controlled expansion state, if owned by the caller. */
  expanded?: boolean;
  /** Initial expansion state when uncontrolled. */
  defaultExpanded?: boolean;
  /** Receives a requested expansion state. */
  onExpandedChange?: (expanded: boolean) => void;
  /** Whether the heading cannot be activated. */
  disabled?: boolean;
  /** Registered built-in or custom variant. */
  variant?: 'fray-accordion-default' | (string & {});
  /** Additional class on the group. */
  className?: string;
  /** Accessible name overriding the visible heading. */
  label?: string;
  /** Accessible heading level, defaulting to 3. */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  /** Simulated interaction states for the Style Editor. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
}

/**
 * Renders an independently expandable group with a native button and animated content.
 * Callers can control expansion or let the group retain its own state.
 * The button opens a drawer whose contents are inert when closed; see {@link accordionVariantHub} for styles.
 * @param props Heading, content, expansion, and variant.
 * @returns An accessible Accordion Group.
 */
export function NativeAccordion({ title, children, expanded, defaultExpanded = false, onExpandedChange,
  disabled = false, variant = 'fray-accordion-default', className, label, headingLevel = 3, previewState }: NativeAccordionProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(accordionVariantHub.subscribe, accordionVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown accordion variant: ${variant}. Using Fray Accordion Group Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-accordion-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const [uncontrolled, setUncontrolled] = React.useState(defaultExpanded);
  const open = expanded ?? uncontrolled;
  const id = React.useId();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const icon = React.useRef<SVGSVGElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const initialOpen = React.useRef(open);
  const firstRender = React.useRef(true);

  React.useLayoutEffect(() => {
    const element = panel.current;
    const inner = content.current;
    if (!element || !inner) return;
    if (firstRender.current) { firstRender.current = false; return; }
    if (!open && element.contains(document.activeElement)) trigger.current?.focus();
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.2;
    gsap.set(element, { overflow: 'hidden' });
    gsap.to(element, {
      height: open ? inner.offsetHeight : 0,
      duration, ease: 'power2.out', overwrite: true,
      onComplete: () => { if (open) gsap.set(element, { height: 'auto', overflow: 'visible' }); },
    });
    const arrow = icon.current;
    if (arrow) gsap.to(arrow, { rotation: open ? 0 : -90, duration, ease: 'power2.out', overwrite: true });
    return () => { gsap.killTweensOf(element); if (arrow) gsap.killTweensOf(arrow); };
  }, [open]);

  /** Requests a new expansion state without affecting other groups. */
  function toggle(): void {
    const next = !open;
    if (expanded === undefined) setUncontrolled(next);
    onExpandedChange?.(next);
  }

  return <div className={className ? `fray-native-accordion ${className}` : 'fray-native-accordion'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
    aria-disabled={disabled || undefined}
    data-preview-hover={previewState?.hover ? '' : undefined}
    data-preview-pressed={previewState?.pressed ? '' : undefined}
    data-preview-focused={previewState?.focused ? '' : undefined}
    data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}>
    <div role="heading" aria-level={headingLevel} className="fray-native-accordion-heading">
      <button ref={trigger} type="button" className="fray-native-accordion-title" aria-label={label}
        aria-expanded={open} aria-controls={`${id}-content`} disabled={disabled} onClick={toggle}>
        <svg ref={icon} className="fray-native-accordion-icon" aria-hidden="true" viewBox="0 0 16 16"
          style={{ transform: initialOpen.current ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        {title}
      </button>
    </div>
    <div ref={panel} id={`${id}-content`} aria-hidden={!open} inert={!open}
      style={{ height: initialOpen.current ? 'auto' : 0, overflow: initialOpen.current ? 'visible' : 'hidden' }}>
      <div ref={content} className="fray-native-accordion-content">{children}</div>
    </div>
  </div>;
}
