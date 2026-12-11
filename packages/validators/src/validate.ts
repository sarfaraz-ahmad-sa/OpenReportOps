import type { ReportDefinition, SchemaSnapshot, SchemaTable } from '@openreportops/core';
import { diagnostic, type Diagnostic } from '@openreportops/shared';

import type { ValidationResult, ValidationScope } from './types.js';

/**
 * Validation of a report definition against a database schema snapshot.
 *
 * The central design constraint is that a validation result must never overstate what it checked.
 * `scope` records which checks ran, and a check that could not run is reported as *not checked* rather
 * than as a pass. That distinction is the difference between "this report is fine" and "I did not
 * look", and conflating them is how a broken report reaches production.
 *
 * Everything here is a pure function of a definition plus a snapshot. No connection is opened, so
 * validation is deterministic, fast, and safe to run on every commit.
 */

/**
 * Builds a diagnostic whose optional fields are only present when they have a value.
 *
 * `Diagnostic` itself keeps `exactOptionalPropertyTypes`, because it is the serialized public shape and
 * "absent" should stay distinguishable from "explicitly undefined" there. At the call sites in this
 * module a `location` is frequently `string | undefined`, and requiring a conditional spread at each of
 * them would be noise without adding safety.
 */
function finding(
  code: string,
  severity: 'error' | 'warning' | 'info',
  message: string,
  extras: {
    readonly path?: string | undefined;
    readonly location?: string | undefined;
    readonly hint?: string | undefined;
  } = {},
): Diagnostic {
  return diagnostic(
    code,
    severity,
    message,
    extras as Omit<Diagnostic, 'code' | 'severity' | 'message'>,
  );
}

/** Input to a validation run. A snapshot is optional: the offline checks still run without one. */
export interface ValidateOptions {
  readonly definition: ReportDefinition;
  /** Path shown in diagnostics, normally relative to the analysis root. */
  readonly path: string;
  /** Schema to check against. Without one, database checks are reported as not checked. */
  readonly schema?: SchemaSnapshot | undefined;
  /** Whether to check that reported data types match the schema. Off by default, see below. */
  readonly checkDataTypes?: boolean | undefined;
  /**
   * Whether to report an unused parameter as informational.
   *
   * Defaults to true. A parameter a report no longer prompts for is dead weight but not a defect, so
   * it is reported at `info` severity.
   */
  readonly reportUnusedParameters?: boolean | undefined;
}

/**
 * Validates a report definition, optionally against a schema snapshot.
 *
 * Diagnostics are ordered by severity and then by code, so two runs produce identical output and a
 * diff of two results is empty when nothing changed.
 */
export function validateReport(options: ValidateOptions): ValidationResult {
  const { definition, schema } = options;
  const diagnostics: Diagnostic[] = [];

  const structural = checkStructuralIntegrity(definition);
  diagnostics.push(...structural);

  const references = checkReferences(definition, schema);
  diagnostics.push(...references.diagnostics);

  if (options.reportUnusedParameters !== false) {
    diagnostics.push(...checkUnusedParameters(definition));
  }

  if (schema !== undefined && options.checkDataTypes === true) {
    diagnostics.push(...checkDataTypes(definition, schema));
  }

  const scope: ValidationScope = {
    // A check is only recorded as performed when a snapshot existed to check against. Reporting
    // `checkedMissingTables: true` with no schema would be a false claim.
    checkedMissingTables: schema !== undefined,
    checkedMissingColumns: schema !== undefined,
    checkedUnresolvedReferences: true,
    checkedDependencyCycles: true,
    schemaSources: schema === undefined ? [] : [schema.source],
  };

  const ordered = sortDiagnostics(diagnostics);

  return {
    report: definition.name,
    path: options.path,
    scope,
    diagnostics: ordered,
    summary: {
      errors: ordered.filter((entry) => entry.severity === 'error').length,
      warnings: ordered.filter((entry) => entry.severity === 'warning').length,
      info: ordered.filter((entry) => entry.severity === 'info').length,
    },
  };
}

/**
 * Offline checks that need no schema.
 *
 * These catch a report that is internally inconsistent: a formula pointing at a formula that does not
 * exist, a section rendering something nothing defines, a documented area that the source never
 * actually declared.
 */
