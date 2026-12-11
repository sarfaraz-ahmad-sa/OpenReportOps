# MCP tools, resources, and prompts

OpenReportOps exposes its engine to AI assistants through the official Model Context Protocol
TypeScript SDK. The MCP server is a thin, well-typed facade over the engine: business logic lives
in `packages/`, so the CLI and the MCP server cannot drift apart.

This document is generated from the running server, so it cannot describe a tool that does not
exist. Regenerate it rather than editing it by hand.

## Transports

- **stdio** — the only transport. Start the server with `--root <directory>`.
- **Streamable HTTP** — deliberately absent. It would need an authentication and authorisation
  model this project has not implemented, and shipping it without one would widen the attack
  surface for no benefit. A security test asserts no HTTP listener exists.

## Tool contract

Every tool satisfies all of the following, and each is enforced by a test rather than by
convention:

1. Input is validated with a Zod schema. A bad argument never reaches the tool body.
2. Every path is resolved against the analysis root and rejected if it escapes it.
3. The result is returned both as `structuredContent` and as a text block, since many clients
   surface only text.
4. No stack trace, absolute path, connection string, or secret is ever returned. A failure is a
   stable code and a sentence.
5. A report with validation problems is a _successful_ call. Only a tool that could not run is
   marked `isError`, so a model is not taught to retry something that worked.
6. A result that summarises an area carries its `coverage` flag, so an empty list cannot be
   mistaken for "the report has none".
7. A validation result carries its `scope`, so "no errors" cannot be read as "the database was
   verified".

## Tools (20)

`*` marks a required argument.

| Tool                        | Arguments                           | What it does                                                                                                                                                                                                                              |
| --------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report_check_dependencies` | `path`*                             | Dependency health only: circular references, unresolved references, and undeclared dependencies.                                                                                                                                          |
| `report_compare`            | `left`_, `right`_                   | Structural difference between two reports: added, removed, and changed fields, formulas, parameters, tables, sections, objects, groups, and sorts, with the changed attribute named.                                                      |
| `report_diff`               | `left`_, `right`_                   | Same as report_compare. Use whichever name the client expects.                                                                                                                                                                            |
| `report_document`           | `path`*, `format`                   | Render a report as Markdown or JSON. The output is deterministic, so regenerating it produces no diff when nothing changed.                                                                                                               |
| `report_export_analysis`    | `path`*, `schema`, `checkDataTypes` | Everything about one report in a single response: the analysis document, the validation scope and summary, and the migration assessment summary.                                                                                          |
| `report_get_dependencies`   | `path`*                             | The dependency graph: tables, fields, formulas, parameters, sections, and subreports, plus any circular dependency. Use this to answer "what does this report need?"                                                                      |
| `report_get_fields`         | `path`*                             | Database fields bound to the report, with their data type and source column when known.                                                                                                                                                   |
| `report_get_formulas`       | `path`*                             | Formula and expression text. The text is returned as inert data: OpenReportOps never evaluates it. Explain or translate it, but do not assume it has been run.                                                                            |
| `report_get_metadata`       | `path`*                             | Format, format version, provenance, and any format-specific metadata for one report.                                                                                                                                                      |
| `report_get_objects`        | `path`*                             | Objects placed in sections, with position, size, font, and the field they are bound to, including conditional formatting formulas.                                                                                                        |
| `report_get_parameters`     | `path`*                             | Declared parameters with kind, type, and requiredness. Only the presence of a default value is reported, never the value itself, because a default can contain customer data.                                                             |
| `report_get_sections`       | `path`*                             | Sections, groups, and record sorts: the report layout structure rather than its data.                                                                                                                                                     |
| `report_get_tables`         | `path`*                             | Tables, views, and command objects the report reads, with their columns when the source reported them.                                                                                                                                    |
| `report_inspect`            | `path`*                             | Full analysis of one report: metadata, counts per area, coverage, and the dependency graph. Coverage tells you which areas were actually read, so an empty list is never mistaken for "the report has none".                              |
| `report_inventory`          | `directory`                         | Counts of fields, parameters, formulas, and subreports for every readable report under a directory.                                                                                                                                       |
| `report_list`               | `directory`                         | List the report definitions OpenReportOps can read under a directory. Reports it cannot read are skipped, and the walk is bounded by depth, file count, and file size.                                                                    |
| `report_migration_assess`   | `path`*, `target`                   | Assess what it would take to move a report to Power BI, SSRS, or an unspecified target. Separates concepts the target has no equivalent for from mechanical work, and reports an `unknown` effort when part of the report was never read. |
| `report_migration_document` | `path`*, `target`                   | Render a migration assessment as a Markdown document suitable for sharing with a team.                                                                                                                                                    |
| `report_validate`           | `path`*, `schema`, `checkDataTypes` | Validate a report, optionally against a schema snapshot. The result always includes a `scope` field saying which checks ran, so "no errors" must never be reported as "the database was verified" when no schema was supplied.            |
| `report_verify_database`    | `path`*, `schema`, `checkDataTypes` | Compare a report against a schema snapshot for missing tables and columns. Returns `checked: false` with a reason when no snapshot was supplied, rather than an empty finding list that reads as a pass.                                  |

## Resources (3)

Resource URIs are names the server resolves, not paths, so a client cannot use a resource to probe
the file system.

| URI                            | Contents                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `openreportops://capabilities` | The adapters this server has loaded and the capability flags each one declares. A flag of false means the area is not extracted for that format, not that the report lacks it. |
| `openreportops://formats`      | Formats OpenReportOps recognises, including ones it deliberately does not parse, so a refusal can be explained rather than guessed at.                                         |
| `openreportops://limits`       | The bounds this server enforces on every operation. Exceeding one produces a clear failure rather than a partial result.                                                       |

## Prompts (7)

Prompts are advisory text. Each one instructs the assistant to check the coverage field before
asserting anything about an area and to say when a check did not run, because the failure mode this
project exists to prevent is a confident answer about a report nobody verified.

| Prompt                | Arguments        | Use                                                                             |
| --------------------- | ---------------- | ------------------------------------------------------------------------------- |
| `compare-versions`    | `left`, `right`  | Explain what changed between two reports and whether it matters.                |
| `explain-formulas`    | `path`           | Explain what each formula does, in dependency order.                            |
| `explain-report`      | `path`           | Summarise a report in plain language for someone who has to maintain or use it. |
| `find-missing-fields` | `path`           | Check a report against a schema snapshot and explain what is broken.            |
| `map-dependencies`    | `path`           | Describe everything a report depends on internally and externally.              |
| `plan-migration`      | `path`, `target` | Plan moving a report to Power BI or SSRS.                                       |
| `plan-safe-edit`      | `path`, `change` | Plan a change to a report and identify everything it would affect.              |

## Client setup

| Client         | Guide                                  |
| -------------- | -------------------------------------- |
| Claude Code    | [claude-code.md](claude-code.md)       |
| Claude Desktop | [claude-desktop.md](claude-desktop.md) |
| GitHub Copilot | [copilot.md](copilot.md)               |
| Cursor         | [cursor.md](cursor.md)                 |

## Example

```json
{
  "mcpServers": {
    "openreportops": {
      "command": "npx",
      "args": ["-y", "@openreportops/mcp-server", "--root", "/absolute/path/to/reports"]
    }
  }
}
```

`--root` is required and has no default. A server that defaulted to the working directory could
expose whatever happened to be there, so the root is a decision the operator makes once, at
start-up.
