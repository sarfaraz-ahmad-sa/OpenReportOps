import type {
  Confidence,
  ReportDefinition,
  ReportField,
  ReportFormula,
  ReportGroup,
  PageSetup,
  ReportObject,
  ReportParameter,
  ReportRunningTotal,
  ReportSection,
  ReportSort,
  ReportTable,
  SubreportLink,
} from '@openreportops/core';
import {
  normalizeIdentifier,
  tokenizeExpression,
  type ReferenceKind,
  type ReportReference,
} from '@openreportops/core';

import type { BridgeInspection } from './operations/results.js';

/**
 * Format identifier for a report read from a Crystal Reports `.rpt` file through the bridge.
 *
 * Distinct from the OpenReportOps JSON format on purpose: an `.rpt` read through the bridge is
 * editable in place, while an exported JSON definition is not, and the edit layer decides that from
 * this value. Using one string for both would make the safety check meaningless.
 */
export const CRYSTAL_RPT_FORMAT = 'crystal-reports.rpt';

/**
 * Converts a bridge inspection payload into the normalized model.
 *
 * The important rule here is that **an omitted area is not an empty area**. The bridge omits a
 * collection it cannot read, and `coverage` records exactly which areas it reported reading, so a
 * report analyzed on a machine without a runtime cannot be presented as one that has no formulas.
 *
 * `unit` defaults to `twips` because that is Crystal's native unit (1440 twips per inch), but the
 * bridge is free to declare otherwise and the value is carried through unchanged.
 */
