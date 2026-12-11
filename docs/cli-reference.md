# CLI reference

> **Status: planned.** No command is implemented yet. `apps/cli` is currently a buildable
> workspace member only. This document specifies the intended surface so it can be reviewed
> before implementation, and it will be updated to reflect reality as Phase 4 lands. Nothing
> here should be treated as working behaviour.

The binary is installable as `openreportops`.

## Global options

| Option                    | Description                                                                      |
| ------------------------- | -------------------------------------------------------------------------------- |
| `--json`                  | Emit a machine-readable JSON result instead of human-readable text.              |
| `--output <path>`         | Write output to a file instead of stdout.                                        |
| `--root <dir>`            | Analysis root. Paths are resolved relative to it; traversal outside is rejected. |
| `--max-file-size <bytes>` | Override the per-file size limit.                                                |
| `--max-depth <n>`         | Override the directory recursion limit.                                          |
| `--quiet`                 | Suppress non-essential progress output.                                          |
| `--verbose`               | Include additional diagnostics.                                                  |
| `--no-color`              | Disable ANSI colour, also honoured via `NO_COLOR`.                               |
| `--version`               | Print the version.                                                               |
| `--help`                  | Print help for the command.                                                      |

## Commands

### `openreportops inspect <file>`

Analyzes one report definition and prints its metadata, fields, parameters, formulas,
subreports, data sources, and dependency summary.

```bash
openreportops inspect examples/report-definitions/sales-summary.json
openreportops inspect examples/report-definitions/sales-summary.json --json --output analysis.json
```

### `openreportops inventory <directory>`

Recursively inventories reports under a directory and prints a summary table, subject to the
depth and file-count limits.

```bash
openreportops inventory examples/report-definitions
openreportops inventory . --json --output inventory.json
```

### `openreportops validate <file>`

Validates a report against a schema snapshot and reports missing tables, missing columns,
unresolved references, and dependency cycles.

```bash
openreportops validate report.json --schema examples/sample-schemas/retail.json
```

The output always states which checks ran, so "no errors" is never mistaken for "everything
was verified".

### `openreportops compare <file1> <file2>`

Compares two report definitions and reports added, removed, and changed fields, formulas,
parameters, and dependencies.

```bash
openreportops compare before.json after.json
openreportops compare before.json after.json --json
```

### `openreportops document <file>`

Generates Markdown or JSON documentation for a single report.

```bash
openreportops document sales-summary.json --output docs/sales-summary.md
openreportops document sales-summary.json --json
```

### `openreportops dependencies <file>`

Prints the dependency graph — tables, views, fields, formulas, parameters, and subreport
links — including detected cycles.

```bash
openreportops dependencies sales-summary.json
openreportops dependencies sales-summary.json --json
```

## Exit codes

| Code | Meaning                                                                              |
| ---- | ------------------------------------------------------------------------------------ |
| `0`  | Success; no error-severity findings.                                                 |
| `1`  | Validation or analysis completed and reported error-severity findings.               |
| `2`  | Usage error: unknown command, missing argument, or invalid option value.             |
| `3`  | Operational failure: unsupported format, unreadable file, or a safety limit was hit. |
| `4`  | Internal defect. Reports a bug reference; never prints a raw stack trace by default. |

Diagnostics go to stderr so that `--json` output on stdout stays pipeable.
