# @openreportops/shared

Foundational primitives reused by every OpenReportOps package.

| Export                                                                                          | Purpose                                                     |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `Result`, `ok`, `err`, `unwrap`, `mapResult`                                                    | Expected failures as values instead of exceptions.          |
| `PathSafetyError`, `isInsideRoot`, `resolveInsideRoot`, `isRealPathInsideRoot`, `toDisplayPath` | Directory-traversal prevention and leak-free display paths. |
| `ResourceLimits`, `DEFAULT_LIMITS`, `withLimits`                                                | Bounded traversal and file-size limits.                     |
| `Diagnostic`, `diagnostic`, `ErrorCode`                                                         | Stable machine-readable diagnostics and error codes.        |

## Security notes

- `resolveInsideRoot` performs a lexical containment check and rejects `..` segments, absolute
  overrides, and NUL bytes. Use `isRealPathInsideRoot` when symbolic links are a concern.
- Path errors never echo the rejected path, because absolute paths can reveal usernames or
  customer identifiers in generated reports and logs.

## Status

Implemented in Phase 0 and covered by unit tests.
