## Opening the Style Editor

Use **Panel > Style Editor** to open the built-in editor, even when no project is open. Each comparison column selects a native component, variant, and state. Use **+** in the wide layout to copy a column when another fits, and **X** to remove one. Shrinking the panel hides columns that no longer fit without removing them; widen the panel to show more, or select a column in the narrow property list. Column changes participate in application undo and redo. Unfinished property drafts remain attached to their columns.

Use the header icon beside the panel status icon to hide or show the preview header. Drag the divider below the previews to resize their header, or focus it and use the up and down arrow keys. The divider is hidden when previews are hidden or the panel is in its short layout.

## Native Icon Button variants

Select **Icon Button** to edit native icon controls. Default provides a general-purpose button; Panel, Notification, Prompt, and Title Bar preserve the existing controls in those locations. The preview shows the selected state, built-in overrides can be reset, and custom copies are independent. Unknown variants are reported and fall back to Default. Placement, selected-state behavior, and icon artwork remain specific to each caller.

## Native button variants

Variant creation, renaming, deletion, and raw state CSS editing are currently unavailable in the comparison workbench. Existing custom variants can still be selected and edited through property controls.

There are nine built-in presets in Small, Medium, and Large. Fray Button Small, Medium, and Large use an outlined, transparent background; the Text and Contained presets retain their distinct appearances. Select a preset in a column's variant dropdown. The Console's Load previous and Scroll down controls use Fray Button Contained Medium; prompts and Application Preferences also use native buttons. Existing custom copies remain independent.

The standard outlined buttons fill white with dark text while pressed. Buttons with an explicitly controlled `aria-pressed="true"`, including property-category selectors, keep the Pressed state styles while selected; ordinary action buttons do not latch. Disabled buttons retain their Disabled appearance.

Select a state and a property category to edit each visible variant. Numeric properties across the categories offer scrubbing for supported single values; keyword menus offer property-specific choices supported by the browser. Every property, including custom properties, also offers the CSS-wide keywords. Background colors and gradients offer a picker, and font-family offers installed-font suggestions. Selecting a font replaces the family value; type CSS directly to retain or create a fallback list. The `background` picker accepts a single color or gradient, while `background-image` accepts gradients and `background-color` accepts solid colors only. Empty, `none`, `initial`, or `unset` values for `background` and `background-image` can also be opened in the picker to create a value. Complex backgrounds and other unsupported values remain editable as CSS. Add custom properties by name in **Custom**.

Edits to built-in variants are saved as overrides over the packaged defaults, so untouched properties receive future default updates and retain their original cascade. Reset an individual property to remove its exact override declarations, or use a built-in column's **Reset** to restore the entire variant and discard its unfinished drafts.

In **Custom**, remove a property to delete its declarations from every variant and state of the active column's component, including hidden variants. This does not remove CSS references to the property. Finish invalid property drafts before removing it.

Controls show values from the selected state's declarations, including browser-expanded shorthands. When a state does not declare a property, a dimmed value comes from the variant's Default state or the property's CSS default. Inherited properties show `inherit`; non-inherited properties show their initial value where available, or `unset` when the initial value cannot be expressed as a single declaration. These defaults describe the component, not a particular preview; the actual rendered result can differ with context. Showing a value does not create an override. Edits preserve other declarations and append an override when needed. Reset removes exact declarations for that property, potentially revealing a value from a shorthand.

Valid edits apply and save. Invalid CSS-mode drafts stay in the editor while the last valid styles remain active.

The category strips cover Dimensions, Padding and margin, Background, Borders, Corner radius, Outline, Typography, Text formatting, Shadows and effects, Positioning, Layout and alignment, Transforms, Clipping and masking, Transitions, Animation, Cursor and interaction, Overflow and scrolling, Generated content, Rendering and performance, Specialized layout properties, and Custom properties.

The component controls and previews share a header separate from the scrolling property list. Its minimum height follows its visible controls and previews; if they exceed the available space, the workbench scrolls so properties remain accessible. Each property has one name on the left and a value for each column on the right; these value columns need not align with the preview headers. The workbench keeps the same columns at every panel size: above 560 × 240 px, previews and property columns appear side by side; at 560 px or narrower, one active preview appears above stacked values. Hover or focus a column's value to select its preview. At 240 px or shorter, category and property selectors replace the previews; narrow panels also provide a column selector. The header toggle is unavailable in this short layout unless a missing variant needs attention.

The previews show the selected state and also respond to real hover, focus, and press interactions. These states can overlap: normal CSS order, specificity, and `!important` priority decide the result. Enabled rules apply to non-disabled previews, and Keyboard focus includes Focused rules. The Disabled preview is disabled and cannot be interacted with. Unrelated selectors targeting real buttons are not applied to these samples. Search is not available yet.

Properties initially show their graphical controls. Undeclared values show the component's Default-state declaration or CSS default; matching keyword options are selected without creating a declaration. Choosing that option explicitly saves it. Numeric controls have a keyword menu beside the value. Selected keywords appear like numbers and dragging one starts from zero using the default unit. Numeric controls accept units supported by the property, including CSS lengths, grid fractions, and times where applicable. A number without a unit uses the control's default, such as pixels for lengths or seconds for times; unitless properties remain unitless. Invalid property input shows a red outline. Invalid graphical input reverts to the last saved value on blur; Escape also cancels numeric edits. Complex values such as lists and a ratio with a non-unit denominator remain available as CSS.

Property containers use the same uniform row height as single-line Console logs in every category and editing mode. Long property names stay on one line and truncate instead of increasing the row height; hover the title to see the CSS property name.

