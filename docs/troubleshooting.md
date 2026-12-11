# Troubleshooting

## Diagnosing anything

Every command documents its exit codes, and they are the fastest way to tell what went wrong:

| Code | Meaning                                            | What to check                                        |
| ---- | -------------------------------------------------- | ---------------------------------------------------- |
| 0    | Success, nothing wrong found.                      | —                                                    |
| 1    | The command ran and found error-severity problems. | The findings themselves.                             |
| 2    | The arguments were wrong.                          | `--help`, and the spelling of the option.            |
| 3    | The command could not run.                         | The message on stderr; often the path or the format. |

`--verbose` adds detail on stderr. With `--json`, stdout stays parseable regardless, so a failing command in
a pipeline still produces usable output on stderr.

---

## "No adapter can read this file"

**`ERR_UNSUPPORTED_FORMAT`**

OpenReportOps reads its own versioned JSON report-definition format. It does not read raw Crystal Reports
`.rpt` files, which are a proprietary binary container.

Check what the document declares:

```bash
head -c 200 report.json
```

The `format` field must be `openreportops.report-definition`, and it must appear within the first 8192 bytes
because routing uses a bounded prefix read.

If you have a Crystal report, export the report definition from Crystal Reports and analyze that. See
[docs/crystal-reports.md](crystal-reports.md).

---

## "The path is outside the configured analysis root"

**`ERR_PATH_REJECTED`**

Paths are resolved against the analysis root, not against your current directory. Two common causes:

1. **A relative path that assumes the wrong base.** `reports/sales.json` works only if that directory is
   inside the root. Pass `--root` explicitly:

   ```bash
   openreportops inspect reports/sales.json --root .
   ```

2. **A symlink pointing outside.** A symbolic link _inside_ the root that points outside it is refused, even
   though the path itself looks legitimate. That is deliberate: following one is how a bounded read reaches
   anything on the machine. Copy the file into the root, or widen the root.

For an MCP server, the root is fixed at start-up and cannot be widened at run time.

---

## "The document does not match the report-definition schema"

The specific field is named in the message. The schema is published at
[examples/sample-schemas/report-definition-1.0.json](../examples/sample-schemas/report-definition-1.0.json),
so an editor can validate against it directly.

Note that unknown top-level keys are **ignored and reported**, not rejected: a newer producer can add fields
without breaking an older installation.

---

## "The file is not valid JSON"

A truncated export is the usual cause — a download that stopped early, or a file copied while it was being
written. Check the end of the file:

```bash
tail -c 80 report.json
```

---

## "The file exceeds the ... byte limit"

The default is 32 MiB per file. If the report genuinely is larger:

```bash
openreportops inspect big-report.json --max-file-size 134217728
```

If it is not larger, the file may be a binary that happens to have a `.json` extension. Check the first
bytes:

```bash
head -c 16 report.json | xxd
```

A JSON document starts with `{` (or whitespace then `{`). Anything else is not JSON.

---

## "Inventory stopped after N reports"

**`ERR_LIMIT_EXCEEDED`**

The walk hit `--max-files` (default 10,000) or `--max-depth` (default 32). This is a failure rather than a
truncated list on purpose: a partial inventory presented as complete would be worse than an error, because
you would believe you had seen everything.

Narrow the directory, or raise the limit:

```bash
openreportops inventory reports --max-files 50000 --max-depth 64
```

---

## A validation says "checked tables: no"

**Not an error.** No `--schema` was supplied, so the report was not compared against a database. A clean
result means no _offline_ problem was found; it says nothing about your schema.

Capture a snapshot first:

```bash
openreportops database snapshot --driver sql-server --server sql01 --database Retail \
  --password-env OPENREPORTOPS_DB_PASSWORD --output snapshot.json
openreportops validate report.json --schema snapshot.json
```

---

## A column is reported as missing but it exists

Three possibilities, in order of likelihood:

1. **The snapshot is stale.** Capture it again. A snapshot is a point-in-time document.
2. **The wrong database or schema is in the snapshot.** Check the `database` field, and look at the
   table names. A table in another schema needs qualifying in the report.
3. **The report qualifies the name differently.** The validator matches case-insensitively and normalizes
   bracket, double-quote, and backtick quoting, so `[dbo].[Orders]` and `dbo.Orders` are the same. A genuinely
   different name is a genuine difference.

---

## A data type mismatch is reported

By default it is not. `--check-data-types` turns it on.

When enabled, only a _categorical_ disagreement is reported: a report expecting a number where the schema
holds a date. A `number` field against `decimal(18,2)` is not reported, because a report's notion of a type
is coarse and a mismatch there is usually a false positive. The hint says so, and mentions conversion,
because many reports rely on a formula to convert.

---

## A migration assessment says "unknown"

**This is a finding, not a bug.** It means part of the report was never read, so the assessment cannot know
whether a chart or a cross-tab is present — and therefore cannot honestly estimate the work.

Look at `coverage` in `openreportops inspect`:

```bash
openreportops inspect report.json --json | grep -A 13 coverage
```

An area with `false` was not read. For a Crystal report, that usually means the export did not include it, or
the bridge is not installed. Re-export, or review that area by hand before estimating.

---

## An MCP client shows the server as failed

Run the command by hand — the failure message will be the same one the client saw:

```bash
npx -y @openreportops/mcp-server --root /path/to/reports --help
```

The most common causes:

- **`--root` does not exist.** It is required and is not defaulted, deliberately.
- **A relative path.** MCP clients start the server in a different working directory, so use an absolute
  path.
- **Wrong path to the entry point.** When running from source, `apps/mcp-server/dist/main.js` must be
  absolute, and `pnpm build` must have been run.

If a tool returns `ERR_INTERNAL`, the server caught an unexpected defect rather than leaking a stack trace.
Reproduce it with the equivalent CLI command and `--verbose`.

---

## Crystal Reports: nothing is read from a `.rpt` file

**Expected.** A raw `.rpt` file is not parsed by this project, and there is no flag that changes that.

Options:

1. **Export the report definition from Crystal Reports**, then analyze the export. This works on any platform
   and needs no runtime.
2. **Run the Windows bridge** with a licensed SAP runtime installed, which adds inspection through the SDK.

See [docs/crystal-reports.md](crystal-reports.md) for what each path can and cannot do.

---

## Build and test failures

**`Unsupported engine`.** Your Node version is outside `>=22.0.0 <26.0.0`. Use `nvm use`.

**Type-aware ESLint errors in a file you edited.** Type-aware linting resolves files through each package's
`tsconfig.json`. A file outside a listed project cannot be type-checked; check the package's `include`.

**`pnpm test` cannot resolve `@openreportops/*`.** Tests resolve workspace packages through aliases in
`vitest.config.ts`. A new package must be added there, in both the alias map and `tsconfig.json` paths — a
missing entry makes the suite fail to collect rather than fail a test.

**A pinned dependency version is rejected by the supply-chain policy.** pnpm enforces a minimum package
release age on purpose. Pin the newest version that satisfies it rather than adding an
`minimumReleaseAgeExclude` entry, which removes the guard for that package.
