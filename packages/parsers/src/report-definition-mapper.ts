import {
  normalizeIdentifier,
  tokenizeExpression,
  toReferenceKind,
  type Confidence,
  type ReportDataSource,
  type ReportField,
  type ReportFormula,
  type ReportGroup,
  type ReportObject,
  type ReportParameter,
  type ReportReference,
  type ReportRunningTotal,
  type ReportSection,
  type ReportSort,
  type ObjectGeometry,
  type FontStyle,
  type PageSetup,
  type ReportTable,
  type SubreportLink,
} from '@openreportops/core';

import type {
  ReportDefinitionDocument,
  WireDataSource,
  WirePageSetup,
  WireField,
  WireFormula,
  WireGroup,
  WireObject,
  WireParameter,
  WireRunningTotal,
  WireSection,
  WireSort,
  WireSubreport,
  WireTable,
} from './report-definition-schema.js';

/**
 * Conversions from the wire document to the normalized model.
 *
 * Keeping this separate from the Zod schema separates two concerns: the schema decides
 * whether a document is *acceptable*, and this module decides what it *means*. Mapping is
 * total and silent — anything semantically questionable is reported by the adapter as a
 * diagnostic rather than thrown, so one odd field cannot fail an entire analysis.
 */

function wireConfidence(value: string | undefined, fallback: Confidence): Confidence {
  return value === undefined ? fallback : (value as Confidence);
}

/**
 * Emits a single optional property only when it has a value.
 *
 * `exactOptionalPropertyTypes` rejects an explicit `undefined`, so a plain
 * `{ origin: maybe }` cannot be assigned to an optional property. The single assertion
 * below is sound: the branch guarantees the key is absent whenever the value is undefined.
 */
function optional<K extends string, T>(
  key: K,
  value: T | undefined,
): { [P in K]?: NonNullable<T> } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: NonNullable<T> });
}

export function mapField(wire: WireField): ReportField {
  return {
    name: wire.name,
    dataType: wire.dataType,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('source', wire.source),
    ...optional('origin', wire.origin),
  };
}

export function mapFormula(wire: WireFormula): ReportFormula {
  return {
    name: wire.name,
    kind: wire.kind,
    text: wire.text,
    // Declared dependencies are preserved verbatim; derivation happens in the analyzer so
    // that the difference between "declared" and "inferred" stays visible.
    dependsOn: wire.dependsOn ?? [],
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('origin', wire.origin),
  };
}

export function mapParameter(wire: WireParameter): ReportParameter {
  return {
    name: wire.name,
    kind: wire.kind,
    valueType: wire.valueType,
    isRequired: wire.required ?? false,
    // Only the existence of a default is recorded. The value itself may hold customer data.
    hasDefault: wire.defaultValue !== undefined,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('origin', wire.origin),
  };
}

export function mapSection(wire: WireSection): ReportSection {
  return {
    name: wire.name,
    kind: wire.kind,
    fields: wire.fields,
    ...optional('level', wire.level),
  };
}

export function mapObject(wire: WireObject): ReportObject {
  const embedded = inferEmbeddedFields(wire.text);
  return {
    name: wire.name,
    kind: wire.kind,
    section: wire.section,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('text', wire.text),
    ...optional('boundTo', wire.boundTo),
    ...(embedded.length === 0 ? {} : { embeddedFields: embedded }),
    ...optional('font', wire.font === undefined ? undefined : mapFont(wire.font)),
    ...optional('geometry', wire.geometry === undefined ? undefined : mapGeometry(wire.geometry)),
    ...optional(
      'conditionalFormulas',
      wire.conditionalFormulas === undefined ? undefined : { ...wire.conditionalFormulas },
    ),
  };
}

export function mapFont(wire: NonNullable<WireObject['font']>): FontStyle {
  return {
    ...optional('family', wire.family),
    ...optional('size', wire.size),
    ...optional('bold', wire.bold),
    ...optional('italic', wire.italic),
    ...optional('underline', wire.underline),
    ...optional('color', wire.color),
  };
}

export function mapGeometry(wire: NonNullable<WireObject['geometry']>): ObjectGeometry {
  return {
    x: wire.x,
    y: wire.y,
    width: wire.width,
    height: wire.height,
    unit: wire.unit,
  };
}

export function mapPageSetup(wire: WirePageSetup): PageSetup {
  return {
    unit: wire.unit,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('paperSize', wire.paperSize),
    ...optional('orientation', wire.orientation),
    ...optional('width', wire.width),
    ...optional('height', wire.height),
    ...optional(
      'margins',
      wire.margins === undefined
        ? undefined
        : {
            top: wire.margins.top,
            right: wire.margins.right,
            bottom: wire.margins.bottom,
            left: wire.margins.left,
          },
    ),
  };
}

