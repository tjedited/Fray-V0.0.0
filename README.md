# Fray V0.0.0
A New Platform for Creatives & Developers

## Engine C++ formatting

Put each function parameter on its own line after the opening parenthesis.

## Engine and Electron messaging

The Engine launches Electron. Each process uses its own built-in message router; Main does not register one. The
Engine router delivers application messages directly to its FrayManager.
`Engine/fray/ipc/` groups the frame format and routing helpers with `IPCManager`.
`TCPServer` owns sockets and pending writes, `PeerRouter` owns readiness and queues,
and `ShutdownCoordinator` advances local shutdown without waiting for Main.
`sendBuilt()` returns the frame construction or local queue error, not a delivery result. Electron
process-specific code lives in `Electron/main/` and `Electron/renderer/`.
Engine application commands are handled in `fray/fray_message_handler.hpp`.
Project-targeted messages are dispatched to the selected project's queue and
handled in `fray/projects/project_message_handler.hpp`. Close and Package are currently the
only supported project commands; unsupported commands are logged. Close
without a target selects the last opened project, while other project messages
require an explicit target.
Main owns a thread manager and separate network and message workers. Its message
worker reads the prefix and forwards renderer-bound frames without decoding the
header. Renderer-originated frames can be routed to Main or forwarded to the
Engine. The narrow preload bridge carries frames across Electron IPC; the
renderer has its own thread manager, message worker and router, and decodes
headers for local messages. Main and renderer application message handling,
including prompts, project actions and native-dialog requests, lives in their
respective `message_handler.ts` files. React plug-in dispatch is not yet
implemented. Renderer console messages are forwarded to the terminal by Main.

### Building frames

The Engine's `message::FrameBuilder` and Electron's `createFrameBuilder` accept
the same frame options: destination, operation, optional category and destination ID,
payload, payload type, message type, target project and queue TTL. The category
defaults to command; protocol messages use a separate identifier namespace.
A nonempty payload
requires an explicit payload type. The builders fill in sender identity,
protocol version, message ID, timestamp and process names; `send` still accepts
the resulting frame separately. The Engine builder returns an `F_err` and
writes the frame to an output parameter; Electron's builder throws on invalid
input.

Electron Main and the renderer assign odd message IDs to their main/UI threads
and even IDs to their workers. Builders in the same thread share their ID
sequence. The Engine uses its process-wide atomic counter.

### Prompts and New Project

Engine, Electron Main, and renderer code can request a user prompt asynchronously.
Requests carry a title, optional description, buttons, and an optional dismissible
flag (default true). Responses are correlated to the request ID and report a
choice, dismissal, or error. Each process stores the result in its own state;
requesting a prompt does not register a response callback. Use
`ERR(app.requestPrompt(ipc, request, requestId))` in an `F_err`-returning Engine
function, then poll `takePromptResponse` independently (`false` means no result yet).
Use
`requestPrompt` and `takePromptResult` in Electron Main, or `usePromptMessages`
in renderer components. Prompts are non-modal, draggable, and shown one at a time.
Sending a command does not imply delivery or execution, and senders do not
wait for acknowledgments. A later message can update local state independently.

File > New Project opens a native save dialog to choose a project name and
location; the Engine creates a working folder there, not a file at the selected
path. If a folder or `.fry` archive exists, the prompt offers to open it or
choose another name. Choosing another name reopens the picker in the same folder.
If both exist, choose which to open; the other is renamed.
The Engine rechecks conflicts, validates existing databases, and reports success
or failure through notifications. Native save-dialog behavior varies by OS and
may include its own overwrite confirmation.

File > Open Project selects a `.fry` archive or working folder. On platforms
that cannot select files and folders in one dialog, choose which kind first.
If both the archive and folder exist, choose which to open; the other is renamed.
If a selected folder has no valid Fray database, the prompt offers to create a
project in that folder. Existing files are preserved, and creation fails rather
than overwriting an occupied database path. Opening an archive extracts it into
a working folder and removes the archive after a successful open; the packaging
preference controls what happens when the project later closes.
If two open projects have the same persisted ID, the Engine assigns a new ID to
the later-opened copy and saves it in that project's database.

File > Close Project closes the most recently opened project, honoring its
`project.preferences.packageOnClose` preference. File > Package Project closes
and packages that project regardless of the preference, without changing it.
After a project closes, the previous successfully opened project becomes active.
Both actions report their result through a notification.

The `project.preferences.packageOnClose` setting controls packaging when a
project closes.

File > Application Preferences toggles the built-in panel, including when no
project is open. It selects a default folder for new projects, a packaging
default for new projects, whether to reopen projects on launch, and an existing
application preferences database. Select the displayed folder or database path
to choose a different one.
Reset to defaults resets those preferences without deleting projects or changing
the selected database or the last open-project session. The Engine stores the selected database path in
`Fray.application-database` next to its executable; without that locator it uses
the default application database there. When reopening is enabled, the Engine
restores the projects open at the last application close and their active order.
Missing or conflicting projects are reported rather than silently created or
chosen.

File > Project Preferences opens settings for the active project. Its name is
committed with Enter, and its package-on-close preference applies to that
project independently of the default for new projects.

Router queues can discard messages when a neighbor goes down or is unreachable,
except for Main's Engine-bound queue, which is retained in memory for recovery.
There is not yet a delivery acknowledgement or timeout for every request.
Pending requests therefore cannot all be guaranteed a response after a
disconnect or queue discard.

### Readiness

No process assumes a startup order. A process is ready for another to send to it
only after it has said so with `MSG_READY`, and a process that starts late
can ask with `COMMAND_REQUEST_READY`. Both are sent to the broadcast destination
(`PROCESS_KIND_BROADCAST`, every process except the sender) or to one process.

- Requests are sent at startup and once per second while probing a neighbor.
  If a Main-originated probe reaches a renderer window that is still starting,
  Main records the skipped probe in the log; later probes continue normally.
- A request is answered with a `READY` sent only to the requester, never
  broadcast.
- A `READY` from a neighbor that was not marked ready is answered with a
  `READY` sent only to that neighbor, so a process that starts late does not
  have to ask. Only that change triggers an answer, so the exchange ends after
  one `READY` each way.
- The router thread in each process owns the table of which neighbors are ready
  (the Engine's message thread, and the message workers in Main and the
  renderer). Nothing else reads it. Other threads learn of a change through a
  message, such as the renderer's UI thread hearing that Main is ready. The
  loading window is renderer 0 and the first application window is renderer 1.
  Each uses the shared renderer router and its own readiness state. Readiness
  diagnostics include renderer and plug-in instance IDs; renderers 0 and 1 are
  labeled Loading and Main window respectively.
- Multicast carries an explicit list of process-kind and instance-ID pairs in the
  header. The Engine assigns one UID and sends one frame to Main, which queues
  independent copies for addressed renderers. Tracked commands request a
  receipt from each recipient; log entries do not request receipts. Until the Engine
  commands the loading window to close, Engine, Main and application-Renderer
  log lines address both windows; loading-Renderer logs remain in the main Console.
  Plug-in destinations and multicast control traffic are not yet supported.
- Sending is one call, `send()`, which hands the message to the router and
  returns at once. The router sends it now if its destination is ready and
  otherwise keeps it in that destination's outgoing queue, in order, until the
  destination says it is ready. Nothing is reported back to the sender. Readiness
  messages and broadcasts are never held, because they are how readiness is
  learned and who can be reached is not known.
