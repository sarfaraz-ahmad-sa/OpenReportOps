# @openreportops/cli

Command-line interface, installed as the `openreportops` binary.

## Commands

| Command                                             | Purpose                                                       |
| --------------------------------------------------- | ------------------------------------------------------------- |
| `inspect <file>`                                    | Analyze one report: structure, dependencies, findings.        |
| `inventory [directory]`                             | List every readable report under a directory with its counts. |
| `validate <file> [--schema <file>]`                 | Validate, optionally against a schema snapshot.               |
| `compare <left> <right>`                            | Report what changed between two reports.                      |
| `document <file> [--format markdown\|json]`         | Generate documentation.                                       |
| `dependencies <file>`                               | Print the dependency graph.                                   |
| `database snapshot`                                 | Capture a read-only schema snapshot.                          |
| `database verify <file> --schema <file>`            | Check a report against a snapshot.                            |
| `migration assess <file> [--target power-bi\|ssrs]` | Assess migration readiness.                                   |

Only commands with a working implementation are registered. A `--help` that listed a command that does
nothing would be worse than a shorter list, because a user would trust it.

## Exit codes

| Code | Meaning                                                                               |
| ---- | ------------------------------------------------------------------------------------- |
| 0    | Success, and nothing wrong was found.                                                 |
| 1    | The command ran and found error-severity problems.                                    |
| 2    | The arguments were wrong.                                                             |
| 3    | The command could not run: unreadable input, unsupported format, or a resource limit. |

`1` and `3` are deliberately distinct. A CI job legitimately needs to tell "the report has problems" from
"the tool could not run", and collapsing them would make a broken invocation look like a finding. Both are
asserted by tests against the real binary.

## Streams

**`--json` output is the only thing on stdout.** Progress, warnings, and failures go to stderr, so a script
that pipes stdout receives parseable JSON even when something went wrong along the way. This is asserted by
tests that parse stdout directly.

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

The password is read from the environment variable you name, never from an argument, so it does not appear
in shell history or in a process listing.

## Notes

- **Honest output.** `inspect` prints which areas were _not_ read, and `validate` warns on stderr when no
  schema was supplied. Both exist so an empty list is never read as "none" and "no errors" is never read as
  "the database was verified".
- **Bounded.** Every walk and every read is bounded by depth, file count, and file size, configurable with
  `--max-depth`, `--max-files`, and `--max-file-size`. A limit that is hit is a failure, not a truncated
  result.
- **Local.** Nothing is uploaded. A database connection is opened only by a `database` command.
- **No editing.** Editing is read-only-absent by design here: the only write-capable path is the Crystal
  bridge, which needs a licensed Windows runtime, and applying an edit is the user's decision.
