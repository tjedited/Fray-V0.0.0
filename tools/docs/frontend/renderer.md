## Starting the Renderer

The Renderer presents Fray's workspace and sends user actions to the Engine. It keeps local presentation state and caches received snapshots, but the Engine remains authoritative for application and project state. The loading window and the main application window are separate Renderer instances.

[renderer/loading](ref:renderer/loading) runs the loading window, presents Engine-reported progress and logs, and reports its own readiness. [renderer/main](ref:renderer/main) starts the application Renderer: it initializes styles, mounts React providers and connects the application to messaging. [renderer/App](ref:renderer/App) renders the title bar and workspace and subscribes to active-project and workspace status.

The React tree uses [renderer/basic_components](ref:renderer/basic_components) for native numeric compositions. [renderer/native_checkbox](ref:renderer/native_checkbox) supplies native preference checkboxes. MUI icons retain their default appearance without an application theme provider.

## Messaging and worker ownership

[renderer/ipc_manager](ref:renderer/ipc_manager) provides the Renderer [IPCManager](ref:renderer/ipc_manager / IPCManager), which connects the UI thread, its message worker and Main's preload bridge. [renderer/thread_manager](ref:renderer/thread_manager) provides the Renderer [ThreadManager](ref:renderer/thread_manager / ThreadManager), which tracks local Web Workers and reports their lifecycle to Main.

The router in [renderer/message_worker](ref:renderer/message_worker) validates and routes frames, tracks neighbor readiness and health, and queues outgoing messages. [renderer/message](ref:renderer/message) provides frame and protocol helpers; [renderer/message_schema](ref:renderer/message_schema) exposes the protobuf bindings; and [renderer/message_router](ref:renderer/message_router) selects local destinations. Tracked, unstamped messages go to the Engine for identification and logging, including messages addressed back to the same Renderer. Sending does not confirm execution.

[renderer/log_manager](ref:renderer/log_manager) prints local diagnostics and forwards eligible lines to the Engine without recursively forwarding them. [renderer/message_handler](ref:renderer/message_handler) handles messages delivered to the UI thread and coordinates project, prompt, history and preference workflows. It updates local hubs or submits new frames; responses arrive independently.

## The workspace and panels

[renderer/workspace](ref:renderer/workspace) renders the fixed and canvas workspace and manages panel interactions. [renderer/layout_model](ref:renderer/layout_model) defines and computes fixed-layout edits and geometry; [renderer/workspace_model](ref:renderer/workspace_model) describes the overall workspace and canvas operations. These models give the UI concrete documents to manipulate rather than making the Engine interpret pointer gestures.

[renderer/application_workspace_state](ref:renderer/application_workspace_state) reconciles optimistic projectless workspace edits with Engine snapshots and rejects stale history results, while leaving the Engine authoritative.

[renderer/panel](ref:renderer/panel) renders panel chrome and content. [renderer/panel_kinds](ref:renderer/panel_kinds) maps built-in panel kinds to presentations, and [renderer/panel_types](ref:renderer/panel_types) identifies built-in and singleton panel types. [renderer/workspace_hub](ref:renderer/workspace_hub) shares workspace status and presentation-mode requests with other Renderer components.

## Projects and preferences

[renderer/layout_hub](ref:renderer/layout_hub) carries active-project announcements and sends layout and history requests. [renderer/project_state](ref:renderer/project_state) keeps Renderer-local workspace revisions and applies history results from the Engine. Workspace changes can be sent independently; the Engine's subsequent messages describe the authoritative project and history state.

[renderer/application_preferences_hub](ref:renderer/application_preferences_hub) and [renderer/project_preferences_hub](ref:renderer/project_preferences_hub) retain the latest received preferences and forward changes. Their controls live in [renderer/application_preferences_panel](ref:renderer/application_preferences_panel) and [renderer/project_preferences_panel](ref:renderer/project_preferences_panel). [renderer/project_closing_hub](ref:renderer/project_closing_hub) publishes Engine-reported project closing status for the Console.

## Prompts and notifications

[renderer/prompt_messages](ref:renderer/prompt_messages) exposes prompt request and result operations through React context. [renderer/prompts](ref:renderer/prompts) displays queued prompts and returns a choice or dismissal; the message handler tracks the associated protocol requests and later responses.

