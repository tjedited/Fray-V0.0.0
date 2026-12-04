# Fray documentation interface prototype

Copy the `frontend` directory into `Fray-V0.0.0/tools/docs/`. This is an isolated React + TypeScript + Vite project and does not modify the production documentation workflow.

```sh
cd tools/docs/frontend
npm install
npm run dev
```

Open the local URL printed by Vite. To check a production build, run `npm run build` and `npm run preview`. The build goes to `frontend/dist`, not `docs-build`. Vite uses a relative base and the site uses hash navigation for static hosting at either a root domain or a GitHub Pages subpath. It does not load external fonts or CDNs.

Generating the portal also requires the locked Electron dependencies (`npm --prefix Electron ci --ignore-scripts`) so TypeDoc can resolve the project's actual types.

- `src/theme.css`: design tokens, dark and light themes, layout, responsive styles.
- `src/App.tsx`: navigation shell, search, reference views and overview.
- `src/data.ts`: typed sample documentation. None of the sample API signatures have been verified against the source. Replace these fixtures with normalized generator outputs in the next phase.
- `src/main.tsx`: frontend entry point.

Search with Ctrl/Cmd+K; move through results with arrow keys and Enter; Escape closes the palette. The theme is stored locally when storage is available.

The Reference sidebar follows each page's canonical parent hierarchy. Ancestors of the current page open automatically, and their branches can also be expanded or collapsed manually.
The sidebar uses a wider desktop column for reference names; on narrow screens its drawer stays within the viewport and leaves room to dismiss it.

In the generated reference, C++ struct/class variables, TypeScript interface properties, and Main class properties appear in their parent page's Members section. Search and existing member links navigate to the corresponding member.
Engine header pages link to their classes, structs, typedefs, and functions, including out-of-class function definitions. Nested classes and structs appear under their owning type; each declaration retains its canonical reference page.
TypeDoc `@link` references in descriptions link to generated reference pages or consolidated members when their targets are available.
Main references include non-exported top-level declarations and private class members without changing exports. Resolved signature and parameter types open definitions on click, focus, or delayed hover. External declarations are taken from the installed TypeScript and Node typings where available.

Project State is a manually maintained checklist of Fray features, not a generated inventory. Update `frontend/src/project_features.ts` whenever features or planned work change; split partially implemented capabilities into separate precise items. The page derives its completed/remaining counts, overall and per-group progress bars, collapsible sections, section navigation and searchable feature text from that list. Sections start collapsed; a section link opens its target. Progress describes only the listed items, not overall product completeness.

The Architecture page is maintained in `frontend/architecture.md`; its level-two headings become portal sections. Keep planned capabilities distinct from implemented behavior, and retain the Process boundaries section for the process model.

Core Features describes implemented capabilities. Its five guides are maintained in `frontend/application-management.md`, `frontend/project-management.md`, `frontend/panel-layout-system.md`, `frontend/console.md`, and `frontend/style-theme-editor.md`; level-two headings become sections.

This prototype uses a simple in-memory search and basic demonstration highlighting, not Pagefind or Shiki yet. Do not replace your production docs with the prototype: Doxygen/TypeDoc/Protobuf extraction and full build integration are still pending. The existing workflow remains unchanged.
