/** Converts a generated entry kind to the type shown in the filter.
 * @param kind Source-qualified kind, if present.
 * @returns Display type, or Page for an entry without a kind.
 */
export function referenceType(kind?: string): string {
  if (!kind) return 'Page';
  const type = kind.replace(/^(?:C\+\+|TypeScript|Protobuf|Test) · /, '');
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/** Filters entries by their displayed type without changing their order.
 * @param entries Reference entries available on the current page.
 * @param selected Selected type, or All types to leave the list unfiltered.
 * @returns Matching entries.
 */
export function filterReferenceEntries<T extends { kind?: string }>(entries: T[], selected: string): T[] {
  return selected === 'All types' ? entries : entries.filter((entry) => referenceType(entry.kind) === selected);
}
