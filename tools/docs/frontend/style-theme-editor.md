## Opening the Style Editor

Use **Panel > Style Editor** to open the built-in editor, even when no project is open. Use **Component** to switch between native Button, Icon Button, Text, Container, Panel, Status Icon, Status Icon Menu, Process Indicator, Link, Text Field, Color Field, Dropdown Menu, Autocomplete, Accordion Group, Scrollable Text, and Slider variants. Each editor retains its drafts when switching.

## Native Icon Button variants

Select **Icon Button** to edit native icon controls. Default provides a general-purpose button; Panel, Notification, Prompt, and Title Bar preserve the existing controls in those locations. The preview shows the selected state, built-in overrides can be reset, and custom copies are independent. Unknown variants are reported and fall back to Default. Placement, selected-state behavior, and icon artwork remain specific to each caller.

## Native button variants

Open **Manage variants**, check the variants to show, then select a source and create an independent copy. Custom copies can be renamed or deleted. Confirming deletion leaves existing references intact: buttons using the removed variant fall back to Fray Button Medium and report the missing variant.

There are nine built-in presets matching the former packaged MUI Text, Outlined, and Contained defaults in Small, Medium, and Large. Fray Button Small, Medium, and Large are the Outlined-style choices. The other six can be selected in **Manage variants**. Console controls, prompts, Application Preferences, and variant management use these native buttons. Existing custom copies remain independent.

Select a state and a property category to edit each visible variant. Dimensions and spacing offer scrubbing for supported numeric values; background colors and gradients offer a picker, box sizing offers a choice, and font-family offers installed-font suggestions. Selecting a font replaces the family value; type CSS directly to retain or create a fallback list. The `background` picker accepts a single color or gradient, while `background-image` accepts gradients and `background-color` accepts solid colors only. Empty, `none`, `initial`, or `unset` values for `background` and `background-image` can also be opened in the picker to create a value. Complex backgrounds and other unsupported values remain editable as CSS. Add custom properties by name in **Custom**.

Edits to built-in variants are saved as overrides over the packaged defaults, so untouched properties receive future default updates. Reset an individual property to remove its exact override declarations, or select the built-in under **Manage variants** and choose **Reset to defaults** to restore the entire variant and discard its unfinished drafts. Built-in **State CSS** edits only the override declarations; packaged defaults remain separate.

In **Custom**, remove a property to delete its declarations from every variant and state of the selected component, including hidden variants. This does not remove CSS references to the property. Finish any invalid property or state CSS drafts before removing it.

Controls show values from the selected state's declarations, including browser-expanded shorthands. A dimmed Default value comes from that variant's default declarations; it is not necessarily the computed value because other CSS, logical properties, and overlapping states can affect the result. Edits preserve other declarations and append an override when needed. Reset removes exact declarations for that property, potentially revealing a value from a shorthand. Expand a variant's state CSS to inspect or edit its declarations directly.

Valid edits apply and save; invalid property and CSS drafts stay in the editor while the last valid styles remain active. Property controls are disabled for a variant while its raw state CSS has an invalid draft.

The category strips cover Dimensions, Padding and margin, Background, Borders, Corner radius, Outline, Typography, Text formatting, Shadows and effects, Positioning, Layout and alignment, Transforms, Clipping and masking, Transitions, Animation, Cursor and interaction, Overflow and scrolling, Generated content, Rendering and performance, Specialized layout properties, and Custom properties.

The component controls and previews share a sticky header; when its contents are taller than the available space, the header scrolls independently. The editor adapts to its panel: tall, wide panels show variant previews and property columns; tall, narrow panels show one preview and stacked values. In the narrow layout, hover a variant's value or focus its preview label to change the preview; it retains the last choice. Use **Hide preview** and **Show preview** to toggle it. Short panels replace the previews with category and property selectors; short, narrow panels also provide a variant selector. Open **Manage variants** or **State CSS** to access those controls in any layout.

The previews show the selected state and also respond to real hover, focus, and press interactions. These states can overlap: normal CSS order, specificity, and `!important` priority decide the result. Enabled rules apply to non-disabled previews, and Keyboard focus includes Focused rules. The Disabled preview is disabled and cannot be interacted with. Unrelated selectors targeting real buttons are not applied to these samples. Search and linked or multi-selection editing are not available yet.

## Native Text variants

