# OpenReportOps

**Understand. Validate. Analyze. Modernize.**

OpenReportOps is an open-source AI reporting engineering toolkit. It inspects reporting
systems — report definitions, the database objects they depend on, and the formulas inside
them — and turns them into structured, machine-readable knowledge that you can validate,
diff, document, and hand to an AI assistant through the Model Context Protocol (MCP).

[![CI](https://github.com/openreportops/openreportops/actions/workflows/ci.yml/badge.svg)](https://github.com/openreportops/openreportops/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](.nvmrc)

> **Project status: early development (v0.1.0, Phase 0 complete).**
>
> Phase 0 delivered the monorepo, build/test/lint tooling, CI, the domain model, and
> documentation. The parsers, analyzers, validators, CLI commands, and MCP tools are
> **not implemented yet**. Nothing in this repository should be treated as a working
> end-user feature. See [docs/roadmap.md](docs/roadmap.md) for the phase plan and
> [CHANGELOG.md](CHANGELOG.md) for what has actually shipped.

## Why

Reporting systems outlive everything around them. A Crystal Reports estate or a stack of
hand-written SQL reports usually has no inventory, no dependency map, no tests, and one
person who understands it. OpenReportOps exists to make that estate legible again:

| Goal           | How OpenReportOps approaches it                                                   |
| -------------- | --------------------------------------------------------------------------------- |
| **Understand** | Normalize heterogeneous report definitions into one model.                        |
| **Validate**   | Check reports against a real schema snapshot and report exactly what was checked. |
| **Analyze**    | Build dependency graphs, extract formulas, and diff two versions of a report.     |
| **Modernize**  | Generate documentation, inventories, and migration assessments.                   |

## Design principles

1. **Provider-independent core.** No AI provider, SDK, or API key is referenced by the
   engine. AI is an optional consumer of the structured output, never a dependency.
2. **Honest capabilities.** Adapters declare capabilities as flags. A flag stays `false`
   until an integration test proves otherwise, so generated documentation can never
   overstate what OpenReportOps actually read.
3. **Local by default.** Reports are processed on your machine. Nothing is uploaded, and
   no report content is ever sent anywhere by default.
4. **Untrusted input.** Report formulas and file contents are treated as hostile data.
   OpenReportOps never evaluates expressions extracted from a report, and never executes
   SQL that a model generated.
5. **No secret leakage.** Connection strings and passwords are never logged, never stored
   in a schema snapshot, and never returned to an MCP client.

Read [docs/security.md](docs/security.md) for the full security model.

## Architecture

```mermaid
flowchart TB
  subgraph consumers ["Consumers"]
    CLI["apps/cli — openreportops"]
    MCP["apps/mcp-server — MCP over stdio"]
  end

  subgraph engine ["Engine (AI-provider independent)"]
    CORE["packages/core — models + adapter contracts"]
    PARSERS["packages/parsers — format detection + parsers"]
    ANALYZERS["packages/analyzers — dependencies, formulas, compare"]
    VALIDATORS["packages/validators — schema-backed validation"]
    MIGRATION["packages/migration — docs + migration assessment"]
    SHARED["packages/shared — Result, path safety, limits"]
  end

  subgraph adapters ["Adapters"]
    CRYSTAL["crystal-reports"]
    MSSQL["sql-server"]
    MYSQL["mysql"]
    PG["postgresql"]
  end

  CLI --> CORE
  MCP --> CORE
  CORE --> PARSERS
  CORE --> ANALYZERS
  CORE --> VALIDATORS
  CORE --> MIGRATION
  PARSERS --> SHARED
  ANALYZERS --> SHARED
  VALIDATORS --> SHARED
  MIGRATION --> SHARED
  PARSERS --> CRYSTAL
  VALIDATORS --> MSSQL
  VALIDATORS --> MYSQL
  VALIDATORS --> PG
```

Full design and the reasoning behind it: [docs/architecture.md](docs/architecture.md).

## Repository layout

```text
apps/
  mcp-server/          MCP server (stdio transport first)
  cli/                 `openreportops` command-line interface
packages/
  core/                Domain models, adapter contracts, registry
  parsers/             Format detection and report parsers
  analyzers/           Dependency, formula, and comparison analysis
  validators/          Schema-backed validation
  migration/           Documentation and migration assessment
  shared/              Result type, path safety, resource limits, diagnostics
adapters/
  crystal-reports/     Crystal Reports (verified exports only)
  sql-server/          Microsoft SQL Server (read-only introspection)
  mysql/               MySQL / MariaDB (read-only introspection)
  postgresql/          PostgreSQL (read-only introspection)
examples/              Sample report definitions, schemas, MCP configurations
tests/                 Integration and security regression suites
docs/                  Architecture, security, CLI, MCP, Crystal Reports, roadmap
```

## Getting started

### Requirements

- **Node.js 22 LTS or newer** (Node 24 also supported). Node 25 is not supported.
- **pnpm 10 or newer** — install with `npm install -g pnpm`.

### Build from source

```bash
git clone https://github.com/openreportops/openreportops.git
cd openreportops
pnpm install
pnpm build
```

### Verify the workspace

```bash
pnpm verify
```

`pnpm verify` runs the full quality gate in order: build, Prettier check, ESLint,
TypeScript type checking for sources and tests, and the complete Vitest suite. See
[docs/installation.md](docs/installation.md) for per-task commands and troubleshooting.

## Documentation

| Document                                           | Contents                                                       |
| -------------------------------------------------- | -------------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md)       | Package responsibilities, contracts, phased plan.              |
| [docs/installation.md](docs/installation.md)       | Prerequisites, workspace commands, troubleshooting.            |
| [docs/security.md](docs/security.md)               | Threat model, guarantees, and what is explicitly out of scope. |
| [docs/crystal-reports.md](docs/crystal-reports.md) | What Crystal Reports support really means here.                |
| [docs/cli-reference.md](docs/cli-reference.md)     | Planned CLI surface and exit codes.                            |
| [docs/mcp-tools.md](docs/mcp-tools.md)             | Planned MCP tools, resources, and prompts.                     |
| [docs/roadmap.md](docs/roadmap.md)                 | Phase-by-phase plan with current status.                       |

## Contributing

Contributions are welcome — including from first-time contributors. Start with
[CONTRIBUTING.md](CONTRIBUTING.md), and please read [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
Good entry points are labelled `good first issue`.

## Security

Please do **not** open a public issue for a vulnerability. Follow
[SECURITY.md](SECURITY.md) to report it privately.

## License

[MIT](LICENSE). OpenReportOps contains no SAP, Crystal Reports SDK, or other proprietary
vendor component. See [docs/crystal-reports.md](docs/crystal-reports.md) for details.
