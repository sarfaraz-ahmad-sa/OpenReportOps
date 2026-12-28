# Roadmap

Status is recorded honestly. A phase is "complete" only when its quality gates pass locally
and in CI. See [CHANGELOG.md](../CHANGELOG.md) for shipped changes.

_Last synced with the code: 2026-12-28 (`pnpm verify` passes — 30 test files, 492 tests)._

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

## Phase 1 — Core engine — **complete**

- [x] `ReportDefinition` validators and constructors that enforce invariants.
- [x] `openreportops.json` report-definition parser and JSON Schema for the format.
- [x] Format detection and routing implementation in `packages/parsers`.
- [x] Metadata, field, and parameter extraction.
- [x] Fixtures plus unit and integration tests.

**Exit criteria:** parsing a fixture produces a stable `ReportDefinition`; malformed and
oversized inputs produce typed failures, not crashes.

## Phase 2 — Analysis — **complete**

- [x] Dependency graph construction with cycle detection.
- [x] Formula extraction and intra-report dependency resolution.
- [x] Subreport reference resolution.
- [x] Report comparison producing `ComparisonReport`.
- [x] Markdown and JSON documentation generators.

## Phase 3 — MCP server — **in progress**

- [x] stdio transport using the official TypeScript SDK.
- [x] All eleven tools with Zod-validated input.
- [x] Resources for schema snapshots, capabilities, and limits.
- [x] Prompt templates.
- [x] Integration tests plus manual verification with MCP Inspector.
- [ ] Streamable HTTP transport, opt-in.

## Phase 4 — CLI — **complete**

- [x] `inspect`, `inventory`, `validate`, `compare`, `document`, `dependencies`.
- [x] Human-readable and `--json` output; documented exit codes.
- [x] Batch analysis over a directory.
- [x] Integration tests covering stdout, stderr, and exit codes.

## Phase 5 — Validation — **in progress**

- [x] Schema snapshot capture in the SQL Server, MySQL, and PostgreSQL adapters.
- [x] Missing-table and missing-column detection.
- [x] Unresolved-reference and cycle validation.
- [ ] Live-database integration tests, skipped when no connection is configured.
- [x] Security regression suite covering traversal, limits, and redaction.

## Phase 6 — Crystal Reports integration — **unverified**

- [x] Investigate documented export capabilities of licensed tools.
- [ ] Implement the verified export parser, raising capability flags one test at a time.
- [x] Optional, clearly separated Windows/.NET bridge for licensed SDK environments (implemented, tested against a fake bridge).
- [ ] Publish the verified-version matrix and limitations.

> The bridge, protocol and safe-edit layer are implemented and tested against a fake bridge.
> They have **not** been run against a licensed SAP runtime in this repository, so every
> Crystal capability remains `unverified` / `false`. See
> [crystal-reports.md](crystal-reports.md).

## Documentation — **complete**

- [x] README, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, CHANGELOG, LICENSE, THIRD-PARTY-NOTICES.
- [x] architecture, installation, security, crystal-reports, database-adapters, examples, troubleshooting,
      roadmap, report-definition-format.
- [x] claude-code, claude-desktop, copilot, cursor client guides.
- [x] cli-reference and mcp-tools generated from the binary and the server.
- [x] Documentation-claim tests, so a claim cannot drift from the code.

## Phase 7 — Release — **pending**

- [x] Finalize the README and examples.
- [x] Verify a clean install and `pnpm verify` from a fresh clone.
- [x] Verify package builds and contents (`pnpm pack`).
- [ ] Publish v0.1.0 with a tagged release and release notes.

## Contributing to the roadmap

Good first issues are labelled `good first issue`. Substantial design changes should start as
an issue using the feature request template, so the approach can be agreed before code is
written. See [CONTRIBUTING.md](../CONTRIBUTING.md).
