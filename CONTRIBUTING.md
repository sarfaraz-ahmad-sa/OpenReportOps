# Contributing to OpenReportOps

Thanks for considering a contribution. This project aims to be genuinely useful and
trustworthy, which means being explicit about what is and is not implemented — and keeping it
that way.

Everyone participating is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to contribute

| Contribution                          | Where to start                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Add or improve a report parser        | `packages/parsers`, see [docs/architecture.md](docs/architecture.md#6-extensibility-adding-an-adapter) |
| Add a database adapter                | `adapters/`, follow an existing adapter's structure                                                    |
| Improve analysis or comparison output | `packages/analyzers`                                                                                   |
| Add tests or fixtures                 | the package's `src/**/*.test.ts`, or `tests/`                                                          |
| Improve documentation                 | `README.md` and `docs/`                                                                                |
| Report a bug or a security issue      | issue templates, or [SECURITY.md](SECURITY.md) for vulnerabilities                                     |

If you are new here, look for issues labelled `good first issue`. If you want to work on
something larger, open an issue using the feature request template first so the design can be
agreed before you write code.

## Development setup

```bash
git clone https://github.com/sarfaraz-ahmad-sa/OpenReportOps.git
cd OpenReportOps
pnpm install
pnpm verify
```

Requirements and troubleshooting: [docs/installation.md](docs/installation.md).

## Ground rules

These are not stylistic preferences; they are the project's correctness contract.

1. **No unverified features.** Do not raise an `AdapterCapabilities` flag or document a
   capability until a test proves it. An empty result must never be presented as a verified
   one.
2. **No placeholder code presented as working.** No stub that returns fabricated data, no
   `TODO` inside a feature you are claiming is complete.
3. **No silent error handling.** A caught error either produces a `Diagnostic` or is
   rethrown with context. Empty `catch` blocks are rejected.
4. **Report as data, never code.** Never add an expression evaluator, `eval`, `new Function`,
   or dynamic module loading for report content.
5. **Every new read path goes through `packages/shared`.** Use `resolveInsideRoot` /
   `isRealPathInsideRoot` and respect `ResourceLimits`.
6. **Never execute model-generated SQL** and never pass it to an adapter automatically.
7. **Never log, store, or return secrets.** No connection strings or passwords in output,
   diagnostics, fixtures, or error messages.
8. **No new runtime dependency without justification** in the pull request description.
   Keep the dependency tree small.
9. **Backward compatibility.** `@openreportops/*` public APIs are treated as public. Changing
   an exported type or signature requires a changelog entry and, where feasible, an
   additive migration path.
10. **Tests for every behaviour change.** Bug fixes need a test that fails before the fix.

## Workflow

1. Fork the repository and branch from `main`:
   `git checkout -b feat/short-description`.
2. Make your change in small, reviewable commits.
3. Run the quality gate before pushing:

   ```bash
   pnpm verify
   ```

   Or the individual steps, which is faster while iterating. **`pnpm build` must come first:**
   lint and typecheck resolve cross-package types through each package's `dist/`, so running
   them against an unbuilt tree produces thousands of spurious type errors. See
   [docs/installation.md](docs/installation.md#5-build-before-lint-and-typecheck).

   ```bash
   pnpm build
   pnpm format:check
   pnpm lint
   pnpm typecheck
   pnpm typecheck:tests
   pnpm test
   ```

   To run the whole gate against a tree with no build output — the same starting point as a
   fresh CI checkout — use:

   ```bash
   pnpm verify:clean
   ```

   It deletes every `dist/` directory, fails if any `dist/` survives or a workspace member has no
   `clean` script, and then runs the full gate. Run it before opening a pull request when your
   change touches the build, the TypeScript configuration, or a package boundary.

   **The C# bridge is not covered by `pnpm verify`.** It needs a .NET SDK, which is not part of the
   Node toolchain, so `adapters/crystal-reports/bridge` is compiled by the separate
   [`crystal-bridge` workflow](.github/workflows/crystal-bridge.yml) on Windows. If you change
   anything under the bridge, build it locally before opening the pull request — a compile error
   there will pass every TypeScript gate. See
   [docs/crystal-reports.md](docs/crystal-reports.md#building-the-windows-bridge).

4. Open a pull request against `main` and fill in the template. CI must be green.
5. Respond to review feedback. Maintainers squash-merge when the change is ready.

The `verify` gate must pass locally before a pull request is reviewed. "It passes on my
machine" is not a substitute for actually running it — and neither is claiming a test passed
without running it.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <description>

[optional body]

[optional footer]
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`.
Scope is normally a package or directory name: `core`, `parsers`, `adapters/crystal-reports`,
`cli`, `mcp-server`, `docs`, `ci`.

Examples:

```text
feat(parsers): add openreportops.json report-definition parser
fix(shared): reject NUL bytes in path segments
docs(crystal-reports): clarify verified-version policy
test(security): cover symlink escape through realpath
```

## Code standards

- **TypeScript strict mode only.** No `any`, no non-null assertion as a substitute for
  narrowing, no `@ts-ignore` without a comment explaining why it is unavoidable.
- **Small modules with one responsibility.** If a file grows past a few hundred lines, it
  probably contains two responsibilities.
- **Interfaces at package boundaries.** Internal helpers can be concrete; anything exported
  and consumed across packages should describe a contract.
- **Comment the why, not the what.** A comment should explain a non-obvious decision, a
  safety property, or a platform quirk. Do not narrate the code.
- **Prettier owns formatting.** Do not hand-format; run `pnpm format`.

## Adding a package

1. Create the directory under `packages/`, `adapters/`, or `apps/`.
2. Copy the package skeleton: `package.json`, `tsconfig.json`, `tsconfig.build.json`,
   `src/index.ts`, `README.md`.
3. Set `main`, `types`, and `exports` to point at `dist/`.
4. Add the package to `pnpm-workspace.yaml` if it is in a new top-level directory.
5. Add an alias entry in `vitest.config.ts` and `tsconfig.json` so tests resolve sources.
6. Keep the `clean` script (`rimraf dist`). `pnpm verify:clean` runs
   `scripts/assert-clean.js`, which fails if any workspace member lacks a `clean` script or
   still has a `dist/` directory after cleaning. A new package without one breaks the gate.
7. Add a CI job entry if the package needs a different toolchain.
8. Reference it from the composition root (`apps/cli` or `apps/mcp-server`), never by import
   side effect.

## Fixtures

Report fixtures must be redistributable. Do not commit customer reports, reports containing
real data, credentials, server names, or proprietary vendor files.

- Prefer synthetic fixtures you wrote yourself.
- If a fixture cannot be shared publicly, do not ship it: write the test to skip with an
  explicit message and document how a licensed contributor can run it locally.
- `tests/fixtures/local/` and `examples/report-definitions/local/` are git-ignored for
  exactly this reason.

See [docs/crystal-reports.md](docs/crystal-reports.md) for the Crystal Reports rules.

## Documentation

Documentation must describe what the project actually does. When you change behaviour,
update the relevant file in `docs/` in the same pull request, and add an entry under
`## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).

## Release process

Maintainers only. Full instructions will be added in Phase 7; the outline is:

1. Ensure `main` is green and `pnpm verify` passes from a clean clone.
2. Move `## [Unreleased]` entries into a new version section in `CHANGELOG.md`.
3. Bump versions across the workspace and update the pnpm lockfile.
4. Verify build output and `pnpm pack` contents for each publishable package.
5. Tag the release and publish to npm.
6. Publish GitHub release notes.

Publishing to npm and pushing to a public remote are separate, explicitly authorised steps.
Contributors must not publish packages or push to `sarfaraz-ahmad-sa/OpenReportOps`.

## Questions

Open a discussion or an issue. For anything security-related, use
[SECURITY.md](SECURITY.md) instead.
