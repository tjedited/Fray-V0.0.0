# External C++ reference documentation

The portal builds C++ signatures, source locations and reference links from Doxygen's
code extraction. Keep authored API prose here instead of in C++ source comments.
Existing source comments remain the fallback until their content is moved here, so
the migration can happen one source file at a time.

Create one JSON file for each documented source file, mirroring its repository path
under this directory and adding `.json`. For example,
`Engine/main.cpp.json` documents `Engine/main.cpp`.

Each file contains a `symbols` array. Identify entries by their exact Doxygen symbol
title and kind (`function`, `class`, `file`, and so on). Overloaded symbols also need
the exact generated signature. Only include the fields being moved; omitted fields
continue to come from source comments during the transition.

```json
{
  "symbols": [
    {
      "symbol": "main",
      "kind": "function",
      "description": "Starts the Engine and coordinates its shutdown.",
      "sections": [
        {
          "title": "Return value",
          "body": "The error from startup or normal shutdown."
        }
      ],
      "parameters": [
        {
          "name": "argc",
          "detail": "Number of command-line arguments."
        }
      ]
    }
  ]
}
```

Supported fields are `description`, `sections` and `parameters`. Sections use the
portal's usual `title` and `body` fields, with optional `code`, `language` and
`format` (`markdown`). Parameter entries replace only the matching parameter's
description. The generator fails on unknown symbols, ambiguous overloads, unknown
parameters, duplicate entries or invalid data rather than silently dropping docs.
Use `[label](ref:Exact symbol title)` in descriptions or Markdown sections to link
to another reference entry. For overloaded symbols, add `|Exact generated signature`
after the title. The generator resolves the target and rejects missing or ambiguous
references.

The generated reference is rebuilt in CI by the existing documentation workflow;
no separate publishing step is needed.