- Each message says how long it may wait, in `Header.ttl_ms`: 0 means until the
  destination is ready, anything else is a number of milliseconds counted from
  when a router queues it (so each router on the path restarts the count). The
  sender sets it when building the frame. Expired messages are dropped when the
  queue is flushed, the router next queues something, or its timer ticks.
- Queues have no size limit yet. A queue is discarded with `discardQueue` when a
  monitored neighbor is declared down or unreachable, except that Main retains
  its Engine-bound queue. Messages wait again when a neighbor is suspect or
  merely stops being ready.
- Main announces itself on connection and answers Renderer readiness independently
  of the Engine link. Renderer announces itself when its own worker is ready;
  it also re-announces when Main requests readiness after a connection. Main's
  router continues serving the renderer if the Engine connection closes. Main
  retries the original Engine port until shutdown and sends retained, unexpired
  frames in order when the Engine announces readiness. The queue is in memory;
  frames already handed off to the network are not replayed. A restarted Engine
  must listen on the same port; discovery of a different port is not implemented.
- Main delivers a broadcast to itself, the renderers and the Engine, except to
  the sending instance. The Engine relays stamped direct and multicast messages.
- Not yet implemented: a "stopping" announcement, and clearing the Engine's
  table immediately when a connection drops. The Engine detects silence through
  its monitoring timer; Main marks the Engine unreachable on disconnect and
  clears the renderer entry on navigation or shutdown.

Each router monitors its currently implemented immediate neighbors: Engine
monitors Main, Main monitors Engine and the renderer, and the renderer monitors
Main. Unavailable plug-ins are not probed. Every second, a router probes a
neighbor until it announces `READY` or the 10-second budget expires. A late
`READY` can still restore it. Once ready, routers exchange `PING` and `PONG`;
any received frame resets the local silence timer. Three seconds of silence
marks the neighbor suspect, and ten seconds marks it down. Ordinary messages
queue while a neighbor is suspect or down; control messages bypass the queue.
Further traffic restores a previously ready neighbor. Timers are local and do
not wait for a response.

Each PONG carries a protobuf health report with the processed-message count,
time since last progress, the main/UI-thread heartbeat, and outgoing queue
depths and oldest-message ages. Heartbeats are posted locally to the router
once per second. Queue reports identify the destination instance as well as its
process kind. Routine PING/PONG and health report logs are suppressed;
readiness and health warnings remain visible.
Electron disables background throttling for the window to keep the renderer's
heartbeat running while minimized. This can increase background resource use
and causes the page visibility API to report the page as visible.

The router marks a neighbor `DEGRADED` when its health report or heartbeat has
not advanced for three seconds, or when it reports a nonempty queue whose
processed count has not advanced for three seconds. Ordinary messages wait
until the neighbor recovers. With the current transport, a blocked Main or
renderer UI thread can also prevent the router's report from getting out:
its neighbor sees silence and marks it `SUSPECT` or `DOWN` instead. These
checks do not restart processes. Per-plug-in heartbeats are not implemented
because the plug-in system does not yet exist; the orphan watchdog and
supervisor are also deferred.

Renderer thread state and readiness are reported to Main. Frames for the
renderer wait in Main's outgoing queue until it says it is ready. A window close or
app quit sends the Engine a quit command and leaves Main and the renderer running.
The Engine closes projects independently and later sends Main a separate quit
command; only that command starts Main's local teardown. A failed project close
leaves shutdown pending and is logged; after fixing the problem, request quit
again to retry. A stuck project or registered project thread remains visible in
the Console. Force-close is not yet implemented.

The Engine's final command bypasses readiness holding and drains locally queued
socket writes for at most one second; it does not acknowledge or guarantee
delivery. If Main is disconnected, its shutdown request remains queued locally
for recovery. Each open renderer has one second to report that its workers
stopped during teardown; otherwise Main logs the failure and forces its window
closed. The Engine's loading-window close command starts the same local worker
shutdown without delaying its separate show-main command. Web Workers have no join API: the renderer terminates each worker after
its shutdown acknowledgement. A failed worker, renderer crash or forced window
destruction is reported as an unclean shutdown. Reload or navigation currently
destroys renderer workers without coordinating shutdown and is logged;
coordinated reload remains future work.

