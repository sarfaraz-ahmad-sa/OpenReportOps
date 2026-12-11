import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ReportEngine } from '@openreportops/engine';

import {
  compareShape,
  documentShape,
  inventoryShape,
  pathOnlyShape,
} from './tools/report-tools.js';
import { exportShape, migrationShape, validateShape } from './tools/validation-tools.js';
import {
  compareTool,
  dependenciesTool,
  documentTool,
  fieldsTool,
  formulasTool,
  inspectTool,
  inventoryTool,
  metadataTool,
  objectsTool,
  parametersTool,
  sectionsTool,
  tablesTool,
} from './tools/report-tools.js';
import {
  checkDependenciesTool,
  exportAnalysisTool,
  migrationAssessTool,
  migrationDocumentTool,
  validateTool,
  verifyDatabaseTool,
} from './tools/validation-tools.js';
import type { ToolContext, ToolResult } from './tools/contract.js';
import { registerResources } from './resources.js';
import { registerPrompts } from './prompts.js';

/**
 * Server construction.
 *
 * Kept separate from the transport so the same server can be driven by stdio in production and by an
 * in-process client in tests. Registering tools here, in one place, also makes the exposed surface
 * reviewable at a glance: this list *is* the API.
 *
 * Every tool description states what the tool does and, where it matters, what it does not do. A model
 * reads these to decide when to call something, so an over-confident description leads directly to an
 * over-confident answer.
 */

/** Server name and version reported to clients. */
export const SERVER_NAME = 'openreportops';
export const SERVER_VERSION = '0.1.0';

/** The tool names this server exposes, in a stable order. Used by tests and by the CLI's help. */
export const TOOL_NAMES: readonly string[] = Object.freeze([
  'report_list',
  'report_inspect',
  'report_inventory',
  'report_get_metadata',
  'report_get_fields',
  'report_get_formulas',
  'report_get_parameters',
  'report_get_tables',
  'report_get_sections',
  'report_get_objects',
  'report_get_dependencies',
  'report_validate',
  'report_verify_database',
  'report_check_dependencies',
  'report_compare',
  'report_diff',
  'report_document',
  'report_export_analysis',
  'report_migration_assess',
  'report_migration_document',
]);

/**
 * Builds the server.
 *
 * `engine` is injected rather than constructed here, so the root and limits are decided by the caller —
 * the CLI passes command-line values, a test passes a fixture directory — and so no tool can widen the
 * server's reach beyond what it was given.
 */
