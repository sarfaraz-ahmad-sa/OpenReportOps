# Architecture

This document describes how OpenReportOps is put together and why. It is the reference for
contributors who want to add a parser, an analyzer, or a database adapter.

## 1. Goals that shape the design

| Goal                                                             | Architectural consequence                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Work with heterogeneous, partly proprietary reporting platforms. | A narrow normalized model in `core` and a registry of pluggable adapters.         |
| Never overstate what was read.                                   | Explicit capability flags and a `ValidationScope` that records what ran.          |
| Be usable by AI assistants without being owned by them.          | `core` has no AI dependency; MCP is a consumer in `apps/`.                        |
| Be safe on untrusted input.                                      | All path, size, and recursion policy lives in `shared` and is enforced by `core`. |
| Stay maintainable over years.                                    | Small packages with one responsibility and explicit, typed contracts.             |

## 2. Dependency direction

Dependencies point inward and downward. Nothing in `packages/` depends on `apps/`, and
nothing depends on an adapter except the composition root.

```mermaid
flowchart TD
  CLI[apps/cli] --> CORE[packages/core]
  MCP[apps/mcp-server] --> CORE
  MCP --> PARSERS[packages/parsers]
  MCP --> ANALYZERS[packages/analyzers]
  MCP --> VALIDATORS[packages/validators]
  MCP --> MIGRATION[packages/migration]
  CLI --> PARSERS
  CLI --> ANALYZERS
  CLI --> VALIDATORS
  CLI --> MIGRATION
  PARSERS --> CORE
  ANALYZERS --> CORE
  VALIDATORS --> CORE
  MIGRATION --> CORE
  CORE --> SHARED[packages/shared]
  ADAPTERS[adapters/*] --> CORE
```

`packages/core` depends only on `packages/shared`. This is enforced by review: adding a
dependency to `core` requires a documented justification in the pull request.

## 3. Package responsibilities

### packages/shared — policy and primitives

Owns the things every other package needs and that must behave identically everywhere:

- `Result` for expected failures, so a caller cannot silently ignore a parse failure.
- Path-safety helpers (lexical and symlink-aware containment checks) that prevent directory
  traversal.
- `ResourceLimits` (file size, depth, file count, diagnostic count, expression length).
- `Diagnostic` and the stable `ErrorCode` vocabulary returned to the CLI and MCP clients.

Deliberate omission: this package performs no file reading. It validates and describes.

### packages/core — the domain

Owns the normalized model (`ReportDefinition` and friends), the `ReportAdapter` contract,
the read-only `DatabaseAdapter` contract, the credential-free `SchemaSnapshot`, and the
`AdapterRegistry`.

Two decisions worth calling out:

- **Capability flags, not best effort.** `AdapterCapabilities` records which parts of the
  model an adapter can populate. An adapter that cannot read formulas must declare
  `formulas: false`. Documentation generation then says "formulas were not extracted for
  this format" instead of emitting an empty section that looks like "there are none".
- **Schema snapshots carry no credentials.** A `SchemaSnapshot` contains container, table,
  column, and type information only. This makes snapshots safe to commit and safe to send
  to a model, and it is why validation can be implemented as a pure function over a
  snapshot plus a report.

### packages/parsers — input

Format detection (`FormatDescriptor`, `FormatRouter`) and concrete parsers:
`openreportops.json` in Phase 1 and verified Crystal Reports exports in Phase 6.

A parser's job is to produce a `ReportDefinition`. It must not perform network I/O, must
be deterministic, must not modify the artifact, and must not evaluate expressions.

### packages/analyzers — reasoning over a single or paired report

Dependency graph construction, formula analysis, and report comparison. Output types
(`DependencyGraph`, `AnalysisReport`, `ComparisonReport`) are defined in Phase 0 so the
CLI and MCP server can be built against a stable shape.

### packages/validators — schema-backed truth

