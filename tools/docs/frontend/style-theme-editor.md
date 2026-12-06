## Opening the Style Editor

Use **Panel > Style Editor** to open the built-in editor, even when no project is open. Use **Component** to switch between native Button, Text, Container, Panel, Status Icon, and Status Icon Menu variants. Each editor retains its drafts when switching.

## Native button variants

Open **Manage variants**, check the variants to show, then select a source and create an independent copy. Custom copies can be renamed or deleted. Confirming deletion leaves existing references intact: buttons using the removed variant fall back to Fray Button Medium and report the missing variant.

There are nine built-in presets matching the packaged MUI Text, Outlined, and Contained defaults in Small, Medium, and Large. The existing Fray Button Small, Medium, and Large presets are the Outlined-style choices and retain their IDs. The other six can be selected in **Manage variants**. Built-in defaults do not import changes from the separately saved MUI stylesheet, and existing custom copies remain independent.

Select a state and a property category to edit each visible variant. Dimensions and spacing offer scrubbing for supported numeric values; background colors offer a color picker, and box sizing offers a choice. Use CSS mode or the text fields for other values. Add custom properties by name in **Custom**.

Edits to built-in variants are saved as overrides over the packaged defaults, so untouched properties receive future default updates. Reset an individual property to remove its exact override declarations, or select the built-in under **Manage variants** and choose **Reset to defaults** to restore the entire variant and discard its unfinished drafts. Built-in **State CSS** edits only the override declarations; packaged defaults remain separate.

In **Custom**, remove a property to delete its declarations from every variant and state of the selected component, including hidden variants. This does not remove CSS references to the property. Finish any invalid property or state CSS drafts before removing it.

Controls show values from the selected state's declarations, including browser-expanded shorthands. A dimmed Default value comes from that variant's default declarations; it is not necessarily the computed value because other CSS, logical properties, and overlapping states can affect the result. Edits preserve other declarations and append an override when needed. Reset removes exact declarations for that property, potentially revealing a value from a shorthand. Expand a variant's state CSS to inspect or edit its declarations directly.

Valid edits apply and save; invalid property and CSS drafts stay in the editor while the last valid styles remain active. Property controls are disabled for a variant while its raw state CSS has an invalid draft.

The category strips cover Dimensions, Padding and margin, Background, Borders, Corner radius, Outline, Typography, Text formatting, Shadows and effects, Positioning, Layout and alignment, Transforms, Clipping and masking, Transitions, Animation, Cursor and interaction, Overflow and scrolling, Generated content, Rendering and performance, Specialized layout properties, and Custom properties.

The editor adapts to its panel: tall, wide panels show variant previews and property columns; tall, narrow panels show one preview and stacked values. In the narrow layout, hover a variant's value or focus its preview label to change the preview; it retains the last choice. Use **Hide preview** and **Show preview** to toggle it. Short panels replace the previews with category and property selectors; short, narrow panels also provide a variant selector. Open **Manage variants** or **State CSS** to access those controls in any layout.

The previews show the selected state and also respond to real hover, focus, and press interactions. These states can overlap: normal CSS order, specificity, and `!important` priority decide the result. Enabled rules apply to non-disabled previews, and Keyboard focus includes Focused rules. The Disabled preview is disabled and cannot be interacted with. Unrelated selectors targeting real buttons are not applied to these samples. Search and linked or multi-selection editing are not available yet.

## Native Text variants

Select **Text** under **Component** to edit and preview its variants using the same property controls, custom copies, and built-in resets. Fray Text Default uses 12px system text with a 16px line height and is used by Style Editor labels and headings, and by Console entry titles, details, timestamps, status labels, session dividers, filter text, and empty states. Fray Text Panel Titles uses 12px system text at weight 500 with an 18px line height and 50% white; application panel titles use this variant. Text previews support hover and focus. Text is considered enabled unless its native element has `aria-disabled="true"`; that attribute selects its Disabled styles.

## Native Container variants

Select **Container** under **Component** to edit and preview its variants using the same state and property controls. Fray Container Default matches the Console entry surface and is used by Console entries and the matching Style Editor containers. Console-specific layout, selection, and severity indicators remain separate. Built-in overrides can be reset, and custom copies remain independent. Missing variants are reported and fall back to Fray Container Default. Like Text, a Container is disabled when it has `aria-disabled="true"`.

## Native Panel variants

Select **Panel** under **Component** to edit its surface and preview state styles. Fray Panel Default matches the existing workspace panel border and background and is used by workspace panels, including the Style Editor. Panel controls, layout, and flip and drag behavior remain separate from the surface style. Built-in overrides can be reset, and custom copies remain independent. Missing variants are reported and fall back to Fray Panel Default. The preview responds to hover, focus, and press while showing the selected state.

## Native Status Icon variants

Select **Status Icon** under **Component** to edit and preview the status marker. Fray Status Icon Default matches the Console's 9.5px white dot and is also used in the Style Editor's status toggle. The Console keeps its pending-state dimming and hover label separately; pending opacity takes precedence over variant opacity. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Status Icon Default. The preview shows the selected state and responds to interaction.

## Native Status Icon Menu variants

Select **Status Icon Menu** under **Component** to edit its frame and preview its states. The preview can switch between beside and replacement presentations and between hover/focus and click activation; it contains two interactive sample items. Menus accept multiple caller-provided items. Beside menus unfurl with GSAP and keep their items reachable by keyboard, while replacement menus show items in place of the icon. Click menus close on outside press or Escape; Escape restores trigger focus. The Console retains its specialized collision-aware status-label animation, while the Style Editor's CSS toggle uses the replacement menu and remains visible while active. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Status Icon Menu Default.

## Editing the stylesheet

In Fixed workspace mode, use **Show MUI stylesheet** to flip the panel and edit the complete existing MUI button stylesheet, not native variant state CSS. Valid changes apply immediately. Invalid drafts remain available for correction while the last valid stylesheet stays active; storage errors and conflicting reloads are reported.

The Engine saves the application button stylesheet and the shared native Button, Text, Container, Panel, Status Icon, and Status Icon Menu variant registry separately in the `Fray Styles` folder next to the Engine, so edits persist across sessions. Older registries load without the newer component sections.
