# CLI reference

The binary is installed as `openreportops`.

This document is generated from the built binary, so it cannot describe a command that does not
exist. Regenerate it rather than editing it by hand.

## Exit codes

| Code | Meaning                                                                               |
| ---- | ------------------------------------------------------------------------------------- |
| `0`  | Success, and nothing wrong was found.                                                 |
| `1`  | The command ran and found error-severity problems.                                    |
| `2`  | The arguments were wrong.                                                             |
| `3`  | The command could not run: unreadable input, unsupported format, or a resource limit. |

`1` and `3` are deliberately distinct. A CI job legitimately needs to tell "the report has
problems" from "the tool could not run", and collapsing them would make a broken invocation look
like a finding.

## Streams

**With `--json`, stdout carries only JSON.** Progress, warnings, and failures go to stderr, so a
script that pipes stdout receives parseable output even when something went wrong. This is asserted
by tests that parse stdout directly for each command.

Without `--json`, the command's product goes to stdout and everything else to stderr.

## Common options

| Option                    | Description                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--json`                  | Emit JSON instead of human-readable text.                                                             |
| `--output <file>`         | Write the result to a file instead of stdout.                                                         |
| `--root <directory>`      | Analysis root. Paths are resolved against it and cannot escape it. Defaults to the working directory. |
| `--max-file-size <bytes>` | Largest report to read.                                                                               |
| `--max-depth <n>`         | Maximum directory depth for a walk.                                                                   |
| `--max-files <n>`         | Maximum files visited in one walk.                                                                    |
| `--verbose`               | Include additional diagnostics on stderr.                                                             |
| `--quiet`                 | Suppress progress output on stderr.                                                                   |

A limit that is hit is a failure, never a silently truncated result.

## Commands

### openreportops inspect

```text
Usage: openreportops inspect [options] <file>

Analyze one report and print its structure, dependencies, and findings.

Options:
  --json                   Emit JSON instead of human-readable text.
  --output <file>          Write the result to a file instead of stdout.
  --root <directory>       Analysis root. Paths are resolved against it and
                           cannot escape it. (default:
                           "/Users/imac/OpenReportOps")
  --max-file-size <bytes>  Largest report to read.
  --max-depth <n>          Maximum directory depth for a walk.
  --max-files <n>          Maximum files visited in one walk.
  --verbose                Include additional diagnostics on stderr.
  --quiet                  Suppress progress output on stderr.
  -h, --help               display help for command

Examples:
  $ openreportops inspect examples/report-definitions/sales-summary.json
  $ openreportops inspect report.json --json --output analysis.json
```

### openreportops inventory

```text
Usage: openreportops inventory [options] [directory]

List every readable report under a directory with its size.

Options:
  --json                   Emit JSON instead of human-readable text.
  --output <file>          Write the result to a file instead of stdout.
  --root <directory>       Analysis root. Paths are resolved against it and
                           cannot escape it. (default:
                           "/Users/imac/OpenReportOps")
  --max-file-size <bytes>  Largest report to read.
  --max-depth <n>          Maximum directory depth for a walk.
  --max-files <n>          Maximum files visited in one walk.
  --verbose                Include additional diagnostics on stderr.
  --quiet                  Suppress progress output on stderr.
  -h, --help               display help for command

Examples:
  $ openreportops inventory examples/report-definitions
  $ openreportops inventory . --json
```

### openreportops validate

```text
Usage: openreportops validate [options] <file>

Validate a report, optionally against a schema snapshot.

Options:
  --schema <file>     Schema snapshot to check against. Without one, database
                      checks are reported as not performed.
  --check-data-types  Also compare field data types. Off by default; mismatches
                      are often false positives.
  --json              Emit JSON instead of human-readable text.
  --output <file>     Write the result to a file instead of stdout.
  --root <directory>  Analysis root. (default: "/Users/imac/OpenReportOps")
  --verbose           Include additional diagnostics on stderr.
  --quiet             Suppress progress output on stderr.
  -h, --help          display help for command

