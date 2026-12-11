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

## Status

Models and registry are implemented in Phase 0 and covered by unit tests. Nothing in this
package performs I/O.