export function toDefinition(
  inspection: BridgeInspection,
  context: {
    readonly displayPath: string;
    readonly adapterVersion: string;
    readonly runtimeVersion?: string;
    readonly analyzedAt?: string;
  },
): ReportDefinition {
  const coverage = inspection.coverage ?? {};

  const tables: readonly ReportTable[] = (inspection.tables ?? []).map((table) => ({
    name: table.name,
    kind: table.kind,
    fields: table.fields,
    confidence: table.confidence,
    ...(table.provider === undefined ? {} : { provider: table.provider }),
    ...(table.server === undefined ? {} : { server: table.server }),
    ...(table.database === undefined ? {} : { database: table.database }),
    ...(table.commandText === undefined ? {} : { commandText: table.commandText }),
  }));

  const fields: readonly ReportField[] = (inspection.fields ?? []).map((field) => ({
    name: field.name,
    dataType: toDataType(field.dataType),
    confidence: field.confidence,
    ...(field.source === undefined ? {} : { source: field.source }),
    ...(field.table === undefined ? {} : { origin: field.table }),
  }));

  const formulas: readonly ReportFormula[] = (inspection.formulas ?? []).map((formula) => ({
    name: formula.name,
    kind: toFormulaKind(formula.kind),
    text: formula.text,
    dependsOn: formula.dependsOn ?? [],
    confidence: formula.confidence,
  }));

  const parameters: readonly ReportParameter[] = (inspection.parameters ?? []).map((parameter) => ({
    name: parameter.name,
    kind: toParameterKind(parameter.kind),
    valueType: toDataType(parameter.valueType),
    isRequired: parameter.required ?? false,
    hasDefault: parameter.hasDefault ?? false,
    confidence: parameter.confidence,
  }));

  const sections: readonly ReportSection[] = (inspection.sections ?? []).map((section) => ({
    name: section.name,
    kind: toSectionKind(section.kind),
    fields: section.fields,
    ...(section.index === undefined ? {} : { level: section.index + 1 }),
  }));

  const objects: readonly ReportObject[] = (inspection.objects ?? []).map((object) => {
    const embedded = object.embeddedFields ?? [];
    return {
      name: object.name,
      kind: toObjectKind(object.kind),
      section: object.section,
      confidence: object.confidence,
      ...(object.text === undefined ? {} : { text: object.text }),
      ...(object.boundTo === undefined ? {} : { boundTo: object.boundTo }),
      ...(embedded.length === 0 ? {} : { embeddedFields: embedded }),
      ...(object.font === undefined ? {} : { font: object.font }),
      ...(object.geometry === undefined ? {} : { geometry: object.geometry }),
      ...(object.conditionalFormulas === undefined
        ? {}
        : { conditionalFormulas: object.conditionalFormulas }),
    };
  });

  const groups: readonly ReportGroup[] = (inspection.groups ?? []).map((group) => ({
    name: group.name,
    fields: group.fields,
    confidence: group.confidence,
    ...(group.direction === undefined ? {} : { direction: group.direction }),
  }));

  const sorts: readonly ReportSort[] = (inspection.sorts ?? []).map((sort) => ({
    field: sort.field,
    direction: sort.direction,
    confidence: sort.confidence,
  }));

  const runningTotals: readonly ReportRunningTotal[] = (inspection.runningTotals ?? []).map(
    (total) => ({
      name: total.name,
      operation: toAggregation(total.operation),
      evaluateOn: total.evaluateOn,
      resetOn: total.resetOn,
      confidence: total.confidence,
      ...(total.field === undefined ? {} : { field: total.field }),
    }),
  );

  const subreports: readonly SubreportLink[] = (inspection.subreports ?? []).map((subreport) => ({
    name: subreport.name,
    target: subreport.target,
    linkFields: subreport.linkFields,
    confidence: subreport.confidence,
  }));

  return {
    name: inspection.metadata.name,
    format: CRYSTAL_RPT_FORMAT,
    formatVersion: context.adapterVersion,
    parameters,
    formulas,
    fields,
    sections,
    objects,
    groups,
    sorts,
    runningTotals,
    subreports,
    dataSources: tables
      .filter((table) => table.database !== undefined || table.server !== undefined)
      .map((table) => ({
        kind: table.provider ?? 'unknown',
        confidence: 'derived',
        ...(table.server === undefined ? {} : { server: table.server }),
        ...(table.database === undefined ? {} : { database: table.database }),
        ...(table.commandText === undefined ? {} : { commandText: table.commandText }),
      })),
    tables,
    references: buildBridgeReferences(inspection),
    coverage: {
      parameters: coverage.parameters ?? inspection.parameters !== undefined,
      formulas: coverage.formulas ?? inspection.formulas !== undefined,
      fields: coverage.fields ?? inspection.fields !== undefined,
      sections: coverage.sections ?? inspection.sections !== undefined,
      objects: coverage.objects ?? inspection.objects !== undefined,
      groups: coverage.groups ?? inspection.groups !== undefined,
      sorts: coverage.sorts ?? inspection.sorts !== undefined,
      runningTotals: coverage.runningTotals ?? inspection.runningTotals !== undefined,
      subreports: coverage.subreports ?? inspection.subreports !== undefined,
      tables: coverage.tables ?? inspection.tables !== undefined,
      pageSetup: coverage.pageSetup ?? inspection.pageSetup !== undefined,
      selectionFormula: inspection.metadata.selectionFormula !== undefined,
    },
    metadata: {
      inspection: 'crystal-bridge',
      ...(inspection.metadata.hasSavedData === undefined
        ? {}
        : { hasSavedData: inspection.metadata.hasSavedData }),
      ...(context.runtimeVersion === undefined
        ? {}
        : { crystalRuntimeVersion: context.runtimeVersion }),
    },
    provenance: {
      adapter: 'crystal-reports.bridge',
      adapterVersion: context.adapterVersion,
      sourcePath: context.displayPath,
      sourceFormat: CRYSTAL_RPT_FORMAT,
      analyzedAt: context.analyzedAt ?? new Date().toISOString(),
    },
    ...(inspection.metadata.selectionFormula === undefined
      ? {}
      : { selectionFormula: inspection.metadata.selectionFormula }),
    ...(inspection.metadata.groupSelectionFormula === undefined
      ? {}
      : { groupSelectionFormula: inspection.metadata.groupSelectionFormula }),
    ...(inspection.pageSetup === undefined ? {} : { pageSetup: toPageSetup(inspection.pageSetup) }),
  };
}

/**
 * Derives references from the bridge payload.
 *
 * Deliberately independent of `@openreportops/parsers`: a bridge payload has no `references`
 * array to trust, so this builds them from the tables, fields, and expression text the bridge
 * provided, exactly as the JSON parser would.
 */
