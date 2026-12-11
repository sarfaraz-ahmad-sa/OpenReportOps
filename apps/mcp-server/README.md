# @openreportops/mcp-server

Model Context Protocol server exposing OpenReportOps to AI assistants.

Planned tools: `report_inspect`, `report_inventory`, `report_get_fields`,
`report_get_formulas`, `report_get_parameters`, `report_get_dependencies`,
`report_validate`, `report_compare`, `report_document`, `report_migration_assess`,
`report_export_analysis`. Transport: stdio first; Streamable HTTP later.

Every tool input will be validated with Zod, every response will be structured and
machine-readable, and stack traces and secrets will never be returned to a client.

**Status: buildable workspace member only — no tool is implemented yet.**
