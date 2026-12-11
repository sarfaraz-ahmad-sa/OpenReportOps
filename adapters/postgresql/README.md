# @openreportops/adapter-postgresql

Read-only PostgreSQL schema introspection.

## What it reads

Five fixed queries in `capture.ts`, listed in `CATALOGUE_VIEWS`:

| Query                                 | Source                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------- |
| Tables and views                      | `information_schema.tables`                                             |
| Columns, types, nullability, ordinals | `information_schema.columns`                                            |
| Primary keys, in column order         | `pg_catalog.pg_constraint` with `unnest(...) WITH ORDINALITY`           |
| Foreign keys, in column order         | `pg_catalog.pg_constraint` with paired `unnest` over `conkey`/`confkey` |
| Indexes and uniqueness                | `pg_catalog.pg_index`                                                   |

Columns come from `information_schema` because it is portable across versions. Keys and indexes come
from `pg_catalog` because `information_schema` does not report column order within a composite key or
whether an index is unique — and composite key order is what makes a foreign key map to the right
columns.

## Safety properties

- **Read-only, enforced by the server.** The whole capture runs inside `BEGIN READ ONLY` with
  `SET LOCAL statement_timeout`, so a mistake in this code could not write even if it tried. That is a
  stronger guarantee than a client-side promise.
- **Rolled back on failure.** A failed capture issues `ROLLBACK` explicitly rather than relying on the
  connection close, so the pool is never handed a poisoned session.
- **No caller SQL.** Every statement is a module constant and the timeout is bound, not interpolated.
- **No credential in a profile.** `passwordEnv` names the environment variable. The default is the
  system account, so the common case involves no credential at all.
- **No credential in a message.** Driver errors pass through `redactSecrets`.
- **Encryption on by default**, with a self-signed certificate rejected unless the profile opts in.

## Not verified here

These queries follow the documented catalogue schema but have not been executed against a live
PostgreSQL server in this repository.
