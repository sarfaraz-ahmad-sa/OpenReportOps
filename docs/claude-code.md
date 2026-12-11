# Claude Code

OpenReportOps integrates with [Claude Code](https://claude.ai/code) as an MCP server, so Claude can
inspect, validate, compare, and document reporting systems through the engine instead of guessing at file
contents.

## Install

```bash
claude mcp add openreportops -- npx -y @openreportops/mcp-server --root /path/to/your/reports
```

Replace `/path/to/your/reports` with the directory holding the report definitions you want Claude to see.

Restart Claude Code, or start a new session, then confirm the server is connected:

```text
/mcp
```

You should see `openreportops` with twenty tools.

### Installing from source

Until the package is published to npm, point Claude at the built binary:

```bash
git clone https://github.com/sarfaraz-ahmad-sa/OpenReportOps.git
cd OpenReportOps && pnpm install && pnpm build
claude mcp add openreportops -- node "$PWD/apps/mcp-server/dist/main.js" --root /path/to/your/reports
```

Use an absolute path in the registration: Claude Code resolves it from a different working directory.

## The root is a boundary, not a default

`--root` is required, and every path the client supplies is resolved against it and rejected if it escapes.
There is no flag to widen it at run time. That is deliberate: a server that could be talked into reading any
file would be a liability to run, and an assistant that can be persuaded to look elsewhere is not a
boundary at all.

Point it at the narrowest directory that contains your reports. If you only want one report inspected, make
a directory with only that report in it.

## What Claude can do

| Task                                  | Tools it will use                                  |
| ------------------------------------- | -------------------------------------------------- |
| "What is in this report?"             | `report_inspect`, `report_get_metadata`            |
| "Which tables does it need?"          | `report_get_tables`, `report_get_dependencies`     |
| "What do the formulas do?"            | `report_get_formulas`                              |
| "Find anything that no longer exists" | `report_verify_database` (needs a schema snapshot) |
| "What changed between these two?"     | `report_compare`                                   |
| "Write documentation for it"          | `report_document`                                  |
| "How hard is a Power BI migration?"   | `report_migration_assess`                          |

## Prompts

The server registers seven prompts you can invoke:

| Prompt                | Use                                                 |
| --------------------- | --------------------------------------------------- |
| `explain-report`      | Explain a report to someone who has to maintain it. |
| `find-missing-fields` | Check against a schema and explain what is broken.  |
| `explain-formulas`    | Explain each formula in dependency order.           |
| `compare-versions`    | Explain what changed and whether it matters.        |
| `map-dependencies`    | Describe everything a report depends on.            |
| `plan-safe-edit`      | Plan a change and identify what it would affect.    |
| `plan-migration`      | Plan a move to Power BI or SSRS.                    |

## Example session

```text
> /mcp
> Use openreportops to inspect examples/report-definitions/sales-summary.json and tell me
  what would break if we dropped the DiscountCategory column.
```

Claude will call `report_inspect`, then `report_validate` with a schema snapshot if you supply one, and
report which formulas and objects reference that column.

## Reading the answers

Every result carries a `coverage` field saying which areas of the report were actually read, and every
validation result carries a `scope` saying which checks ran. Both exist so that an answer cannot claim more
than the analysis supports:

- If `coverage.formulas` is `false`, the formulas were **not read**. That is not the same as "the report has
  no formulas", and Claude is instructed to say so.
- If `scope.checkedMissingColumns` is `false`, no schema was supplied and the database was **not checked**.
  A clean validation result is not a statement about your database.

If an answer sounds more confident than the evidence, ask which tool produced it and check the corresponding
`coverage` or `scope` field. The prompts tell Claude to be explicit about this, but a field is harder to
misread than prose.

## What it will not do

- **It cannot edit your reports.** Every tool is read-only. Crystal Reports editing needs a licensed Windows
  runtime, and applying an edit is your decision rather than a model's.
- **It cannot reach outside `--root`.**
- **It cannot run SQL.** A schema snapshot is data you supply; the server never opens a database connection.
  Any SQL a model writes in a conversation is for you to review.
- **It will not read a raw `.rpt` file.** Crystal Reports `.rpt` is a proprietary binary container. Export
  the report definition, or run the Windows bridge.

## Troubleshooting

**The server shows as failed in `/mcp`.** Run the command by hand to see the error:

```bash
npx -y @openreportops/mcp-server --root /path/to/your/reports --help
```

**A tool reports `ERR_PATH_REJECTED`.** The path is outside the root. Paths are relative to `--root`, so
`examples/report-definitions/sales-summary.json` works only if that directory is inside it.

**A tool reports `ERR_UNSUPPORTED_FORMAT`.** The file is not a report definition OpenReportOps can read.
See [docs/troubleshooting.md](troubleshooting.md).

**`ERR_LIMIT_EXCEEDED` during inventory.** The walk hit the file limit. Narrow the directory, or raise it
with `--max-files`.
