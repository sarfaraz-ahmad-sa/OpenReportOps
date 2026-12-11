import type { Diagnostic } from '@openreportops/shared';

/** What a validation run was able to check, so results are never overstated. */
export interface ValidationScope {
  readonly checkedMissingTables: boolean;
  readonly checkedMissingColumns: boolean;
  readonly checkedUnresolvedReferences: boolean;
  readonly checkedDependencyCycles: boolean;
  /** Schema snapshots used, identified by id rather than by connection string. */
  readonly schemaSources: readonly string[];
}

/** Aggregated validation outcome for one report definition. */
export interface ValidationResult {
  readonly report: string;
  readonly path: string;
  readonly scope: ValidationScope;
  readonly diagnostics: readonly Diagnostic[];
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly info: number;
  };
}