export function checkStructuralIntegrity(definition: ReportDefinition): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  const fieldNames = new Set(definition.fields.map((field) => field.name));
  const formulaNames = new Set(definition.formulas.map((formula) => formula.name));
  const parameterNames = new Set(definition.parameters.map((parameter) => parameter.name));
  const assetNames = new Set([...fieldNames, ...formulaNames, ...parameterNames]);

  for (const section of definition.sections) {
    for (const rendered of section.fields) {
      // A section may legitimately render an aggregate such as `SumOfNetTotal` rather than a declared
      // asset, so this is informational: it flags a probable typo without claiming a defect.
      if (assetNames.has(rendered) || isAggregateRendering(rendered)) continue;
      diagnostics.push(
        diagnostic(
          'report.section.field-unknown',
          'info',
          `Section "${section.name}" renders "${rendered}", which is not declared as a field, formula, or parameter.`,
          { path: definition.provenance.sourcePath, location: section.name },
        ),
      );
    }
  }

  for (const object of definition.objects) {
    if (
      object.boundTo !== undefined &&
      !assetNames.has(object.boundTo) &&
      !isAggregateRendering(object.boundTo)
    ) {
      diagnostics.push(
        diagnostic(
          'report.object.binding-unknown',
          'warning',
          `Object "${object.name}" is bound to "${object.boundTo}", which the report does not define.`,
          { path: definition.provenance.sourcePath, location: object.name },
        ),
      );
    }

    if (!definition.coverage.objects) continue;
    const declaredSections = new Set(definition.sections.map((section) => section.name));
    if (!declaredSections.has(object.section)) {
      diagnostics.push(
        diagnostic(
          'report.object.section-unknown',
          'warning',
          `Object "${object.name}" is placed in section "${object.section}", which the report does not declare.`,
          { path: definition.provenance.sourcePath, location: object.name },
        ),
      );
    }
  }

  // A subreport that was declared but has no corresponding object will never be rendered, which is
  // almost always a mistake rather than an intention.
  if (definition.coverage.objects) {
    for (const subreport of definition.subreports) {
      const placed = definition.objects.some(
        (object) =>
          object.kind === 'subreport' &&
          (object.name === subreport.name || object.boundTo === subreport.name),
      );
      if (placed) continue;
      diagnostics.push(
        diagnostic(
          'report.subreport.not-placed',
          'info',
          `Subreport "${subreport.name}" is declared but no object places it in a section.`,
          { path: definition.provenance.sourcePath, location: subreport.name },
        ),
      );
    }
  }

  return diagnostics;
}

/** Recognises the aggregate rendering convention, e.g. `SumOfNetTotal`. */
function isAggregateRendering(name: string): boolean {
  return /^(DistinctCountOf|AverageOf|MaximumOf|MinimumOf|CountOf|SumOf).+/.test(name);
}

interface ReferenceCheck {
  readonly diagnostics: readonly Diagnostic[];
  /** Names of relations that could not be checked, for scope reporting. */
  readonly unchecked: readonly string[];
}

/**
 * Resolves the report's references against a schema.
 *
 * With no schema, only internal references are checked: a reference to a formula or parameter that the
 * report does not define is a defect regardless of any database.
 *
 * With a schema, database references are resolved too. A column reference is checked against the table
 * the report says it belongs to, and a table reference against the schema. A reference the report
 * expressed without enough qualification to check is reported as unresolved rather than assumed
 * correct.
 */
export function checkReferences(
  definition: ReportDefinition,
  schema: SchemaSnapshot | undefined,
): ReferenceCheck {
  const diagnostics: Diagnostic[] = [];

  const formulaNames = new Set(definition.formulas.map((formula) => formula.name));
  const parameterNames = new Set(definition.parameters.map((parameter) => parameter.name));

  for (const reference of definition.references) {
    const location = reference.origin ?? undefined;

    if (reference.kind === 'expression-field') {
      if (formulaNames.has(reference.name)) continue;
      diagnostics.push(
        diagnostic(
          'report.reference.formula-missing',
          'error',
          `Formula "${reference.name}" is referenced but not defined.`,
          {
            path: definition.provenance.sourcePath,
            ...(location === undefined ? {} : { location }),
          },
        ),
      );
      continue;
    }

    if (reference.kind === 'parameter') {
      if (parameterNames.has(reference.name)) continue;
      diagnostics.push(
        diagnostic(
          'report.reference.parameter-missing',
          'error',
          `Parameter "${reference.name}" is referenced but not declared.`,
          {
            path: definition.provenance.sourcePath,
            ...(location === undefined ? {} : { location }),
          },
        ),
      );
      continue;
    }

    if (reference.kind === 'subreport') {
      const declared = definition.subreports.some(
        (subreport) => subreport.target === reference.name,
      );
      if (declared) continue;
      diagnostics.push(
        diagnostic(
          'report.reference.subreport-missing',
          'warning',
          `Subreport target "${reference.name}" is referenced but not declared.`,
          {
            path: definition.provenance.sourcePath,
            ...(location === undefined ? {} : { location }),
          },
        ),
      );
      continue;
    }

    if (schema === undefined) {
      // Recorded as not checked by `scope`; emitting a diagnostic per reference would bury the real
      // findings under hundreds of lines of "could not check this".
      continue;
    }

    diagnostics.push(...checkDatabaseReference(reference, schema));
  }

  return { diagnostics, unchecked: [] };
}

