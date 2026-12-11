import type { Confidence } from './reference.js';

/** Units of measure used for object geometry, matching the report platform. */
export type GeometryUnit = 'twips' | 'points' | 'pixels' | 'unknown';

/** Position and size of a report object. */
export interface ObjectGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly unit: GeometryUnit;
}

/**
 * Font properties of a report object.
 *
 * Attributes accept `undefined` explicitly for the reason described on
 * `ReportReference`: they are descriptive, so "absent" and "undefined" are equivalent.
 */
export interface FontStyle {
  readonly family?: string | undefined;
  readonly size?: number | undefined;
  readonly bold?: boolean | undefined;
  readonly italic?: boolean | undefined;
  readonly underline?: boolean | undefined;
  readonly color?: string | undefined;
}

/** The kinds of object a report can place in a section. */
export type ReportObjectKind =
  | 'field'
  | 'formula'
  | 'parameter'
  | 'summary'
  | 'text'
  | 'line'
  | 'box'
  | 'picture'
  | 'subreport'
  | 'chart'
  | 'cross-tab'
  | 'unknown';

/**
 * A single placed object inside a report section.
 *
 * Objects are the unit of layout analysis and of guarded deletion: removing a
 * formula or table is only safe once the caller knows which objects bind to it.
 */
export interface ReportObject {
  readonly name: string;
  readonly kind: ReportObjectKind;
  /** Section this object currently lives in. */
  readonly section: string;
  /** Text content, for text objects. */
  readonly text?: string;
  /** Field, formula, parameter, or summary name the object is bound to. */
  readonly boundTo?: string;
  /** Fields referenced from inside a text object, e.g. `Shift: {T.Shift}`. */
  readonly embeddedFields?: readonly string[];
  readonly font?: FontStyle;
  readonly geometry?: ObjectGeometry;
  /** Conditional formatting formulas, keyed by the property they control. */
  readonly conditionalFormulas?: Readonly<Record<string, string>>;
  readonly confidence: Confidence;
}

/** A group definition, including the fields it groups on. */
export interface ReportGroup {
  readonly name: string;
  readonly fields: readonly string[];
  /** Sort direction applied to the group, when declared. */
  readonly direction?: 'ascending' | 'descending';
  readonly confidence: Confidence;
}

/** A record-sort definition, ordered from primary to least significant. */
export interface ReportSort {
  readonly field: string;
  readonly direction: 'ascending' | 'descending';
  readonly confidence: Confidence;
}

/** A running total and the aggregation it performs. */
export interface ReportRunningTotal {
  readonly name: string;
  readonly field?: string;
  readonly operation:
    'sum' | 'count' | 'distinct-count' | 'average' | 'minimum' | 'maximum' | 'unknown';
  readonly evaluateOn: string;
  readonly resetOn: string;
  readonly confidence: Confidence;
}

/** Page setup, in the units declared by the source report. */
export interface PageSetup {
  readonly paperSize?: string;
  readonly orientation?: 'portrait' | 'landscape';
  readonly width?: number;
  readonly height?: number;
  readonly margins?: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
  readonly unit: GeometryUnit;
  readonly confidence: Confidence;
}

/** A table, view, or command the report reads from, with no connection secret. */
export interface ReportTable {
  readonly name: string;
  readonly kind: 'table' | 'view' | 'command' | 'procedure' | 'expression' | 'unknown';
  /** Provider family, e.g. `sql-server`, `oracle`, `oledb`. */
  readonly provider?: string;
  readonly server?: string;
  readonly database?: string;
  /** SQL text for command tables. */
  readonly commandText?: string;
  readonly fields: readonly string[];
  readonly confidence: Confidence;
}