/** Text objects embed fields inline, e.g. `Shift : {T.Shift}`, so parse them out. */
export function inferEmbeddedFields(text: string | undefined): readonly string[] {
  if (text === undefined) return [];
  return tokenizeExpression(text)
    .filter((token) => token.kind === 'database-field' || token.kind === 'formula')
    .map((token) => token.reference);
}

export function mapGroup(wire: WireGroup): ReportGroup {
  return {
    name: wire.name,
    fields: wire.fields,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('direction', wire.direction),
  };
}

export function mapSort(wire: WireSort): ReportSort {
  return {
    field: wire.field,
    direction: wire.direction,
    confidence: wireConfidence(wire.confidence, 'exact'),
  };
}

export function mapRunningTotal(wire: WireRunningTotal): ReportRunningTotal {
  return {
    name: wire.name,
    operation: wire.operation,
    evaluateOn: wire.evaluateOn,
    resetOn: wire.resetOn,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('field', wire.field),
  };
}

export function mapSubreport(wire: WireSubreport): SubreportLink {
  return {
    name: wire.name,
    target: wire.target,
    linkFields: wire.linkFields,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('resolvedPath', wire.resolvedPath),
  };
}

/**
 * Maps a data source.
 *
 * `commandText` is retained because it is SQL the report already contains; OpenReportOps
 * never executes it. Other connection attributes are copied as-is because the wire schema
 * has already stripped credential-bearing keys.
 */
export function mapDataSource(wire: WireDataSource): ReportDataSource {
  return {
    kind: wire.kind,
    confidence: wireConfidence(wire.confidence, 'derived'),
    ...optional('name', wire.name),
    ...optional('server', wire.server),
    ...optional('database', wire.database),
    ...optional('commandText', wire.commandText),
  };
}

export function mapTable(wire: WireTable): ReportTable {
  return {
    name: wire.name,
    kind: wire.kind,
    fields: wire.fields,
    confidence: wireConfidence(wire.confidence, 'exact'),
    ...optional('provider', wire.provider),
    ...optional('server', wire.server),
    ...optional('database', wire.database),
    ...optional('commandText', wire.commandText),
  };
}

/**
 * Converts the legacy flat `dependencies` block into report tables.
 *
 * Supported because a producer that lists database objects but not their columns has no
 * reason to invent a full `tables` array. Folding it here means consumers read one place,
 * `definition.tables`, regardless of which shape the document used.
 */
export function mapDependencyTables(
  dependencies: ReportDefinitionDocument['dependencies'],
): readonly ReportTable[] {
  if (dependencies === undefined) return [];

  const kindOf = (declared: string): ReportTable['kind'] =>
    declared === 'database-view' ? 'view' : declared === 'stored-procedure' ? 'procedure' : 'table';

  // The explicit return type is required: TypeScript does not propagate a contextual type
  // through a spread of `.map()` results, so without it `confidence` widens to `string`.
  return [
    ...dependencies.tables.map((declared): ReportTable => ({
      name: declared.name,
      kind: kindOf(declared.kind),
      fields: [],
      confidence: 'exact',
    })),
    ...dependencies.views.map((declared): ReportTable => ({
      name: declared.name,
      kind: 'view',
      fields: [],
      confidence: 'exact',
    })),
  ];
}

/**
 * Merges table lists, keeping the first definition of each name.
 *
 * A document may legitimately carry both `tables` and `dependencies`; the richer `tables`
 * entry must win, and a name must never appear twice.
 */
export function mergeTables(
  primary: readonly ReportTable[],
  secondary: readonly ReportTable[],
): readonly ReportTable[] {
  const byName = new Map<string, ReportTable>();
  for (const table of [...primary, ...secondary]) {
    if (!byName.has(table.name)) byName.set(table.name, table);
  }
  return [...byName.values()];
}

/**
 * Builds the reference set for a report.
 *
 * References are derived from a fixed sequence of sources so that the result is
 * deterministic and diffable:
 *
 * 1. Declared tables and `dependencies.tables` / `dependencies.views`.
 * 2. Field bindings (`field.source`).
 * 3. Formula bodies plus the selection and group-selection formulas, tokenized for
 *    `{@formula}`, `{?parameter}`, and `{Table.Field}`.
 * 4. Subreport targets, and objects bound to or embedding a field.
 *
 * A caller-supplied `references` array, when present, is treated as authoritative and
 * returned unchanged: an exporter that knows better than our heuristics should win.
 */
