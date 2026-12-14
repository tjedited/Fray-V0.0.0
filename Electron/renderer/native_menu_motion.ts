/**
 * Coordinates the joined field and menu opening animation.
 * @module
 */
import React from 'react';
import { gsap } from 'gsap';
import { nativeMenuFont, positionNativeMenu } from './native_menu_placement';

/**
 * Keeps a closing menu mounted while its field and list reverse their opening motion.
 * A single reversible timeline prevents interrupted transitions from jumping. It acts like a
 * folding hinge: the field starts expanding, then snaps open as the list unfolds from its joined edge.
 * Closing retains the last visible side until the reverse animation finishes.
 * See {@link positionNativeMenu} for viewport placement.
 * @param control Trigger or editable input.
 * @param menu Portaled list.
 * @param open Whether interaction is currently open.
 * @param widthMode Whether to size to labels or fill the parent.
 * @param labels Available option labels.
 * @param displayed Current displayed label or input value.
 * @param heightLimit Maximum menu height.
 * @param matchWidth Whether the list matches the field width.
 * @param minimumWidthLimit Maximum inherited field width when the menu has its own width.
 * @returns Whether the menu must remain mounted.
 */
export function useNativeMenuMotion(
  control: React.RefObject<HTMLElement | null>,
  menu: React.RefObject<HTMLDivElement | null>,
  open: boolean,
  widthMode: 'options' | 'fill',
  labels: readonly string[],
  displayed: string,
  heightLimit: number,
  matchWidth: boolean,
  minimumWidthLimit = Infinity,
): boolean {
  const [retained, setRetained] = React.useState(false);
  const timeline = React.useRef<gsap.core.Timeline | null>(null);
  const motion = React.useRef({ width: 0, height: 0 });
  const originalWidth = React.useRef('');
  const refresh = React.useRef<(() => void) | null>(null);
  const canvas = React.useRef<CanvasRenderingContext2D | null>(null);
  const measurement = React.useRef<{ labels: readonly string[]; font: string; spacing: number; widest: number } | null>(null);
  const latest = React.useRef({ labels, displayed, widthMode, heightLimit, matchWidth, minimumWidthLimit, open });
  latest.current = { labels, displayed, widthMode, heightLimit, matchWidth, minimumWidthLimit, open };
  const shown = open || retained;

  React.useLayoutEffect(() => {
    const field = control.current;
    const list = menu.current;
    if (!field || !list || !shown) return;
    if (open) {
      delete list.dataset.menuClosingSide;
      setRetained(true);
    } else if (!list.dataset.menuClosingSide && list.dataset.menuSide) {
      list.dataset.menuClosingSide = list.dataset.menuSide;
    }

    /**
     * Applies the current timeline position to current dimensions and viewport placement.
     * Remeasuring keeps animated geometry correct when labels, content, or available space change.
     */
    function render(): void {
      if (!field || !list) return;
      const current = latest.current;
      if (current.widthMode === 'options') {
        const applied = field.style.width;
        field.style.width = originalWidth.current;
        const natural = field.getBoundingClientRect().width;
        const style = getComputedStyle(field);
        const context = canvas.current ?? document.createElement('canvas').getContext('2d');
        if (!context) throw new Error('Unable to measure native menu labels.');
        canvas.current = context;
        const font = nativeMenuFont(style);
        context.font = font;
        const spacing = Number.parseFloat(style.letterSpacing) || 0;
        const textWidth = (text: string): number => context.measureText(text).width + Math.max(0, text.length - 1) * spacing;
        const selectedWidth = textWidth(current.displayed);
        if (!measurement.current || measurement.current.labels !== current.labels ||
          measurement.current.font !== font || measurement.current.spacing !== spacing) {
          measurement.current = { labels: current.labels, font, spacing,
            widest: current.labels.reduce((width, label) => Math.max(width, textWidth(label)), 0) };
        }
        const widest = Math.max(measurement.current.widest, selectedWidth);
        field.style.width = applied;
        const chrome = style.boxSizing === 'border-box' ? 0 :
          Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight) +
          Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth);
        field.style.width = `${Math.max(0, natural + Math.max(0, widest - selectedWidth) * motion.current.width - chrome)}px`;
      }
      list.style.height = '';
      positionNativeMenu(field, list, list.scrollHeight, current.heightLimit, current.matchWidth, current.minimumWidthLimit);
      const fullHeight = list.getBoundingClientRect().height;
      const listStyle = getComputedStyle(list);
      const verticalChrome = listStyle.boxSizing === 'border-box' ? 0 :
        Number.parseFloat(listStyle.paddingTop) + Number.parseFloat(listStyle.paddingBottom) +
        Number.parseFloat(listStyle.borderTopWidth) + Number.parseFloat(listStyle.borderBottomWidth);
      list.style.height = `${Math.max(0, fullHeight * motion.current.height - verticalChrome)}px`;
      list.style.visibility = motion.current.height > 0 ? '' : 'hidden';
      list.style.pointerEvents = current.open && motion.current.height > 0 ? '' : 'none';
      positionNativeMenu(field, list, list.scrollHeight, current.heightLimit, current.matchWidth, current.minimumWidthLimit);
    }
    refresh.current = render;

    if (!timeline.current) {
      originalWidth.current = field.style.width;
      const state = motion.current;
      const duration = 0.12;
      const animation = gsap.timeline({
        paused: true,
        data: list,
        onUpdate: render,
        onReverseComplete: () => {
          field.style.width = originalWidth.current;
          setRetained(false);
          timeline.current?.kill();
          timeline.current = null;
        },
      });
      if (widthMode === 'options') {
        animation.to(state, { width: 0.2, duration, ease: 'power2.in' })
          .set(state, { width: 1, height: 0.8 });
      } else {
        animation.set(state, { height: 0.8 });
      }
      animation.to(state, { height: 1, duration, ease: 'power2.out' });
      timeline.current = animation;
      render();
    }
    const animation = timeline.current;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (open) animation.progress(1).pause();
      else {
        animation.progress(0).pause();
        animation.kill();
        field.style.width = originalWidth.current;
        setRetained(false);
        timeline.current = null;
      }
    } else if (open) animation.play();
    else if (animation.time() === 0) {
      animation.kill();
      field.style.width = originalWidth.current;
      setRetained(false);
      timeline.current = null;
    } else animation.reverse();
  }, [open, shown, widthMode, control, menu]);

  React.useLayoutEffect(() => {
    if (shown) refresh.current?.();
  });

  React.useLayoutEffect(() => {
    if (!shown || !control.current) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => refresh.current?.());
    });
    observer.observe(control.current);
    if (control.current.parentElement) observer.observe(control.current.parentElement);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [shown, control]);

  React.useLayoutEffect(() => () => {
    timeline.current?.kill();
    timeline.current = null;
    refresh.current = null;
    if (control.current) control.current.style.width = originalWidth.current;
  }, [control]);

  return shown;
}
