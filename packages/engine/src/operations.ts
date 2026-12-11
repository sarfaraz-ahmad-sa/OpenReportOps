import {
  analyzeReport,
  compareReports,
  type AnalysisReport,
  type ComparisonReport,
} from '@openreportops/analyzers';
import type { ReportDefinition, SchemaSnapshot } from '@openreportops/core';
import {
  assessMigration,
  buildInventory,
  MIGRATION_TARGETS,
  renderAssessmentMarkdown,
  renderDocument,
  renderInventoryMarkdown,
  type DocumentFormat,
  type GeneratedDocument,
  type MigrationAssessment,
  type MigrationTarget,
  type ReportInventory,
} from '@openreportops/migration';
import { validateReport, type ValidationResult } from '@openreportops/validators';
import { diagnostic, type Diagnostic } from '@openreportops/shared';

import type { EngineFailure, LoadedReport, ReportEngine } from './loader.js';

/**
 * Report operations, once.
 *
 * The CLI and the MCP server expose the same capabilities, so the logic lives here rather than in
 * either application. A tool that behaved slightly differently from the equivalent command would be a
 * bug that is invisible until someone compares the two outputs.
 *
 * Every operation returns plain data. Formatting belongs to the caller: the CLI renders a table, the MCP
 * server returns JSON, and neither decides what the analysis means.
 */

/**
 * Migration targets, re-exported so a caller has one import site for engine types.
 *
 * Both applications build a flag or a schema enum from this list, and duplicating it would let them drift
 * from the set the assessment actually understands.
 */
export { MIGRATION_TARGETS };

/** A loaded report and its analysis, computed once and reused. */
export interface InspectionResult {
  readonly report: LoadedReport;
  readonly analysis: AnalysisReport;
}

/**
 * The result of one operation, or a failure the caller can report.
 *
 * The failure field is named `error`, matching `Result` in `@openreportops/shared`. Two names for the
 * same concept would make every call site a coin flip, since both types are consumed together.
 */
export type OperationResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: EngineFailure };

function succeeded<T>(value: T): OperationResult<T> {
  return { ok: true, value };
}

function failed<T>(error: EngineFailure): OperationResult<T> {
  return { ok: false, error };
}

