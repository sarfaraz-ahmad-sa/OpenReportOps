# @openreportops/parsers

Format detection, format routing, and report-definition parsing.

## What is implemented

### `openreportops.report-definition` version 1.0

`JsonReportDefinitionAdapter` parses OpenReportOps' own versioned JSON interchange format
into the normalized `ReportDefinition` model. See
[report-definition-1.0.json](../../examples/sample-schemas/report-definition-1.0.json) for the
JSON Schema and [docs/report-definition-format.md](../../docs/report-definition-format.md) for
the format reference.

It extracts metadata, fields, formulas, parameters, tables, sections, objects, groups, sorts,
running totals, page setup, subreports, data sources, and derived references.

### Format routing

`routePath` picks an adapter using a bounded prefix read rather than a full parse, so
inventorying a large tree of unrelated JSON files stays cheap. When two adapters claim the
same file the result is `ambiguous` instead of a silent choice by registration order.

`KNOWN_FORMATS` also lists formats OpenReportOps deliberately does **not** parse — principally
the Crystal Reports `.rpt` binary container — so the CLI and MCP server can explain the refusal
precisely.

## Safety properties

These are asserted by tests, not just documented:

- A file is never parsed before the caller has validated its path and size.
- `JSON.parse` operates on text; nothing from the file is ever executed.
- Content is treated as untrusted: formatters are never invoked on parsed values.
- Unknown top-level keys are ignored and reported, never fatal — this closes the
  prototype-pollution class of attack, because no key from a document is ever written through
  to a prototype.
- Credential-shaped fields are dropped by the schema and reported by path, without their
  values. `report.metadata` is filtered separately, since it accepts free-form values.
- `coverage` records which areas the document actually declared, so an export that omits
  formulas is never reported as a report with zero formulas.

## Not supported

Raw Crystal Reports `.rpt` files. See [docs/crystal-reports.md](../../docs/crystal-reports.md).
