# The report-definition format

OpenReportOps reads one interchange format of its own: `openreportops.report-definition`, version 1.0. It
exists so that a reporting platform's export can be normalized once and analyzed by the whole engine, and so
that a developer has a documented, schema-validated target to export to.

It is not a wrapper around any vendor file. A Crystal Reports `.rpt` binary is never read by this parser.

- **JSON Schema:** [examples/sample-schemas/report-definition-1.0.json](../examples/sample-schemas/report-definition-1.0.json)
- **Reference implementation:** [`packages/parsers/src/report-definition-schema.ts`](../packages/parsers/src/report-definition-schema.ts)
- **A worked example:** [examples/report-definitions/sales-summary.json](../examples/report-definitions/sales-summary.json)

## Minimal document

Only three fields are required:

```json
{
  "format": "openreportops.report-definition",
  "formatVersion": "1.0",
  "report": { "name": "Sales Summary" }
}
```

Everything else is optional and defaults to an empty collection.

## Two rules that matter

### The format marker must be near the start

`format` must appear within the **first 8192 bytes**. Routing uses a bounded prefix read rather than parsing
every `.json` file it encounters, which is what keeps inventorying a large tree cheap. A marker beyond that
window is accepted by a direct `parse` and reported as a placement problem, but automatic routing will not
find the file.

### Connection secrets must not be exported

No field in this format holds a connection string, a password, or a user name. If a producer includes one,
the schema strips it and OpenReportOps reports **where** it was found without echoing the value:

```text
WARNING report.credential.detected [dataSources.0.connectionString]
        The document contains a credential-shaped field. It was discarded and will not appear in any output.
        hint: Remove connection strings and passwords from the export before sharing it.
```

Redaction applies to `commandText` as well, because a SQL command object can carry a hardcoded logon. That
field is returned redacted, and a diagnostic records that the text was altered so the change is never silent.
The report file itself is never modified.

## Fields

### `report`

| Field         | Type              | Notes                                                                      |
| ------------- | ----------------- | -------------------------------------------------------------------------- |
| `name`        | string, required  | Falls back to the file name if the producer omits it.                      |
| `description` | string            | Rendered into generated documentation.                                     |
| `metadata`    | object of scalars | Producer-specific attributes. Keys that look like credentials are dropped. |

### `fields`

| Field        | Type                                                               | Notes                                                                                           |
| ------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `name`       | string, required                                                   |                                                                                                 |
| `dataType`   | `string` \| `number` \| `date` \| `boolean` \| `blob` \| `unknown` | Coarse on purpose: a report's notion of a type does not map onto SQL types.                     |
| `source`     | string                                                             | Fully qualified column, e.g. `dbo.Orders.OrderId`. This is what column-level validation checks. |
| `origin`     | string                                                             | Where in the report the field came from.                                                        |
| `confidence` | `exact` \| `derived` \| `heuristic` \| `unknown`                   | So an inference is never presented as a fact.                                                   |

### `formulas`

| Field       | Type                                                                       | Notes                                                                                                                                    |
| ----------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `name`      | string, required                                                           |                                                                                                                                          |
| `kind`      | `formula` \| `sql-expression` \| `summary` \| `running-total` \| `unknown` |                                                                                                                                          |
| `text`      | string, required                                                           | Returned as inert data. OpenReportOps never evaluates it.                                                                                |
| `dependsOn` | string[]                                                                   | Declared dependencies. Omitted means the engine derives them from `text`, and the difference between declared and inferred is preserved. |

### `parameters`

| Field          | Type                                                | Notes                                                                                                                       |
| -------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `name`         | string, required                                    |                                                                                                                             |
| `kind`         | `discrete` \| `range` \| `multi-value` \| `unknown` |                                                                                                                             |
| `valueType`    | same union as `dataType`                            |                                                                                                                             |
| `required`     | boolean                                             |                                                                                                                             |
| `defaultValue` | any                                                 | Accepted and reduced to `hasDefault: true`. **The value is never reproduced**, because a default can contain customer data. |

### `tables`

| Field         | Type                                                                       | Notes                                                                  |
| ------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `name`        | string, required                                                           |                                                                        |
| `kind`        | `table` \| `view` \| `command` \| `procedure` \| `expression` \| `unknown` |                                                                        |
| `commandText` | string                                                                     | SQL for a command object. Redacted if credential-shaped text is found. |

### `sections`, `objects`, `groups`, `sorts`, `runningTotals`, `subreports`, `pageSetup`

Described by the JSON Schema. Two details are worth stating here:

- **`coverage` is derived from which keys you send.** A document that omits `groups` is reported as
  _not present_, not as "no groups". This is the property the whole tool rests on, so an exporter that has no
  information about an area should omit the key rather than send an empty array.
- **A subreport target is a path**, preserved verbatim. It is not put through SQL identifier normalization,
  which would rewrite `./child.json` into `/child.json`.

### `dependencies`

A legacy flat block for a producer that can list database objects but not their columns:

```json
{ "dependencies": { "tables": [{ "name": "dbo.Orders", "kind": "database-table" }], "views": [] } }
```

It is folded into `tables`, so a consumer reads one place regardless of which shape the document used.

### `references`

Optional, and authoritative when present: the engine will not derive references itself. Useful when an
exporter knows more than a heuristic can infer.

## What the parser does with a document

1. Reads at most the configured file-size limit, through an open handle, so a file growing mid-read cannot
   exceed it.
2. Strips unknown keys and drops credential-bearing ones, reporting their location.
3. Validates the shape with Zod, naming the offending path on failure.
4. Derives references from tables, field bindings, formula text, and selection formulas.
5. Runs cross-field semantic checks — a formula depending on something undefined, an object placed in an
   undeclared section, a summary rendering that nothing defines — as **diagnostics**, not failures. A report
   with a dangling reference is still analyzable.

Structural problems fail the parse. Everything else is reported and analysis continues, because a caller
usually wants the rest of the analysis even when one part is wrong.

## Writing your own exporter

If your platform cannot export to this format, write the document by hand or with a script. Three things are
worth getting right:

1. **Put `format` first**, so routing finds the file with a bounded read.
2. **Strip credentials.** The parser will drop them, but reporting their presence in a shared export is
   avoidable noise.
3. **Omit an area you have no information about** rather than sending an empty array. The difference is the
   whole point.

Then validate it:

```bash
openreportops validate my-report.json
```
