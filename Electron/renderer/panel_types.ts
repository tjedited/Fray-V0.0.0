/** Built-in console panel type id; plugin panels define their own ids. */
export const consolePanelType = 'console';

/** Panel type ids restricted to one instance per workspace. */
export const singletonPanelTypes: ReadonlySet<string> = new Set([consolePanelType]);