[renderer/notifications](ref:renderer/notifications) presents queued notifications using native Container, Text, Link, Status Icon, and Status Icon Menu variants. Its existing controls keep their GSAP animation. [renderer/notification_bridge](ref:renderer/notification_bridge) connects notification reporting and Console reveal actions without tying notification cards directly to the workspace. Notification content is also sent for Engine recording.

## The Console

[renderer/console_terminal](ref:renderer/console_terminal) presents a combined timeline. [renderer/console_hub](ref:renderer/console_hub) caches recent Engine-owned command entries and revisions; [renderer/log_hub](ref:renderer/log_hub) holds live and paged logs and sends history requests. The Renderer displays these caches rather than becoming the authority for the records.

Individual commands and session boundaries are rendered by [renderer/console_command_entry](ref:renderer/console_command_entry) and [renderer/console_session_divider](ref:renderer/console_session_divider). [renderer/console_columns](ref:renderer/console_columns) computes responsive column sizes, [renderer/console_filter](ref:renderer/console_filter) filters entries, [renderer/console_selection](ref:renderer/console_selection) computes selection gestures, and [renderer/console_scroll](ref:renderer/console_scroll) coordinates scroll and reveal requests with the mounted panel.

## Editing styles

[renderer/style_editor](ref:renderer/style_editor) renders the Style Editor's component variant workbenches. [renderer/native_component_editor](ref:renderer/native_component_editor) manages Button, Icon Button, Text, Container, Panel, Status Icon, Status Icon Menu, Process Indicator, Link, Text Field, Color Field, Dropdown Menu, Autocomplete, Accordion Group, Scrollable Text, Slider, and Angle variants, while [renderer/native_component_properties](ref:renderer/native_component_properties) provides their property controls. [renderer/native_button](ref:renderer/native_button), [renderer/native_icon_button](ref:renderer/native_icon_button), [renderer/native_text](ref:renderer/native_text), [renderer/native_container](ref:renderer/native_container), [renderer/panel](ref:renderer/panel), [renderer/native_status_icon](ref:renderer/native_status_icon), [renderer/native_status_icon_menu](ref:renderer/native_status_icon_menu), [renderer/native_process_indicator](ref:renderer/native_process_indicator), [renderer/native_link](ref:renderer/native_link), [renderer/native_text_field](ref:renderer/native_text_field), [renderer/native_color_field](ref:renderer/native_color_field), [renderer/native_dropdown](ref:renderer/native_dropdown), [renderer/native_autocomplete](ref:renderer/native_autocomplete), [renderer/native_accordion](ref:renderer/native_accordion), [renderer/native_scrollable_text](ref:renderer/native_scrollable_text), [renderer/native_slider](ref:renderer/native_slider), and [renderer/native_angle](ref:renderer/native_angle) render the styled components; [renderer/component_variants](ref:renderer/component_variants) validates and generates their styles, and [renderer/component_variant_hub](ref:renderer/component_variant_hub) shares their Engine-backed registry.

[renderer/style_comparison_workbench](ref:renderer/style_comparison_workbench) presents responsive preview and property columns. [renderer/style_workbench_hub](ref:renderer/style_workbench_hub) exchanges comparison documents with the Engine, while [renderer/style_workbench_state](ref:renderer/style_workbench_state) reconciles local edits and independent results. [renderer/style_property_defaults](ref:renderer/style_property_defaults) supplies implicit CSS defaults, and [renderer/style_property_keywords](ref:renderer/style_property_keywords) derives property value choices from CSS metadata. CSS-mode text fields offer those keyword suggestions; graphical property controls do not.

Mounted color fields share one format-menu response subscription, routing each choice by field identity. The subscription is removed when the last field unmounts.

Graphical property Scrollable Text values remain plain, unboxed text without underlines, dim until hovered or selected; removing their keyword menus does not apply generic button styling. Standalone Scrollable Text styling is unchanged.

Numeric editing and font autocomplete inputs stay right-aligned. CSS-mode text fields and their text align to the left of the property container. Editing fields grow and shrink with the entered text, stopping at the available width of the property value container. The outer container and its border keep their full width in CSS mode; only the inner input resizes.
Dropdown joins use the actual menu edges: a narrow CSS suggestion list does not square off a distant corner of its full-width value container.

