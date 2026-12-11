import type { SchemaSnapshot } from '@openreportops/core';
import {
  assessReportMigration,
  documentMigrationAssessment,
  exportAnalysis,
  validateReportFile,
} from '@openreportops/engine';

import {
  checkDataTypesArgument,
  migrationTargetArgument,
  pathArgument,
  runTool,
  schemaSnapshotArgument,
  toToolDiagnostics,
  toToolFailure,
  type ToolContext,
  type ToolResult,
} from './contract.js';

/**
 * Validation, migration, and export tools.
 *
 * These all touch the "was it actually checked?" question, so each one states its scope explicitly. A
 * tool that returned `errors: 0` for a report it never compared against a schema would let an assistant
 * reassure a user about a database it never looked at.
 */

export const validateShape = {
  path: pathArgument,
  schema: schemaSnapshotArgument,
  checkDataTypes: checkDataTypesArgument,
};

export const migrationShape = { path: pathArgument, target: migrationTargetArgument };
export const exportShape = validateShape;

/** Narrows an inline schema argument to the model type the engine expects. */
function asSchema(value: unknown): SchemaSnapshot | undefined {
  return value === undefined ? undefined : (value as SchemaSnapshot);
}

/** Validates a report, optionally against an inline schema snapshot. */
export async function validateTool(
  context: ToolContext,
  args: { path: string; schema?: unknown; checkDataTypes?: boolean | undefined },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const schema = asSchema(args.schema);

    const result = await validateReportFile(context.engine, args.path, {
      ...(schema === undefined ? {} : { schema }),
      ...(args.checkDataTypes === undefined ? {} : { checkDataTypes: args.checkDataTypes }),
    });
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        // `scope` answers "was this actually checked?". Reporting it is what stops a caller from reading
        // "no errors" as "the database was verified".
        scope: result.value.scope,
        summary: result.value.summary,
        findings: result.value.diagnostics,
      },
      diagnostics: [],
    };
  });
}

/**
 * Answers specifically about database verification.
 *
 * Distinct from `validate` because the useful answer is often "no", and a caller needs to be told that
 * rather than handed an empty finding list it might read as a pass.
 */
export async function verifyDatabaseTool(
  context: ToolContext,
  args: { path: string; schema?: unknown },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const schema = asSchema(args.schema);
    const result = await validateReportFile(context.engine, args.path, {
      ...(schema === undefined ? {} : { schema }),
    });
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    if (!result.value.scope.checkedMissingTables) {
      return {
        ok: true,
        result: {
          report: result.value.report,
          path: result.value.path,
          checked: false,
          reason:
            'No schema snapshot was supplied, so the report was not compared against a database. Database checks are reported as not performed rather than as passed.',
          databaseFindings: [],
        },
        diagnostics: [],
      };
    }

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        checked: true,
        schemaSources: result.value.scope.schemaSources,
        databaseFindings: result.value.diagnostics.filter(
          (entry) => entry.code.includes('table') || entry.code.includes('column'),
        ),
        summary: result.value.summary,
      },
      diagnostics: [],
    };
  });
}

/** Checks dependency health: cycles, unresolved references, and undeclared dependencies. */
export async function checkDependenciesTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await validateReportFile(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    // Filtered to dependency findings so the answer is not buried under unused-parameter notes.
    const dependencyFindings = result.value.diagnostics.filter(
      (entry) =>
        entry.code.includes('cycle') ||
        entry.code.includes('reference') ||
        entry.code.includes('dependency'),
    );

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        cycles: dependencyFindings.filter((entry) => entry.code.includes('cycle')),
        unresolvedReferences: dependencyFindings.filter((entry) =>
          entry.code.includes('reference'),
        ),
        otherFindings: dependencyFindings.filter(
          (entry) => !entry.code.includes('cycle') && !entry.code.includes('reference'),
        ),
      },
      diagnostics: [],
    };
  });
}

/** Assesses migration readiness for a target platform. */
export async function migrationAssessTool(
  context: ToolContext,
  args: { path: string; target?: 'power-bi' | 'ssrs' | 'generic' | undefined },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const assessment = await assessReportMigration(
      context.engine,
      args.path,
      args.target ?? 'generic',
    );
    if (!assessment.ok) return { ok: false, error: toToolFailure(assessment.error) };

    return {
      ok: true,
      result: {
        report: assessment.value.report,
        sourcePlatform: assessment.value.sourcePlatform,
        // `unknown` is a real answer, not a placeholder: it means part of the report was never read.
        effort: assessment.value.effort,
        blockers: assessment.value.blockers,
        automatable: assessment.value.automatable,
        notes: assessment.value.notes,
      },
      diagnostics: [],
    };
  });
}

/** Renders a migration assessment as a document. */
export async function migrationDocumentTool(
  context: ToolContext,
  args: { path: string; target?: 'power-bi' | 'ssrs' | 'generic' | undefined },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const document = await documentMigrationAssessment(
      context.engine,
      args.path,
      args.target ?? 'generic',
    );
    if (!document.ok) return { ok: false, error: toToolFailure(document.error) };

    return {
      ok: true,
      result: {
        format: document.value.format,
        fileName: document.value.fileName,
        contents: document.value.contents,
      },
      diagnostics: [],
    };
  });
}

/** Exports a complete analysis bundle for one report. */
export async function exportAnalysisTool(
  context: ToolContext,
  args: { path: string; schema?: unknown; target?: 'power-bi' | 'ssrs' | 'generic' | undefined },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const schema = asSchema(args.schema);

    const bundle = await exportAnalysis(context.engine, args.path, {
      ...(schema === undefined ? {} : { schema }),
      ...(args.target === undefined ? {} : { target: args.target }),
    });
    if (!bundle.ok) return { ok: false, error: toToolFailure(bundle.error) };

    // The bundle's own JSON document is reused rather than a second serialization being written, so a
    // client gets exactly what a saved analysis file would contain.
    const analysisDocument = bundle.value.documents.find((document) => document.format === 'json');

    return {
      ok: true,
      result: {
        analysis:
          analysisDocument === undefined
            ? null
            : (JSON.parse(analysisDocument.contents) as unknown),
        validation: {
          scope: bundle.value.validation.scope,
          summary: bundle.value.validation.summary,
        },
        assessment: {
          effort: bundle.value.assessment.effort,
          blockerCount: bundle.value.assessment.blockers.length,
          automatableCount: bundle.value.assessment.automatable.length,
        },
        generatedAt: bundle.value.generatedAt,
      },
      diagnostics: toToolDiagnostics(bundle.value.diagnostics),
    };
  });
}
