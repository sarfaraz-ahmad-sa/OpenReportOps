# Roadmap

Status is recorded honestly. A phase is "complete" only when its quality gates pass locally
and in CI. See [CHANGELOG.md](../CHANGELOG.md) for shipped changes.

## Phase 0 — Foundation — **complete**

- [x] Inspect the environment and confirm there was no existing repository to preserve.
- [x] pnpm workspace monorepo (`apps/`, `packages/`, `adapters/`, `examples/`, `tests/`, `docs/`, `.github/`).
- [x] Strict shared TypeScript baseline plus per-package project and build configs.
- [x] ESLint 10 flat config with type-aware rules; Prettier; EditorConfig.
- [x] Vitest with `unit`, `integration`, and `security` projects and source-level workspace aliases.
- [x] GitHub Actions CI, issue templates, pull request template, Dependabot.
- [x] Domain model and adapter contracts in `packages/core`.
- [x] Path safety, resource limits, `Result`, and diagnostics in `packages/shared`.
- [x] Capability declarations for all four adapters, with Crystal Reports documented as
      unverified and unsupported for raw `.rpt` binary.
- [x] Documentation set and MIT licence.

**Exit criteria:** `pnpm verify` passes — build, format check, lint, typecheck (sources and
tests), and the full Vitest suite — and CI is green.

## Phase 1 — Core engine

- [ ] `ReportDefinition` validators and constructors that enforce invariants.
- [ ] `openreportops.json` report-definition parser and JSON Schema for the format.
- [ ] Format detection and routing implementation in `packages/parsers`.
- [ ] Metadata, field, and parameter extraction.
- [ ] Fixtures plus unit and integration tests.

**Exit criteria:** parsing a fixture produces a stable `ReportDefinition`; malformed and
oversized inputs produce typed failures, not crashes.

## Phase 2 — Analysis

- [ ] Dependency graph construction with cycle detection.
- [ ] Formula extraction and intra-report dependency resolution.
- [ ] Subreport reference resolution.
- [ ] Report comparison producing `ComparisonReport`.
- [ ] Markdown and JSON documentation generators.

## Phase 3 — MCP server

- [ ] stdio transport using the official TypeScript SDK.
- [ ] All eleven tools with Zod-validated input.
- [ ] Resources for schema snapshots, capabilities, and limits.
- [ ] Prompt templates.
- [ ] Integration tests plus manual verification with MCP Inspector.
- [ ] Streamable HTTP transport, opt-in.

## Phase 4 — CLI

- [ ] `inspect`, `inventory`, `validate`, `compare`, `document`, `dependencies`.
- [ ] Human-readable and `--json` output; documented exit codes.
- [ ] Batch analysis over a directory.
- [ ] Integration tests covering stdout, stderr, and exit codes.

## Phase 5 — Validation

- [ ] Schema snapshot capture in the SQL Server, MySQL, and PostgreSQL adapters.
- [ ] Missing-table and missing-column detection.
- [ ] Unresolved-reference and cycle validation.
- [ ] Live-database integration tests, skipped when no connection is configured.
- [ ] Security regression suite covering traversal, limits, and redaction.

## Phase 6 — Crystal Reports integration

- [ ] Investigate documented export capabilities of licensed tools.
- [ ] Implement the verified export parser, raising capability flags one test at a time.
- [ ] Optional, clearly separated Windows/.NET adapter for licensed SDK environments.
- [ ] Publish the verified-version matrix and limitations.

## Documentation — **complete**

* [x] README, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, CHANGELOG, LICENSE, THIRD-PARTY-NOTICES.
* [x] architecture, installation, security, crystal-reports, database-adapters, examples, troubleshooting,
      roadmap, report-definition-format.
* [x] claude-code, claude-desktop, copilot, cursor client guides.
* [x] cli-reference and mcp-tools generated from the binary and the server.
* [x] Documentation-claim tests, so a claim cannot drift from the code.

## Phase 7 — Release

- [ ] Finalize the README and examples.
- [ ] Verify a clean install and `pnpm verify` from a fresh clone.
- [ ] Verify package builds and contents (`pnpm pack`).
- [ ] Publish v0.1.0 with a tagged release and release notes.

## Contributing to the roadmap

Good first issues are labelled `good first issue`. Substantial design changes should start as
an issue using the feature request template, so the approach can be agreed before code is
written. See [CONTRIBUTING.md](../CONTRIBUTING.md).
