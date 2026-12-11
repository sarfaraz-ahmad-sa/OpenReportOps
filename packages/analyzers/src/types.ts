import type { ReportDefinition } from '@openreportops/core';
import type { Diagnostic } from '@openreportops/shared';

/** A node in a report dependency graph. */
export interface DependencyNode {
  readonly id: string;
  readonly kind:
    | 'report'
    | 'table'
    | 'view'
    | 'field'
    | 'formula'
    | 'parameter'
    | 'section'
    | 'group'
    | 'subreport';
  readonly label: string;
  /**
   * Whether the definition declares the referenced thing.
   *
   * `false` means the report points at something it does not define — a table that only exists
   * in a database, or a dangling formula reference. An unresolved node is not an error on its
   * own: database tables are unresolved by nature, and schema validation is what decides
   * whether that matters.
   */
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
  /**
   * Node ids forming a cycle, each list rotated to start at its smallest id.
   *
   * A cycle in a formula graph is a definition error. A cycle through a subreport is a
   * recursion: legal, but it must be bounded at run time.
   */
  readonly cycles: readonly (readonly string[])[];
}

/** One usage site for a named report asset. */
export interface UsageSite {
  /** Where the use occurs: a section, object, formula, or selection formula. */
  readonly where: string;
  readonly context: 'section' | 'object' | 'formula' | 'selection-formula';
  /** How the asset is used at this site, e.g. `renders` or `summarised as SumOfNetTotal`. */
  readonly usage: string;
}

/** Every place a report asset is used, plus the count. */
export interface AssetUsage {
  readonly name: string;
  readonly sites: readonly UsageSite[];
}

/** Formula dependency information, separating declared from inferred edges. */
export interface FormulaAnalysis {
  readonly name: string;
  /** Dependencies inferred from the expression text. */
  readonly inferred: readonly string[];
  /** Dependencies the producer declared that the text does not show. */
  readonly declaredExtra: readonly string[];
  /** Dependencies present in the text but not declared by the producer. */
  readonly undeclared: readonly string[];
  /** Nesting depth, where 1 means the formula depends on no other formula, or -1 on a cycle. */
  readonly depth: number;
}

/** Structured output of a single-report analysis run. */
export interface AnalysisReport {
  readonly definition: ReportDefinition;
  readonly dependencies: DependencyGraph;
  readonly formulas: readonly FormulaAnalysis[];
  readonly fieldUsage: readonly AssetUsage[];
  readonly parameterUsage: readonly AssetUsage[];
  readonly formulaUsage: readonly AssetUsage[];
  readonly diagnostics: readonly Diagnostic[];
}

/** A single difference between two report definitions. */
export interface Difference {
  readonly change: 'added' | 'removed' | 'changed';
  readonly kind:
    | 'field'
    | 'formula'
    | 'parameter'
    | 'table'
    | 'section'
    | 'object'
    | 'group'
    | 'sort'
    | 'running-total'
    | 'subreport'
    | 'property';
  /** Stable identity of the item, e.g. a formula name. */
  readonly name: string;
  /** Normalized value before the change. Absent for `added`. */
  readonly before?: string;
  /** Normalized value after the change. Absent for `removed`. */
  readonly after?: string;
  /**
   * Attribute that changed, for `changed` entries.
   *
   * Present so a caller can tell "the formula text changed" from "the formula's kind changed"
   * without parsing a rendered string.
   */
  readonly property?: string;
}

/** Structured output of a two-report comparison. */
export interface ComparisonReport {
  readonly left: { readonly name: string; readonly path: string };
  readonly right: { readonly name: string; readonly path: string };
  readonly differences: readonly Difference[];
  readonly summary: {
    readonly added: number;
    readonly removed: number;
    readonly changed: number;
  };
  readonly diagnostics: readonly Diagnostic[];
}
