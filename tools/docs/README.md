# Fray documentation interface prototype

Copy the `frontend` directory into `Fray-V0.0.0/tools/docs/`. This is an isolated React + TypeScript + Vite project and does not modify the production documentation workflow.

```sh
cd tools/docs/frontend
npm install
npm run dev
```

Open the local URL printed by Vite. To check a production build, run `npm run build` and `npm run preview`. The build goes to `frontend/dist`, not `docs-build`. Vite uses a relative base and the site uses hash navigation for static hosting at either a root domain or a GitHub Pages subpath. The site loads Omnium through the configured Adobe Fonts stylesheet.

Generating the portal also requires the locked Electron dependencies (`npm --prefix Electron ci --ignore-scripts`) so TypeDoc can resolve the project's actual types.

- `src/theme.css`: design tokens, dark and light themes, layout, responsive styles.
- `src/App.tsx`: navigation shell, search, reference views and overview.
- `src/data.ts`: typed sample documentation. None of the sample API signatures have been verified against the source. Replace these fixtures with normalized generator outputs in the next phase.
- `src/main.tsx`: frontend entry point.

The header uses `frontend/src/fray-wordmark.svg` for its outlined wordmark and renders the interactive bars separately. The wordmark is masked to follow the current theme.

Search with Ctrl/Cmd+K; move through results with arrow keys and Enter; Escape closes the palette. The theme is stored locally when storage is available.

The Reference sidebar groups Engine declarations under their source files and nested types. Main and Renderer declarations follow their module and type hierarchy, and consolidated members appear under their owning types. Ancestors of the current page open automatically, and branches can also be expanded or collapsed manually.
The sidebar uses a wider desktop column for reference names; on narrow screens its drawer stays within the viewport and leaves room to dismiss it.

In the generated reference, C++ struct/class variables, TypeScript interface properties, and Main class properties appear in their parent page's Members section. Search and existing member links navigate to the corresponding member.
Engine header pages link to their classes, structs, typedefs, and functions, including out-of-class function definitions. Nested classes and structs appear under their owning type; each declaration retains its canonical reference page.
TypeDoc `@link` references in descriptions link to generated reference pages or consolidated members when their targets are available.
Main references include non-exported top-level declarations and private class members without changing exports. Resolved signature and parameter types open definitions on click, focus, or delayed hover. External declarations are taken from the installed TypeScript and Node typings where available.
Protobuf field types and modifiers also open definitions, with links to local message and enum references.

Project State is a manually maintained checklist of Fray features, not a generated inventory. Update `frontend/src/project_features.ts` whenever features or planned work change; split partially implemented capabilities into separate precise items. The page derives its completed/remaining counts, overall and per-group progress bars, collapsible sections, section navigation and searchable feature text from that list. Sections start collapsed; a section link opens its target. Progress describes only the listed items, not overall product completeness.

The Architecture page is maintained in `frontend/architecture.md`; its level-two headings become portal sections. Focus it on architectural design and UX philosophy, and retain the Process boundaries section for the process model. Project State tracks remaining work.

The process narratives are maintained in `frontend/engine.md`, `frontend/electron-main.md` and `frontend/renderer.md`. Their `ref:` links resolve by exact reference title during generation. Each Engine file and class, and each Main and Renderer module and class, should have a narrative link. Sidebar files and modules follow their first narrative reference, then any remaining entries alphabetically. The process narratives are drafts pending the user's rewrite, tracked in Project State.

Pull requests targeting `main` build and verify the generated portal without publishing it or committing the README. Add narrative links and related-code suggestions when introducing documented modules or manager methods; running tests against stale generated data can miss these changes.

Core Features describes implemented capabilities. Its five guides are maintained in `frontend/application-management.md`, `frontend/project-management.md`, `frontend/panel-layout-system.md`, `frontend/console.md`, and `frontend/style-theme-editor.md`; level-two headings become sections.

This prototype uses a simple in-memory search and basic demonstration highlighting, not Pagefind or Shiki yet. The production workflow already extracts Engine references with Doxygen and Electron references with TypeDoc, then merges them into the portal. C++ API prose can be maintained outside source files in `tools/docs/reference/`; existing comments remain as a fallback until each file's documentation is migrated.
