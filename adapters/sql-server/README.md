# @openreportops/adapter-sql-server

Read-only Microsoft SQL Server schema introspection.

The adapter is restricted to catalogue queries against
`INFORMATION_SCHEMA.TABLES` and `INFORMATION_SCHEMA.COLUMNS` via the
`metadata-tables` and `metadata-columns` query kinds. It never executes caller-supplied SQL,
never writes, and never returns connection strings or credentials.

Producing a `SchemaSnapshot` requires a live connection and is opt-in; analysis of report
definitions never opens a connection on its own. Implementation is Phase 5.

**Status: capability declaration only — no introspection is implemented.**
