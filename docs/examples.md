# Examples

Every example here works against the fixtures in [`examples/`](../examples), which are synthetic and
redistributable. Nothing in them is a real customer report.

## Inspect a report

```bash
openreportops inspect examples/report-definitions/sales-summary.json
```

The output states which areas were read and which were not:

```text
Sales Summary

path          examples/report-definitions/sales-summary.json
format        openreportops.report-definition 1.0
fields        7
formulas      3
parameters    3
tables        4
dependencies  24 nodes, 43 edges

Not read from this source: objects, groups, sorts, runningTotals, pageSetup, selectionFormula.
These are not empty; they were not available. Do not read them as "none".
```

That last block is the point of the tool. `fields 7` is a fact about what the exporter wrote; a zero
elsewhere would only be a fact about what it omitted.

## Find what a report needs

```bash
openreportops dependencies examples/report-definitions/sales-summary.json
```

```text
Sales Summary dependencies

nodes  24
edges  43

External
name                  kind   declared
────────────────────  ─────  ────────
dbo.Orders            table  yes
dbo.Customers         table  yes
dbo.OrderLines        table  yes
dbo.vActiveCustomers  view   yes
```

`declared` is `yes` when the report itself names the table. A `no` is not an error: a table that only exists
in a database is unresolved by nature, and schema validation is what decides whether that matters.

## Validate against a schema

```bash
openreportops validate examples/report-definitions/sales-summary.json \
  --schema examples/sample-schemas/retail.schema-snapshot.json
```

```text
ERROR   report.reference.column-missing [DiscountMultiplier]
        Column "DiscountCategory" does not exist in "dbo.OrderLines".
        hint: Available columns: OrderId, LineNumber, Quantity, UnitPrice
```

Two findings appear for this fixture, and both are correct: the column is bound by a field _and_ used by a
formula, so there are two places to fix it. The `hint` lists what does exist, which turns a dead end into
something actionable.

Without `--schema`, the command says so on stderr rather than printing a clean result:

```text
No --schema given: the report is not being compared against a database.
```

That is why `--json` output and human output both carry a `scope`:

```json
{ "scope": { "checkedMissingTables": false, "checkedMissingColumns": false } }
```

## Compare two versions

```bash
openreportops compare examples/report-definitions/sales-summary.json \
  examples/report-definitions/customer-address.json
```

Differences are keyed by stable identity and name the attribute that changed, so reordering a report in its
designer does not produce a wall of false differences, and reindenting an expression is not reported as a
behaviour change.

## Generate documentation

```bash
openreportops document examples/report-definitions/sales-summary.json --output docs/sales-summary.md
```

The output is deterministic: regenerating it produces no diff when nothing changed, which is what makes it
worth committing. Parameter default values are never reproduced — only whether one exists — because a default
can contain customer data.

## Assess a migration

```bash
openreportops migration assess examples/report-definitions/sales-summary.json --target power-bi
```

```text
source      openreportops.report-definition
target      power-bi
effort      unknown
blockers    2
automatable 4

Effort is unknown because part of the report was not read.
```

`unknown` is a real answer, not a placeholder. The fixture never declared its objects, so the assessment
cannot know whether a chart or a cross-tab is present — and cannot honestly claim a low effort. Blocks
separate concepts Power BI has no equivalent for (a subreport, physical page setup) from mechanical work
(translating formulas, rebuilding a running total).

## Capture a schema snapshot

```bash
export OPENREPORTOPS_DB_PASSWORD='...'
openreportops database snapshot \
  --driver sql-server --server sql01 --database Retail \
  --user report_user --password-env OPENREPORTOPS_DB_PASSWORD \
  --output retail-snapshot.json

openreportops database verify examples/report-definitions/sales-summary.json --schema retail-snapshot.json
```

The password is read from the environment variable you name, so it does not appear in shell history or in a
process listing. Integrated authentication is the default, so on Windows you can often omit `--user`
entirely.

## Use it from an assistant

```bash
claude mcp add openreportops -- npx -y @openreportops/mcp-server \
  --root "$(pwd)/examples/report-definitions"
```

Then ask:

```text
Inspect examples/report-definitions/sales-summary.json and tell me which columns it depends on
that a schema would need to confirm.
```

See [docs/claude-code.md](claude-code.md), [docs/claude-desktop.md](claude-desktop.md),
[docs/copilot.md](copilot.md), and [docs/cursor.md](cursor.md).

## Use it in CI

```yaml
- name: Validate reports
  run: |
    pnpm exec openreportops validate reports/sales.json --schema schemas/retail.json
```

Exit codes make this work without parsing output:

- `0` — nothing wrong.
- `1` — error-severity findings, so the step fails.
- `3` — the command could not run, which is a different problem and fails differently.

## Write a report definition

If your reporting platform cannot export to the OpenReportOps format, write the document by hand. The schema
is published at
[examples/sample-schemas/report-definition-1.0.json](../examples/sample-schemas/report-definition-1.0.json),
and a definition only needs `format`, `formatVersion`, and `report.name` to be valid:

```json
{
  "format": "openreportops.report-definition",
  "formatVersion": "1.0",
  "report": { "name": "Sales Summary" },
  "fields": [{ "name": "Amount", "dataType": "number", "source": "dbo.Orders.Amount" }],
  "formulas": [{ "name": "Double", "text": "{dbo.Orders.Amount} * 2" }],
  "tables": [{ "name": "dbo.Orders", "kind": "table" }]
}
```

Put `format` near the beginning: routing uses a bounded prefix read, so a marker beyond the first 8192 bytes
is reported as a placement problem rather than silently ignored.
