# @openreportops/mcp-server

Model Context Protocol server that exposes OpenReportOps to AI assistants.

## Install and run

```bash
openreportops-mcp --root /path/to/your/reports
```

The server is scoped to one root at start-up. Every path a client supplies is resolved against it and
rejected if it escapes. There is no option to widen this at run time, because a server that could be
talked into reading any file would be a liability to run.

### Claude Code

```bash
claude mcp add openreportops -- npx -y @openreportops/mcp-server --root /path/to/your/reports
```

### Other clients

```json
{
  "mcpServers": {
    "openreportops": {
      "command": "npx",
      "args": ["-y", "@openreportops/mcp-server", "--root", "/path/to/your/reports"]
    }
  }
}
```

See [docs/claude-code.md](../../docs/claude-code.md), [docs/claude-desktop.md](../../docs/claude-desktop.md),
[docs/copilot.md](../../docs/copilot.md), and [docs/cursor.md](../../docs/cursor.md).

## Tools

Twenty read-only tools across five groups:

| Group         | Tools                                                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery     | `report_list`, `report_inventory`                                                                                                                                                                         |
| Inspection    | `report_inspect`, `report_get_metadata`, `report_get_fields`, `report_get_formulas`, `report_get_parameters`, `report_get_tables`, `report_get_sections`, `report_get_objects`, `report_get_dependencies` |
| Validation    | `report_validate`, `report_verify_database`, `report_check_dependencies`                                                                                                                                  |
| Comparison    | `report_compare`, `report_diff`                                                                                                                                                                           |
| Documentation | `report_document`, `report_export_analysis`                                                                                                                                                               |
| Migration     | `report_migration_assess`, `report_migration_document`                                                                                                                                                    |

## Resources and prompts

Resources: `openreportops://capabilities`, `openreportops://limits`, `openreportops://formats`.

Prompts: `explain-report`, `find-missing-fields`, `explain-formulas`, `compare-versions`,
`map-dependencies`, `plan-safe-edit`, `plan-migration`. Each prompt instructs the assistant to state what
was actually read, so an answer cannot claim more than the analysis supports.

## What this server will not do

- **No write tools.** Every tool is read-only, and each declares `readOnlyHint`. Editing a Crystal report
  needs a licensed Windows runtime, and applying an edit is the user's decision.
- **No HTTP transport.** Streamable HTTP would need an authentication and authorisation model this
  project has not implemented. Shipping it without one would widen the attack surface for no benefit, so
  stdio is the only transport and a test asserts no HTTP listener exists.
- **No stack traces.** A failure is a code and a sentence. A report with problems is a _successful_ call;
  only a tool that could not run is marked as an error.
- **No overstated answers.** Every result that summarises an area carries its coverage flag, so an empty
  list is never confused with "the report has none", and a validation result states which checks ran.

## Verified

The server is driven by the official SDK client in the test suite, over both an in-memory transport and a
real stdio child process. Twenty tools, three resources, and seven prompts are listed and called.
