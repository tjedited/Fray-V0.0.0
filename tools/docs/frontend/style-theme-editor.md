## Opening the Style Editor

Use **Panel > Style Editor** to open the built-in editor, even when no project is open. The editor currently focuses on application button styles.

## Native button variants

Open **Manage variants**, check the variants to show, then select a source and create an independent copy. Built-in variants are read-only; custom copies can be renamed or deleted. Confirming deletion leaves existing references intact: buttons using the removed variant fall back to Fray Button Medium and report the missing variant.

Select a state and a property category to edit each visible custom variant. Dimensions and spacing offer scrubbing for supported numeric values; background colors offer a color picker, and box sizing offers a choice. Use CSS mode or the text fields for other values. Add custom properties by name in **Custom**. Built-in controls remain read-only.

Controls show values from the selected state's declarations, including browser-expanded shorthands. A dimmed Default value comes from that variant's default declarations; it is not necessarily the computed value because other CSS, logical properties, and overlapping states can affect the result. Edits preserve other declarations and append an override when needed. Reset removes exact declarations for that property, potentially revealing a value from a shorthand. Expand a variant's state CSS to inspect or edit its declarations directly.

Valid edits apply and save; invalid property and CSS drafts stay in the editor while the last valid styles remain active. Property controls are disabled for a variant while its raw state CSS has an invalid draft.

The editor adapts to its panel: tall, wide panels show variant previews and property columns; tall, narrow panels show one preview and stacked values. In the narrow layout, hover a variant's value or focus its preview label to change the preview; it retains the last choice. Use **Hide preview** and **Show preview** to toggle it. Short panels replace the previews with category and property selectors; short, narrow panels also provide a variant selector. Open **Manage variants** or **State CSS** to access those controls in any layout.

The previews show the selected state rather than responding to interaction. Default and each non-disabled state also include Enabled rules; Keyboard focus includes Focused rules. Pressed and Hover are shown independently, so other simultaneous interactions are not simulated. Variant declarations retain their normal CSS order, specificity, and `!important` priority, but unrelated selectors targeting real buttons are not applied to these samples. More categories, search, and linked or multi-selection editing are not available yet.

## Editing the stylesheet

In Fixed workspace mode, use **Show MUI stylesheet** to flip the panel and edit the complete existing MUI button stylesheet, not native variant state CSS. Valid changes apply immediately. Invalid drafts remain available for correction while the last valid stylesheet stays active; storage errors and conflicting reloads are reported.

The Engine saves the application button stylesheet and native variant registry separately in the `Fray Styles` folder next to the Engine, so edits persist across sessions.
