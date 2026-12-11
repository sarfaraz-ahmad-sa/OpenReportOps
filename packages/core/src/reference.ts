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
  /**
   * Owning container when known, e.g. the schema or catalog name.
   *
   * The optional *attributes* on this interface accept `undefined` explicitly. The project
   * enables `exactOptionalPropertyTypes`, and for descriptive attributes such as this one
   * "absent" and "undefined" are the same thing, so requiring every producer to use a
   * conditional spread would add noise without adding safety. Structural fields elsewhere
   * stay strict.
   */
  readonly container?: string | undefined;
  /**
   * Table the reference belongs to, for column-level validation.
   *
   * Populated when the source expressed it, e.g. `dbo.Orders` for `dbo.Orders.OrderId`.
   * Kept separate from {@link container} because containers differ between platforms:
   * `container` is the schema, `table` is the relation inside it.
   */
  readonly table?: string | undefined;
  /** Column the reference points at, when the reference is column-level. */
  readonly column?: string | undefined;
  /** Report section or formula from which the reference originates. */
  readonly origin?: string | undefined;
  readonly confidence: Confidence;
}
