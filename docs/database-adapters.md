# Database adapters

Read-only schema introspection for Microsoft SQL Server, MySQL/MariaDB, and PostgreSQL.

## Why this exists

Validating a report needs a schema. Connecting to a production database from a static-analysis tool would
be the wrong design — it would need credentials, a network path, and permission to reach a system the tool
has no business touching during a code review.

So schema capture and report analysis are separate. You capture a snapshot once, deliberately, and then
validate against the file as often as you like: in a pre-commit hook, in CI, on a plane.

```bash
openreportops database snapshot --driver sql-server --server sql01 --database Retail \
  --user report_user --password-env OPENREPORTOPS_DB_PASSWORD --output retail-snapshot.json

openreportops database verify report.json --schema retail-snapshot.json
```

A snapshot contains container, table, column, and type information only. No connection string, no password,
no row data — which is what makes it safe to commit and review.

## Credentials

A connection profile names an environment variable rather than holding a password:

```json
{
  "driver": "sql-server",
  "server": "sql01",
  "database": "Retail",
  "user": "report_user",
  "passwordEnv": "OPENREPORTOPS_DB_PASSWORD"
}
```

The password is read only at the moment of connection. Nothing is written to a config file, printed in a
diagnostic, or echoed in an error.

**Integrated or system authentication is the default** for SQL Server and PostgreSQL, so the common case
involves no credential at all. MySQL has no equivalent, so a user name is required there.

The CLI never takes a password as an argument. An argument would appear in shell history and in a process
listing; an environment variable you name does not.

## The read surface

Each adapter's entire read surface is a fixed set of catalogue queries, listed in the adapter's README so it
can be reviewed at a glance. There is no code path that accepts SQL from a caller:
`ReadOnlyQueryKind` is a closed union with no `raw-sql` member, so a caller cannot ask an adapter to run
arbitrary SQL even by mistake.

| Driver     | Tables                      | Columns                      | Primary keys        | Foreign keys       | Indexes       |
| ---------- | --------------------------- | ---------------------------- | ------------------- | ------------------ | ------------- |
| SQL Server | `INFORMATION_SCHEMA.TABLES` | `INFORMATION_SCHEMA.COLUMNS` | `TABLE_CONSTRAINTS` | `sys.foreign_*`    | `sys.indexes` |
| MySQL      | `information_schema.TABLES` | `information_schema.COLUMNS` | `KEY_COLUMN_USAGE`  | `KEY_COLUMN_USAGE` | `STATISTICS`  |
| PostgreSQL | `information_schema.tables` | `information_schema.columns` | `pg_catalog`        | `pg_catalog`       | `pg_catalog`  |

PostgreSQL's keys and indexes come from `pg_catalog` because `information_schema` does not report column
order within a composite key or whether an index is unique — and composite key order is what makes a foreign
key map to the right columns. SQL Server's foreign keys come from `sys` for the same reason.

## How read-only is enforced

Three mechanisms, in order of strength:

1. **PostgreSQL runs the whole capture inside `BEGIN READ ONLY` with a statement timeout.** The server
   enforces it, so a mistake in the code could not write even if it tried. That is stronger than a promise
   in a comment, and the release is the only place a client-side guarantee can actually be relied on.
2. **MySQL disables `multipleStatements`,** so even a statement that somehow contained a second one could
   not run it. Its only session statement is `SET SESSION max_execution_time`, which bounds query time
   because `mysql2` has no per-query timeout.
3. **Every statement is a module constant with bound parameters.** A test passes a database name containing
   `'; DROP TABLE orders; --` and asserts it appears only as a bound parameter, never inside a statement.

Encryption is on by default, and a self-signed certificate is rejected unless the profile opts in, so a
default configuration cannot send credentials in the clear or accept any certificate.

## Bounding

Table count, columns per table, and query time are capped. A catalogue that hits a limit produces a warning
naming the count, and the snapshot records what was excluded — a truncated capture is never presented as a
complete one.

If a restricted login is denied index inspection, the capture loses indexes but still records tables and
columns. The absence shows as unverified rather than as "there are no indexes".

## What is not covered here

These queries follow the documented catalogue schema of each platform and are tested against synthetic row
sets and fake drivers. They have **not** been executed against a live server in this repository, so a
platform-specific catalogue difference would surface the first time you run one. That is tracked in
[docs/roadmap.md](roadmap.md).

## Comparing two snapshots

A snapshot is a plain JSON document with deterministic ordering, so two captures of the same database are
byte-identical and a diff of two versions shows exactly what changed:

```bash
openreportops database snapshot --driver postgresql --server pg01 --database retail \
  --password-env PG_PASSWORD --output after.json
git diff --no-index before.json after.json
```
