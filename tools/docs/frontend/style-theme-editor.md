## Opening the Style Editor

Use **Panel > Style Editor** to open the built-in editor, even when no project is open. The editor currently focuses on application button styles.

## Previewing and editing buttons

The editor previews text, outlined and contained buttons in multiple sizes, including disabled buttons. Under **Minimum Width**, drag a value or click it to type. Hover or focus the status circle to reveal the CSS toggle, which switches between the scrubbing value and a free-form CSS field. The toggle stays visible while CSS mode is active. The four controls independently edit the small, medium, large and disabled button columns and stack vertically in narrow panels. Until a column is edited, it inherits the shared minimum width; disabled buttons also inherit their size's minimum width unless given a disabled override.

Use the search field in the panel header to filter parameters by name. Filtering keeps the current selection and any unfinished field drafts.

Use the link beside **Minimum Width** to edit graphical values together. They scale by the edited value's ratio, or match it when a ratio cannot be calculated. Controls in CSS mode stay independent. The link starts off and its state is saved in the button stylesheet.

Click a field's container to select it, Command/Control-click to toggle fields, or Shift-click to select a range. Click the group title to select or deselect all, and press Escape to clear selection. Copy and paste work in display order; pasting never changes linked neighbors.

Editing a selected graphical value scales or matches the other selected values without clearing the selection. If the group link is on, the edit also applies to unselected graphical values. CSS-mode values remain independent.

## Editing the stylesheet

In Fixed workspace mode, flip the Style Editor panel to edit the complete button stylesheet. Valid changes apply immediately. Invalid drafts remain available for correction while the last valid stylesheet stays active; storage errors and conflicting reloads are reported.

The Engine saves the application button stylesheet in the `Fray Styles` folder next to the Engine, so the edits persist across sessions.
