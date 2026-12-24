#!/usr/bin/env bash
set -euo pipefail
FRONTEND="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$FRONTEND/../../.." && pwd)"
cd "$ROOT"
# Run after the original documentation steps. Keep all original reference pages.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Use existing Doxyfile, requesting extra XML only for this build.
{ cat Doxyfile; printf '\nGENERATE_XML = YES\nXML_OUTPUT = %s/xml\nGENERATE_HTML = NO\n' "$tmp"; } | doxygen -
# Keep existing TypeDoc HTML, emit structured JSON for the portal separately.
npm --prefix tools/docs run typedoc -- --excludePrivate false --plugin "$FRONTEND/typedoc-internals.mjs" --json "$tmp/typedoc.json"
python3 "$FRONTEND/generate.py" --root "$ROOT" --xml "$tmp/xml" --typedoc "$tmp/typedoc.json" \
  --reference-docs "$ROOT/tools/docs/reference"
cd "$FRONTEND"
# Use the lockfile if created during local install; otherwise bootstrap it.
if [[ -f package-lock.json ]]; then npm ci; else npm install; fi
npm run build
cd "$ROOT"
[[ -f docs-build/index.html && -f "$FRONTEND/dist/index.html" ]]
cp docs-build/index.html docs-build/legacy.html
cp -R "$FRONTEND/dist/." docs-build/
printf 'Fray portal merged into docs-build. Original references remain available.\n'
