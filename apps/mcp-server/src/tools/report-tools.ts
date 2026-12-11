import {
  compareReportFiles,
  documentReport,
  inspectReport,
  inventoryReports,
  reportDependencies,
  reportFields,
  reportFormulas,
  reportMetadata,
  reportObjects,
  reportParameters,
  reportSections,
  reportTables,
} from '@openreportops/engine';

import {
  directoryArgument,
  documentFormatArgument,
  pathArgument,
  runTool,
  toToolDiagnostics,
  toToolFailure,
  type ToolContext,
  type ToolResult,
} from './contract.js';

/**
 * Read-only reporting tools.
 *
 * Each one delegates to the shared engine, so a tool and its equivalent CLI command cannot diverge. The
 * bodies are deliberately thin: they validate nothing the schema has not already validated, and they
 * shape output for a model rather than for a person.
 *
 * Every result carries `coverage`, because a model that sees `formulas: []` will otherwise conclude the
 * report has no formulas when the truth is that the source never declared them. Stating which areas were
 * read is what keeps an assistant from asserting something false on OpenReportOps' behalf.
 */

/**
 * Argument shapes, exported so the server registration and the tests cannot drift apart.
 *
 * One shape per distinct signature rather than one per tool: several tools take only a path, and giving
 * each its own identical constant would invite them to diverge.
 */
export const pathOnlyShape = { path: pathArgument };
export const inventoryShape = { directory: directoryArgument };
export const documentShape = { path: pathArgument, format: documentFormatArgument };
export const compareShape = { left: pathArgument, right: pathArgument };

export async function inspectTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const inspected = await inspectReport(context.engine, args.path);
    if (!inspected.ok) return { ok: false, error: toToolFailure(inspected.error) };

    const { report, analysis } = inspected.value;
    return {
      ok: true,
      result: {
        report: {
          name: report.definition.name,
          path: report.displayPath,
          format: report.definition.format,
          ...(report.definition.formatVersion === undefined
            ? {}
            : { formatVersion: report.definition.formatVersion }),
          ...(report.definition.description === undefined
            ? {}
            : { description: report.definition.description }),
        },
        // Stated up front so an assistant cannot read "no formulas" as "the report has none".
        coverage: report.definition.coverage,
        counts: {
          fields: report.definition.fields.length,
          formulas: report.definition.formulas.length,
          parameters: report.definition.parameters.length,
          tables: report.definition.tables.length,
          sections: report.definition.sections.length,
          objects: report.definition.objects.length,
          subreports: report.definition.subreports.length,
        },
        dependencies: analysis.dependencies,
      },
      diagnostics: toToolDiagnostics(analysis.diagnostics),
    };
  });
}

export async function inventoryTool(
  context: ToolContext,
  args: { directory?: string | undefined },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const inventory = await inventoryReports(context.engine, args.directory ?? '.');
    if (!inventory.ok) return { ok: false, error: toToolFailure(inventory.error) };

    return {
      ok: true,
      result: { reports: inventory.value.reports, count: inventory.value.reports.length },
      diagnostics: toToolDiagnostics(inventory.value.diagnostics),
    };
  });
}

export async function metadataTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportMetadata(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        formatVersion: result.value.formatVersion ?? null,
        metadata: result.value.metadata,
        provenance: result.value.provenance,
        coverage: result.value.coverage,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function fieldsTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportFields(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        coverageFields: result.value.coverage.fields,
        fields: result.value.fields,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function formulasTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportFormulas(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        coverageFormulas: result.value.coverage.formulas,
        // The text is returned as inert data. An assistant may explain it; nothing here evaluates it.
        formulas: result.value.formulas,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function parametersTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportParameters(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        coverageParameters: result.value.coverage.parameters,
        // Only the presence of a default is reported. A default value may hold customer data.
        parameters: result.value.parameters,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function tablesTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportTables(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        coverageTables: result.value.coverage.tables,
        tables: result.value.tables,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function sectionsTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportSections(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        coverage: {
          sections: result.value.coverage.sections,
          groups: result.value.coverage.groups,
          sorts: result.value.coverage.sorts,
        },
        sections: result.value.sections,
        groups: result.value.groups,
        sorts: result.value.sorts,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function objectsTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportObjects(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        coverageObjects: result.value.coverage.objects,
        objects: result.value.objects,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function dependenciesTool(
  context: ToolContext,
  args: { path: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const result = await reportDependencies(context.engine, args.path);
    if (!result.ok) return { ok: false, error: toToolFailure(result.error) };

    return {
      ok: true,
      result: {
        report: result.value.report,
        path: result.value.path,
        nodes: result.value.graph.nodes,
        edges: result.value.graph.edges,
        cycles: result.value.graph.cycles,
        formulas: result.value.formulas,
      },
      diagnostics: toToolDiagnostics(result.value.diagnostics),
    };
  });
}

export async function compareTool(
  context: ToolContext,
  args: { left: string; right: string },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const comparison = await compareReportFiles(context.engine, args.left, args.right);
    if (!comparison.ok) return { ok: false, error: toToolFailure(comparison.error) };

    return {
      ok: true,
      result: {
        left: comparison.value.left,
        right: comparison.value.right,
        summary: comparison.value.summary,
        differences: comparison.value.differences,
      },
      diagnostics: toToolDiagnostics(comparison.value.diagnostics),
    };
  });
}

export async function documentTool(
  context: ToolContext,
  args: { path: string; format?: 'markdown' | 'json' | undefined },
): Promise<ToolResult<unknown>> {
  return runTool<unknown>(async () => {
    const document = await documentReport(context.engine, args.path, args.format ?? 'markdown');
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
