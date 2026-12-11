# MCP tools, resources, and prompts

> **Status: planned.** No tool is implemented yet. `apps/mcp-server` is currently a
> buildable workspace member only. This document is the reviewed interface contract for
> Phase 3 and will be updated as tools land.

OpenReportOps exposes its engine to AI assistants through the official Model Context
Protocol TypeScript SDK. Philosophy: the MCP server is a **thin, well-typed facade** over the
engine. Business logic lives in `packages/`, so the CLI and MCP server cannot drift apart.

## Transports

- **stdio** — first-class, implemented in Phase 3.
- **Streamable HTTP** — later, opt-in, and off by default because it widens the attack
  surface beyond the local trust boundary.

## Tool contract rules

Every tool must:

1. Validate its input with a Zod schema and reject unknown or malformed fields.
2. Resolve and validate every path against the configured analysis root.
3. Accept provider-supplied paths as hints only; never trust them.
4. Return a structured payload with a stable shape, plus `diagnostics` where relevant.
5. Never return a stack trace, absolute filesystem path, connection string, or secret.
6. Report honour: state what was checked. An unavailable check is "not checked", never
   "passed".
7. Perform no outbound network call and open no database connection unless the tool is
   explicitly an introspection tool that the user opted into.

## Tools

| Tool                      | Purpose                                 | Key input                               | Output                                          |
| ------------------------- | --------------------------------------- | --------------------------------------- | ----------------------------------------------- |
| `report_inspect`          | Full normalized analysis of one report. | `path`                                  | `ReportDefinition`-shaped summary + diagnostics |
| `report_inventory`        | Inventory reports under a directory.    | `directory`, optional depth/book limits | `ReportInventory`                               |
| `report_get_fields`       | Fields bound to the report.             | `path`                                  | field list + provenance                         |
| `report_get_formulas`     | Formula and expression text.            | `path`                                  | formula list (inert text)                       |
| `report_get_parameters`   | Declared parameters.                    | `path`                                  | parameter list with shape, never values         |
| `report_get_dependencies` | Dependency graph.                       | `path`                                  | nodes, edges, cycles                            |
| `report_validate`         | Validate against a schema snapshot.     | `path`, `schemaId`                      | findings + explicit `scope`                     |
| `report_compare`          | Diff two reports.                       | `leftPath`, `rightPath`                 | `ComparisonReport`                              |
| `report_document`         | Generate documentation.                 | `path`, `format`                        | `GeneratedDocument`                             |
| `report_migration_assess` | Assess migration effort.                | `path`, optional target platform        | `MigrationAssessment`                           |
| `report_export_analysis`  | Export a complete analysis bundle.      | `path`                                  | bundle as JSON text                             |

### Example: `report_get_dependencies`

Input:

```json
{ "path": "examples/report-definitions/sales-summary.json" }
```

Output shape (abridged):

```json
{
  "report": "Sales Summary",
  "nodes": [
    { "id": "table:dbo.Orders", "kind": "table", "label": "dbo.Orders", "resolved": false },
    { "id": "formula:NetTotal", "kind": "formula", "label": "NetTotal", "resolved": true }
  ],
  "edges": [{ "from": "formula:NetTotal", "to": "table:dbo.Orders", "kind": "depends-on" }],
  "cycles": [],
  "diagnostics": []
}
```

## Resources

Read-only context a client can pull without calling a tool:

| URI template                           | Contents                                               |
| -------------------------------------- | ------------------------------------------------------ |
| `openreportops://schema-snapshot/{id}` | A credential-free `SchemaSnapshot`.                    |
| `openreportops://capabilities`         | Registered adapters and their honest capability flags. |
| `openreportops://limits`               | Effective `ResourceLimits`.                            |

Resource URIs are opaque ids, never filesystem paths, so a client cannot use a resource to
probe the host file system.

## Prompts

| Prompt             | Purpose                                                    |
| ------------------ | ---------------------------------------------------------- |
| `explain-report`   | Summarize a report in plain language for a business user.  |
| `migration-plan`   | Produce a migration plan from a `MigrationAssessment`.     |
| `validate-and-fix` | Explain validation findings and propose remediation steps. |

Prompts are advisory text. They must not instruct a model to execute SQL, and any SQL a model
produces is for human review only — OpenReportOps never executes it.

## Security notes specific to MCP

- The MCP server process reads only under its configured root.
- Tool results are size-bounded by the same `ResourceLimits` as the CLI.
- Errors are mapped to `{ code, message }` using the `ErrorCode` vocabulary, with fixed
  messages and no internal detail.
- Write operations are out of scope for v0.1.0. If they are ever added, they must be opt-in
  and confined to an explicitly configured output directory.
