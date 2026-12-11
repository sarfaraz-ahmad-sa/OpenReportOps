# @openreportops/engine

Report inspection orchestration shared by the CLI and the MCP server.

## Why this package exists

Both applications need to answer "which reports are here?", "load this one", and "what does it depend
on?". If each answered independently they would eventually differ — a limit enforced in one but not the
other is a security hole reachable through whichever interface a user happens to reach for. There is one
implementation, here.

Everything is plain data in and plain data out. Formatting belongs to the caller: the CLI renders a
table, the MCP server returns JSON, and neither decides what an analysis means.

## What it guarantees

The loading path is where both interfaces get their safety properties, so they are tested here:

- **Containment first.** A path is rejected lexically before any file-system call, so a traversal attempt
  is reported as a traversal attempt rather than as a missing file.
- **Size checked through an open handle**, so a file growing between the check and the read cannot
  exceed the limit.
- **No symlinks followed** during discovery, because following one is how a bounded walk leaves the root
  without any single path looking wrong.
- **Bounded on depth, file count, and file size.** A limit that is hit produces a failure, never a
  silently truncated result: a user who believes they have seen every report is worse off than one who
  knows the walk stopped.
- **Deterministic discovery order**, so a bounded run is reproducible.

## Operations

Inspection, inventory, field/formula/parameter/table/section/object metadata, dependency analysis,
validation, comparison, documentation, migration assessment, and a full analysis export.
