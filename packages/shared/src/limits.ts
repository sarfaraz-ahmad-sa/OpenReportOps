/**
 * Resource limits applied to every file-system and archive traversal.
 *
 * Reporting systems routinely contain deeply nested folder trees and very large
 * exports. Unbounded traversal is a denial-of-service vector, so all limits are
 * explicit, configurable, and enforced by the core before any adapter runs.
 */
export interface ResourceLimits {
  /** Largest single file OpenReportOps will read, in bytes. */
  readonly maxFileSizeBytes: number;
  /** Maximum directory depth relative to the analysis root. */
  readonly maxDepth: number;
  /** Maximum number of files visited by a single inventory operation. */
  readonly maxFiles: number;
  /** Maximum number of diagnostics retained before results are truncated. */
  readonly maxDiagnostics: number;
  /** Maximum number of characters read from a single formula or expression. */
  readonly maxExpressionLength: number;
}

/** Conservative defaults suitable for interactive use on a developer laptop. */
export const DEFAULT_LIMITS: ResourceLimits = Object.freeze({
  maxFileSizeBytes: 32 * 1024 * 1024,
  maxDepth: 32,
  maxFiles: 10_000,
  maxDiagnostics: 5_000,
  maxExpressionLength: 100_000,
});

/** Replace individual limits while keeping documented defaults for the rest. */
export function withLimits(overrides: Partial<ResourceLimits> = {}): ResourceLimits {
  return { ...DEFAULT_LIMITS, ...overrides };
}
