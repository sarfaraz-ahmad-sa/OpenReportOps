# @openreportops/analyzers

Dependency graphs, usage analysis, and report comparison. Every function here is a pure
function of the normalized `ReportDefinition`: no I/O, no clock, no locale dependence.

## Implemented

### Dependency graph — `buildDependencyGraph`

Builds a namespaced graph (`table:dbo.Orders`, `formula:NetTotal`) of what the report reads and
how its own parts depend on each other, in one deterministic pass.

* Field bindings become `binds-to` edges to their source table.
* Formula expressions become `depends-on` edges to referenced formulas and fields, and
  `binds-to` edges to tables. Database columns are deliberately *not* formula dependencies, so
  the cycle check cannot report a false positive.
* Sections, groups, and subreports contribute their own edges, including subreport link fields.
* A table the report never declared is marked `resolved: false`. That is not an error by
  itself — database tables are unresolved by nature — and schema validation is what decides
  whether it matters.

`findCycles` uses an iterative depth-first search rather than recursion, because a hostile
report can nest thousands of formula references and a recursive walk would overflow the stack
instead of reporting the cycle. Each cycle is rotated to start at its smallest id, so output is
deterministic regardless of traversal order.

### Usage analysis — `analyzeAssetUsage`

Finds every place an asset is used, which is what makes guarded deletion possible: a formula
bound to a section object, referenced by another formula, or used in a selection formula cannot
be deleted without knowing about all of those sites.

It also recognises aggregate renderings (`SumOfNetTotal`, `DistinctCountOfX`). That convention is
a heuristic, and it is applied in the safe direction: it only ever *adds* usage sites, so an
extra site makes a destructive edit more cautious, never less.

### Formula analysis — `analyzeFormulas`

Separates what a producer *declared* from what the expression text *shows*. Both directions are
reported. `undeclared` is the more serious case: tooling that trusts the declaration will miss
the dependency. Nesting depth is memoized and bounded, so a cyclic formula graph yields depth
`-1` instead of recursing forever.

### Comparison — `compareReports`

Structure-aware and keyed by stable identity (a formula by name, a parameter by name), so
reordering a report in its designer does not produce a wall of false differences. For an item
present on both sides, the changed attribute is named (`text`, `kind`, `geometry`, …) rather than
dumped as a blob.

Expressions are compared after removing whitespace *outside* braces and string literals, so a
reformatted expression is not reported as a change while `{dbo.Orders.Customer Name}` and `"a  b"`
keep their significant spaces.

Timestamps, provenance, and analysis metadata are excluded from comparison, because comparing two
runs of the same file must yield zero differences.

## Determinism

`ordering.ts` exists because `String.prototype.localeCompare` depends on the host's ICU data, so
the same input could sort differently on two machines. Every sort that affects output uses
`compareText`, a code-unit comparison. The security suite asserts that this package imports no
file-system module at all.