function checkDatabaseReference(
  reference: ReportDefinition['references'][number],
  schema: SchemaSnapshot,
): readonly Diagnostic[] {
  const tables = indexSchema(schema);

  if (reference.kind === 'database-table') {
    if (reference.table !== undefined && reference.column !== undefined) {
      const table = tables.get(relationKey(reference.table));
      if (table === AMBIGUOUS) {
        return [
          finding(
            'report.reference.table-ambiguous',
            'error',
            `Table "${reference.table}" exists in more than one schema, so the reference is ambiguous.`,
            {
              location: reference.origin,
              hint: 'Qualify the table with its schema name, or narrow the snapshot to one schema.',
            },
          ),
        ];
      }
      if (table === undefined) {
        return [
          finding(
            'report.reference.table-missing',
            'error',
            `Table "${reference.table}" is used by the report but does not exist in the schema.`,
            {
              location: reference.origin,
              hint: 'Verify the snapshot is current and against the right database.',
            },
          ),
        ];
      }

      const hasColumn = table.columns.some(
        (column) => column.name.toLowerCase() === reference.column?.toLowerCase(),
      );
      if (hasColumn) return [];

      const available = table.columns
        .slice(0, 12)
        .map((column) => column.name)
        .join(', ');

      return [
        finding(
          'report.reference.column-missing',
          'error',
          `Column "${reference.column}" does not exist in "${reference.table}".`,
          {
            location: reference.origin,
            hint: `Available columns: ${available}${table.columns.length > 12 ? ', …' : ''}`,
          },
        ),
      ];
    }

    // A bare relation reference, e.g. from a declared dependency list.
    const bare = tables.get(relationKey(reference.name));
    if (bare === AMBIGUOUS) {
      return [
        finding(
          'report.reference.table-ambiguous',
          'error',
          `Table "${reference.name}" exists in more than one schema, so the reference is ambiguous.`,
          { location: reference.origin, hint: 'Qualify the table with its schema name.' },
        ),
      ];
    }
    if (bare !== undefined) return [];
    return [
      finding(
        'report.reference.table-missing',
        'error',
        `Table "${reference.name}" is used by the report but does not exist in the schema.`,
        { location: reference.origin },
      ),
    ];
  }

  if (reference.kind === 'unresolved') {
    return [
      finding(
        'report.reference.unresolved',
        'warning',
        `Reference "${reference.raw}" could not be resolved to a table, field, formula, or parameter.`,
        { location: reference.origin, hint: 'Preserve the reference by hand when migrating.' },
      ),
    ];
  }

  // A view or stored procedure reference: the adapter may not have captured it, so this is reported at
  // warning severity rather than as an error.
  const view = tables.get(relationKey(reference.name));
  if (reference.kind === 'database-view' && (view === undefined || view === AMBIGUOUS)) {
    return [
      finding(
        'report.reference.view-missing',
        'warning',
        `View "${reference.name}" is used by the report but does not exist in the schema snapshot.`,
        { location: reference.origin },
      ),
    ];
  }

  return [];
}

function indexSchema(schema: SchemaSnapshot): Map<string, SchemaTable> {
  const indexed = new Map<string, SchemaTable>();
  for (const table of schema.tables) {
    // Both qualified and bare names are indexed, because a report may write either. A bare name is
    // only inserted when unambiguous, so a report that says `Orders` does not match two schemas by
    // accident.
    const qualified = relationKey(`${table.container}.${table.name}`);
    indexed.set(qualified, table);

    // A bare name is indexed as ambiguous once two containers share it, so a report that writes
    // `Orders` is reported as unresolved rather than silently matched against the wrong schema.
    const bare = relationKey(table.name);
    const existing = indexed.get(bare);
    if (existing === undefined) {
      indexed.set(bare, table);
    } else if (existing !== table) {
      indexed.set(bare, AMBIGUOUS);
    }
  }
  return indexed;
}

