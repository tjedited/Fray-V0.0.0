// Panel types the application itself provides. Plug-in panels bring their own type names.
export const consolePanelType = 'console';

// Types that may appear at most once in a project's workspace.
export const singletonPanelTypes: ReadonlySet<string> = new Set([consolePanelType]);