export function buildReferences(document: ReportDefinitionDocument): readonly ReportReference[] {
  if (document.references !== undefined && document.references.length > 0) {
    return document.references.map((reference) => ({ ...reference }));
  }

  const references: ReportReference[] = [];
  const seen = new Set<string>();
  const add = (candidate: ReportReference): void => {
    const key = `${candidate.kind}|${candidate.name}|${candidate.origin ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    references.push(candidate);
  };

  for (const table of document.tables) {
    add(
      reference(table.kind === 'view' ? 'database-view' : 'database-table', table.name, 'exact', {
        origin: 'tables',
      }),
    );
  }
  for (const declared of document.dependencies?.tables ?? []) {
    add(reference(declared.kind, declared.name, 'exact', { origin: 'dependencies' }));
  }
  for (const declared of document.dependencies?.views ?? []) {
    add(reference('database-view', declared.name, 'exact', { origin: 'dependencies' }));
  }

  for (const field of document.fields) {
    if (field.source === undefined) continue;
    add(columnReference(field.source, 'fields', 'exact'));
  }

  for (const formula of document.formulas) {
    for (const token of tokenizeExpression(formula.text)) {
      add(tokenReference(token, formula.name));
    }
  }

  const selectionFormulas: readonly (readonly [string, string | undefined])[] = [
    ['selectionFormula', document.selectionFormula],
    ['groupSelectionFormula', document.groupSelectionFormula],
  ];
  for (const [label, expression] of selectionFormulas) {
    if (expression === undefined) continue;
    for (const token of tokenizeExpression(expression)) {
      add(tokenReference(token, label));
    }
  }

  for (const subreport of document.subreports) {
    add(reference('subreport', subreport.target, 'exact', { origin: subreport.name }));
  }

  for (const object of document.objects) {
    if (object.boundTo !== undefined) {
      add(
        reference(
          object.kind === 'parameter' ? 'parameter' : 'expression-field',
          object.boundTo,
          'derived',
          { origin: object.name },
        ),
      );
    }
    for (const embedded of inferEmbeddedFields(object.text)) {
      add(reference('expression-field', embedded, 'derived', { origin: object.name }));
    }
  }

  return references;
}

function columnReference(source: string, origin: string, confidence: Confidence): ReportReference {
  const normalized = normalizeIdentifier(source);
  const separator = normalized.lastIndexOf('.');
  if (separator <= 0) {
    return reference('database-table', normalized, confidence, {
      origin,
      table: normalized,
    });
  }
  const table = normalized.slice(0, separator);
  return reference('database-table', normalized, confidence, {
    origin,
    table,
    // A schema container is the part of the table name before its final segment.
    ...(table.includes('.') ? { container: table.slice(0, table.lastIndexOf('.')) } : {}),
    column: normalized.slice(separator + 1),
  });
}

/**
 * Converts a tokenized expression reference into a model reference.
 *
 * A `{Table.Field}` token yields a column-level reference so that schema validation can
 * check the column rather than only the table. Formula and parameter tokens keep their
 * platform-specific sigils out of `name`, so `{@Total}` and `{?Region}` compare cleanly.
 */
function tokenReference(
  token: ReturnType<typeof tokenizeExpression>[number],
  origin: string,
): ReportReference {
  if (token.kind === 'database-field' && token.container !== undefined) {
    return columnReference(token.reference, origin, 'derived');
  }
  return reference(toReferenceKind(token.kind), token.reference, 'derived', { origin });
}

function reference(
  kind: ReportReference['kind'],
  name: string,
  confidence: Confidence,
  extras: {
    readonly origin?: string;
    readonly container?: string;
    readonly table?: string;
    readonly column?: string;
  } = {},
): ReportReference {
  // A subreport target is a file path, not a SQL identifier. `normalizeIdentifier` applies SQL quoting
  // rules — it strips leading punctuation — so running a path through it rewrote
  // `./customer-address.json` into `/customer-address.json`, which matched no declared subreport and
  // produced a false "subreport missing" warning.
  const normalized = kind === 'subreport' ? name : normalizeIdentifier(name);
  return {
    // Ids are stable across runs so comparisons and generated documentation are diffable.
    id: `${kind}:${normalized}${extras.origin === undefined ? '' : `@${extras.origin}`}`,
    kind,
    raw: name,
    name: normalized,
    confidence,
    ...optional('origin', extras.origin),
    ...optional('container', extras.container),
    ...optional('table', extras.table),
    ...optional('column', extras.column),
  };
}
