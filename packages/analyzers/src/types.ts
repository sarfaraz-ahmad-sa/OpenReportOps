import type { ReportDefinition } from '@openreportops/core';
import type { Diagnostic } from '@openreportops/shared';

/** A node in a report dependency graph. */
export interface DependencyNode {
  readonly id: string;
  readonly kind: 'report' | 'table' | 'view' | 'field' | 'formula' | 'parameter' | 'subreport';
  readonly label: string;
  readonly resolved: boolean;
}

/** A directed edge in a report dependency graph. */
export interface DependencyEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: 'references' | 'depends-on' | 'binds-to' | 'links-to';
}

/** Directed graph describing internal and external report dependencies. */
export interface DependencyGraph {
  readonly nodes: readonly DependencyNode[];
  readonly edges: readonly DependencyEdge[];
  /** Node ids taking part in a cycle, which usually indicates a recursive subreport. */
  readonly cycles: readonly (readonly string[])[];
}

/** Structured output of a single-report analysis run. */
export interface AnalysisReport {
  readonly definition: ReportDefinition;
  readonly dependencies: DependencyGraph;
  readonly diagnostics: readonly Diagnostic[];
}

/** A single field-level difference between two report definitions. */
export interface FieldDifference {
  readonly change: 'added' | 'removed' | 'changed' | 'unchanged';
  readonly kind: 'field' | 'formula' | 'parameter' | 'dependency' | 'subreport';
  readonly name: string;
  readonly before?: string;
  readonly after?: string;
}

/** Structured output of a two-report comparison. */
export interface ComparisonReport {
  readonly left: { readonly name: string; readonly path: string };
  readonly right: { readonly name: string; readonly path: string };
  readonly differences: readonly FieldDifference[];
  readonly diagnostics: readonly Diagnostic[];
}