export function createServer(engine: ReportEngine): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const context: ToolContext = { engine };

  server.registerTool(
    'report_list',
    {
      title: 'List reports',
      description:
        'List the report definitions OpenReportOps can read under a directory. Reports it cannot read are skipped, and the walk is bounded by depth, file count, and file size.',
      inputSchema: inventoryShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(inventoryTool(context, args)),
  );

  server.registerTool(
    'report_inspect',
    {
      title: 'Inspect a report',
      description:
        'Full analysis of one report: metadata, counts per area, coverage, and the dependency graph. Coverage tells you which areas were actually read, so an empty list is never mistaken for "the report has none".',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(inspectTool(context, args)),
  );

  server.registerTool(
    'report_inventory',
    {
      title: 'Report inventory',
      description:
        'Counts of fields, parameters, formulas, and subreports for every readable report under a directory.',
      inputSchema: inventoryShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(inventoryTool(context, args)),
  );

  server.registerTool(
    'report_get_metadata',
    {
      title: 'Report metadata',
      description:
        'Format, format version, provenance, and any format-specific metadata for one report.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(metadataTool(context, args)),
  );

  server.registerTool(
    'report_get_fields',
    {
      title: 'Report fields',
      description:
        'Database fields bound to the report, with their data type and source column when known.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(fieldsTool(context, args)),
  );

  server.registerTool(
    'report_get_formulas',
    {
      title: 'Report formulas',
      description:
        'Formula and expression text. The text is returned as inert data: OpenReportOps never evaluates it. Explain or translate it, but do not assume it has been run.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(formulasTool(context, args)),
  );

  server.registerTool(
    'report_get_parameters',
    {
      title: 'Report parameters',
      description:
        'Declared parameters with kind, type, and requiredness. Only the presence of a default value is reported, never the value itself, because a default can contain customer data.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(parametersTool(context, args)),
  );

  server.registerTool(
    'report_get_tables',
    {
      title: 'Report tables',
      description:
        'Tables, views, and command objects the report reads, with their columns when the source reported them.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(tablesTool(context, args)),
  );

  server.registerTool(
    'report_get_sections',
    {
      title: 'Report sections',
      description:
        'Sections, groups, and record sorts: the report layout structure rather than its data.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(sectionsTool(context, args)),
  );

  server.registerTool(
    'report_get_objects',
    {
      title: 'Report objects',
      description:
        'Objects placed in sections, with position, size, font, and the field they are bound to, including conditional formatting formulas.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(objectsTool(context, args)),
  );

  server.registerTool(
    'report_get_dependencies',
    {
      title: 'Report dependencies',
      description:
        'The dependency graph: tables, fields, formulas, parameters, sections, and subreports, plus any circular dependency. Use this to answer "what does this report need?"',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(dependenciesTool(context, args)),
  );

  server.registerTool(
    'report_validate',
    {
      title: 'Validate a report',
      description:
        'Validate a report, optionally against a schema snapshot. The result always includes a `scope` field saying which checks ran, so "no errors" must never be reported as "the database was verified" when no schema was supplied.',
      inputSchema: validateShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(validateTool(context, args)),
  );

  server.registerTool(
    'report_verify_database',
    {
      title: 'Verify against a database',
      description:
        'Compare a report against a schema snapshot for missing tables and columns. Returns `checked: false` with a reason when no snapshot was supplied, rather than an empty finding list that reads as a pass.',
      inputSchema: validateShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(verifyDatabaseTool(context, args)),
  );

  server.registerTool(
    'report_check_dependencies',
    {
      title: 'Check report dependencies',
      description:
        'Dependency health only: circular references, unresolved references, and undeclared dependencies.',
      inputSchema: pathOnlyShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(checkDependenciesTool(context, args)),
  );

  server.registerTool(
    'report_compare',
    {
      title: 'Compare two reports',
      description:
        'Structural difference between two reports: added, removed, and changed fields, formulas, parameters, tables, sections, objects, groups, and sorts, with the changed attribute named.',
      inputSchema: compareShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(compareTool(context, args)),
  );

  server.registerTool(
    'report_diff',
    {
      title: 'Diff two reports',
      description: 'Same as report_compare. Use whichever name the client expects.',
      inputSchema: compareShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(compareTool(context, args)),
  );

  server.registerTool(
    'report_document',
    {
      title: 'Generate report documentation',
      description:
        'Render a report as Markdown or JSON. The output is deterministic, so regenerating it produces no diff when nothing changed.',
      inputSchema: documentShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(documentTool(context, args)),
  );

  server.registerTool(
    'report_export_analysis',
    {
      title: 'Export a full analysis',
      description:
        'Everything about one report in a single response: the analysis document, the validation scope and summary, and the migration assessment summary.',
      inputSchema: exportShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(exportAnalysisTool(context, args)),
  );

  server.registerTool(
    'report_migration_assess',
    {
      title: 'Assess migration readiness',
      description:
        'Assess what it would take to move a report to Power BI, SSRS, or an unspecified target. Separates concepts the target has no equivalent for from mechanical work, and reports an `unknown` effort when part of the report was never read.',
      inputSchema: migrationShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(migrationAssessTool(context, args)),
  );

  server.registerTool(
    'report_migration_document',
    {
      title: 'Generate a migration plan',
      description:
        'Render a migration assessment as a Markdown document suitable for sharing with a team.',
      inputSchema: migrationShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => toContent(migrationDocumentTool(context, args)),
  );

  registerResources(server, engine);
  registerPrompts(server);

  return server;
}

/**
 * Serialises a tool result into MCP content.
 *
 * The payload is sent twice: as `structuredContent` for a client that can read it, and as a text block
 * for one that cannot. The duplication is deliberate — many clients still surface only text, and a tool
 * that returned nothing human-readable would be unusable through them.
 *
 * `isError` is set only when the tool could not run. A report with validation errors is a *successful*
 * call, and marking it as an error would teach a model to retry something that worked.
 */
async function toContent(pending: Promise<ToolResult<unknown>>): Promise<{
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}> {
  const result = await pending;
  const payload: Record<string, unknown> = result.ok
    ? { ok: true, result: result.result, diagnostics: result.diagnostics }
    : { ok: false, error: result.error };

  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    ...(result.ok ? {} : { isError: true }),
  };
}
