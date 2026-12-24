/**
 * Renders reusable menus anchored to a native Status Icon.
 * @module
 */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { gsap } from 'gsap';
import { NativeStatusIcon } from './native_status_icon';
import { statusIconMenuVariantHub } from './component_variant_hub';
import * as log from './log_functions';

/** Configuration for a status menu and its caller-provided items. */
export interface NativeStatusIconMenuProps {
  /** Registered built-in or custom menu-frame variant. */
  variant?: 'fray-status-icon-menu-default' | 'fray-status-icon-menu-notification' | (string & {});
  /** Unfurl beside the icon, or replace it with the items. */
  presentation: 'beside' | 'replace';
  /** How the menu opens; external lets a caller own specialized reveal behavior. */
  activation?: 'hover-focus' | 'click' | 'external';
  /** Accessible name of an interactive icon trigger. */
  triggerLabel?: string;
  /** Content to show; multiple elements may be supplied. */
  children: React.ReactNode;
  /** Keep items visible while a caller-owned mode is active. */
  active?: boolean;
  /** After a pointer action, hide replacement items until the pointer leaves. */
  dismissOnAction?: boolean;
  /** Caller-supplied icon for external status and pointer behavior. */
  icon?: React.ReactNode;
  /** Additional caller or preview class. */
  className?: string;
  /** Selected editor preview state attributes. */
  previewState?: {
    hover?: boolean;
    pressed?: boolean;
    focused?: boolean;
    keyboardFocus?: boolean;
    disabled?: boolean;
    enabled?: boolean;
  };
}

/**
 * Renders a status icon with independently supplied menu items.
 * Callers need both an unfurling menu and an icon-replacement control without duplicating interaction handling.
 * The icon anchors the items like a tab on a drawer; specialized callers can own the reveal themselves.
 * See {@link NativeStatusIcon} for the independently editable marker.
 * @param props Menu presentation, activation, items, and appearance.
 * @returns A reusable status icon menu.
 */
export function NativeStatusIconMenu({ variant = 'fray-status-icon-menu-default', presentation,
  activation = 'hover-focus', triggerLabel = 'Status menu', children, active = false, icon,
  dismissOnAction = false, className, previewState }: NativeStatusIconMenuProps): React.JSX.Element {
  const snapshot = useSyncExternalStore(statusIconMenuVariantHub.subscribe, statusIconMenuVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown status icon menu variant: ${variant}. Using Fray Status Icon Menu Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-status-icon-menu-default';
  const customized = resolved.startsWith('custom-');
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [clicked, setClicked] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const open = !previewState?.disabled && (active || (activation === 'click' ? clicked :
    activation === 'hover-focus' && !dismissed && (hovered || focused)));

  useLayoutEffect(() => {
    if (activation === 'external' || presentation !== 'beside') return;
    const element = items.current;
    const inner = content.current;
    if (!element || !inner) return;
    /**
     * Animates to the current content width, including after an item changes size.
     * @sideEffects Replaces the menu's width and opacity tween.
     */
    function resize(): void {
      if (!element || !inner) return;
      gsap.to(element, { width: open ? inner.scrollWidth : 0, opacity: open ? 1 : 0,
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25,
        ease: 'power2.out', overwrite: true });
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(inner);
    return () => { observer.disconnect(); gsap.killTweensOf(element); };
  }, [activation, open, presentation]);

  useEffect(() => {
    if (activation !== 'click' || !clicked) return;
    /** Closes the click menu when a pointer lands outside it. @param event Pointer press. */
    function outside(event: PointerEvent): void {
      if (event.target instanceof Node && !host.current?.contains(event.target)) setClicked(false);
    }
    /** Closes the menu and restores trigger focus on Escape. @param event Key press. */
    function escape(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      setClicked(false);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [activation, clicked]);

  const defaultIcon = <NativeStatusIcon aria-hidden="true" />;
  const interactiveTrigger = activation !== 'external' && (presentation === 'beside' || activation === 'click');
  return (
    <span ref={host} className={className ? `fray-native-status-icon-menu ${className}` : 'fray-native-status-icon-menu'}
      data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
      data-presentation={presentation} data-activation={activation} data-open={open}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}
      data-preview-disabled={previewState?.disabled ? '' : undefined}
      data-preview-enabled={previewState?.enabled ? '' : undefined}
      role={previewState ? 'group' : undefined} aria-label={previewState ? triggerLabel : undefined}
      aria-disabled={previewState?.disabled || undefined}
      tabIndex={previewState && !previewState.disabled ? 0 : undefined}
      onPointerEnter={activation === 'hover-focus' && !previewState?.disabled ? () => setHovered(true) : undefined}
      onPointerLeave={activation === 'hover-focus' ? () => { setHovered(false); setDismissed(false); } : undefined}
      onClickCapture={dismissOnAction && presentation === 'replace' && activation === 'hover-focus'
        ? (event) => { if (event.detail > 0) setDismissed(true); } : undefined}
      onFocusCapture={activation === 'hover-focus' && !previewState?.disabled
        ? () => { setDismissed(false); setFocused(true); } : undefined}
      onBlurCapture={activation === 'hover-focus' ? (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      } : undefined}>
      {activation === 'external' ? children : (
        <span ref={items} className="fray-status-menu-items" data-presentation={presentation} data-open={open}
          inert={previewState?.disabled || (!open && (presentation === 'beside' || activation === 'click')) ? true : undefined}
          aria-hidden={previewState?.disabled || (!open && (presentation === 'beside' || activation === 'click')) ? true : undefined}>
          <span ref={content} className="fray-status-menu-items-inner">{children}</span>
        </span>
      )}
      {interactiveTrigger ? <button ref={trigger} type="button" className="fray-status-menu-trigger" aria-label={triggerLabel}
        aria-expanded={open} disabled={previewState?.disabled} onClick={activation === 'click' ? () => setClicked((previous) => !previous) : undefined}>
        {icon ?? defaultIcon}
      </button> : icon ?? defaultIcon}
    </span>
  );
}
