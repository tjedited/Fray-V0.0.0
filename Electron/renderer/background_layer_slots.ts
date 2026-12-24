/**
 * Stores empty background slots separately from CSS image layers.
 * Shared rows align previews while each component/variant/state keeps its own occupied slots.
 * This is the board beneath the image cards; see background_layers for the CSS stack.
 * @module
 */
import { isComponentKind, type ComponentKind } from './component_variant_hub';
import { buttonVariantStates, type ButtonVariantState } from './component_variants';

/** Ordered shared rows and independent occupied-slot sequences. */
export interface BackgroundLayerSlots {
  version: 1;
  rows: readonly string[];
  stacks: readonly { key: string; slots: readonly string[] }[];
}

/**
 * Addresses shared CSS across duplicate preview columns.
 * Preview IDs must not create competing mappings for the same declarations.
 * This labels the stack rather than its viewing window; see parseBackgroundLayerSlots.
 * @param component Native component kind.
 * @param variantId Stable variant identity.
 * @param state Interaction state.
 * @returns Stable serialized stack identity.
 */
export function backgroundLayerStackKey(component: ComponentKind, variantId: string, state: ButtonVariantState): string {
  return JSON.stringify([component, variantId, state]);
}

/**
 * Validates saved rows and each stack's front-to-back slot sequence.
 * Malformed metadata cannot safely be overwritten or silently treated as empty.
 * Each occupied sequence is a unique ordered subset of the board; see reconcileBackgroundLayerSlots.
 * @param value Stored layout object.
 * @returns Validated independent slot metadata.
 */
export function parseBackgroundLayerSlots(value: unknown): BackgroundLayerSlots {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 ||
      !('rows' in value) || !Array.isArray(value.rows) || !('stacks' in value) || !Array.isArray(value.stacks))
    throw new Error('Invalid background slot document.');
  const rows: string[] = [];
  for (const row of value.rows) {
    if (typeof row !== 'string' || !row || rows.includes(row)) throw new Error('Invalid background slot row.');
    rows.push(row);
  }
  const keys = new Set<string>();
  const stacks = value.stacks.map((stack: unknown): BackgroundLayerSlots['stacks'][number] => {
    if (!stack || typeof stack !== 'object' || !('key' in stack) || typeof stack.key !== 'string' ||
        keys.has(stack.key) || !('slots' in stack) || !Array.isArray(stack.slots))
      throw new Error('Invalid background slot stack.');
    const key: unknown = JSON.parse(stack.key);
    if (!Array.isArray(key) || key.length !== 3 || typeof key[0] !== 'string' || !isComponentKind(key[0]) ||
        typeof key[1] !== 'string' || !key[1] || !buttonVariantStates.some((state) => state === key[2]) ||
        JSON.stringify(key) !== stack.key) throw new Error('Invalid background slot stack identity.');
    keys.add(stack.key);
    let previous = -1;
    const slots: string[] = [];
    for (const slot of stack.slots) {
      const index = typeof slot === 'string' ? rows.indexOf(slot) : -1;
      if (index <= previous) throw new Error('Background layer slots must follow distinct saved rows.');
      previous = index;
      slots.push(slot);
    }
    return { key: stack.key, slots };
  });
  return { version: 1, rows, stacks };
}

/**
 * Reconciles one stack's image count while retaining empty rows and other stacks.
 * External CSS edits have no saved slot identities, so existing positions follow image order.
 * New images occupy available rows after the last mapped layer, extending the board only when needed.
 * See backgroundLayerStackKey for duplicate-preview sharing.
 * @param layout Current validated board.
 * @param key Shared stack identity.
 * @param count Resolved CSS image count.
 * @param createId Row identity factory.
 * @returns Reconciled board, unchanged when the mapping already matches.
 */
export function reconcileBackgroundLayerSlots(layout: BackgroundLayerSlots, key: string, count: number,
  createId: () => string = () => crypto.randomUUID()): BackgroundLayerSlots {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid background image count.');
  const existing = layout.stacks.find((stack) => stack.key === key);
  if (existing?.slots.length === count || (!existing && !count)) return layout;
  const rows = [...layout.rows];
  const slots = [...(existing?.slots ?? [])].slice(0, count);
  let index = slots.length ? rows.indexOf(slots.at(-1)!) + 1 : 0;
  while (slots.length < count) {
    if (index === rows.length) {
      const id = createId();
      if (!id || rows.includes(id)) throw new Error('Background slot identity is missing or duplicated.');
      rows.push(id);
    }
    slots.push(rows[index++]);
  }
  return parseBackgroundLayerSlots({ version: 1, rows,
    stacks: [...layout.stacks.filter((stack) => stack.key !== key), { key, slots }] });
}

/**
 * Appends an empty shared row without adding a CSS none image.
 * Layout-only edits belong to the workbench journal, not the style registry.
 * This extends the board without placing a card; see reconcileBackgroundLayerSlots.
 * @param layout Current board.
 * @param id New stable row identity.
 * @returns Board with one additional empty row.
 */
export function appendBackgroundLayerSlot(layout: BackgroundLayerSlots, id: string = crypto.randomUUID()): BackgroundLayerSlots {
  return parseBackgroundLayerSlots({ ...layout, rows: [...layout.rows, id] });
}