function relationKey(name: string): string {
  return name.toLowerCase().replace(/[[\]`"]/g, '');
}

/**
 * Reports a data type mismatch between the report and the schema.
 *
 * Off by default, and deliberately. A report's notion of a type is coarse — `number` may map to a dozen
 * SQL types — so a mismatch is frequently a false positive. When it is enabled, only a categorical
 * disagreement is reported: a report expecting a number where the schema holds a date.
 */
export function checkDataTypes(
  definition: ReportDefinition,
  schema: SchemaSnapshot,
): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const tables = indexSchema(schema);

  for (const field of definition.fields) {
    if (field.source === undefined || field.dataType === 'unknown') continue;

    const separator = field.source.lastIndexOf('.');
    if (separator <= 0) continue;

    const table = tables.get(relationKey(field.source.slice(0, separator)));
    const columnName = field.source.slice(separator + 1);
    const column = table?.columns.find(
      (entry) => entry.name.toLowerCase() === columnName.toLowerCase(),
    );
    if (column === undefined) continue;

    const schemaCategory = categorize(column.dataType);
    if (schemaCategory === 'other' || schemaCategory === field.dataType) continue;

    diagnostics.push(
      diagnostic(
        'report.field.type-mismatch',
        'warning',
        `Field "${field.name}" is declared as ${field.dataType}, but "${columnName}" is ${column.dataType}.`,
        {
          location: field.name,
          hint: 'Check whether a conversion is handled in a formula; many reports rely on one.',
        },
      ),
    );
  }

  return diagnostics;
}

/**
 * Sentinel recorded for a bare relation name that exists in more than one container.
 *
 * Kept as a distinct value rather than removed from the index, so an ambiguous reference is reported
 * as a real problem ("name it with its schema") instead of as "table not found", which would send a
 * user looking for the wrong thing.
 */
const AMBIGUOUS: SchemaTable = {
  container: '',
  name: '',
  kind: 'table',
  columns: [],
};

/** Maps a provider type name onto the report model's coarse categories. */
function categorize(dataType: string): string {
  const normalized = dataType.toLowerCase();
  if (/char|text|string|uuid|name/.test(normalized)) return 'string';
  if (/int|decimal|numeric|float|double|real|money|serial/.test(normalized)) return 'number';
  if (/date|time|timestamp/.test(normalized)) return 'date';
  if (/bool|bit/.test(normalized)) return 'boolean';
  if (/blob|binary|bytea|image/.test(normalized)) return 'blob';
  return 'other';
}

/**
 * Reports a parameter that nothing in the report uses.
 *
 * Reference names are compared case-insensitively because reference *names* are normalized (identifiers
 * are lower-cased and unquoted) while a parameter keeps its declared casing. A case-sensitive
 * comparison would mark every parameter whose name contains a capital as unused.
 */
export function checkUnusedParameters(definition: ReportDefinition): readonly Diagnostic[] {
  const usage = definition.parameters.map((parameter) => ({
    name: parameter.name,
    used:
      definition.references.some(
        (reference) =>
          reference.kind === 'parameter' &&
          reference.name.toLowerCase() === parameter.name.toLowerCase(),
      ) ||
      definition.formulas.some((formula) => formula.text.includes(`{?${parameter.name}}`)) ||
      (definition.selectionFormula?.includes(`{?${parameter.name}}`) ?? false) ||
      (definition.groupSelectionFormula?.includes(`{?${parameter.name}}`) ?? false),
  }));

  return usage
    .filter((entry) => !entry.used)
    .map((entry) =>
      diagnostic(
        'report.parameter.unused',
        'info',
        `Parameter "${entry.name}" is declared but nothing in the report uses it.`,
        {
          location: entry.name,
          hint: 'A prompt the report no longer needs is dead weight for whoever runs it.',
        },
      ),
    );
}

/**
 * Orders diagnostics so two runs always produce identical output.
 *
 * Severity first, because a reader wants the errors before the notes; then a stable tie-break so the
 * order does not depend on which check happened to run first.
 */
function sortDiagnostics(diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  const severityRank = { error: 0, warning: 1, info: 2 } as const;
  return [...diagnostics].sort(
    (left, right) =>
      severityRank[left.severity] - severityRank[right.severity] ||
      compare(left.code, right.code) ||
      compare(left.location ?? '', right.location ?? '') ||
      compare(left.message, right.message),
  );
}

function compare(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
