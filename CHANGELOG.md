# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Report-definition parser.** `JsonReportDefinitionAdapter` parses the versioned
  `openreportops.report-definition` 1.0 format into the normalized model, with a published JSON
  Schema at `examples/sample-schemas/report-definition-1.0.json`. It extracts metadata, fields,
  formulas, parameters, tables, sections, objects, groups, sorts, running totals, page setup,
  subreports, data sources, and derived references.
- **Format routing.** `routePath` routes a file to an adapter using a bounded 8 KiB prefix read
  instead of a full parse, reports `ambiguous` when two adapters claim a file rather than
  choosing by registration order, and reports `unsupported` with a specific reason. Known but
  unparsed formats are listed so the CLI can explain the refusal.
- **Expression tokenizer.** `tokenizeExpression` extracts `{Table.Field}`, `{@Formula}`,
  `{?Parameter}`, and `{#RunningTotal}` references from report expressions without ever
  evaluating them. `normalizeIdentifier` collapses `[dbo].[Orders]`, `"dbo"."Orders"`, and
  backtick quoting to one canonical name.
- **Reference derivation.** Column-level `ReportReference` values (`table`, `column`) are
  derived from field bindings, formula bodies, and selection formulas, with `exact` versus
  `derived` confidence recorded so an inference is never presented as a fact.
- **Coverage tracking.** `ReportCoverage` records which areas a document declared, so an export
  that omits formulas is reported as "not present" rather than "no formulas".
- **Credential detection.** `findSensitiveKeys` reports where a document carries
  credential-shaped data _without_ reading the value, and `report.metadata` is filtered
  independently because it accepts free-form values.
- `definedOnly` in `@openreportops/shared` for building objects under
  `exactOptionalPropertyTypes` without scattering conditional spreads.

### Changed

- Unknown top-level keys in a report definition are now ignored and reported as an `info`
  diagnostic instead of failing validation. This is both more forgiving for forward compatibility
  and safer: no key from an untrusted document is ever written through to an object prototype.
- `ReportParameter.valueType` accepts `blob`, so a binary parameter is no longer silently
  downgraded to `unknown`.
- `ReportDefinition.tables` now folds in the legacy `dependencies.tables`/`dependencies.views`
  block, keeping `tables` consistent with `coverage.tables`.

* pnpm workspace monorepo with `apps/` (cli, mcp-server), `packages/`
  (shared, core, parsers, analyzers, validators, migration), and `adapters/`
  (crystal-reports, sql-server, mysql, postgresql).
* Strict shared TypeScript baseline plus per-package typecheck and build configs.
* ESLint 10 flat config with type-aware rules, Prettier, and EditorConfig.
* Vitest setup with `unit`, `integration`, and `security` projects, resolved
  against TypeScript sources so tests run without a prior build.
* Domain model and contracts in `@openreportops/core`: `ReportDefinition`,
  `ReportReference`, `ReportAdapter`, `AdapterCapabilities`,
  `DatabaseAdapter`, `SchemaSnapshot`, and `AdapterRegistry`.
* `@openreportops/shared`: `Result` helpers, path-safety checks
  (lexical and symlink-aware), `ResourceLimits`, `Diagnostic`, and the stable
  `ErrorCode` vocabulary.
* Honest capability declarations for every adapter. Crystal Reports capabilities
  are all `false`; raw `.rpt` binary parsing is not supported.
* GitHub Actions CI running build, format check, lint, typecheck (sources and
  tests), and the full test suite.
* Issue templates, pull request template, Dependabot config, and CODEOWNERS.
* Documentation set: architecture, installation, security, Crystal Reports, CLI
  reference, MCP tools, and roadmap.
* Example report definitions, sample schema snapshot, and MCP client
  configurations.
* Security regression suite covering traversal, resource limits, credential
  redaction, and capability honesty.

### Notes

- Crystal Reports `.rpt` binary parsing is intentionally unsupported; features
  that require a licensed SAP runtime remain marked `unverified`.
- See [docs/roadmap.md](docs/roadmap.md) for phase-level status.

## [0.1.0] - Unreleased

Not yet released. Phase 7 covers the v0.1.0 release once the engine is functional
and verified.
