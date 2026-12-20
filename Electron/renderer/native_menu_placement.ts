/**
 * Positions menus in their control's scrolling container.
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
 * Keeps a menu in its control's scrolling container instead of following window coordinates.
 * Nested menus reuse their parent's host, like sharing the same sheet of paper.
 * @param control Menu control.
 * @returns The scrolling container, or the document body for standalone controls.
 */
export function nativeMenuHost(control: HTMLElement | null): HTMLElement {
  const portal = control?.closest('.fray-native-menu-portal, .fray-color-picker-portal');
  if (portal?.parentElement) return portal.parentElement;
  for (let parent = control?.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.position !== 'sticky' && /auto|scroll/.test(`${style.overflowX} ${style.overflowY}`) &&
        (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth)) return parent;
  }
  return document.body;
}

/**
 * Aligns a menu with its control and shares its default outline while the menu is visible.
 * Color fields use their own outline and bounds until the property selection replaces them.
 * Property-container joins are measured separately from text-sized triggers so only touching corners flatten.
 * Container-local coordinates let the browser scroll menus with their controls.
 * A closing menu keeps its last side and height even if scrolling changes available space.
 * Color pickers stay full-height and choose a side within existing scroll content when possible.
 * Their exposed corners match the field's opposite corners.
 * Other menus flip for their usual minimum visible space.
 * Menus flip when space is limited, like a hinged lid; see {@link NativeDropdown} and {@link NativeAutocomplete}.
 * @param control Dropdown trigger or autocomplete input.
 * @param menu Portaled list.
 * @param desiredHeight Height used to decide whether to flip above.
 * @param heightLimit Optional maximum list height.
 * @param matchWidth Whether to match the control width rather than fit option text.
 * @param minimumWidthLimit Maximum width inherited from the control when matching is disabled.
 */
export function positionNativeMenu(control: HTMLElement, menu: HTMLElement, desiredHeight: number,
  heightLimit = Infinity, matchWidth = true, minimumWidthLimit = Infinity): void {
  const host = menu.parentElement?.parentElement ?? document.body;
  const local = host !== document.body;
  const colorPicker = menu.classList.contains('fray-native-color-picker');
  if (local && colorPicker && !menu.dataset.menuContentHeight)
    menu.dataset.menuContentHeight = String(host.scrollHeight);
  if (local) host.dataset.nativeMenuHost = '';
  const hostBounds = local ? host.getBoundingClientRect() : null;
  const left = hostBounds ? hostBounds.left + host.clientLeft - host.scrollLeft : 0;
  const top = hostBounds ? hostBounds.top + host.clientTop - host.scrollTop : 0;
  menu.style.position = local ? 'absolute' : 'fixed';
  const propertyOutline = control.closest<HTMLElement>('.style-editor-property-value:is([data-dropdown-fill], [data-autocomplete-fill], [data-color-fill])');
  const outline = propertyOutline?.hasAttribute('data-color-fill') &&
    getComputedStyle(control).borderTopColor !== 'rgba(0, 0, 0, 0)' ? control : propertyOutline ?? control;
  const bounds = (propertyOutline?.hasAttribute('data-color-fill') ? outline : propertyOutline ?? control).getBoundingClientRect();
  const outlineStyle = getComputedStyle(outline);
  const selectedOutline = outline.dataset.selected === 'true' && outlineStyle.borderTopColor === 'rgba(0, 0, 0, 0)';
  menu.style.setProperty('--fray-menu-border-color', selectedOutline ? '#fff' : outlineStyle.borderTopColor);
  menu.style.setProperty('--fray-menu-border-width', outlineStyle.borderTopWidth);
  menu.style.setProperty('--fray-menu-border-style', outlineStyle.borderTopStyle);
  const bottomEdge = hostBounds ? Math.min(window.innerHeight, hostBounds.top + host.clientTop + host.clientHeight) : window.innerHeight;
  const topEdge = hostBounds ? Math.max(0, hostBounds.top + host.clientTop) : 0;
  const below = Math.max(0, bottomEdge - bounds.bottom - 8);
  const above = Math.max(0, bounds.top - topEdge - 8);
  const closingSide = menu.dataset.menuClosingSide;
  const closing = closingSide === 'above' || closingSide === 'below';
  const desiredSpace = colorPicker
    ? Math.max(desiredHeight, menu.scrollHeight + menu.offsetHeight - menu.clientHeight)
    : Math.min(desiredHeight, 160);
  const contentTop = hostBounds ? hostBounds.top + host.clientTop - host.scrollTop : 0;
  const contentAbove = bounds.top - contentTop;
  const contentBelow = Number(menu.dataset.menuContentHeight) - (bounds.bottom - contentTop);
  const topSide = closing ? closingSide === 'above' : colorPicker && local
    ? contentBelow < desiredSpace && contentAbove >= desiredSpace
    : below < desiredSpace && above > below;
  const available = closing ? Number.parseFloat(menu.style.maxHeight) : Math.min(heightLimit, topSide ? above : below);
  const width = matchWidth ? bounds.width : Math.min(bounds.width, minimumWidthLimit, Math.max(0, window.innerWidth - 16));
  menu.style.maxHeight = colorPicker ? 'none' : `${available}px`;
  menu.style.boxSizing = matchWidth ? 'border-box' : '';
  menu.style.minWidth = `${width}px`;
  menu.style.width = matchWidth ? `${width}px` : '';
  menu.style.maxWidth = matchWidth ? `${width}px` : `${Math.max(0, window.innerWidth - 16)}px`;
  menu.style.left = `${(matchWidth ? bounds.left : Math.max(8, Math.min(bounds.left, window.innerWidth - menu.offsetWidth - 8))) - left}px`;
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
    const outlineBounds = outline.getBoundingClientRect();
    const outlineLeft = Math.abs(menuBounds.left - outlineBounds.left) < 2;
    const outlineRight = Math.abs(menuBounds.right - outlineBounds.right) < 2;
    if (outlineLeft || outlineRight)
      control.dataset.menuOutlineJoin = outlineLeft && outlineRight ? 'both' : outlineLeft ? 'left' : 'right';
    else delete control.dataset.menuOutlineJoin;
    if (colorPicker) {
      const joinedStyle = getComputedStyle(control);
      menu.style.setProperty('--fray-color-picker-outer-left-radius',
        topSide ? joinedStyle.borderBottomLeftRadius : joinedStyle.borderTopLeftRadius);
      menu.style.setProperty('--fray-color-picker-outer-right-radius',
        topSide ? joinedStyle.borderBottomRightRadius : joinedStyle.borderTopRightRadius);
    }
    const row = control.closest<HTMLElement>('.style-editor-property-line');
    control.toggleAttribute('data-menu-row-right', !!row && rightAligned &&
      Math.abs(menuBounds.right - row.getBoundingClientRect().right) < 2);
  } else {
    delete control.dataset.menuSide;
    delete menu.dataset.menuSide;
    delete control.dataset.menuJoin;
    delete control.dataset.menuOutlineJoin;
    delete menu.dataset.menuJoin;
    delete control.dataset.menuRowRight;
  }
  const overlap = leftAligned || rightAligned ? Math.min(parseFloat(outlineStyle.borderTopWidth), menu.clientTop) : 0;
  const aboveTop = bounds.top - menu.offsetHeight + overlap;
  menu.style.top = `${(topSide ? closing || (colorPicker && local) ? aboveTop : Math.max(topEdge + 8, aboveTop) : bounds.bottom - overlap) - top}px`;
}
