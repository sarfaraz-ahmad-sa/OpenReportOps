import type { ReportDefinition } from '@openreportops/core';
import type { Diagnostic } from '@openreportops/shared';

/** Output formats OpenReportOps can emit. */
export type DocumentFormat = 'markdown' | 'json';

/** A rendered document, ready to be written to disk or returned to a caller. */
export interface GeneratedDocument {
  readonly format: DocumentFormat;
  /** Suggested file name, always relative to the output directory. */
  readonly fileName: string;
  readonly contents: string;
}

/** Inventory of every report found under an analysis root. */
export interface ReportInventory {
  readonly reports: readonly {
    readonly name: string;
    readonly path: string;
    readonly format: string;
    readonly fieldCount: number;
    readonly parameterCount: number;
    readonly formulaCount: number;
    readonly subreportCount: number;
  }[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Qualitative size of a migration effort. */
export type MigrationEffort = 'low' | 'medium' | 'high' | 'unknown';

/** Assessment of what it would take to migrate a report off its current platform. */
export interface MigrationAssessment {
  readonly report: string;
  readonly sourcePlatform: string;
  readonly effort: MigrationEffort;
  /** Concepts that have no direct equivalent on the target platform. */
  readonly blockers: readonly Diagnostic[];
  /** Mechanical work that can be scripted or automated. */
  readonly automatable: readonly Diagnostic[];
  /**
   * Notes about the assessment itself, not about the report.
   *
   * Separate from `automatable` so a reader is not told there is work to do when the only remark is
   * that no target platform was supplied.
   */
  readonly notes: readonly Diagnostic[];
  readonly definition: ReportDefinition;
}
