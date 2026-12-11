# @openreportops/adapter-sql-server

Read-only Microsoft SQL Server schema introspection.

## What it reads

The entire read surface is five fixed queries in `capture.ts`, listed in `CATALOGUE_VIEWS` so a
reviewer can see all of it at a glance:

| Query                                 | Source                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| Tables and views                      | `INFORMATION_SCHEMA.TABLES`                                                               |
| Columns, types, nullability, ordinals | `INFORMATION_SCHEMA.COLUMNS`                                                              |
| Primary keys                          | `INFORMATION_SCHEMA.TABLE_CONSTRAINTS`, `KEY_COLUMN_USAGE`                                |
| Foreign keys, in column order         | `sys.foreign_key_columns`, `sys.foreign_keys`, `sys.tables`, `sys.columns`, `sys.schemas` |
| Indexes and uniqueness                | `sys.indexes`, `sys.index_columns`                                                        |

Foreign keys and indexes come from `sys` rather than `INFORMATION_SCHEMA`, which does not expose
composite key order or index uniqueness usefully.

## Safety properties

All of these are asserted by tests, not merely documented:

- **Read-only.** No query contains `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, or
  `GRANT`. Index inspection is the one area that can be denied by a restricted login, and a denial is
  swallowed so tables and columns still capture.
- **No caller SQL.** Every statement is a module constant. `ReadOnlyQueryKind` is a closed union with
  no `raw-sql` member, so a caller cannot ask this adapter to run arbitrary SQL and SQL produced by a
  model cannot be executed through it.
- **No credential in a profile.** A profile names an environment variable via `passwordEnv` rather
  than holding a password, so it is safe to write to a config file, print, or commit. Integrated
  security is the default.
- **No credential in a message.** Every driver error passes through `redactSecrets` before it becomes
  a diagnostic, because a driver routinely prints the whole connection string.
- **Encryption on by default.** `encrypt: false` and `trustServerCertificate: true` are opt-in, so a
  default configuration cannot send credentials in the clear or accept any certificate.
- **Bounded.** Table count, columns per table, and query time are capped, and a truncated catalogue is
  reported as a warning rather than silently dropped.
- **Closed deterministically.** The connection is closed in a `finally`, so an early return cannot
  leave a pool entry and a server session open.

## Usage

Analysis of a report definition needs no database. Connecting is opt-in:

```bash
export OPENREPORTOPS_DB_PASSWORD='...'
openreportops database verify report.json --driver sql-server --server sql01 --database Retail \
  --user report_user --password-env OPENREPORTOPS_DB_PASSWORD
```

## Not verified here

These queries follow the documented catalogue schema but have not been executed against a live SQL
Server in this repository. Running them against a test instance is tracked in
[docs/roadmap.md](../../docs/roadmap.md).