Examples:
  $ openreportops validate report.json
  $ openreportops validate report.json --schema schema-snapshot.json

Exit codes:
  0  no error-severity findings
  1  error-severity findings
  2  usage error
  3  the report could not be read
```

### openreportops compare

```text
Usage: openreportops compare [options] <left> <right>

Compare two reports and report what changed.

Options:
  --json                   Emit JSON instead of human-readable text.
  --output <file>          Write the result to a file instead of stdout.
  --root <directory>       Analysis root. Paths are resolved against it and
                           cannot escape it. (default:
                           "/Users/imac/OpenReportOps")
  --max-file-size <bytes>  Largest report to read.
  --max-depth <n>          Maximum directory depth for a walk.
  --max-files <n>          Maximum files visited in one walk.
  --verbose                Include additional diagnostics on stderr.
  --quiet                  Suppress progress output on stderr.
  -h, --help               display help for command

Examples:
  $ openreportops compare before.json after.json
  $ openreportops compare v1.json v2.json --json
```

### openreportops document

```text
Usage: openreportops document [options] <file>

Generate Markdown or JSON documentation for a report.

Options:
  --json                   Emit JSON instead of human-readable text.
  --output <file>          Write the result to a file instead of stdout.
  --root <directory>       Analysis root. Paths are resolved against it and
                           cannot escape it. (default:
                           "/Users/imac/OpenReportOps")
  --max-file-size <bytes>  Largest report to read.
  --max-depth <n>          Maximum directory depth for a walk.
  --max-files <n>          Maximum files visited in one walk.
  --verbose                Include additional diagnostics on stderr.
  --quiet                  Suppress progress output on stderr.
  --format <format>        Document format: markdown or json. (default:
                           "markdown")
  -h, --help               display help for command

Examples:
  $ openreportops document report.json --output docs/report.md
  $ openreportops document report.json --format json
```

### openreportops dependencies

```text
Usage: openreportops dependencies [options] <file>

Print the dependency graph for a report.

Options:
  --json                   Emit JSON instead of human-readable text.
  --output <file>          Write the result to a file instead of stdout.
  --root <directory>       Analysis root. Paths are resolved against it and
                           cannot escape it. (default:
                           "/Users/imac/OpenReportOps")
  --max-file-size <bytes>  Largest report to read.
  --max-depth <n>          Maximum directory depth for a walk.
  --max-files <n>          Maximum files visited in one walk.
  --verbose                Include additional diagnostics on stderr.
  --quiet                  Suppress progress output on stderr.
  -h, --help               display help for command

Examples:
  $ openreportops dependencies report.json
  $ openreportops dependencies report.json --json
```

### openreportops database

```text
Usage: openreportops database [options] [command]

Read-only database operations. Nothing here writes to a database.

Options:
  -h, --help               display help for command

Commands:
  help [command]           display help for command
  snapshot [options]       Capture a read-only schema snapshot from a database.
  verify [options] <file>  Check a report against a schema snapshot for missing
                           tables and columns.
```

### openreportops migration

```text
Usage: openreportops migration [options] [command]

Assess what it would take to move a report to another platform.

Options:
  -h, --help               display help for command

Commands:
  assess [options] <file>  Assess migration readiness for a target platform.
  help [command]           display help for command
```

## Examples

```bash
openreportops inspect examples/report-definitions/sales-summary.json
openreportops inventory ./reports --json --output inventory.json
openreportops validate report.json --schema retail-snapshot.json
openreportops compare before.json after.json
openreportops document report.json --output docs/report.md
openreportops dependencies report.json

export OPENREPORTOPS_DB_PASSWORD='...'
openreportops database snapshot --driver sql-server --server sql01 --database Retail \
  --user report_user --password-env OPENREPORTOPS_DB_PASSWORD --output retail-snapshot.json
openreportops database verify report.json --schema retail-snapshot.json
openreportops migration assess report.json --target power-bi --markdown --output plan.md
```
