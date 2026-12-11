# GitHub Copilot

OpenReportOps works with Copilot's agent mode where MCP servers are supported. The configuration lives in
your editor, not in the repository, so it is never committed and never shared with a contributor.

## VS Code

Create `.vscode/mcp.json` in your workspace, or add the server to your user settings if you want it
available everywhere.

```json
{
  "servers": {
    "openreportops": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@openreportops/mcp-server", "--root", "${workspaceFolder}/reports"]
    }
  }
}
```

`${workspaceFolder}` is resolved by VS Code, which is why it appears here rather than an absolute path: a
repository that references an analysis root by name travels between machines, and an absolute path does not.

The repository includes [examples/mcp-configurations/vscode-mcp.json](../examples/mcp-configurations/vscode-mcp.json)
with the same content, so you can copy it rather than transcribe it.

### Confirm it loaded

1. Open the Copilot Chat view.
2. Switch to agent mode.
3. Open the tools picker; `openreportops` should be listed with its twenty tools.

## Using it

In agent mode, ask for something concrete:

```text
Inspect examples/report-definitions/sales-summary.json and list every database column it depends on.
```

Copilot will call `report_get_dependencies` and `report_get_tables` and summarise the result.

### Example prompts

- "Inventory the reports under `reports/` and tell me which ones use `dbo.Orders`."
- "Compare `reports/sales-v1.json` with `reports/sales-v2.json` and explain what changed."
- "Generate Markdown documentation for every report in `reports/`."
- "Which of these reports would be hardest to move to Power BI, and why?"

## Why the answers are trustworthy

Every tool result carries a `coverage` field for the areas it read and a `scope` field for the checks it ran.
Copilot is told, through the tool descriptions and the prompt templates, not to claim more than that:

- An area with `coverage: false` was **not read**. It is not empty.
- A validation with `scope.checkedMissingColumns: false` did **not** check your database, whatever its findings.

If a summary reads more confidently than that allows, ask which tool produced it and look at the field.

## Limits to be aware of

- **Read-only.** No tool writes to a report, a database, or your repository.
- **Scoped.** Everything is confined to `--root`; a path outside it is refused.
- **No database connection.** Verification compares against a schema snapshot you supply. Capture one with
  the CLI first:

  ```bash
  openreportops database snapshot --driver sql-server --server sql01 --database Retail \
    --password-env OPENREPORTOPS_DB_PASSWORD --output retail-snapshot.json
  ```

  Then pass the snapshot's contents to `report_validate`. The password is read from your environment and
  never travels to the server or to Copilot.

- **No raw `.rpt` parsing.** Crystal Reports `.rpt` is a proprietary binary container; export the report
  definition instead, or run the Windows bridge.