Frames contain a fixed 40-byte routing prefix, a protobuf header and opaque
payload bytes. The prefix contains the operation category and a 128-bit UID;
the Engine assigns a UID to unassigned frames traversing its router. Both the
prefix and message protocol use version 0, and unsupported versions are rejected.
Engine and Electron must be rebuilt together when the wire format changes.
Main maps renderer destination IDs to its loading and application windows.
Engine quit handling is in its application message handler; plug-in routing,
and additional application windows are not yet implemented. The current transport broadcasts Engine sends to connected
clients. Renderer-to-Main routing currently requires the Engine IPC workers to
be running. Electron IPC and preload may copy frame data; this has not yet been
measured.
Live and historical log entries carry the same 128-bit UID, generated by the
Engine for its own logs or taken from the incoming log frame;
the renderer deduplicates entries by UID rather than by their arrival timestamp.
The current log database schema is not compatible with older session files.
Sessions missing the `console_visible` column are retained on disk but cannot be
read; the Engine reports the schema error rather than migrating them.
Console entries are separate from the disk log. Command and receipt rows in the log
also carry `kind`, `destination`, `operation` and `ref_uid` columns, taken straight
from the prefix so logging never waits on plug-in detail. The Engine resolves project
targets to stable project IDs for command, receipt, and notification logs and Console
entries; the original target remains unchanged for dispatch. When the renderer
loads history it rebuilds those rows as Console entries (a receipt marks a
direct command received, even from another page) instead of listing the technical text.
Historical multicast recipient counts cannot yet be reconstructed; a late receipt
alone never marks such a command fully received. Every log session file begins with a session row (`kind` session, text "Fray" or the
project's name), written before any other line; the Console shows it as a divider
labeled with the session's start time. A project's row is logged when it starts
opening, so the divider precedes every entry for that project.
When a project closes successfully, `ProjectCloseResult` carries its id and the
renderer removes that project's lines, entries and divider from the Console; late
entries are ignored until the project opens again.
The Console scrolls through `consoleScroll` (`console_scroll.ts`): `toEntry`, `toNotification`,
`toTop` and `toBottom` queue a request that the Console handles once it is visible, so it works
while the panel is still being revealed. "Show in Console" dismisses the card, reveals the Console,
scrolls to the notification's entry and replays that entry's arrival flash when the scroll ends.
While the list is at the bottom it follows new entries: it slides up to them as they fade in, and
keeps following when the panel is resized. Scrolling up stops it until you return to the bottom.
Entries share aligned message, process and timestamp columns. A five-bar process indicator highlights,
from left to right, Engine Plug-in, Fray Engine, Fray Main, Fray Render, or UI Plug-in.
Hovering it reveals the process name. As the Console narrows, timestamps
slide toward the status icons and disappear. A long title can collapse its own metadata earlier to avoid wrapping flicker
without forcing other entries to collapse. Metadata is clipped at the message boundary during transitions. The status label
unfurls only when it fits without overlapping the message and returns when space becomes available.
Descriptions use the full entry width below the metadata and adapt smoothly if the panel resizes while
they are opening. Off-screen entries do not repeatedly measure their geometry during a resize.
Entry text is not selectable; entries are. Click selects one, Command/Ctrl-click toggles, Shift-click
extends from the anchor, and holding the button while dragging selects the entries passed over in
sequence (`console_selection.ts`). Command/Ctrl-C copies the selection as text, Command/Ctrl-A selects
all, Escape immediately clears the selection highlight, and right-click asks Main (`fray:entry-menu`) for a native menu whose Copy
writes the text to the clipboard without any reply to the Renderer.
Notifications reach the Console too: every notification card is reported to the
Engine with `COMMAND_NOTIFY`, which logs it (`kind` notification, severity in
`operation`) and adds a notification entry with a severity icon. Cards offer
"Show in Console", which opens the Console panel. The Engine owns the entry list
([`fray/console/console_list.hpp`](Engine/fray/fray/console/console_list.hpp)) and sends
`COMMAND_CONSOLE_ADD` and `COMMAND_CONSOLE_UPDATE`
to the renderer, which only displays them (`console_hub.ts`). The Engine router
only splits the stream. Every non-Engine router (Main, the Renderer, and later
plug-ins) applies the same rule: a tracked command without a UID is sent to the
Engine first, even when it is addressed to Electron Main, the Renderer, or the
sending process itself. The Engine's own commands for Main or the Renderer are
stamped, logged and shown the same way. The Engine
stamps a UID in the routing prefix, logs the command to disk under it, sends a
pending `COMMAND_CONSOLE_ADD`, and relays the stamped original. A command
addressed to the Engine itself is added as already received. The destination's
router answers a stamped message with `MSG_RECEIPT` (a `Receipt` payload with the
UID, flags, sender, destination and command) the moment it arrives; the Engine logs the receipt under its own
UID and sends `COMMAND_CONSOLE_UPDATE` with the original UID (or a
`COMMAND_CONSOLE_ADD`, already received, if it no longer holds the entry). Only the Engine
turns receipts into updates, though any process may send its own add or update,
such as a plug-in progress bar. Header flags `MESSAGE_FLAG_NO_LOG` and
`MESSAGE_FLAG_NO_CONSOLE` opt a message out of the disk log or the Console (both
set means it is only forwarded); receipts follow the flags of the message they confirm.
Layout-change commands are logged but omitted from the Console, including when
older log entries are replayed. Each entry has a
revision, and an update carries the whole entry, so a dropped add is recovered by
the update and a late add never undoes a newer state. Nothing waits for these
messages, and control traffic, log traffic, Console traffic and receipts get no
entries. Multicast progress counts distinct addressed instances and becomes received
only after all have confirmed; duplicate or unexpected receipts do not advance it.
A command whose receipt never arrives stays pending.
The Engine prepares each log entry once and queues its Console delivery
independently of its disk write. Application-level writes and history reads run
on a separate worker; each managed project has its own log worker. Project close
queues the log drain and resumes on the project queue after its SQLite session
closes, before packaging. Renames are rejected while that close is pending.
Opening a project log does not hold the project registry lock. Entries arriving
while its session opens are buffered on that project's log worker, and its close
is ordered after the log session opens and the buffered entries are written.
Entries received after the close barrier are stored in the application log with
their project identity. A stalled project log can delay that project's close;
the Console shows pending closes from Engine-owned snapshots, including when a
project remains stalled. Snapshots are best-effort and are refreshed when the
renderer reconnects. The Engine and Console remain available while a project
worker is stalled during shutdown.
Engine startup lines are buffered until logging is ready, using their captured
arrival times subject to the store's monotonic ordering. On normal exit, shutdown
lines submitted before the application log worker stops are persisted; Console
delivery stops before IPC workers are released. Diagnostics emitted later during
object destruction are still printed but cannot be persisted.
Queued-message readiness diagnostics are persisted in the session log but omitted
from both the Console (including history pages) and the loading window.
JavaScript exposes the protobuf header's `messageId` and `timestamp` as decimal
strings to preserve their full 64-bit values. The Engine currently listens on
all network interfaces, and frame sizes are not yet capped; restrict access to
trusted clients.

The renderer's `renderer/message_schema.ts` exports protobuf types and enums
generated from `Schemas/fray.proto` by Vite. Generation runs on each build and
the development server reloads when that schema changes. The static code works
with the renderer's content security policy without `unsafe-eval`.
The generated types can also be imported from renderer Web Workers:

```ts
import { Header, PayloadType } from './message_schema';

const bytes = Header.encode(Header.fromObject({
  messageId: '18446744073709551615',
  payloadType: PayloadType.PAYLOAD_TYPE_JSON,
})).finish();
const header = Header.toObject(Header.decode(bytes), { longs: String });
```

## Electron TypeScript and builds

The Engine and native plug-ins are C++. Everything under `Electron/` is
TypeScript: Electron Main, the preload script and their worker threads in
`Electron/main/`, the React renderer and its worker in `Electron/renderer/`,
and types shared by all of them in `Electron/shared/types.ts` (including the
`FrayBridge` interface behind `window.frayBridge`).

Vite compiles it back to JavaScript. `npm run build:main` writes Main, its
workers and the preload script to `Electron/dist-electron/` as CommonJS (one
file per module, plus a single self-contained `preload.js`, since the sandboxed
preload cannot load other files). `package.json` points `main` at
`dist-electron/main.js`. The renderer is served by `vite` in development and
built into `Electron/dist/` by `npm run build:renderer`; `npm run build` does
both. `npm run start` builds Main first, so rerun it after editing Main code.
`npm run typecheck` checks Main and the renderer with `tsc` (both use strict
mode; Vite itself only strips types and does not check them). The editor
discovers Main and renderer settings through their `tsconfig.json` files.

Electron uses `Electron/assets/fray-icon.png` for its windows and a rounded
`Electron/assets/fray-icon-macos.png` for its macOS windows and Dock.
Main identifies the application and its process title as Fray. On macOS, the
development launcher caches a separately named Fray app bundle under
`Electron/build/electron-development/` with `Electron/assets/fray-icon-macos.icns`
as its bundle icon, so the Dock retains Fray's name and icon when Electron exits.
This does not modify the installed Electron package.

The renderer loads `Electron/renderer/style.css` as an ordered entry point for
the files under `Electron/renderer/Fray Styles/`. Styles are grouped into global,
basic component, app component, and built-in panel styles. The basic component
wrappers in `Electron/renderer/basic_components.tsx` forward MUI props and refs
for components not yet replaced and add stable `fray-*` root classes. Native
buttons are used by the Console, prompts, Application Preferences, and variant
management. The Panel menu opens the Style Editor even without a project.
The Style Editor
lets you select visible native variants, preview their states, and create, rename,
or delete custom copies. Nine editable built-ins initially match the packaged MUI Text,
Outlined, and Contained defaults in three sizes; the original Fray Button Small,
Medium, and Large IDs remain the Outlined-style presets. Previews combine the
selected state with live interaction. Built-in edits are stored as overrides, so untouched properties
inherit future packaged defaults; individual overrides or a whole built-in variant can be reset.
Variants can be edited per state using Dimensions, Padding
and margin, Background, Borders, Corner radius, Outline, Typography, Text formatting,
Shadows and effects, Positioning, Layout and alignment, Transforms, Clipping and masking,
Transitions, Animation, Cursor and interaction, Overflow and scrolling, Generated content,
Rendering and performance, Specialized layout properties, and Custom property controls or raw
CSS declarations. The native editor adapts to wide and narrow, tall and short panels.
The Style Editor keeps the same comparison workbench at every panel size.
Above 560 × 240 px its columns show their previews side by side. At 560 px or
narrower, one column is previewed at a time. The header icon beside the panel
status icon hides or restores previews. At 240 px or shorter, previews and category buttons are hidden in
favor of property selectors; narrow panels show one selected column's value.
Each column selects its own component, variant, and state;
`+` copies that column in the wide layout when another column fits, and `X`
removes it. Resizing hides columns that no longer fit without removing them; widen the
panel to restore them, or select a column in the narrow property list. The shared property grid aligns with
the previews, and the header shares the panel's background while the properties
scroll below it. Drag the divider or use its arrow keys to resize the preview header.
Column and selection changes use Engine undo and redo, while
unfinished property drafts remain attached to their columns, including removed
columns restored by undo. A column's Reset restores its built-in variant across
all states and clears its unfinished drafts; custom variants cannot be reset.
Custom-property removal applies to the currently selected column's component.
Variant management and raw CSS editing are currently unavailable in the workbench.
Property containers support multi-selection, copy and paste, and linked editing.
The Engine stores those
variants separately in `Fray Styles/01 Basic Components/fray_native_component_variants.json`.
The same registry also stores native Icon Button, Text, Container, Panel, Status Icon, Status Icon Menu, Process Indicator, Link, Text Field, Color Field, Dropdown Menu, Autocomplete, Accordion Group, Scrollable Text, and Slider variants. The Style Editor's Component
selector switches between these components while preserving drafts. Text starts with
Fray Text Default (12px/16px Console text) and Fray Text Panel Titles (12px/18px,
weight 500); both support editable defaults, resets, and independent custom copies.
Console entry text and panel titles use these native variants. Fray Container Default
matches Console entry surfaces and styles Console entries and their matching Style Editor
containers. Fray Panel Default matches the existing workspace panel surface. Fray Status Icon Default
matches the Console status dot, including its use in the Style Editor; pending status dimming remains
Console-specific. The reusable Status Icon Menu supports multiple items, beside or replacement
presentation, and hover/focus or click activation. Console status labels retain their collision-aware
animation, and the Style Editor's CSS toggle uses the replacement presentation. Each component
supports editable defaults, resets, and independent copies. Fray Process Indicator Default matches the
Console's five bars; the Console selects the sender's bar, and the Style Editor can preview each process.
Fray Link Default matches the Application Preferences path actions and supports native navigation anchors
and action buttons. Notifications use separately editable Container, Text, Link, Status Icon, and
Status Icon Menu variants while retaining their existing actions and animations.
Icon Button has Default, Panel, Notification, Prompt, and Title Bar variants for existing icon controls.
Text Field has independently editable Default, Scrollable Text, CSS, and Labeled variants for
search, click-to-type numeric values, compact CSS values, and Project Preferences respectively.
Color Field Default styles the Colorshot picker trigger used for color properties; the picker
retains solid, gradient, and alpha support as allowed by each caller.
Dropdown Menu provides a custom, editable option list used by the Style Editor's
selectors and box-sizing property.
Autocomplete provides searchable installed-font suggestions for the Style Editor's
font-family property while retaining free-form CSS and fallback lists.
Accordion Group provides independently expandable sections with editable heading and content styles.
Prompts use a separate editable Container variant, and preference checkboxes use native inputs.
Scrollable Text Default styles the existing draggable numeric values, including those
beside slider bars, while their click-to-type input uses its separate Text Field variant.
Slider Default styles the native range bar and thumb; the highlighted strip is optional,
and the existing bar-and-value control combines it with Scrollable Text.
State rules use normal CSS cascade and specificity. Unknown variants are logged and fall
back to the component's default. A plug-in API remains future work.
The application workspace and new projects open the Style Editor by default;
the Console starts closed and can be opened from the Panel menu. Previously saved
project layouts are left unchanged.
The former MUI button stylesheet editor has been removed. Existing
`fray_button.css` files are left untouched but are no longer loaded; edit native
variants instead. App and panel rules can also override basic component rules,
subject to CSS specificity and inline styles. Plug-in panel styles and project
overrides remain future work.

The application menu has File and Edit menus. New Project and Open Project are
enabled; the other project commands are disabled placeholders. Edit has Undo and Redo, which drive project history, followed by the
native Cut, Copy, Paste and Select All roles so text fields keep the platform shortcuts. On macOS, the application menu retains Quit. Engine commands Main to
launch the 576 × 336 loading window hidden and separately queues the
application build name and version from `Engine/main.hpp` to its Renderer;
Engine's process ID and separate version are defined in `Engine/fray/fray.hpp`.
On macOS its transparent surface uses native vibrancy to blur content behind the
window without an added dark overlay; other platforms retain an opaque black background.
After applying that information, the loading Renderer sends a readiness intent
to Engine, which commands Main to show it and launch the main window hidden.
The Engine tracks five equally weighted milestones: Engine IPC started, Main connected,
loading content ready, application Renderer messaging connected, and the main window's
first frame. They may arrive independently; their percentage measures milestones, not
elapsed time. Engine publishes progress to the loading window and, when all are complete
and both connections are ready, shows 100%. Engine independently starts an
intro timer when it commands Main to show loading; once both the timer and startup are
complete, it separately commands Main to close loading and show the main window. Main
shows the latter once loading has closed and its first frame is ready.
If application-window startup fails, loading stays open with an error; if it takes
more than 15 seconds after loading becomes ready, a warning appears without completing
startup. Slow startup before loading is ready is recorded in the Engine log, and a
failed loading window uses a native error dialog because it cannot display its own
error. If startup takes longer than the intro, the transition is immediate after readiness,
so the final 100% fill may not be visibly painted.
The loading logo starts as a moving dot and grows its bars in an overshooting sequence;
hovering or focusing its five bars quickly grows the active bar and
reveals the corresponding process label. The gaps belong to adjacent bar hit areas, so moving across
them does not flash the default label. The previous label cuts away as the next text emerges from
the bars' shadow, which recedes as the lettering settles fully white. Its outlined
lettering does not depend on an installed font, and reduced-motion preferences are respected.
When the pointer leaves the bars and the default label returns, the bars brighten and dim in a wave
that reaches the same height as the hover effect.
The Engine's fixed intro timer also applies when reduced motion skips the animation.
The latest startup log appears as one line beneath the bar, starting with
`Application starting.` until the first log arrives.
Engine window commands can launch, show, hide and close either window.
The main window starts frameless and windowed, with a draggable title bar.
On macOS, native vibrancy blurs the desktop behind the workspace and title bar,
while panels retain their backgrounds and the native window buttons remain
visible. Other platforms keep a dark title bar and black workspace background.
A fullscreen preference is not yet implemented.

### Notifications

Notifications stack at the bottom right, with new arrivals pushing older
notifications up and up to five visible.
Dismissed notifications fade out. New arrivals wait while a notification is hovered;
other visible notifications continue timing out. The hovered notification's
progress bar is hidden until its timer restarts on mouse leave. Notifications
default to four seconds, can be manually dismissed, and can specify a different
timeout or `null` for no timeout. The copy button copies the title and optional
description as plain text; an error is shown if copying fails.
Notifications use an MUI icon for their type. To override it, pass a React
element as the `icon` option to `notify`, or pass `null` to hide the icon.
New Project uses notifications for its results. Process log routing is not yet implemented.

### Prompts

Prompts are non-modal and can be dragged from anywhere except their buttons.
Multiple requests are queued and shown
one at a time. A prompt has a title, optional description, and caller-supplied
buttons. The close button is enabled by default and can be disabled by the
caller; closing reports `null`, while a choice reports its supplied value.

### Workspace preview

The projectless workspace opens the Style Editor by default and can also show
the Console and Application Preferences. With a project open, the **Panel**
menu (next to File and Edit) toggles Panels 1-5, a temporary stand-in for real
panels; a newly shown panel is added at the left edge. Other numbered panels
are disabled while no project is open. Each project keeps its own layout.
Opening or creating a project shows that project's saved layout or the default
workspace if it has none. Closing a project shows the most recently opened
remaining project, or the projectless workspace when none remain. Loading the
renderer with `?workspace=preview` skips the project requirement and shows
three sample panels; the probes use it. Resize them by dragging the
space between panels, or focus a divider and use the arrow keys. Hover over a
panel and drag its top-right indicator. The panel stays in place until the
cursor reaches a valid side of another panel, then snaps into position. Drag
near a divider to insert across the full boundary between its groups; move
farther past it to target an individual panel. Drag near a workspace edge to
create a full row or column on that edge. Releasing outside the workspace
restores the original layout. An interrupted resize retains its last valid
size. Panels in the same row or column share space on either side of the
dragged divider, within their size limits. Hold Alt (Option on macOS) while
dragging a divider or using its arrow keys to resize only the adjacent panels
or adjoining perpendicular groups; other panels in the row or column stay put.
Panels at a size limit resume resizing as soon as their group has room to move
away from that limit, including when the window is resized.
When the workspace is too small, scroll to reach the rest of the layout;
scrollbars are hidden.

The indicator splits into six drag dots when its controls are hovered or
focused, and reforms when they close. The controls are dim by default and
brighten individually on hover or keyboard focus. Pressing a panel body flashes
its indicator white until release. Settings and close are visual placeholders.
Fullscreen, floating panels, and external commands are not yet connected.

#### Canvas mode

The title bar's two icons switch between Fixed and Canvas mode. Canvas mode is an
infinite board: panels drag anywhere, resize from eight grab zones within their
min/max sizes, and come to the front when clicked. Raising a panel is saved with
the next drag or resize rather than being its own history step. Pinch, ctrl+scroll
or a mouse wheel zooms (10%–300%); two-finger scrolling, Space-drag or middle-drag
pans. A "Return to origin" button fades in when no panel is in view. Switching
modes pans right: the current arrangement slides out to the left over one
second, then the other mode's arrangement slides in from the right over another.
The canvas's dot grid fades out and in with the slide. The first time a project
enters canvas mode, the panels spread apart as the camera dollies out to 80%. Fullscreen works in both modes, and mode switching is disabled during it.
`Panel` accepts `showTitle` and `showIcons` so plug-ins can hide the title and the
menu, fullscreen and flip icons.

#### Layout persistence

The renderer holds the runtime layout as one workspace document: the mode
(`fixed` or `canvas`), the fixed layout, and the canvas layout (`null` until the
canvas is first entered, when it is seeded from the fixed layout). Switching
modes is one history step. The camera is view state and is not saved. After each
finished gesture (a drag or resize that changed the layout, a panel toggle, or a
mode switch) it sends the Engine the whole
document as JSON with a per-project revision number (`COMMAND_LAYOUT_CHANGED`) and
does not wait for a reply. The Engine records it in the project's database
through `fray::history::HistoryManager`, a generic history tree kept per domain
(the layout uses `layout:default`). Every node gets a revision, a stable action
UID, a parent and a store-local sequence number, and each domain has a head.
UIDs survive database snapshots, so different edits made after restoring a
snapshot remain distinguishable even if their revisions match. Journals that
lack identity or ordering tables are rejected rather than migrated. Recording after
moving the head back starts a branch and keeps the abandoned one. Whenever the
active project changes, the Engine sends `COMMAND_ACTIVE_PROJECT_CHANGED` with
that project's head layout and latest revision, and the renderer continues
numbering from there. Edit > Undo (Ctrl/Cmd+Z) and Redo (Shift+Ctrl/Cmd+Z) send
`COMMAND_HISTORY_STEP` with the revision the renderer is showing, and focused
text fields keep their own undo. The Engine compares application preference,
projectless workspace, component style, and active-project history, selecting the newest applied action for undo or the most
recent eligible undo for redo. Undo tickets are saved with their domain histories;
a new action clears redo tickets in its own domain without deleting old branches.
Project actions and undo tickets are ordered through the selected
application database; unlinked project actions are treated as older than linked
actions. Switching application databases does not move project history. The Engine
rejects a combined step if the displayed layout is missing or no longer matches
the project head, because replaying it cannot reliably reconstruct its ancestry
and cross-database order. It answers with `COMMAND_HISTORY_RESTORED`, which the
renderer correlates with the request and applies only if it is still on the
revision it asked from. Nobody waits: an unanswered step reports a delay, and
its identity remains tracked even if another step is requested.
Scoped project requests retain their existing missing-revision recovery.
The projectless workspace is saved in the selected application database and
restored when that database is selected, even if a project is currently displayed.
After a reconnect the renderer requests the Engine's saved workspace; interrupted
edits are reported rather than silently replayed. Component variants remain in their
shared Engine-adjacent file while their history is stored in the selected application
database. A database switch keeps the current file and starts a new style-history
baseline; reopening the same database retains its history. The Engine records a
pending file replacement with the history update and finishes it after an interrupted
operation only if the file still matches the expected or restored contents. External
changes are reported as conflicts rather than overwritten. Style history requests
include the displayed registry and database generation so stale requests cannot
apply to newer styles; unsaved renderer edits are preserved when a result arrives
late. Project-layout reconciliation after an
Engine restart remains future work. Each project
has a stable `project.info.id` stored in its database, and the renderer keys its
layout cache by that ID; the path is only the address used for messages. When a
project is renamed the Engine sends `COMMAND_PROJECT_RENAMED` so the renderer
updates the path. If the renderer sends a layout for a project the Engine does
not know, the Engine replies with `COMMAND_ACTIVE_PROJECT_CHANGED`; the renderer
then resends its full layout if it is ahead of the Engine.

The standalone layout model defines versioned binary splits and panels with
stable IDs and pixel minimum/maximum sizes (`null` means no maximum). Insertion,
removal, movement, and split resizing return new layouts; invalid operations and
incompatible constraints report errors. Sizing retains split proportions where
constraints allow and grows the calculated workspace beyond a small viewport
instead of shrinking panels below their minimums. The preview makes that
overflow scrollable without showing scrollbars. Unknown panel types
remain in validated layouts, while unknown fields or versions are rejected.
The preview uses this model locally; project persistence and messaging are not
connected.
Run `node --experimental-strip-types --test tests/layout_model_test.js` with a
Node.js version that supports TypeScript type stripping to test it.

Material UI uses Emotion's inline styles. The renderer's content security
policy permits inline styles but continues to restrict scripts to `'self'`.

The IPC tests load the compiled Main code, so run `npm run build:main` in
`Electron/` before them.

Run `node --test tests/renderer_schema_test.js` to check development and
production generation, renderer and worker compatibility, and schema updates.
Run `node --test tests/console_animation_test.js` to exercise Console resizing,
entry and status hover, and resize work in an isolated Electron renderer.
Run `node --test tests/ipc_test.js tests/renderer_ipc_test.js` to exercise TCP,
Electron IPC and coordinated shutdown, including an end-to-end exchange with
the compiled Engine. The tests use `Engine/build/Darwin/engine` by default;
set `FRAY_TEST_ENGINE` to use another build. The renderer IPC test uses port
5173. For the development and production renderer exchange tests,
`FRAY_TEST_VITE_PORT` selects another port. Its Engine uses `--no-ui` to run
without launching a separate UI.
Run `node --test tests/outgoing_router_test.js` for the outgoing queue logic, and
`g++ -std=c++17 -IEngine tests/outgoing_router_test.cpp -o /tmp/fray-router-test && /tmp/fray-router-test`
for its Engine counterpart.
Check Engine timestamp formatting with
`g++ -std=c++17 tests/log_functions_test.cpp -o /tmp/fray-log-test && /tmp/fray-log-test`.

## Project and state management

Each engine process has one `fray::FrayManager`. It owns the startup, prompt,
Console, application state, history and style managers, plus a project registry
that owns the individual project managers. Callers still include
`fray/fray/fray_manager.hpp` and use the coordinator's public API. The registry
and application managers share a lock so switching databases and checking the
active project remain atomic with history operations. Open a `.fry` archive or
a working folder:

```cpp
fray::FrayManager app("Fray");
ERR(app.init());
ERR(app.openProject("TestProject.fry")); // Queues the open.
```

`ERR(expression)` logs a failed `F_err` result and returns it from the caller.
Pass a second error code to add context to the log while preserving the original
returned error, for example
`ERR(app.openApplicationState(), fray::errors::FAILED_OPEN_APPLICATION_STATE)`.
The context expression is evaluated only if the operation fails.
`WRN(expression)` and `WRN(expression, context)` log failures as warnings
instead and continue execution; they also evaluate the context only on failure.
Either macro can take a failure handler as its second argument, or as its third
after a context code. The callable receives the original `F_err` and runs
synchronously after logging, before `ERR` returns or `WRN` continues. The handler
expression is evaluated only on failure, and exceptions it throws propagate.
Because these are macros, wrap a lambda in parentheses if its capture list or
body contains commas outside parentheses.

Later, once `app.openingStatus("TestProject.fry")` has a successful result:

```cpp
fray::projects::ProjectManager& project = app.project("TestProject");
ERR(project.set("project.info.projectVersion.major", 0));
ERR(project.set("project.info.projectVersion.minor", 0));
ERR(project.set("project.info.projectVersion.bug", 0));

std::string name;
F_long major;
ERR(project.get("project.info.name", name));
ERR(project.get("project.info.projectVersion.major", major));
ERR(project.close()); // Queues the close.
```

Open projects are identified by their normalized working-folder paths, so
projects with the same name can be open in different directories. Lookup and
close operations accept a full folder or `.fry` path, or a short project name
when it is unique. An ambiguous short name reports an error. When a project is
renamed, its path key follows the working folder.

`project.info.name` is initialized from the archive or folder name when absent.
Each project owns a file manager and one or more state managers. The default
state manager backs `project.set` and `project.get`; other tables can be
opened independently:

```cpp
ERR(project.openState("examplePlugin"));
fray::state::StateManager& plugin = project.state("examplePlugin");
ERR(plugin.set("examplePlugin.field", "example value"));
std::string value;
ERR(plugin.get("examplePlugin.field", value));
```

State managers share the project's file manager and database. Opening a
state manager creates its table if needed; setting a key creates or replaces
that entry. Dots are part of the key, not separate tables. `remove(key)` deletes
an entry, `renameTable(name)` renames the current table, and `removeTable()`
**deletes the current table and all its entries**. A later `set` recreates a
removed table. Reopen a renamed table using its new name.

A file manager can also open an existing directory with
`openDirectory(directory, databaseName)` for state that is not a project. Its
state managers use `<databaseName>.sqlite` in that directory and the same
attachment and locking lifecycle; this mode cannot package the directory.
`openDatabase(path)` instead opens an existing database file without creating it.
`FrayManager::setApplicationStateFolder(directory)` configures the Engine's
state base folder before initialization. After initialization,
`FrayManager::openApplicationState()` opens the selected or default database,
after which `set`, `get`, `openState`, and `state` operate on application state.
The file manager's exclusive lock prevents another Engine
from opening the same application database concurrently.

Supported values are strings, signed 64-bit integers, finite doubles, booleans,
and `StateManager::Binary`. Getters return `STATE_NOT_FOUND` for missing entries,
`STATE_TYPE_MISMATCH` for the wrong type, and `STATE_VALUE_OUT_OF_RANGE` when a
numeric value cannot fit the requested type; their output remains unchanged on
error. Keys and table names must be nonempty and contain no null characters.
Every successful `set` logs the key and complete value at info level, including
binary values as hexadecimal. Text and keys use byte escapes for control and
non-ASCII bytes. Avoid storing secrets in state if logs may be accessible.

## Project files and recovery

`TestProject.fry` is a ZIP archive. Its working folder is `TestProject/`, and
its database is `TestProject/TestProject.sqlite`. If the archive exists and
the folder does not, opening extracts the archive. If neither exists, opening
creates the folder and database. Opening an existing folder uses its name for
the project and creates the database if it is missing. Other project files can
be accessed under the working folder through `project.fileManager().filePath`.

Every time a project with an existing database is opened, Fray first copies the
database to `TestProject/snapshots/TestProject-<yyyymmddhhmmss>.sqlite` (with
`-<#>` added if that name is taken). If the database is about to be adopted under
a new name, the snapshot keeps its old name, and it is taken before the rename.
A project with no database has nothing to snapshot and opens normally. After a
`.fry` has been extracted, the `.fry` is deleted, so only the working folder
exists while the project is open. Closing with packaging on recreates the `.fry`,
snapshots included. With `project.preferences.packageOnClose` off, the working
folder stays and no `.fry` is written.

State changes are written to the working SQLite database immediately. By default,
the working folder remains when the project closes. To create or update the ZIP
archive on close and remove the working folder after it is written successfully,
set the persistent boolean preference:

```cpp
ERR(project.set("project.preferences.packageOnClose", true));
```

Existing projects retain their saved preference. Set it to `false` to leave the
working folder, or use File > Package Project for a one-time packaged close.
When packaging is disabled, an existing
archive is left unchanged, so both copies may exist and require conflict
resolution the next time the project is opened.

Call `project.close()` explicitly and inspect `project.closeStatus()` for the result.
It queues the close instead of waiting for packaging. If archiving fails, the working folder is retained and
closing can be retried. If cleanup fails, the archive is preserved and closing
can be retried to remove the remaining folder without rewriting the archive.
For safety, cleanup refuses filesystem roots, home directories, the current
working directory or its ancestors. Packaging also includes and removes a
project's `.git` directory with the rest of the working folder.
`app.closeProject(name)` queues a close and removes the project from the manager
on success. Inspect `app.closeStatus(name)` for its pending or completed result;
the completed status remains available after removal until that path is reopened.
Use a full path when multiple recorded closes have the same project name.
`app.close()` queues all open projects and reports its aggregate result through
`app.closeAllStatus()`. It includes projects already closing without queuing
another close; repeated calls while pending add newly open projects to the same
batch. `app.requestShutdown()` requests shutdown without joining workers.
`app.advanceShutdown()` advances its local state and `app.shutdownPhase()` reports
whether it is running, stopping, or ready; the Engine drives this from its own
timer. A repeated shutdown request retries failed closes. Keep the manager and its
dependencies alive until it reports ready, then call `app.shutdown()` for
final local cleanup. Destroying a manager early invokes a safety fallback that can
block while its local workers finish; destructors cannot report close errors to
the caller. Keep a standalone project alive
until its close completes. References to a project or
state manager must not be used after its owner is closed or removed.

If both the archive and matching folder exist, the completed opening status reports
`PROJECT_CONFLICT` by default. Ask the user which copy to open, then retry with
`fray::files::ConflictChoice::Archive` or `ConflictChoice::Folder`. The archive
choice renames the working folder to an available name such as `TestProject-unselected-1/`
and extracts the archive into `TestProject/`. The folder choice renames the
archive to an available name such as `TestProject-unselected-1.fry` and opens the original
folder. Fray adjusts the database filename and SQLite sidecars if present in the
renamed folder or a readable ZIP; stored state values remain unchanged. An
unreadable ZIP is set aside unchanged. Neither existing folders nor archives are overwritten. The engine's
current startup prompts for this choice when opening `TestProject.fry`.

A `.lock` sidecar named after the project (such as `TestProject.lock`) prevents
simultaneous opens by cooperating Fray processes and is removed when its lock is
released. A crash or forced termination may leave a stale lock file;
it can be removed when no Fray process is using the project. Do not delete a
lock while a project is open. Do not modify a project's
files externally while it is open, other than renaming the working folder or
database as described below. ZIP extraction rejects unsafe paths and
symbolic links, and archiving refuses symbolic links.

### Project names and renaming

The file name is the source of truth for the project name. When a project opens
and `project.info.name` differs from the `.fry` / working-folder name, `project.info.name`
is updated and the database is renamed to `<name>.sqlite`. If `<name>.sqlite`
is missing, Fray looks at the other `.sqlite` files in the folder. Only files
containing the current `fray_state_<hex>` table count as Fray databases; others
are ignored and left untouched.

- No candidate: a new database is created.
- One candidate: it is renamed to `<name>.sqlite`.
- Several candidates: the opening status reports `DATABASE_CONFLICT` and the project
  remains in its opening state. Call `app.databaseCandidates(name)`, then
  `app.resolveDatabase(name, DatabaseChoice::use(candidate))` or
  `DatabaseChoice::create()`, or `app.cancelProject(name)` (which removes a
  folder that was extracted only for the choice). These calls return when the
  action is queued; `app.openingDecisionStatus(path)` reports the latest action
  and its result once it finishes. Use the project's folder or archive path.

Setting `project.info.name` while a project is open
(`project.set("project.info.name", "NewName")`) requests a rename of the working
folder, the database (and sidecars), the `.lock` file and, if present, the
existing `.fry` file, and keeps the project registered under its new name.
For managed projects this returns when the rename is queued; inspect
`project.renameStatus()` for the eventual result. A close queued during a rename
follows it after the project log is resumed. Standalone projects rename
synchronously. Names must be a single path component and may not end in `.fry`.
If a target already exists the rename fails and nothing changes. A log-session
reopen failure is also reported as a rename failure, even if the files moved.

### Watching files and threads

Each `ProjectManager` has a `watch::FileWatcher`
([`utilities/file_watcher.hpp`](Engine/fray/utilities/file_watcher.hpp)) that
compares snapshots of the working folder once a second and reports `Added`,
`Removed`, `Renamed` (matched by inode / file index) and `Modified` changes.
Subscribers register a filter and a handler with `subscribe`. The polling
thread only queues events; `dispatch()` runs handlers on the thread that calls
it, which for a managed project is the project's own thread, under the project's
lock. `hold()` pauses polling while the owner changes files itself.

The first use is name tracking: renaming the working folder while Fray runs
updates the database file, lock and `project.info.name`; renaming the database
updates the folder, lock and `project.info.name`. If both are renamed, the folder
name wins. State databases are closed and reopened around each rename. Other
files in the folder can be edited freely. On macOS and Linux the OS allows
renaming open files, so renames are detected and followed; on Windows the OS
blocks renaming a folder that contains open files.

The [thread API](Engine/fray/threads/thread.hpp) shares one `ThreadManager` per
Engine process. Each subsystem stops and joins its own workers. After IPC and
application shutdown, `main` calls `fray::threads::stopAll()` and
`fray::threads::joinAll()` for any remaining workers. Every project
gets its own thread and task queue: `openProject` returns when the work is queued,
so several projects can load at once. `openingStatus(path)` holds the latest
result after the project worker finishes. A
project registers additional threads (such as its file watcher) with
`registerThread`, and its own thread stays alive until they have all ended.
`FrayManager`'s own methods are meant to be driven from one controlling thread;
`ProjectManager` and `StateManager` methods are internally synchronized.

Plug-in loading does not yet automatically create state objects.
Undo/redo and grouped transactions are not implemented; only the history
storage layer exists (see Layout persistence).

## Documentation

The documentation site is rebuilt from the code by the `Documentation` GitHub Actions workflow (`.github/workflows/docs.yml`) on every push to `main` and published to GitHub Pages. It has four parts:

- **Engine reference** from Doxygen's C++ extraction (`Doxyfile`) and authored reference sidecars in `tools/docs/reference/`.
- **Electron reference** from the JSDoc comments in `Electron/main`, `renderer` and `shared` (`Electron/typedoc.json` uses `Electron/tsconfig.docs.json` to include all three; TypeDoc runs through `tools/docs` because it does not yet support the TypeScript version Electron uses).
- **Message protocol** and **test index** pages, plus the landing page, from `tools/docs/build_docs.mjs`.
- The generated test index in the Tests section below, which the workflow refreshes and commits.

To build it locally, from the repository root (needs Doxygen, for example `brew install doxygen`):

```sh
doxygen Doxyfile
npm --prefix tools/docs install   # first time only
npm --prefix tools/docs run typedoc
node tools/docs/build_docs.mjs --readme
open docs-build/index.html
```

Keep C++ reference prose in the matching JSON sidecar under `tools/docs/reference/`; Doxygen extracts declarations and source locations, while existing source comments remain a fallback during the file-by-file migration. Document TypeScript functions with JSDoc `@param`/`@returns`. Protocol comments in `Schemas/fray.proto` become the protocol page.
In the developer portal, use the type filter on reference pages to narrow their linked entries; pages without linked entries show a disabled filter.
Getting Started guides render the README's Markdown, including paragraphs, lists, and code blocks.
Doxygen references in C++ descriptions link to their matching portal pages when available.

## Tests

### Test index

<!-- docs:tests:start -->
| Test | Kind | How to run |
| --- | --- | --- |
| `tests/application_dispatch_link_test.cpp` | C++ | build command in the README test section |
| `tests/application_dispatch_test.cpp` | C++ | build command in the README test section |
| `tests/application_style_test.cpp` | C++ | build command in the README test section |
| `tests/basic_components_test.js` | Node | `node --experimental-strip-types --test tests/basic_components_test.js` |
| `tests/close_project_test.cpp` | C++ | build command in the README test section |
| `tests/console_animation_test.js` | Node | `node --experimental-strip-types --test tests/console_animation_test.js` |
| `tests/console_columns_test.js` | Node | `node --experimental-strip-types --test tests/console_columns_test.js` |
| `tests/console_filter_test.js` | Node | `node --experimental-strip-types --test tests/console_filter_test.js` |
| `tests/console_hub_test.js` | Node | `node --experimental-strip-types --test tests/console_hub_test.js` |
| `tests/console_list_test.cpp` | C++ | build command in the README test section |
| `tests/console_scroll_test.js` | Node | `node --experimental-strip-types --test tests/console_scroll_test.js` |
| `tests/console_selection_test.js` | Node | `node --experimental-strip-types --test tests/console_selection_test.js` |
| `tests/documentation_portal_test.js` | Node | `node --experimental-strip-types --test tests/documentation_portal_test.js` |
| `tests/engine_log_sink_test.cpp` | C++ | build command in the README test section |
| `tests/file_manager_test.cpp` | C++ | build command in the README test section |
| `tests/frame_builder_test.cpp` | C++ | build command in the README test section |
| `tests/history_step_test.cpp` | C++ | build command in the README test section |
| `tests/history_test.cpp` | C++ | build command in the README test section |
| `tests/ipc_test.js` | Node | `node --experimental-strip-types --test tests/ipc_test.js` |
| `tests/layout_model_test.js` | Node | `node --experimental-strip-types --test tests/layout_model_test.js` |
| `tests/log_format_output_test.cpp` | C++ | build command in the README test section |
| `tests/log_functions_test.cpp` | C++ | build command in the README test section |
| `tests/log_hub_test.js` | Node | `node --experimental-strip-types --test tests/log_hub_test.js` |
| `tests/log_store_test.cpp` | C++ | build command in the README test section |
| `tests/new_project_test.cpp` | C++ | build command in the README test section |
| `tests/outgoing_router_test.cpp` | C++ | build command in the README test section |
| `tests/outgoing_router_test.js` | Node | `node --experimental-strip-types --test tests/outgoing_router_test.js` |
| `tests/project_closing_hub_test.js` | Node | `node --experimental-strip-types --test tests/project_closing_hub_test.js` |
| `tests/project_log_queue_test.cpp` | C++ | build command in the README test section |
| `tests/project_restoration_test.cpp` | C++ | build command in the README test section |
| `tests/prompt_client_test.js` | Node | `node --experimental-strip-types --test tests/prompt_client_test.js` |
| `tests/prompt_engine_test.cpp` | C++ | build command in the README test section |
| `tests/receipt_test.js` | Node | `node --experimental-strip-types --test tests/receipt_test.js` |
| `tests/rename_test.cpp` | C++ | build command in the README test section |
| `tests/renderer_ipc_test.js` | Node | `node --experimental-strip-types --test tests/renderer_ipc_test.js` |
| `tests/renderer_message_handler_test.js` | Node | `node --experimental-strip-types --test tests/renderer_message_handler_test.js` |
| `tests/renderer_schema_test.js` | Node | `node --experimental-strip-types --test tests/renderer_schema_test.js` |
| `tests/scrubbing_value_test.js` | Node | `node --experimental-strip-types --test tests/scrubbing_value_test.js` |
| `tests/shutdown_queue_test.cpp` | C++ | build command in the README test section |
| `tests/startup_transition_test.cpp` | C++ | build command in the README test section |
| `tests/state_manager_link_test.cpp` | C++ | build command in the README test section |
| `tests/store_test.cpp` | C++ | build command in the README test section |
| `tests/style_clipboard_test.js` | Node | `node --experimental-strip-types --test tests/style_clipboard_test.js` |
| `tests/system_fonts_test.cpp` | C++ | build command in the README test section |
| `tests/typedoc_internals_test.js` | Node | `node --experimental-strip-types --test tests/typedoc_internals_test.js` |
| `tests/window_settings_test.js` | Node | `node --experimental-strip-types --test tests/window_settings_test.js` |
<!-- docs:tests:end -->

### Running the tests

The engine requires SQLite and libzip (for example, Homebrew `sqlite` and
`libzip` on macOS, or the corresponding vcpkg packages on Windows). On macOS,
run the storage tests in a new temporary directory:

```sh
test_dir="$(mktemp -d)"
g++ -std=c++17 -IEngine -I/opt/homebrew/include tests/store_test.cpp tests/state_manager_link_test.cpp -L/opt/homebrew/lib -lsqlite3 -lzip -o "$test_dir/store-test"
"$test_dir/store-test" "$test_dir/state.fry" "$test_dir/legacy.fry"
g++ -std=c++17 -IEngine -I/opt/homebrew/include tests/file_manager_test.cpp -L/opt/homebrew/lib -lsqlite3 -lzip -o "$test_dir/file-manager-test"
"$test_dir/file-manager-test" "$test_dir"
g++ -std=c++17 -IEngine -I/opt/homebrew/include tests/rename_test.cpp -L/opt/homebrew/lib -lsqlite3 -lzip -pthread -o "$test_dir/rename-test"
mkdir "$test_dir/rename" && "$test_dir/rename-test" "$test_dir/rename"
g++ -std=c++17 -IEngine -IEngine/build/generated -I/opt/homebrew/include $(pkg-config --cflags protobuf) tests/application_dispatch_test.cpp tests/application_dispatch_link_test.cpp Engine/build/generated/fray.pb.cc -L/opt/homebrew/lib $(pkg-config --libs protobuf) -lsqlite3 -lzip -pthread -o "$test_dir/application-dispatch-test"
mkdir "$test_dir/dispatch" && "$test_dir/application-dispatch-test" "$test_dir/dispatch"
g++ -std=c++17 -IEngine -IEngine/build/generated -I/opt/homebrew/include $(pkg-config --cflags protobuf) tests/history_test.cpp Engine/build/generated/fray.pb.cc -L/opt/homebrew/lib $(pkg-config --libs protobuf) -lsqlite3 -lzip -pthread -o "$test_dir/history-test"
mkdir "$test_dir/history" && "$test_dir/history-test" "$test_dir/history"
```

The application-dispatch and history tests use the protobuf files generated by the Engine build.

To test Engine log capture, persistence, and shutdown, run the lifecycle cases in separate
processes so each one gets a fresh process-lifetime `LogManager`:

```sh
g++ -std=c++17 -IEngine -IEngine/build/generated -I/opt/homebrew/include $(pkg-config --cflags protobuf) tests/engine_log_sink_test.cpp Engine/build/generated/fray.pb.cc -L/opt/homebrew/lib $(pkg-config --libs protobuf) -lsqlite3 -lzip -pthread -o "$test_dir/engine-log-test"
mkdir "$test_dir/log-manager"
"$test_dir/engine-log-test" "$test_dir/log-manager"
"$test_dir/engine-log-test" --state-failure "$test_dir/state-failure"
"$test_dir/engine-log-test" --server-failure "$test_dir/server-failure"
"$test_dir/engine-log-test" --shutdown-fallback "$test_dir/shutdown-fallback"
```

To test the installed-font scan (the Engine reads it during startup and the loading screen waits for it) on macOS:

```sh
g++ -std=c++17 -IEngine tests/system_fonts_test.cpp -framework CoreFoundation -framework CoreText -o "$test_dir/fonts-test" && "$test_dir/fonts-test"
```

To test startup milestones with those same generated files:

```sh
g++ -std=c++17 -IEngine -IEngine/build/generated -I/opt/homebrew/include $(pkg-config --cflags protobuf) tests/startup_transition_test.cpp Engine/build/generated/fray.pb.cc -L/opt/homebrew/lib $(pkg-config --libs protobuf) -lsqlite3 -lzip -pthread -o "$test_dir/startup-test"
"$test_dir/startup-test"
"$test_dir/startup-test" --early-frame
"$test_dir/startup-test" --slow-fonts
"$test_dir/startup-test" --stop-during-fonts
"$test_dir/startup-test" --readiness-order
"$test_dir/startup-test" --local-errors
"$test_dir/startup-test" --failed
"$test_dir/startup-test" --failed-during-intro
"$test_dir/startup-test" --stalled
"$test_dir/startup-test" --late-loading
"$test_dir/startup-test" --slow-main
FRAY_TEST_STARTUP_ENGINE="$test_dir/startup-test" node --test --test-name-pattern='real Engine milestones drive' tests/renderer_ipc_test.js
```

The Electron integration test uses the built Main in `Electron/dist-electron`;
set `FRAY_TEST_ELECTRON_MAIN` to a different built `main.js` if needed.
