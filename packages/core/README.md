# @openreportops/core

Domain models and adapter contracts. This package depends only on
`@openreportops/shared` and contains no I/O and no AI-provider code, which keeps the engine
provider-independent.

## Contracts

- `ReportDefinition` — adapter-neutral representation of a parsed report.
- `ReportAdapter` — the parser contract, including honest `AdapterCapabilities` flags.
- `DatabaseAdapter` / `SchemaSnapshot` — read-only introspection contract and the
  credential-free schema snapshot that validation and AI tooling consume.
- `AdapterRegistry` — explicit, duplicate-checked registration of adapters.

## Design notes

Capabilities are capability _flags_, not promises. An adapter must set a flag to `false`
rather than return best-effort data, so that generated documentation never overstates what
OpenReportOps actually read.

## Implemented

- The full normalized model: `ReportDefinition` plus fields, formulas, parameters, sections,
  objects, groups, sorts, running totals, page setup, subreports, tables, and data sources.
- `ReportCoverage`, which records which areas a source artifact actually declared.
- `tokenizeExpression` and `normalizeIdentifier` for the brace-based reference syntax shared by
  Crystal Reports, SSRS, and most report designers.
- `AdapterRegistry`, `AdapterCapabilities`, `DatabaseAdapter`, and the credential-free
  `SchemaSnapshot`.

## Optional attributes

Descriptive attributes (`ReportReference.container`/`table`/`column`/`origin` and every
`FontStyle` field) accept `undefined` explicitly. The project enables
`exactOptionalPropertyTypes`, and for a descriptive attribute "absent" and "undefined" mean the
same thing, so requiring a conditional spread at every producer would be noise rather than
safety. Structural fields — including everything on `ReportDefinition` — stay strict; presence
there is expressed through `coverage`.

## Status

Models, expression syntax, and the registry are implemented and covered by unit tests. Nothing
in this package performs I/O.