Select **Text** under **Component** to edit and preview its variants using the same property controls, custom copies, and built-in resets. Fray Text Default uses 12px system text with a 16px line height and is used by Style Editor labels and headings, and by Console entry titles, details, timestamps, status labels, session dividers, filter text, and empty states. Fray Text Panel Titles uses 12px system text at weight 500 with an 18px line height and 50% white; application panel titles use this variant. Text previews support hover and focus. Text is considered enabled unless its native element has `aria-disabled="true"`; that attribute selects its Disabled styles.

## Native Container variants

Select **Container** under **Component** to edit and preview its variants using the same state and property controls. Fray Container Default matches the Console entry surface and is used by Console entries and the matching Style Editor containers. Fray Container Prompt styles the prompt surface, and Fray Container Style Editor Header styles the sticky editor header independently. Console-specific layout, selection, and severity indicators remain separate. Built-in overrides can be reset, and custom copies remain independent. Missing variants are reported and fall back to Fray Container Default. Like Text, a Container is disabled when it has `aria-disabled="true"`.

## Native Panel variants

Select **Panel** under **Component** to edit its surface and preview state styles. Fray Panel Default matches the existing workspace panel border and background and is used by workspace panels, including the Style Editor. Panel controls, layout, and flip and drag behavior remain separate from the surface style. Built-in overrides can be reset, and custom copies remain independent. Missing variants are reported and fall back to Fray Panel Default. The preview responds to hover, focus, and press while showing the selected state.

## Native Status Icon variants

Select **Status Icon** under **Component** to edit and preview the status marker. Fray Status Icon Default matches the Console's 9.5px white dot and is also used in the Style Editor's status toggle. The Console keeps its pending-state dimming and hover label separately; pending opacity takes precedence over variant opacity. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Status Icon Default. The preview shows the selected state and responds to interaction.

## Native Status Icon Menu variants

Select **Status Icon Menu** under **Component** to edit its frame and preview its states. The preview can switch between beside and replacement presentations and between hover/focus and click activation; it contains two interactive sample items. Menus accept multiple caller-provided items. Beside menus unfurl with GSAP and keep their items reachable by keyboard, while replacement menus show items in place of the icon. Click menus close on outside press or Escape; Escape restores trigger focus. The Console retains its specialized collision-aware status-label animation, while the Style Editor's CSS toggle uses the replacement menu and remains visible while active. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Status Icon Menu Default.

## Native Process Indicator variants

Select **Process Indicator** under **Component** to edit the five-bar indicator used by Console entries. The preview's **Process** selector highlights one of the five bars; the Console instead selects the sender and retains its accessible label and hover title. Unknown process kinds leave all bars inactive. Fray Process Indicator Default uses the existing 24px by 12px indicator. In **Custom**, edit `--fray-process-indicator-bar-radius`, `--fray-process-indicator-bar-color`, `--fray-process-indicator-inactive-opacity`, and `--fray-process-indicator-active-opacity` to style its bars. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Process Indicator Default.

## Native Link variants

Select **Link** under **Component** to edit and preview link styles. Fray Link Default matches the existing Application Preferences path actions, which now use the native component. Links can render as navigation anchors or action buttons; the preview uses an action button to avoid navigation. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Link Default. Button links use their native disabled behavior; `aria-disabled` selects Disabled styles.

## Notification variants

Notifications use dedicated built-in variants, available under **Manage variants**: Fray Container Notification; Fray Text Notification Title, Description, and Copy Error; Fray Link Notification Description and Console; and Fray Status Icon and Status Icon Menu Notification. These preserve the notification appearance while allowing independent edits and resets. The description link inherits its text size and uses the notification severity color by default. The status menu retains the existing animated copy and dismiss controls.

## Native Text Field variants

Select **Text Field** under **Component** to edit and preview native single-line inputs. Fray Text Field Default is used by Console search and the disabled Console command input. Fray Text Field Scrollable Text is used when typing a scrubbable numeric value, Fray Text Field CSS styles compact CSS inputs, and Fray Text Field Labeled styles the labeled Project Preferences input. The previews accept text and show the selected state; Disabled previews cannot be edited. Built-in overrides can be reset and copies edited independently. Unknown variants are reported and fall back to Fray Text Field Default.

## Native Color Field variants

Select **Color Field** to edit the trigger used for Style Editor color properties. The preview opens the Colorshot picker and supports colors, gradients, and alpha; property controls restrict the available modes to values valid for each CSS property. Picker changes update live, but property edits are saved only when an interaction completes. Built-in trigger overrides can be reset, copies remain independent, and unknown variants are reported and fall back to Fray Color Field Default. The variant styles the trigger, not the portaled picker.

