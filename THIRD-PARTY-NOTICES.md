# Third-party notices

OpenReportOps is MIT licensed and depends only on permissively licensed open-source packages. This file
records what is used, why, and what is deliberately **not** included.

## A note on SAP Crystal Reports

OpenReportOps contains no SAP, Crystal Reports SDK, or other proprietary vendor component.

- The SAP Crystal Reports .NET runtime is proprietary. It is **not** distributed with this project, is not
  referenced at build time, and cannot be: the C# bridge loads it reflectively at run time from a licensed
  installation on the machine.
- No SAP assembly is bundled in any published artifact.
- Building the bridge without a licensed runtime is supported and expected. A machine without one reports
  every Crystal feature as unavailable, with installation guidance rather than a failure.
- No copyrighted report file is included. Every fixture in `examples/` is synthetic and original, and a test
  asserts that no `.rpt` file is committed.

SAP and Crystal Reports are trademarks or registered trademarks of SAP SE. They are used here only to
describe compatibility. This project is not affiliated with, endorsed by, or sponsored by SAP SE.

## Runtime dependencies

Every dependency below is used by the published packages and is licensed under MIT, ISC, BSD, or Apache-2.0.

| Package                     | Used by                                                     | Purpose                                                                                         | Licence |
| --------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `commander`                 | `@openreportops/cli`                                        | Command-line argument parsing.                                                                  | MIT     |
| `zod`                       | parsers, validators, migration, MCP server, Crystal adapter | Schema validation of untrusted input.                                                           | MIT     |
| `@modelcontextprotocol/sdk` | `@openreportops/mcp-server`                                 | The official MCP implementation. Writing the protocol by hand would be a maintenance liability. | MIT     |
| `mssql`                     | `@openreportops/adapter-sql-server`                         | SQL Server driver, imported lazily so it is only loaded when SQL Server is actually used.       | MIT     |
| `mysql2`                    | `@openreportops/adapter-mysql`                              | MySQL/MariaDB driver, imported lazily.                                                          | MIT     |
| `pg`                        | `@openreportops/adapter-postgresql`                         | PostgreSQL driver, imported lazily.                                                             | MIT     |

Drivers are loaded with a dynamic `import`, so a user who only inspects JSON report definitions never pays
for a database driver's transitive dependency tree — which matters for an MCP server process that may run
for hours.

## Development dependencies

Used to build, lint, and test the project. None is shipped to a user.

| Package                                                | Purpose                                            | Licence    |
| ------------------------------------------------------ | -------------------------------------------------- | ---------- |
| `typescript`                                           | Compiler.                                          | Apache-2.0 |
| `vitest`, `@vitest/coverage-v8`, `vite`                | Test runner and coverage.                          | MIT        |
| `eslint`, `@eslint/js`, `typescript-eslint`, `globals` | Linting, including type-aware rules.               | MIT        |
| `prettier`, `eslint-config-prettier`                   | Formatting.                                        | MIT        |
| `rimraf`                                               | Cross-platform directory removal in build scripts. | ISC        |
| `@types/node`, `@types/mssql`, `@types/pg`             | Type declarations for Node and two drivers.        | MIT        |

## Deliberate omissions

Some dependencies were considered and rejected. They are recorded so the reasoning is not lost:

- **A JSON serialisation library.** The C# bridge exchanges a handful of shapes, and a hand-written reader
  that supports exactly those is smaller than a dependency and cannot be tricked into behaviour the protocol
  does not define.
- **An HTTP framework.** The MCP server is stdio only. An HTTP transport would need an authentication and
  authorisation model this project has not implemented, and a security test asserts no HTTP listener exists.
- **A renderer or template engine.** Generated Markdown and JSON are composed with string building, which
  keeps the output deterministic and the dependency tree small.

## Auditing the current versions

The lockfile is the authoritative record of what is installed:

```bash
pnpm list --depth 0 -r
pnpm audit --prod
```

Dependency updates are proposed by Dependabot. pnpm also enforces a minimum package release age as a
supply-chain guard: a package published hours ago has not had time to be reviewed by anyone. When a pinned
version is too new, the fix is to pin the newest version that satisfies the policy rather than to add an
exclusion, which would remove the guard for that package.
