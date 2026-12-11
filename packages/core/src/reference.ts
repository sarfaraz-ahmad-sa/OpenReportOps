/**
 * Confidence that OpenReportOps assigns to extracted information.
 *
 * The value is a coarse label rather than a number because adapters cannot
 * produce calibrated probabilities, and a label is harder to over-interpret.
 * - `exact`    — read directly from an authoritative field in the artifact.
 * - `derived`  — computed from authoritative data (for example a dependency map).
 * - `heuristic`— inferred from text or naming patterns; may be wrong.
 * - `unknown`  — the adapter knows the concept exists but could not read it.
 */
export type Confidence = 'exact' | 'derived' | 'heuristic' | 'unknown';

/** How a database object reference was expressed inside a report definition. */
export type ReferenceKind =
  | 'database-table'
  | 'database-view'
  | 'stored-procedure'
  | 'expression-field'
  | 'subreport'
  | 'parameter'
  | 'unresolved';

/**
 * A reference from a report to something outside the report itself.
 *
 * References are the unit of dependency analysis and of validation against a
 * live or snapshotted database schema.
 */
export interface ReportReference {
  /** Stable identifier, unique within a single report. */
  readonly id: string;
  readonly kind: ReferenceKind;
  /** Raw text as written in the report definition, e.g. `Sales.Orders`. */
  readonly raw: string;
  /** Normalized identifier used when matching against a schema snapshot. */
  readonly name: string;
  /** Owning container when known, e.g. the schema or catalog name. */
  readonly container?: string;
  /** Report section or formula from which the reference originates. */
  readonly origin?: string;
  readonly confidence: Confidence;
}
