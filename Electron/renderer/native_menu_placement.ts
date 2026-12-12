/**
 * Positions portaled menus against their controls without clipping at viewport edges.
 * @module
 */

/**
 * Copies a trigger's typography to a portal without relying on the font shorthand.
 * The computed shorthand can be empty for mixed font variants, so individual properties
 * preserve the trigger's appearance like an inherited style; see {@link positionNativeMenu}.
 * @param source Computed trigger styles.
 * @param target Portal wrapper that supplies inherited styles to the menu.
 */
export function copyNativeMenuTypography(source: CSSStyleDeclaration, target: HTMLElement): void {
  for (const property of [
    'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
    'font-variant-caps', 'font-variant-numeric', 'font-variant-ligatures', 'font-variant-east-asian',
    'font-feature-settings', 'font-kerning', 'line-height', 'letter-spacing', 'word-spacing',
  ]) target.style.setProperty(property, source.getPropertyValue(property));
}

/**
 * Provides a font shorthand for measuring menu labels on a canvas.
 * Mixed font variants can make the browser's computed shorthand empty.
 * This reconstructs the basic typeface like {@link copyNativeMenuTypography}.
 * @param style Computed trigger styles.
 * @returns A valid canvas font value.
 */
export function nativeMenuFont(style: CSSStyleDeclaration): string {
  return style.font || `${style.fontStyle} ${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`;
}

/**
 * Aligns a menu with its control and marks shared edges while the menu is visible.
 * Portals must flip above controls near the viewport bottom while retaining the shared outline.
 * This places the menu like a hinged lid; see {@link NativeDropdown} and {@link NativeAutocomplete}.
 * @param control Dropdown trigger or autocomplete input.
 * @param menu Portaled list.
 * @param desiredHeight Height used to decide whether to flip above.
 * @param heightLimit Optional maximum list height.
 * @param matchWidth Whether to match the control width rather than fit option text.
 * @param minimumWidthLimit Maximum width inherited from the control when matching is disabled.
 */
export function positionNativeMenu(control: HTMLElement, menu: HTMLElement, desiredHeight: number,
  heightLimit = Infinity, matchWidth = true, minimumWidthLimit = Infinity): void {
  const bounds = control.getBoundingClientRect();
  const below = Math.max(0, window.innerHeight - bounds.bottom - 8);
  const above = Math.max(0, bounds.top - 8);
  const topSide = below < Math.min(desiredHeight, 160) && above > below;
  const available = Math.min(heightLimit, topSide ? above : below);
  const width = matchWidth ? bounds.width : Math.min(bounds.width, minimumWidthLimit, Math.max(0, window.innerWidth - 16));
  menu.style.maxHeight = `${available}px`;
  menu.style.boxSizing = matchWidth ? 'border-box' : '';
  menu.style.minWidth = `${width}px`;
  menu.style.width = matchWidth ? `${width}px` : '';
  menu.style.maxWidth = matchWidth ? `${width}px` : `${Math.max(0, window.innerWidth - 16)}px`;
  menu.style.left = `${matchWidth ? bounds.left : Math.max(8, Math.min(bounds.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  const menuBounds = menu.getBoundingClientRect();
  const leftAligned = Math.abs(menuBounds.left - bounds.left) < 1;
  const rightAligned = Math.abs(menuBounds.right - bounds.right) < 1;
  if ((leftAligned || rightAligned) && menu.style.visibility !== 'hidden') {
    const side = topSide ? 'above' : 'below';
    const join = leftAligned && rightAligned ? 'both' : leftAligned ? 'left' : 'right';
    control.dataset.menuSide = side;
    menu.dataset.menuSide = side;
    control.dataset.menuJoin = join;
    menu.dataset.menuJoin = join;
  } else {
    delete control.dataset.menuSide;
    delete menu.dataset.menuSide;
    delete control.dataset.menuJoin;
    delete menu.dataset.menuJoin;
  }
  const overlap = leftAligned || rightAligned ? 1 : 0;
  menu.style.top = `${topSide ? Math.max(8, bounds.top - menu.offsetHeight + overlap) : bounds.bottom - overlap}px`;
}
