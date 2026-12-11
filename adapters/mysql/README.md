# @openreportops/adapter-mysql

Read-only MySQL and MariaDB schema introspection.

## What it reads

Five fixed queries in `capture.ts`, listed in `CATALOGUE_VIEWS`:

| Query                                 | Source                                |
| ------------------------------------- | ------------------------------------- |
| Tables and views                      | `information_schema.TABLES`           |
| Columns, types, nullability, ordinals | `information_schema.COLUMNS`          |
| Primary keys                          | `information_schema.KEY_COLUMN_USAGE` |
| Foreign keys, in column order         | `information_schema.KEY_COLUMN_USAGE` |
| Indexes and uniqueness                | `information_schema.STATISTICS`       |

MySQL reports the current database in `TABLE_SCHEMA`, so the table and column queries are scoped to
the profile's database and the catalogue is read for that database alone.

## Safety properties

- **Read-only.** No query contains a write or DDL verb, and `multipleStatements` is disabled in the
  connection options, so even a statement that somehow contained a second one could not run it.
- **No caller SQL.** Every statement is a module constant, and the database name is passed as a bound
  parameter rather than interpolated. The test suite proves this with a database name containing
  `'; DROP TABLE orders; --`.
- **No credential in a profile.** `passwordEnv` names the environment variable holding the password.
  MySQL has no integrated-authentication equivalent, so a user name is required and the password is
  only ever read from the environment.
- **No credential in a message.** Driver errors pass through `redactSecrets`.
- **Encryption on by default**, and a self-signed certificate is rejected unless the profile opts in.

## One statement outside the catalogue

`SET SESSION max_execution_time` bounds query time, because `mysql2` has no per-query timeout option.
It changes session state, never data, and is skipped silently on a server that does not recognise the
variable. The test suite asserts that only `SESSION` scope is ever used, never `GLOBAL`.

## Not verified here

These queries follow the documented catalogue schema but have not been executed against a live MySQL
or MariaDB server in this repository.
