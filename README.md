# OpenReportOps

**Understand. Inspect. Validate. Edit. Modernize.**

OpenReportOps is an open-source toolkit for understanding reporting systems: the report definitions, the
database objects they depend on, and the formulas inside them. It turns a reporting estate into structured,
machine-readable knowledge you can validate, diff, document, and hand to an AI assistant through the Model
Context Protocol.

[![CI](https://github.com/sarfaraz-ahmad-sa/OpenReportOps/actions/workflows/ci.yml/badge.svg)](https://github.com/sarfaraz-ahmad-sa/OpenReportOps/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](.nvmrc)
[![MCP](https://img.shields.io/badge/MCP-server-blue)](https://modelcontextprotocol.io)

## The problem

Reporting systems outlive everything around them. A Crystal Reports estate or a stack of hand-written SQL
reports usually has no inventory, no dependency map, no tests, and one person who understands it. Every
question about it is answered by opening a designer and reading.

Worse, an AI assistant cannot help with any of it: a `.rpt` file is a proprietary binary container, so a
model can only guess. Guessing is exactly what you do not want when the answer determines whether a
production report is safe to change.

## What OpenReportOps does

| Goal           | How                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Understand** | Normalize report definitions into one model: fields, formulas, parameters, tables, sections, objects, groups, subreports, dependencies.                  |
| **Inspect**    | Answer structural questions — what does this need, what renders where, what depends on what — with a dependency graph rather than prose.                 |
| **Validate**   | Check a report against a schema snapshot for missing tables and columns, and state exactly which checks ran.                                             |
| **Edit**       | Plan safe modifications and refuse a destructive one while anything still uses the target. Applying an edit needs a licensed Crystal runtime on Windows. |
| **Modernize**  | Generate documentation and assess what it would take to move a report to Power BI or SSRS.                                                               |

## Two design principles

Everything else follows from these, and both are enforced by tests rather than by good intentions.

**1. An answer never claims more than the evidence supports.**

Every result that summarises an area carries a `coverage` flag, and every validation carries a `scope`.
An area that was _not read_ is reported as not read, never as empty. A database that was _not checked_ is
reported as not checked, never as passing. This is the difference between "this report is fine" and "I did
not look", and conflating them is how a broken report reaches production.

```text
$ openreportops inspect examples/report-definitions/sales-summary.json
Sales Summary

fields        7
formulas      3
parameters    3

Not read from this source: objects, groups, sorts, runningTotals, pageSetup, selectionFormula.
These are not empty; they were not available. Do not read them as "none".
```

**2. Untrusted input is treated as untrusted.**

A report is data, never code. Formula text is extracted as inert strings and never evaluated. Paths are
rejected lexically _and_ through `realpath`, so a symbolic link cannot escape the analysis root. Credentials
are named by environment variable, never held in a profile, and every driver message passes through
redaction before it becomes a diagnostic. SQL comes from a closed set of catalogue queries — there is no
path that accepts a caller's SQL, so model-generated SQL cannot be executed.

[docs/security.md](docs/security.md) documents thirteen guarantees, each mapped to the mechanism that
enforces it.

## Install

```bash
npm install -g @openreportops/cli
```

Or from source, which is currently the only way until v0.1.0 is published:

```bash
git clone https://github.com/sarfaraz-ahmad-sa/OpenReportOps.git
cd OpenReportOps
pnpm install
pnpm build
```

Requires Node.js 22 LTS or 24 and pnpm 10 or newer.

## Try it

The repository ships synthetic fixtures, so everything below works immediately after a build.

```bash
# What is in this report?
openreportops inspect examples/report-definitions/sales-summary.json

# What does it need?
openreportops dependencies examples/report-definitions/sales-summary.json

# Is anything missing from the database?
openreportops validate examples/report-definitions/sales-summary.json \
  --schema examples/sample-schemas/retail.schema-snapshot.json

# What would moving to Power BI take?
openreportops migration assess examples/report-definitions/sales-summary.json --target power-bi
```

[docs/examples.md](docs/examples.md) walks through each with real output.

## Use it with an AI assistant

OpenReportOps is an MCP server, so an assistant can query the engine rather than guess at a binary file.

**Claude Code**

```bash
claude mcp add openreportops -- npx -y @openreportops/mcp-server --root /path/to/your/reports
```

**Claude Desktop, Copilot, Cursor** — see the per-client guides:

| Client         | Guide                                            |
| -------------- | ------------------------------------------------ |
| Claude Code    | [docs/claude-code.md](docs/claude-code.md)       |
| Claude Desktop | [docs/claude-desktop.md](docs/claude-desktop.md) |
| GitHub Copilot | [docs/copilot.md](docs/copilot.md)               |
| Cursor         | [docs/cursor.md](docs/cursor.md)                 |

Twenty read-only tools, three resources, and seven prompts. The server is scoped to one root at start-up,
which cannot be widened at run time, and the prompts instruct the assistant to say when a check did not run
rather than describing a report as verified.

Then ask:

```text
Inspect examples/report-definitions/sales-summary.json and tell me which columns it depends on that a
schema would need to confirm.
```

## Supported formats

| Format                                         | Inspection        | Notes                                                                                                 |
| ---------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------- |
| `openreportops.report-definition` (JSON, v1.0) | Yes               | The documented interchange format. [JSON Schema](examples/sample-schemas/report-definition-1.0.json). |
| Crystal Reports `.rpt` via the Windows bridge  | Yes, unverified   | Requires a licensed SAP runtime on Windows. See the honesty note below.                               |
| Crystal Reports `.rpt` binary                  | **No, by design** | A proprietary binary container. OpenReportOps does not parse it.                                      |
| SSRS, Power BI, JasperReports                  | Not yet           | Adapter architecture supports them; see the roadmap.                                                  |

### Crystal Reports, honestly

This is the part most likely to be misread, so it is stated plainly.

- A raw `.rpt` binary is **not parsed**, and no flag changes that.
- Support works through a small C# bridge that loads the licensed SAP .NET runtime on Windows
  (the runtime is proprietary and is not distributed here).
- The architecture, protocol, capability model, and safe-edit layer are **implemented and tested**. The
  TypeScript side is driven by a scriptable fake bridge over a real stdio pipe.
- **The bridge has not been executed against a licensed runtime in this repository**, so every Crystal
  feature is reported as `unverified` and every capability flag is derived from a live handshake rather
  than assumed. Nothing is advertised that the installed bridge will not do.

[docs/crystal-reports.md](docs/crystal-reports.md) lists exactly what remains unproven.

## Architecture

```mermaid
flowchart TB
  subgraph consumers ["Consumers"]
    CLI["apps/cli — openreportops"]
    MCP["apps/mcp-server — MCP over stdio"]
  end

  ENGINE["packages/engine — one implementation, both interfaces"]

  subgraph analysis ["Analysis"]
    CORE["core — models, expression syntax, snapshot builder"]
    PARSERS["parsers — format detection and parsing"]
    ANALYZERS["analyzers — dependencies, formulas, comparison"]
    VALIDATORS["validators — schema-backed checks"]
    MIGRATION["migration — documentation and assessment"]
    SHARED["shared — Result, path safety, limits, redaction"]
  end

  subgraph adapters ["Adapters"]
    CRYSTAL["crystal-reports"]
    MSSQL["sql-server"]
    MYSQL["mysql"]
    PG["postgresql"]
  end

  CLI --> ENGINE
  MCP --> ENGINE
  ENGINE --> CORE
  ENGINE --> ANALYZERS
  ENGINE --> VALIDATORS
  ENGINE --> MIGRATION
  CORE --> PARSERS
  CORE --> SHARED
  ANALYZERS --> SHARED
  VALIDATORS --> SHARED
  MIGRATION --> SHARED
  PARSERS --> CRYSTAL
  VALIDATORS --> MSSQL
  VALIDATORS --> MYSQL
  VALIDATORS --> PG
```

`packages/engine` exists so the CLI and the MCP server cannot drift apart. Both need the same discovery,
loading, and operations, and a limit enforced in one but not the other would be a security hole reachable
through whichever interface a user reaches for. There is one implementation.

[docs/architecture.md](docs/architecture.md) covers the reasoning in full.

## Documentation

| Document                                          | Contents                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------- |
| [architecture.md](docs/architecture.md)           | Package responsibilities, dependency direction, design decisions. |
| [installation.md](docs/installation.md)           | Prerequisites, workspace commands, troubleshooting.               |
| [cli-reference.md](docs/cli-reference.md)         | Every command and exit code, generated from the binary.           |
| [mcp-tools.md](docs/mcp-tools.md)                 | Every tool, resource, and prompt, generated from the server.      |
| [claude-code.md](docs/claude-code.md)             | Claude Code setup and usage.                                      |
| [claude-desktop.md](docs/claude-desktop.md)       | Claude Desktop configuration.                                     |
| [copilot.md](docs/copilot.md)                     | GitHub Copilot agent mode.                                        |
| [cursor.md](docs/cursor.md)                       | Cursor configuration.                                             |
| [database-adapters.md](docs/database-adapters.md) | Schema capture and the read-only guarantees.                      |
| [crystal-reports.md](docs/crystal-reports.md)     | What Crystal support really means here.                           |
| [security.md](docs/security.md)                   | Thirteen guarantees, the threat model, and explicit non-goals.    |
| [examples.md](docs/examples.md)                   | Worked examples with real output.                                 |
| [troubleshooting.md](docs/troubleshooting.md)     | Every error code and what to do about it.                         |
| [roadmap.md](docs/roadmap.md)                     | Phase status, with what is done and what is not.                  |

## Why not just read the report in a designer?

Because the answers need to be reproducible, diffable, and reviewable. A designer gives you one person's
reading of one report. This gives you output you can commit, a diff that shows what changed between two
versions, a check that runs in CI, and a boundary an assistant cannot cross.

## Contributing

Contributions are welcome, including from first-time contributors. Start with [CONTRIBUTING.md](CONTRIBUTING.md),
and read [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Issues labelled `good first issue` are a reasonable place
to begin.

Two project-specific rules worth knowing up front: **no capability is claimed without a verifying test**, and
**no documentation may describe behaviour the tests do not exercise**. Everything else is negotiable.

## Security

Please do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). OpenReportOps contains no SAP, Crystal Reports SDK, or other proprietary vendor component.
Third-party components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
