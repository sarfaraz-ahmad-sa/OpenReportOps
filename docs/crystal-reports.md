# Crystal Reports support

This page exists to prevent a common misunderstanding, so please read it before filing an
issue about `.rpt` parsing.

## Short version

- Crystal Reports `.rpt` files are a **proprietary, undocumented binary container**.
- OpenReportOps does **not** parse arbitrary `.rpt` files, and will not claim to.
- OpenReportOps does **not** bundle, wrap, redistribute, or reverse-engineer any SAP or
  Crystal Reports SDK component.
- The supported path is to consume **exports** produced by a licensed Crystal Reports
  environment, once that export structure has been verified by integration tests against
  legally obtained sample reports.
- Raw `.rpt` binary parsing is **not supported**, is not on the roadmap as a supported
  feature, and is not planned.

## What "supported" will mean

Support is claimed per capability, only after an integration test proves it. The adapter
declares what it can read through `AdapterCapabilities`:

```ts
export const CRYSTAL_REPORTS_CAPABILITIES = {
  metadata: false,
  fields: false,
  parameters: false,
  formulas: false,
  sections: false,
  subreports: false,
  dataSources: false,
  dependencies: false,
} as const;
```

Every flag is `false` today. A flag is raised only when a fixture that a contributor can
legally distribute reproduces the capability in CI. Because flags drive what appears in
generated documentation, an unsupported capability is reported as "not extracted for this
format" rather than as an empty result.

## Input kinds

| Input kind                                   | Status                             | Notes                                             |
| -------------------------------------------- | ---------------------------------- | ------------------------------------------------- |
| `report-definition-export`                   | Recognised; parser not implemented | Verified export format, Phase 6.                  |
| `raw-rpt-binary`                             | **Not supported**                  | Declared only so the CLI can explain the refusal. |
| `.rpt` files copied from a production system | **Not processed**                  | No documented structure to read.                  |

When OpenReportOps is pointed at an unsupported `.rpt` file, the expected behaviour is a
clear `ERR_UNSUPPORTED_FORMAT` diagnostic explaining what to export instead — never a
best-effort guess and never a crash.

## Licensing and redistribution

- No SAP, Crystal Reports, or third-party proprietary binary is included in this repository.
- No copyrighted report file is bundled. Fixtures must be original, synthetic, or
  redistributable under a licence that permits inclusion in a public repository; if a
  source fixture is not redistributable, the test is skipped with an explicit message rather
  than shipping the file.
- Contributing an integration test does not require contributing a proprietary file. In that
  case, document the export procedure so another contributor with a licensed environment can
  reproduce the test locally.

## Verified-version policy

The adapter will list the Crystal Reports versions it was verified against. Versions outside
that list are reported as **unverified**, not as failing, so that no one infers a guarantee
that was never tested.

## Roadmap for this adapter

| Phase  | Deliverable                                                                                              |
| ------ | -------------------------------------------------------------------------------------------------------- |
| 0      | Capability declaration, documentation, honest default-all-`false` flags.                                 |
| 6      | Investigation of documented export capabilities, then the verified export parser with integration tests. |
| Post-6 | Optional, clearly separated Windows/.NET adapter for licensed SDK environments.                          |

## Building the Windows bridge

The optional C# bridge lives in `adapters/crystal-reports/bridge`. It targets **.NET Framework
4.8**, because the SAP Crystal Reports runtime for .NET ships as .NET Framework assemblies and
cannot be loaded by a .NET (Core) host process.

`pnpm verify` does **not** compile it. The bridge needs a .NET SDK, which is not part of the
Node toolchain, so a C# compile error will not fail the main gate. The
[`crystal-bridge` workflow](../.github/workflows/crystal-bridge.yml) builds it on
`windows-latest` for that reason. If you change anything under the bridge, build it yourself:

```bash
dotnet build adapters/crystal-reports/bridge/OpenReportOps.CrystalBridge.csproj \
  -c Release \
  -p:CrystalRuntimeAvailable=false \
  --nologo
```

`-p:CrystalRuntimeAvailable=false` is the same configuration CI uses: no proprietary assembly is
referenced, so the project compiles on a machine with no Crystal installation. It is also the
configuration the bridge itself expects on such a machine — it answers the handshake with
`runtimeAvailable=false` and lists no operations.

The project sets `TreatWarningsAsErrors` and `Nullable enable`, so it compiles cleanly with zero
warnings. Two consequences are worth knowing when editing it:

- The .NET Framework reference assemblies predate nullable annotations, so BCL methods such as
  `string.IsNullOrEmpty` carry no null-state information. A null check written as
  `if (string.IsNullOrEmpty(value))` will not narrow `value` for the compiler; write
  `value == null || value.Length == 0` instead.
- `string.Contains(string, StringComparison)` does not exist on .NET Framework 4.8. Use
  `IndexOf(..., StringComparison) >= 0`. Note that `Enumerable.ToHashSet` **is** available — it
  arrived in .NET Framework 4.7.2 — despite often being described as a .NET Standard 2.1-only API.

Build output goes to `bin/` and `obj/`, which are git-ignored. Never commit them.

## Frequently asked

**Can OpenReportOps read my `.rpt` files today?** No. Nothing in the repository reads raw
`.rpt` binary.

**Will it ever?** Not as a supported feature. Only exports produced by a licensed tool are in
scope.

**Can you ship the Crystal Reports SDK so it works out of the box?** No. Redistributing
proprietary components is not permitted and not part of this project.