Click a property's value container to select it; Command/Control-click toggles individual cells. Drag across containers or Shift-click another container to select the rectangle between them; a range within one column selects only that column. Click the property outside its value containers to toggle all shown values, or drag across properties to add their shown values to the selection. Reversing the drag shrinks its range without removing earlier selections. When all shown values are selected, the whole property is outlined instead of the individual values, regardless of how they were selected. Escape clears selection and returns focus to the property list without leaving a container focus border. Editing a selected value also changes the other selected values: numeric values scale proportionally when possible, while compatible nonnumeric values match. The link icon beside a property name includes every value in that row even when it is not selected. Copy and paste selected containers with the usual keyboard shortcuts; paste assigns values in display order, skips invalid values, and does not propagate through links. Focused text fields retain their normal text copy and paste.

Saved property changes participate in application undo and redo, including while a CSS or font field remains focused. Unfinished text drafts and numeric entries retain native text undo. Dragging a scrollable value updates the preview continuously and creates one undoable edit when the gesture ends.

Right-click a property container for native **Copy**, **Paste**, and **Select All** actions. Right-clicking an existing selection preserves it; right-clicking an unselected container selects that container first. **Select All** includes only visible containers in the current category. Paste follows the same validation as keyboard paste and is disabled for selections with unfinished drafts or unavailable editing. Text inputs keep their normal context-menu behavior.

Every property can be edited as CSS. Hover or focus its status icon to reveal the CSS toggle. The CSS icon stays visible while editing CSS; select it again to return to the graphical side. When no graphical representation is available, that side is empty and the CSS value or draft is preserved. After a mouse click switches back, the status icon returns immediately; move away and hover again to reveal the toggle. The toggle remains available during synchronization or an unfinished raw CSS draft, although editing stays disabled.

## Native Text variants

Select **Text** under **Component** to edit and preview its variants using the same property controls, custom copies, and built-in resets. Fray Text Default uses 12px system text with a 16px line height and is used by Style Editor labels and headings, and by Console entry titles, details, timestamps, status labels, session dividers, filter text, and empty states. Fray Text Panel Titles uses 12px system text at weight 500 with an 18px line height and 50% white; application panel titles use this variant. Text previews support hover and focus. Text is considered enabled unless its native element has `aria-disabled="true"`; that attribute selects its Disabled styles.

## Native Container variants

Select **Container** under **Component** to edit and preview its variants using the same state and property controls. Fray Container Default is monochrome and is used for Console commands and matching containers. Console notifications use the independently editable Fray Container Info, Success, Warning, and Error variants. Their `--fray-container-severity-color` controls the flash and severity icon, and `--fray-container-severity-border` controls the hover border. Fray Container Prompt styles the prompt surface. Console-specific layout and selection remain separate. Built-in overrides can be reset, and custom copies remain independent. Missing variants are reported and fall back to Fray Container Default. Like Text, a Container is disabled when it has `aria-disabled="true"`.

## Native Panel variants

Select **Panel** under **Component** to edit its surface and preview state styles. Fray Panel Default matches the existing workspace panel border and background and is used by workspace panels, including the Style Editor. Panel controls, layout, and flip and drag behavior remain separate from the surface style. Built-in overrides can be reset, and custom copies remain independent. Missing variants are reported and fall back to Fray Panel Default. The preview responds to hover, focus, and press while showing the selected state.

## Native Status Icon variants

Select **Status Icon** under **Component** to edit and preview the status marker. Fray Status Icon Default matches the Console's 9.5px white dot and is also used in the Style Editor's status toggle. The Console keeps its pending-state dimming and hover label separately; pending opacity takes precedence over variant opacity. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Status Icon Default. The preview shows the selected state and responds to interaction.

## Native Status Icon Menu variants

Select **Status Icon Menu** under **Component** to edit its frame and preview its states. The preview can switch between beside and replacement presentations and between hover/focus and click activation; it contains two interactive sample items. Menus accept multiple caller-provided items. Beside menus unfurl with GSAP and keep their items reachable by keyboard, while replacement menus show items in place of the icon. Click menus close on outside press or Escape; Escape restores trigger focus. The Console retains its specialized collision-aware status-label animation. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Status Icon Menu Default.

## Native Process Indicator variants

Select **Process Indicator** under **Component** to edit the five-bar indicator used by Console entries. The preview's **Process** selector highlights one of the five bars; the Console instead selects the sender and retains its accessible label and hover title. Unknown process kinds leave all bars inactive. Fray Process Indicator Default uses the existing 24px by 12px indicator. In **Custom**, edit `--fray-process-indicator-bar-radius`, `--fray-process-indicator-bar-color`, `--fray-process-indicator-inactive-opacity`, and `--fray-process-indicator-active-opacity` to style its bars. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Process Indicator Default.

## Native Link variants

Select **Link** under **Component** to edit and preview link styles. Fray Link Default matches the existing Application Preferences path actions, which now use the native component. Links can render as navigation anchors or action buttons; the preview uses an action button to avoid navigation. Built-in overrides can be reset, custom copies remain independent, and missing variants are reported and fall back to Fray Link Default. Button links use their native disabled behavior; `aria-disabled` selects Disabled styles.

## Notification variants

Notifications use dedicated built-in variants, selectable in each column: Fray Container Notification; Fray Text Notification Title, Description, and Copy Error; Fray Link Notification Description and Console; and Fray Status Icon and Status Icon Menu Notification. These preserve the notification appearance while allowing independent edits and resets. The description link inherits its text size and uses the notification severity color by default. The status menu retains the existing animated copy and dismiss controls.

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
