/**
 * Positions portaled menus against their controls without clipping at viewport edges.
 * @module
 */

/**
 * Aligns a menu with its control and marks shared edges while the menu is visible.
 * Portals must flip above controls near the viewport bottom while retaining the shared outline.
 * This places the menu like a hinged lid; see {@link NativeDropdown} and {@link NativeAutocomplete}.
 * @param control Dropdown trigger or autocomplete input.
 * @param menu Portaled list.
 * @param desiredHeight Height used to decide whether to flip above.
 * @param heightLimit Optional maximum list height.
 * @param matchWidth Whether to match the control width rather than fit option text.
 */
export function positionNativeMenu(control: HTMLElement, menu: HTMLElement, desiredHeight: number,
  heightLimit = Infinity, matchWidth = true): void {
  const bounds = control.getBoundingClientRect();
  const below = Math.max(0, window.innerHeight - bounds.bottom - 8);
  const above = Math.max(0, bounds.top - 8);
  const topSide = below < Math.min(desiredHeight, 160) && above > below;
  const available = Math.min(heightLimit, topSide ? above : below);
  const width = matchWidth ? bounds.width : Math.min(bounds.width, Math.max(0, window.innerWidth - 16));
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
