# Test fixtures

Shared fixtures for the integration and security suites.

## Layout

```text
tests/
  integration/       Cross-package tests: apps, adapters, and examples.
  security/          Regression tests for documented security guarantees.
  fixtures/          Shared input files.
    local/           Git-ignored. Never commit files here.
```

Most fixtures live next to the code that uses them (`packages/*/src/**/*.test.ts` alongside
small inline data) or under [`examples/`](../../examples), which is documented and reviewed.
Use this directory only for inputs shared by more than one suite.

## Rules

1. **Redistributable only.** Fixtures must be original, synthetic, or licensed for inclusion
   in a public MIT repository.
2. **No customer data.** No real reports, no real row data, no server names, no credentials.
   Use `example.invalid` (reserved by RFC 2606) for hostnames and obvious placeholders such
   as `NOT_A_REAL_PASSWORD` for secrets. The security suite asserts these placeholders stay
   placeholders.
3. **No proprietary vendor files.** Do not commit Crystal Reports `.rpt` binaries or any
   vendor sample file. See [docs/crystal-reports.md](../../docs/crystal-reports.md).
4. **Keep fixtures small.** Large binaries bloat the repository; generate synthetic data at
   test time instead.
5. **Unavailable fixtures must skip loudly.** If a test needs a file that cannot be
   distributed, gate it behind an environment variable and fail the assertion with an
   explicit message if the variable is set but the file is absent. Never silently skip.

`fixtures/local/` exists so contributors can point tests at private inputs locally. It is
listed in `.gitignore` and must never be committed.