Answers questions such as "does this report reference a column that does not exist?" It
consumes a `SchemaSnapshot` rather than connecting to a database itself, keeping validation
pure, fast, and testable. `ValidationScope` records which checks ran so a result can never
imply more coverage than it had.

### packages/migration — output

Turns analysis into artifacts humans read: Markdown and JSON documents, report inventories,
and migration assessments that separate hard blockers from mechanical work.

### adapters/* — the outside world

- `crystal-reports` — consumes verified exports produced by a licensed Crystal Reports
  environment. It does not parse raw `.rpt` binaries and bundles no proprietary component.
- `sql-server`, `mysql`, `postgresql` — read-only catalogue introspection. Fixed query
  kinds only; never caller-supplied SQL, never writes, never credential echo.

### apps/* — composition roots

`apps/cli` and `apps/mcp-server` are the only places that know about every package. They
own argument parsing, output formatting, transport, and process exit codes. The MCP server
returns structured results and never exposes stack traces or secrets.

## 4. Data flow for a single report

```mermaid
sequenceDiagram
  participant U as User
  participant C as CLI or MCP tool
  participant R as Resource limits + path safety
  participant A as Report adapter
  participant N as Analyzers
  participant V as Validators
  participant G as Generators

  U->>C: request with a path
  C->>R: validate path, size, depth
  R-->>C: safe absolute path or typed failure
  C->>A: parse(request)
  A-->>C: ReportDefinition + diagnostics
  C->>N: build dependencies, formulas, comparison
  N-->>C: graphs and diffs
  C->>V: validate against SchemaSnapshot (optional)
  V-->>C: findings with an explicit scope
  C->>G: render Markdown or JSON
  G-->>U: document and structured result
```

## 5. Error strategy

- **Expected failures** — unsupported format, unreadable file, missing table — are values
  (`Result`, `Diagnostic`, adapter `ParseFailure`). They are cheap, serializable, and
  impossible to forget to handle.
- **Defects** — an unreachable branch, a broken invariant — throw. Bugs must be loud.
- **No silent handling.** Every caught error either produces a diagnostic or is rethrown
  with context. Bare `catch {}` blocks are rejected in review.
- **No internal leakage.** Adapters report failures with fixed messages. File-system
  detail and stack traces stay inside the process.

## 6. Extensibility: adding an adapter

1. Implement `ReportAdapter` (or `DatabaseAdapter`) in a new package under `adapters/`.
2. Set capability flags honestly for the formats you verified. Anything unverified stays
   `false`.
3. Return failures as `ParseFailure` values, never by throwing.
4. Add fixtures and integration tests, including a test that the declared capabilities
   match observed behaviour.
5. Register the adapter in the composition root, not by import side effect.
6. Document supported versions and limitations in the adapter README and in
   `docs/crystal-reports.md` when Crystal Reports is involved.

`AdapterRegistry` rejects duplicate ids and returns a defensive copy of its contents, so
accidental double registration fails fast instead of producing duplicated output.

## 7. Testing strategy

| Layer                               | Location                                                                         | Purpose                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Unit (`unit` project)               | `packages/*/src/**/*.test.ts`                                                    | Pure logic, contracts, edge cases.                                    |
| Integration (`integration` project) | `apps/*/src/**/*.test.ts`, `adapters/*/src/**/*.test.ts`, `tests/integration/**` | End-to-end behaviour, tool responses, adapter round trips.            |
| Security (`security` project)       | `tests/security/**`                                                              | Regressions for traversal, limits, redaction, and capability honesty. |

Tests resolve workspace packages directly to TypeScript source through aliases in
`vitest.config.ts`, so `pnpm test` runs without a prior build and coverage measures the
code under test.

## 8. Phase plan

Phase 0 (current) delivers the scaffolding, toolchain, CI, contracts, and documentation.
Later phases fill in parsers, analysis, MCP tools, CLI commands, schema validation, Crystal
Reports integration, and release. See [roadmap.md](roadmap.md) for status and Phase 0 exit
criteria.
