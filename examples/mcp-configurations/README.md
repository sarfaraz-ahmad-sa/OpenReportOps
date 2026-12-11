# MCP client configurations

Example configurations for connecting an MCP client to the OpenReportOps server.

> **Status: planned.** `apps/mcp-server` does not implement any tool or transport yet, so
> these files will not start a working server. They document the intended shape and are
> provided so the configuration can be reviewed early. They will be verified against MCP
> Inspector in Phase 3.

Two rules these configurations follow, and which yours should too:

1. The server is scoped to a single analysis root, so it cannot read outside the directory
   you intend to expose.
2. No credentials, connection strings, or API keys appear in the configuration.