function buildBridgeReferences(inspection: BridgeInspection): readonly ReportReference[] {
  const references: ReportReference[] = [];
  const seen = new Set<string>();
  const add = (candidate: ReportReference): void => {
    const key = `${candidate.kind}|${candidate.name}|${candidate.origin ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    references.push(candidate);
  };

  for (const table of inspection.tables ?? []) {
    add(
      makeReference(
        table.kind === 'view' ? 'database-view' : 'database-table',
        table.name,
        'exact',
        'tables',
      ),
    );
  }

  for (const field of inspection.fields ?? []) {
    if (field.source === undefined) continue;
    add(makeReference('database-table', field.source, 'exact', 'fields'));
  }

  for (const formula of inspection.formulas ?? []) {
    for (const token of tokenizeExpression(formula.text)) {
      add(makeReference(toReferenceKindOf(token.kind), token.reference, 'derived', formula.name));
    }
  }

  for (const [label, expression] of [
    ['selectionFormula', inspection.metadata.selectionFormula],
    ['groupSelectionFormula', inspection.metadata.groupSelectionFormula],
  ] as const) {
    if (expression === undefined) continue;
    for (const token of tokenizeExpression(expression)) {
      add(makeReference(toReferenceKindOf(token.kind), token.reference, 'derived', label));
    }
  }

  for (const subreport of inspection.subreports ?? []) {
    add(makeReference('subreport', subreport.target, 'exact', subreport.name));
  }

  return references;
}

function makeReference(
  kind: ReferenceKind,
  name: string,
  confidence: Confidence,
  origin: string,
): ReportReference {
  // A subreport target is a file path rather than a SQL identifier, so it is preserved verbatim:
  // the identifier rule would rewrite `./child.rpt` into `/child.rpt` and match nothing.
  const normalized = kind === 'subreport' ? name : normalizeIdentifier(name);
  const separator = normalized.lastIndexOf('.');
  if (kind !== 'database-table' || separator <= 0) {
    return {
      id: `${kind}:${normalized}@${origin}`,
      kind,
      raw: name,
      name: normalized,
      confidence,
      origin,
    };
  }
  const table = normalized.slice(0, separator);
  return {
    id: `${kind}:${normalized}@${origin}`,
    kind,
    raw: name,
    name: normalized,
    confidence,
    origin,
    table,
    ...(table.includes('.') ? { container: table.slice(0, table.lastIndexOf('.')) } : {}),
    column: normalized.slice(separator + 1),
  };
}

function toReferenceKindOf(kind: string): ReferenceKind {
  switch (kind) {
    case 'formula':
      return 'expression-field';
    case 'parameter':
      return 'parameter';
    case 'database-field':
      return 'database-table';
    default:
      return 'unresolved';
  }
}

/**
 * Converts the bridge's page setup.
 *
 * Written out rather than spread from the wire type for the same reason as every other mapper
 * here: Zod marks optional fields as `T | undefined`, which the domain model rejects under
 * `exactOptionalPropertyTypes`, and mapping is where unit normalization belongs anyway.
 */
function toPageSetup(wire: NonNullable<BridgeInspection['pageSetup']>): PageSetup {
  const setup: PageSetup = { unit: wire.unit, confidence: wire.confidence };
  const { paperSize, orientation, width, height, margins } = wire;
  return {
    ...setup,
    ...(paperSize === undefined ? {} : { paperSize }),
    ...(orientation === undefined ? {} : { orientation }),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(margins === undefined
      ? {}
      : {
          margins: {
            top: margins.top,
            right: margins.right,
            bottom: margins.bottom,
            left: margins.left,
          },
        }),
  };
}

function toDataType(value: string | undefined): ReportField['dataType'] {
  switch (value?.toLowerCase()) {
    case 'string':
    case 'nvarchar':
    case 'varchar':
    case 'char':
      return 'string';
    case 'number':
    case 'int':
    case 'decimal':
    case 'double':
    case 'money':
      return 'number';
    case 'date':
    case 'datetime':
      return 'date';
    case 'boolean':
    case 'bool':
      return 'boolean';
    case 'blob':
    case 'binary':
      return 'blob';
    default:
      return 'unknown';
  }
}

function toFormulaKind(value: string | undefined): ReportFormula['kind'] {
  switch (value) {
    case 'formula':
    case 'sql-expression':
    case 'summary':
    case 'running-total':
      return value;
    default:
      return 'formula';
  }
}

function toParameterKind(value: string | undefined): ReportParameter['kind'] {
  switch (value) {
    case 'range':
    case 'multi-value':
    case 'discrete':
      return value;
    default:
      return 'unknown';
  }
}

function toSectionKind(value: string | undefined): ReportSection['kind'] {
  switch (value) {
    case 'report-header':
    case 'page-header':
    case 'group-header':
    case 'detail':
    case 'group-footer':
    case 'page-footer':
    case 'report-footer':
    case 'subreport':
      return value;
    default:
      return 'unknown';
  }
}

function toObjectKind(value: string | undefined): ReportObject['kind'] {
  switch (value) {
    case 'field':
    case 'formula':
    case 'parameter':
    case 'summary':
    case 'text':
    case 'line':
    case 'box':
    case 'picture':
    case 'subreport':
    case 'chart':
    case 'cross-tab':
      return value;
    default:
      return 'unknown';
  }
}

function toAggregation(value: string | undefined): ReportRunningTotal['operation'] {
  switch (value) {
    case 'sum':
    case 'count':
    case 'distinct-count':
    case 'average':
    case 'minimum':
    case 'maximum':
      return value;
    default:
      return 'unknown';
  }
}
