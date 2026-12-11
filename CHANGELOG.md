# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- pnpm workspace monorepo with `apps/` (cli, mcp-server), `packages/`
  (shared, core, parsers, analyzers, validators, migration), and `adapters/`
  (crystal-reports, sql-server, mysql, postgresql).
- Strict shared TypeScript baseline plus per-package typecheck and build configs.
- ESLint 10 flat config with type-aware rules, Prettier, and EditorConfig.
- Vitest setup with `unit`, `integration`, and `security` projects, resolved
  against TypeScript sources so tests run without a prior build.
- Domain model and contracts in `@openreportops/core`: `ReportDefinition`,
  `ReportReference`, `ReportAdapter`, `AdapterCapabilities`,
  `DatabaseAdapter`, `SchemaSnapshot`, and `AdapterRegistry`.
- `@openreportops/shared`: `Result` helpers, path-safety checks
  (lexical and symlink-aware), `ResourceLimits`, `Diagnostic`, and the stable
  `ErrorCode` vocabulary.
- Honest capability declarations for every adapter. Crystal Reports capabilities
  are all `false`; raw `.rpt` binary parsing is not supported.
- GitHub Actions CI running build, format check, lint, typecheck (sources and
  tests), and the full test suite.
- Issue templates, pull request template, Dependabot config, and CODEOWNERS.
- Documentation set: architecture, installation, security, Crystal Reports, CLI
  reference, MCP tools, and roadmap.
- Example report definitions, sample schema snapshot, and MCP client
  configurations.
- Security regression suite covering traversal, resource limits, credential
  redaction, and capability honesty.

### Notes

- Phase 0 only. No parser, analyzer, validator, CLI command, or MCP tool is
  implemented yet. Capability flags and documentation state this explicitly.

## [0.1.0] - Unreleased

Not yet released. Phase 7 covers the v0.1.0 release once the engine is functional
and verified.
