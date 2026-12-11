import type {
  PageSetup,
  ReportGroup,
  ReportObject,
  ReportRunningTotal,
  ReportSort,
  ReportTable,
} from './object.js';
import type { Confidence, ReportReference } from './reference.js';

/**
 * A parameter declared by a report definition.
 *
 * Values are intentionally absent: a report definition may carry default values
 * that contain credentials or customer identifiers, and OpenReportOps never
 * redistributes them. Only the parameter's shape is modelled.
 */
export interface ReportParameter {
  readonly name: string;
  readonly kind: 'discrete' | 'range' | 'multi-value' | 'unknown';
  readonly valueType: 'string' | 'number' | 'date' | 'boolean' | 'blob' | 'unknown';
  readonly isRequired: boolean;
  readonly hasDefault: boolean;
  readonly origin?: string;
  readonly confidence: Confidence;
}

/**
 * A formula or calculated expression found in a report definition.
 *
 * `text` holds the raw expression. It is untrusted input: OpenReportOps never
 * evaluates it. See `docs/security.md`.
 */
export interface ReportFormula {
  readonly name: string;
  readonly kind: 'formula' | 'sql-expression' | 'summary' | 'running-total' | 'unknown';
  readonly text: string;
  /** Names of other formulas or fields this expression depends on. */
  readonly dependsOn: readonly string[];
  readonly origin?: string;
  readonly confidence: Confidence;
}

/** A section (band) of a report and the fields it renders. */
export interface ReportSection {
  readonly name: string;
  readonly kind:
    | 'report-header'
    | 'page-header'
    | 'group-header'
    | 'detail'
    | 'group-footer'
    | 'page-footer'
    | 'report-footer'
    | 'subreport'
    | 'unknown';
  readonly fields: readonly string[];
  readonly level?: number;
}

/** A column or field bound to the report, as distinct from a formula. */
export interface ReportField {
  /** Display name inside the report designer. */
  readonly name: string;
  readonly dataType: 'string' | 'number' | 'date' | 'boolean' | 'blob' | 'unknown';
  /** Fully qualified source when the field is bound to a database column. */
  readonly source?: string;
  readonly origin?: string;
  readonly confidence: Confidence;
}

/** A reference from a parent report to a subreport. */
export interface SubreportLink {
  readonly name: string;
  /** Path to the subreport definition as written in the parent report. */
  readonly target: string;
  readonly resolvedPath?: string;
  readonly linkFields: readonly string[];
  readonly confidence: Confidence;
}

/** The data source a report is bound to, without any connection secrets. */
export interface ReportDataSource {
  /** Driver or provider family, e.g. `sql-server`, `mysql`, `postgresql`. */
  readonly kind: string;
  /** Logical name of the connection as recorded in the report, if present. */
  readonly name?: string;
  readonly server?: string;
  readonly database?: string;
  /** SQL command text when the report uses a command object. */
  readonly commandText?: string;
  readonly confidence: Confidence;
}

/**
 * Records which areas the source artifact actually declared.
 *
 * Without this, an export that simply omits formulas is indistinguishable from a report
 * that has none, and OpenReportOps would present "0 formulas" as a verified fact. Every
 * consumer that reports counts must consult this first.
 */
export interface ReportCoverage {
  readonly parameters: boolean;
  readonly formulas: boolean;
  readonly fields: boolean;
  readonly sections: boolean;
  readonly objects: boolean;
  readonly groups: boolean;
  readonly sorts: boolean;
  readonly runningTotals: boolean;
  readonly subreports: boolean;
  readonly tables: boolean;
  readonly pageSetup: boolean;
  readonly selectionFormula: boolean;
}

/** Provenance describing which adapter produced an analysis result. */
export interface ReportProvenance {
  readonly adapter: string;
  readonly adapterVersion: string;
  readonly sourcePath: string;
  readonly sourceFormat: string;
  readonly sourceBytes?: number;
  /** ISO-8601 timestamp of when the analysis ran. */
  readonly analyzedAt: string;
}

/** Fully parsed, adapter-neutral representation of a report definition. */
export interface ReportDefinition {
  /** Report name as declared in the definition, falling back to the file name. */
  readonly name: string;
  readonly format: string;
  readonly formatVersion?: string;
  readonly description?: string;
  readonly parameters: readonly ReportParameter[];
  readonly formulas: readonly ReportFormula[];
  readonly fields: readonly ReportField[];
  readonly sections: readonly ReportSection[];
  readonly objects: readonly ReportObject[];
  readonly groups: readonly ReportGroup[];
  readonly sorts: readonly ReportSort[];
  readonly runningTotals: readonly ReportRunningTotal[];
  readonly pageSetup?: PageSetup;
  readonly subreports: readonly SubreportLink[];
  readonly dataSources: readonly ReportDataSource[];
  /**
   * Every relation the report reads: tables, views, and command objects.
   *
   * Named for brevity rather than precision; discriminate with `ReportTable.kind`.
   */
  readonly tables: readonly ReportTable[];
  /** Record selection formula, or the platform's equivalent. */
  readonly selectionFormula?: string;
  /** Group selection formula, where the platform distinguishes one. */
  readonly groupSelectionFormula?: string;
  readonly references: readonly ReportReference[];
  /** Which areas the source declared, so absent data is never read as empty data. */
  readonly coverage: ReportCoverage;
  /** Format-specific details that do not fit the normalized model. */
  readonly metadata: Readonly<Record<string, string | number | boolean>>;
  readonly provenance: ReportProvenance;
}
