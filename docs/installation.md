# Installation

## 1. Requirements

| Tool    | Version            | Notes                                                          |
| ------- | ------------------ | -------------------------------------------------------------- |
| Node.js | 22 LTS or 24       | Node 25+ is outside the supported range declared in `engines`. |
| pnpm    | 10, 11, or 12      | `npm install -g pnpm`                                          |
| Git     | any recent version | Needed to clone and contribute.                                |

The repository pins the expected Node line in `.nvmrc`:

```bash
nvm use
```

The root `.npmrc` sets `engine-strict=true`, so an unsupported Node or pnpm version fails
the install immediately instead of producing confusing downstream errors.

## 2. Install from source

```bash
git clone https://github.com/sarfaraz-ahmad-sa/OpenReportOps.git
cd OpenReportOps
pnpm install
pnpm build
```

`pnpm install` installs the workspace in one pass: the root toolchain, six `packages/`,
four `adapters/`, and two `apps/`.

> **Note.** `openreportops` is not published to npm yet. This section will gain an
> `npm install -g openreportops` quick start when v0.1.0 is released.

## 3. Workspace commands

Run these from the repository root.

| Command                 | What it does                                                                |
| ----------------------- | --------------------------------------------------------------------------- |
| `pnpm build`            | Builds every package in topological order (`pnpm -r --sort run build`).     |
| `pnpm clean`            | Removes `dist/` output from every package.                                  |
| `pnpm typecheck`        | Type-checks each package in isolation.                                      |
| `pnpm typecheck:tests`  | Type-checks `tests/` and the root Vitest config.                            |
| `pnpm lint`             | Runs ESLint across the monorepo.                                            |
| `pnpm lint:fix`         | ESLint with autofixes.                                                      |
| `pnpm format`           | Rewrites files with Prettier.                                               |
| `pnpm format:check`     | Verifies formatting without writing.                                        |
| `pnpm test`             | Runs all three Vitest projects once.                                        |
| `pnpm test:unit`        | Unit tests only (`packages/*/src/**/*.test.ts`).                            |
| `pnpm test:integration` | Integration tests (apps, adapters, `tests/integration`).                    |
| `pnpm test:security`    | Security regression tests (`tests/security`).                               |
| `pnpm test:watch`       | Vitest in watch mode.                                                       |
| `pnpm test:coverage`    | Coverage report written to `coverage/`.                                     |
| `pnpm verify`           | The full gate: build, format check, lint, typecheck, typecheck tests, test. |
| `pnpm verify:clean`     | Removes all `dist/` output, then runs the full gate from that clean state.  |

## 4. Verify an install

```bash
pnpm verify
```

Expect a clean build, a Prettier pass, zero ESLint errors, zero type errors, and a passing
Vitest run across the `unit`, `integration`, and `security` projects.

To confirm the same thing from a state with no build output at all, run:

```bash
pnpm verify:clean
```

This deletes every package's `dist/` directory, fails immediately if any `dist/` survives or if
a workspace member has no `clean` script, and only then runs the gate. Use it before opening a
pull request and whenever a build-related change could affect the gate — it is the only command
that reproduces what CI does on a fresh checkout.

## 5. Build before lint and typecheck

This is the one ordering rule in the project, and it is not a style preference.

**`pnpm build` must run before `pnpm lint`, `pnpm typecheck`, and `pnpm typecheck:tests`.**

Two mechanisms make the order mandatory:

- ESLint applies type-aware rules (`recommendedTypeChecked`) to `packages/*/src`,
  `apps/*/src`, and `adapters/*/src`, resolving types through `projectService`.
- Each package's `tsconfig.json` resolves the other workspace packages through their
  `package.json` `main` and `types` fields, which point at `dist/`.

In a fresh clone there is no `dist/`, so cross-package types cannot be resolved. The result is
not a small number of warnings: a clean checkout produced roughly 2,600
`@typescript-eslint/no-unsafe-member-access` errors and
`Cannot find module '@openreportops/shared'` failures, none of which were real defects. Building
first removes all of them.

`pnpm verify` and `pnpm verify:clean` both build first, so they are always safe to run.
The individual commands are only safe in this order:

```bash
pnpm build
pnpm format:check
pnpm lint
pnpm typecheck
pnpm typecheck:tests
pnpm test
```

CI runs the same sequence in the same order. Do not reorder the steps in
`.github/workflows/ci.yml` or `.github/workflows/release.yml`; the `Build` step carries a comment
explaining why it sits where it does.

## 6. Troubleshooting

**`Unsupported engine` during install.** Your Node version is outside
`>=22.0.0 <26.0.0`. Switch with `nvm use`, then re-run `pnpm install`.

**`ERR_PNPM_NO_MATCHING_VERSION` or unresolved workspace packages.** The lockfile and
`package.json` files disagree. Run `pnpm install` from the repository root, not from a
subpackage, so workspace links are created.

**ESLint reports thousands of type-aware rule failures, or `tsc` cannot find
`@openreportops/shared`.** You are running lint or typecheck before a build. Cross-package types
resolve through each package's `dist/`, which does not exist yet. Run `pnpm build` first, or use
`pnpm verify`. See section 5.

**ESLint reports type-aware rule failures in a package you just edited.** Type-aware lint
uses the package's `tsconfig.json` through `projectService`. Make sure the file is inside
that package's `include` list; files outside a listed project cannot be type-checked.

**`pnpm test` cannot resolve `@openreportops/*`.** Tests resolve workspace packages through
aliases in `vitest.config.ts` rather than through `dist/`. If you add a new workspace
package, add its alias there as well.

**Prettier check fails in CI but not locally.** Formatting is pinned to LF. On Windows, set
`core.autocrlf` appropriately; `.gitattributes` and `.editorconfig` enforce LF on commit.