/** Loads a report and runs the full analysis pipeline. */
export async function inspectReport(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<InspectionResult>> {
  const loaded = await engine.load(requestedPath);
  if (!loaded.ok) return failed(loaded.error);

  const analysis = analyzeReport(loaded.value.definition);

  return succeeded({
    report: loaded.value,
    // Parse diagnostics and analysis diagnostics both matter: the first says what the file looked like,
    // the second what the report means. Interleaving them would make the output non-deterministic.
    analysis: { ...analysis, diagnostics: [...loaded.value.diagnostics, ...analysis.diagnostics] },
  });
}

/** Inventory of every report under a directory. */
export async function inventoryReports(
  engine: ReportEngine,
  directory = '.',
): Promise<OperationResult<ReportInventory & { readonly reports: ReportInventory['reports'] }>> {
  const discovered = await engine.discover(directory);
  if (!discovered.ok) return failed(discovered.error);

  return succeeded(
    buildInventory(
      discovered.value.map((entry) => ({ definition: entry.definition, path: entry.displayPath })),
    ),
  );
}

/** Validates a report, optionally against a schema snapshot. */
export async function validateReportFile(
  engine: ReportEngine,
  requestedPath: string,
  options: {
    readonly schema?: SchemaSnapshot | undefined;
    readonly checkDataTypes?: boolean | undefined;
  } = {},
): Promise<OperationResult<ValidationResult>> {
  const loaded = await engine.load(requestedPath);
  if (!loaded.ok) return failed(loaded.error);

  const result = validateReport({
    definition: loaded.value.definition,
    path: loaded.value.displayPath,
    ...(options.schema === undefined ? {} : { schema: options.schema }),
    ...(options.checkDataTypes === undefined ? {} : { checkDataTypes: options.checkDataTypes }),
  });

  // Parse diagnostics are folded in so a caller sees one list, ordered by the validator's rule.
  const merged: ValidationResult = {
    ...result,
    diagnostics: [...loaded.value.diagnostics, ...result.diagnostics],
    summary: {
      errors: [...loaded.value.diagnostics, ...result.diagnostics].filter(
        (entry) => entry.severity === 'error',
      ).length,
      warnings: [...loaded.value.diagnostics, ...result.diagnostics].filter(
        (entry) => entry.severity === 'warning',
      ).length,
      info: [...loaded.value.diagnostics, ...result.diagnostics].filter(
        (entry) => entry.severity === 'info',
      ).length,
    },
  };

  return succeeded(merged);
}

/** Compares two reports. */
export async function compareReportFiles(
  engine: ReportEngine,
  leftPath: string,
  rightPath: string,
): Promise<OperationResult<ComparisonReport>> {
  const left = await engine.load(leftPath);
  if (!left.ok) return failed(left.error);

  const right = await engine.load(rightPath);
  if (!right.ok) return failed(right.error);

  return succeeded(
    compareReports(
      { definition: left.value.definition, path: left.value.displayPath },
      { definition: right.value.definition, path: right.value.displayPath },
    ),
  );
}

/** Renders documentation for one report. */
export async function documentReport(
  engine: ReportEngine,
  requestedPath: string,
  format: DocumentFormat = 'markdown',
): Promise<OperationResult<GeneratedDocument>> {
  const loaded = await engine.load(requestedPath);
  if (!loaded.ok) return failed(loaded.error);

  return succeeded(renderDocument(loaded.value.definition, format));
}

/** Renders a Markdown inventory document for a directory. */
export async function documentInventory(
  engine: ReportEngine,
  directory = '.',
): Promise<OperationResult<GeneratedDocument>> {
  const inventory = await inventoryReports(engine, directory);
  if (!inventory.ok) return inventory;

  return succeeded(renderInventoryMarkdown(inventory.value));
}

/**
 * Dependency information for one report.
 *
 * Returned as the graph plus the derived per-formula detail, so a caller can answer "what does this
 * report need?" without recomputing anything.
 */
export interface DependencyResult {
  readonly report: string;
  readonly path: string;
  readonly graph: AnalysisReport['dependencies'];
  readonly formulas: AnalysisReport['formulas'];
  readonly diagnostics: readonly Diagnostic[];
}

export async function reportDependencies(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<DependencyResult>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;

  return succeeded({
    report: inspected.value.report.definition.name,
    path: inspected.value.report.displayPath,
    graph: inspected.value.analysis.dependencies,
    formulas: inspected.value.analysis.formulas,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

/** A single report's assets, for the field, formula, parameter, and table tools. */
export interface AssetResult {
  readonly report: string;
  readonly path: string;
  /** Which areas the source declared, so an empty list is never mistaken for "not read". */
  readonly coverage: ReportDefinition['coverage'];
  readonly diagnostics: readonly Diagnostic[];
}

export async function reportFields(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<AssetResult & { readonly fields: ReportDefinition['fields'] }>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    fields: definition.fields,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

export async function reportFormulas(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<AssetResult & { readonly formulas: ReportDefinition['formulas'] }>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    formulas: definition.formulas,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

export async function reportParameters(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<AssetResult & { readonly parameters: ReportDefinition['parameters'] }>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    parameters: definition.parameters,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

export async function reportTables(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<AssetResult & { readonly tables: ReportDefinition['tables'] }>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    tables: definition.tables,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

export async function reportSections(
  engine: ReportEngine,
  requestedPath: string,
): Promise<
  OperationResult<
    AssetResult & {
      readonly sections: ReportDefinition['sections'];
      readonly groups: ReportDefinition['groups'];
      readonly sorts: ReportDefinition['sorts'];
    }
  >
> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    sections: definition.sections,
    groups: definition.groups,
    sorts: definition.sorts,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

export async function reportObjects(
  engine: ReportEngine,
  requestedPath: string,
): Promise<OperationResult<AssetResult & { readonly objects: ReportDefinition['objects'] }>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    objects: definition.objects,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

/** Metadata for one report. */
export async function reportMetadata(
  engine: ReportEngine,
  requestedPath: string,
): Promise<
  OperationResult<
    AssetResult & {
      readonly metadata: ReportDefinition['metadata'];
      readonly provenance: ReportDefinition['provenance'];
      readonly formatVersion: string | undefined;
    }
  >
> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;
  const definition = inspected.value.report.definition;
  return succeeded({
    report: definition.name,
    path: inspected.value.report.displayPath,
    coverage: definition.coverage,
    metadata: definition.metadata,
    provenance: definition.provenance,
    formatVersion: definition.formatVersion,
    diagnostics: inspected.value.analysis.diagnostics,
  });
}

/** Migration readiness assessment for one report. */
export async function assessReportMigration(
  engine: ReportEngine,
  requestedPath: string,
  target: MigrationTarget = 'generic',
): Promise<OperationResult<MigrationAssessment>> {
  const loaded = await engine.load(requestedPath);
  if (!loaded.ok) return failed(loaded.error);

  return succeeded(assessMigration(loaded.value.definition, target));
}

/** Renders a migration assessment as a document. */
export async function documentMigrationAssessment(
  engine: ReportEngine,
  requestedPath: string,
  target: MigrationTarget = 'generic',
): Promise<OperationResult<GeneratedDocument>> {
  const assessment = await assessReportMigration(engine, requestedPath, target);
  if (!assessment.ok) return assessment;

  const rendered = renderAssessmentMarkdown(assessment.value);
  return succeeded({
    format: 'markdown',
    fileName: rendered.fileName,
    contents: rendered.contents,
  });
}

/**
 * A complete analysis bundle for one report.
 *
 * Everything a caller would otherwise have to request piecemeal: the definition, the analysis, a
 * validation result, the generated documents, and the assessment. Useful for handing one artifact to a
 * model or for archiving an audit.
 */
export interface AnalysisBundle {
  readonly generatedAt: string;
  readonly report: {
    readonly name: string;
    readonly path: string;
    readonly format: string;
    readonly formatVersion?: string | undefined;
  };
  readonly coverage: ReportDefinition['coverage'];
  readonly definition: ReportDefinition;
  readonly dependencies: AnalysisReport['dependencies'];
  readonly validation: ValidationResult;
  readonly documents: readonly GeneratedDocument[];
  readonly assessment: MigrationAssessment;
  readonly diagnostics: readonly Diagnostic[];
}

export async function exportAnalysis(
  engine: ReportEngine,
  requestedPath: string,
  options: {
    readonly schema?: SchemaSnapshot | undefined;
    readonly target?: MigrationTarget | undefined;
  } = {},
): Promise<OperationResult<AnalysisBundle>> {
  const inspected = await inspectReport(engine, requestedPath);
  if (!inspected.ok) return inspected;

  const definition = inspected.value.report.definition;
  const validation = validateReport({
    definition,
    path: inspected.value.report.displayPath,
    ...(options.schema === undefined ? {} : { schema: options.schema }),
  });

  const assessment = assessMigration(definition, options.target ?? 'generic');

  return succeeded({
    generatedAt: new Date().toISOString(),
    report: {
      name: definition.name,
      path: inspected.value.report.displayPath,
      format: definition.format,
      ...(definition.formatVersion === undefined
        ? {}
        : { formatVersion: definition.formatVersion }),
    },
    coverage: definition.coverage,
    definition,
    dependencies: inspected.value.analysis.dependencies,
    validation,
    documents: [renderDocument(definition, 'markdown'), renderDocument(definition, 'json')],
    assessment,
    diagnostics: [
      ...inspected.value.analysis.diagnostics,
      ...validation.diagnostics.filter(
        (entry) =>
          !inspected.value.analysis.diagnostics.some((existing) => existing.code === entry.code),
      ),
    ],
  });
}

/** A diagnostic the engine itself produces, e.g. when a database check was requested but could not run. */
export function engineDiagnostic(
  code: string,
  severity: Diagnostic['severity'],
  message: string,
  extras: Omit<Diagnostic, 'code' | 'severity' | 'message'> = {},
): Diagnostic {
  return diagnostic(code, severity, message, extras);
}