[renderer/native_segmented_control](ref:renderer/native_segmented_control) keeps mutually exclusive choices visible in an accessible radio group, including groups with more than two options. The dimension calculation method uses it for graphical `box-sizing` editing. Its selected fill reaches the container's inner edges, and the whole property control stays dim until hovered, focused, or selected.

[renderer/native_window_editor](ref:renderer/native_window_editor) presents native settings and previews for the Main and Loading windows. It sends style edits through the settings hub while window dimensions are saved independently.

[renderer/native_color_picker](ref:renderer/native_color_picker) provides the color and gradient picker. Recent and theme palettes sit above the channel controls; at wider widths they sit beside the color plane, which extends to the bottom of the HEX row. Picker sections use 8px vertical gaps, with 16px between the label and value columns and between the wide columns. Stacked channel rows use 4px gaps and at least 16px between their labels and values. RGB or HSL channels and Alpha are stacked in both layouts, with a separate HEX field below them. Channel values brighten for keyboard focus or editing, not hover. The picker's exposed corners match the field while its joined corners stay square. Radial mode places its shape and extent controls alongside the left-aligned mode selector. Clicking the HEX field selects its text; hexadecimal values may be entered or pasted with or without a leading `#`. The field accepts RGB hexadecimal and, when opacity editing is enabled, alpha-bearing hexadecimal and CSS RGBA values. Supplied alpha updates opacity; RGB-only input preserves it. Gradient stops render above thin rails and highlight the selected or hovered point. Clicking the rail adds a stop and right-clicking a stop removes it; Insert and Delete provide keyboard equivalents. Adding a stop at an occupied percentage is ignored. Dropping a stop at an occupied percentage keeps the dragged stop and removes the other, while retaining at least two distinct stops. Stop positions and gradient centers use compact percentage Scrollable Text controls; center values are limited to 0–100%. Linear and conic angles use the reusable Angle dial with an optional adjacent Scrollable Text value; zero points up and increases clockwise. Angle values display a degree symbol and accept numbers without one. [renderer/color_recent](ref:renderer/color_recent) keeps recent colors in the Engine-backed workbench scratchpad shared by pickers.

[renderer/native_menu_motion](ref:renderer/native_menu_motion) coordinates the joined field and menu animation for dropdowns, autocomplete, and color pickers, while [renderer/native_menu_placement](ref:renderer/native_menu_placement) places menus in their control's scrolling container. Menus scroll with the content without a JavaScript scroll follower and stay underneath sticky headers; nested picker menus share that same container. A closing menu retains its last visible direction even when scrolling changes the available space.

Dropdown, autocomplete, and color-picker menu lists use the field's border color, width, and style by default. Their aligned edges overlap to meet the field outline without a gap or doubled border. Explicit Menu List Container border overrides remain independent.

Editing a property input selects and outlines its value without adding a selection fill or disturbing an existing selection that includes it. Selected open value menus highlight their side edges; deselection removes the highlight without waiting for the menu to close. Menus square their joined corners, and a menu at the row's right edge also squares the joining row corner; closing it restores that corner.

Color-picker outlines and placement follow the color field's own border when unselected and the property's outer selection border when selected, preserving custom Color Field styling without inset menu edges.

The color picker stays at its full content height and scrolls with the panel. It opens below when it fits within the panel's existing scrollable content, or above near the content's lower edge rather than adding unnecessary empty scroll space.

[renderer/style_clipboard](ref:renderer/style_clipboard) turns clipboard text into assignments. [renderer/scrubbing_value](ref:renderer/scrubbing_value) parses and constrains numeric values and units, and [renderer/system_fonts_hub](ref:renderer/system_fonts_hub) publishes font families reported by the Engine. Style changes pass through their hubs to messaging; later Engine updates or errors arrive separately.

## Stopping the Renderer

When Main requests shutdown, Renderer IPC stops accepting new work, stops its worker, removes bridge listeners and reports its final local state. The application messaging provider also removes subscriptions and senders and cancels pending workflows when it unmounts. Main tracks this local teardown and may force-close the window if its bounded shutdown interval expires.