## Native Dropdown Menu variants

Select **Dropdown Menu** to style its borderless trigger and preview its interactive list. Style Editor selectors and the box-sizing property use this control. Dropdowns support single or multiple selections: Arrow keys move the highlight, Enter or Space selects, and typing searches option labels. Single selection closes the list; multiple selection toggles the highlighted option and leaves it open until Escape or an outside interaction closes it. The list opens outside panel clipping and repositions within the viewport. In **Custom**, edit `--fray-dropdown-list-background`, `--fray-dropdown-list-color`, `--fray-dropdown-list-border`, `--fray-dropdown-list-radius`, `--fray-dropdown-list-padding`, `--fray-dropdown-list-shadow`, `--fray-dropdown-option-padding`, `--fray-dropdown-option-color`, `--fray-dropdown-option-highlight`, `--fray-dropdown-option-selected`, and `--fray-dropdown-option-disabled-opacity` to style the list and its items. Built-in overrides can be reset, copies remain independent, and unknown variants are reported and fall back to Default.

## Native Autocomplete variants

Select **Autocomplete** to style its input and preview searchable suggestions. Typography's `font-family` control uses the Engine's installed fonts; type to filter, use the arrow keys and Enter or click a suggestion, and press Escape to close the list. Free-form CSS remains editable even before the font list arrives. The portaled list repositions at viewport edges and windows long lists. In **Custom**, edit `--fray-autocomplete-list-background`, `--fray-autocomplete-list-color`, `--fray-autocomplete-list-border`, `--fray-autocomplete-list-radius`, `--fray-autocomplete-option-highlight`, `--fray-autocomplete-option-padding`, and `--fray-autocomplete-row-height` to style the list; row height must be a positive pixel value. Built-in overrides can be reset, copies remain independent, and unknown variants are reported and fall back to Default.

## Native Accordion Group variants

Select **Accordion Group** to style expandable sections and interact with a preview. Each group opens independently using its heading button; Enter and Space work as with any native button. Callers can choose its accessible heading level and control its expansion or let it maintain its own state. Closed content is hidden and cannot receive focus. Expansion uses GSAP and respects reduced-motion preferences. In **Custom**, edit `--fray-accordion-title-min-height`, `--fray-accordion-title-padding`, `--fray-accordion-title-radius`, `--fray-accordion-title-weight`, `--fray-accordion-title-color`, `--fray-accordion-title-background`, `--fray-accordion-icon-color`, `--fray-accordion-icon-size`, and `--fray-accordion-content-padding` to style its parts. Built-in overrides can be reset, copies remain independent, and unknown variants are reported and fall back to Default.

## Native Scrollable Text variants

Select **Scrollable Text** under **Component** to edit and preview the compact numeric control. Fray Scrollable Text Default preserves the dim, underlined value used by Style Editor numeric properties, both alone and beside slider bars. Drag right or up to increase the value, or click or press Enter to type; Enter or blur commits valid values and Escape cancels. Accepted units, precision, and limits remain specific to each property. The preview is interactive and shows the selected state, while its typing appearance uses the separately editable Fray Text Field Scrollable Text variant. Built-in overrides can be reset, copies remain independent, and unknown variants are reported and fall back to the default.

## Native Slider variants

Select **Slider** under **Component** to edit and preview the range bar used beside Scrollable Text values. Fray Slider Default has a dim gray, 2px rail and a 9.5px thumb that turns white on hover or keyboard focus. The highlighted strip is optional; the preview includes a toggle for it. In **Custom**, edit `--fray-slider-rail-height`, `--fray-slider-rail-color`, `--fray-slider-track-color`, `--fray-slider-thumb-color`, and `--fray-slider-thumb-size` to style its parts. Native range controls support pointer and keyboard input. Built-in overrides can be reset, copies remain independent, and unknown variants are reported and fall back to the default. Use the native Slider for standalone range inputs; the scrubbing composition provides the value and bar-value variations.

## Storage

The Engine saves the shared native component variant registry in the `Fray Styles` folder next to the Engine, so edits persist across sessions. Component sections may be omitted and then use packaged defaults. Custom variant names must be distinct from all built-in names; a conflicting registry is reported without replacing the saved file. The former MUI button stylesheet editor is removed; existing `fray_button.css` files are left untouched but are no longer loaded or migrated.
