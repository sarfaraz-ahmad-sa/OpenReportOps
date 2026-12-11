# @openreportops/adapter-mysql

Read-only MySQL and MariaDB schema introspection, limited to
`INFORMATION_SCHEMA.TABLES` and `INFORMATION_SCHEMA.COLUMNS`. Same safety rules as the
SQL Server adapter: no caller-supplied SQL, no writes, no credential exposure.

**Status: capability declaration only — no introspection is implemented.**
