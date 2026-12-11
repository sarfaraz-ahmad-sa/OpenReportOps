# @openreportops/adapter-crystal-reports

Crystal Reports support for OpenReportOps.

## What this adapter does not do

Crystal Reports `.rpt` files are a proprietary, undocumented binary container. This adapter
**does not parse arbitrary `.rpt` files**, does not reverse-engineer the binary format, and
does not bundle, wrap, or redistribute any SAP SDK component.

## Intended supported path (Phase 6)

Consume _exports_ produced by a licensed Crystal Reports environment, once the export
structure has been verified by integration tests against legally obtained sample reports.

Because no such verification has happened yet, every flag in
`CRYSTAL_REPORTS_CAPABILITIES` is `false`. `CRYSTAL_REPORTS_SUPPORTED_INPUTS` lists only
`report-definition-export`; `raw-rpt-binary` is declared as a recognised input kind but is
not supported.

See [docs/crystal-reports.md](../../docs/crystal-reports.md) for supported versions,
limitations, and the export procedure.

**Status: capability declaration only — no parser is implemented.**
