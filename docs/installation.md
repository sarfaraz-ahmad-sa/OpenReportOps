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

## 4. Verify an install

```bash
pnpm verify
```

Expect a clean build, a Prettier pass, zero ESLint errors, zero type errors, and a passing
Vitest run across the `unit`, `integration`, and `security` projects.

## 5. Troubleshooting

**`Unsupported engine` during install.** Your Node version is outside
`>=22.0.0 <26.0.0`. Switch with `nvm use`, then re-run `pnpm install`.

**`ERR_PNPM_NO_MATCHING_VERSION` or unresolved workspace packages.** The lockfile and
`package.json` files disagree. Run `pnpm install` from the repository root, not from a
subpackage, so workspace links are created.

**ESLint reports type-aware rule failures in a package you just edited.** Type-aware lint
uses the package's `tsconfig.json` through `projectService`. Make sure the file is inside
that package's `include` list; files outside a listed project cannot be type-checked.

**`pnpm test` cannot resolve `@openreportops/*`.** Tests resolve workspace packages through
aliases in `vitest.config.ts` rather than through `dist/`. If you add a new workspace
package, add its alias there as well.

**Prettier check fails in CI but not locally.** Formatting is pinned to LF. On Windows, set
`core.autocrlf` appropriately; `.gitattributes` and `.editorconfig` enforce LF on commit.
