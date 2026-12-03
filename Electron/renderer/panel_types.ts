/**
 * Defines built-in panel type identifiers and the types limited to one instance.
 * @module
 */
/** Built-in console panel type id; plugin panels define their own ids. */
export const consolePanelType = 'console';
/** Built-in application preferences panel type id. */
export const applicationPreferencesPanelType = 'application-preferences';
/** Built-in active-project preferences panel type id. */
export const projectPreferencesPanelType = 'project-preferences';
/** Built-in application Style Editor panel type id. */
export const styleEditorPanelType = 'style-editor';

/** Panel type ids restricted to one instance per workspace. */
export const singletonPanelTypes: ReadonlySet<string> = new Set([consolePanelType, applicationPreferencesPanelType, projectPreferencesPanelType, styleEditorPanelType]);
