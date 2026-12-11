import type { ReportDefinition } from '@openreportops/core';
import {
  compareReportFiles,
  documentReport,
  failureCode,
  inspectReport,
  inventoryReports,
  reportDependencies,
} from '@openreportops/engine';
import type { Diagnostic } from '@openreportops/shared';
import type { Command } from 'commander';

import { EXIT, emit, engineFor, fail, note, type CommonOptions } from './common.js';
import {
  colourEnabled,
  formatDiagnostics,
  formatPairs,
  formatSummary,
  formatTable,
  style,
} from '../output.js';

/**
 * Read-only reporting commands.
 *
 * Each command is a thin shell around the shared engine: parse the arguments, call the operation, render
 * the result. All the logic that matters — containment, limits, analysis — lives in the engine, so a
 * command cannot accidentally behave differently from the equivalent MCP tool.
 */

/** Adds the options every command shares. */
function withCommon(command: Command): Command {
  return command
    .option('--json', 'Emit JSON instead of human-readable text.')
    .option('--output <file>', 'Write the result to a file instead of stdout.')
    .option(
      '--root <directory>',
      'Analysis root. Paths are resolved against it and cannot escape it.',
      process.cwd(),
    )
    .option('--max-file-size <bytes>', 'Largest report to read.', (value) => Number(value))
    .option('--max-depth <n>', 'Maximum directory depth for a walk.', (value) => Number(value))
    .option('--max-files <n>', 'Maximum files visited in one walk.', (value) => Number(value))
    .option('--verbose', 'Include additional diagnostics on stderr.')
    .option('--quiet', 'Suppress progress output on stderr.');
}

export function registerInspectCommand(program: Command): void {
  withCommon(program.command('inspect <file>'))
    .description('Analyze one report and print its structure, dependencies, and findings.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops inspect examples/report-definitions/sales-summary.json
  $ openreportops inspect report.json --json --output analysis.json
`,
    )
    .action(async (file: string, options: CommonOptions) => {
      const useColour = colourEnabled();
      const engine = engineFor(options);

      const inspected = await inspectReport(engine, file);
      if (!inspected.ok) {
        process.exitCode = fail(
          { code: failureCode(inspected.error), message: inspected.error.message },
          useColour,
        );
        return;
      }

      const { report, analysis } = inspected.value;
      const definition = report.definition;

      const analysisDocument = {
        report: {
          name: definition.name,
          path: report.displayPath,
          format: definition.format,
          formatVersion: definition.formatVersion ?? null,
        },
        coverage: definition.coverage,
        counts: {
          fields: definition.fields.length,
          formulas: definition.formulas.length,
          parameters: definition.parameters.length,
          tables: definition.tables.length,
          sections: definition.sections.length,
          subreports: definition.subreports.length,
        },
        dependencies: analysis.dependencies,
        formulas: analysis.formulas,
        findings: analysis.diagnostics,
      };

      await emit(options, analysisDocument, () =>
        renderInspection(
          report.displayPath,
          analysis.dependencies,
          definition,
          analysis.diagnostics,
          useColour,
        ),
      );

      if (analysis.diagnostics.some((entry) => entry.severity === 'error')) {
        process.exitCode = EXIT.findings;
      }
    });
}

function renderInspection(
  path: string,
  graph: {
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
    readonly cycles: readonly unknown[];
  },
  definition: ReportDefinition,
  diagnostics: readonly Diagnostic[],
  useColour: boolean,
): string {
  const lines: string[] = [];

  lines.push(style(definition.name, 'bold', useColour));
  lines.push('');
  lines.push(
    formatPairs(
      [
        ['path', path],
        [
          'format',
          `${definition.format}${definition.formatVersion === undefined ? '' : ` ${definition.formatVersion}`}`,
        ],
        ['fields', String(definition.fields.length)],
        ['formulas', String(definition.formulas.length)],
        ['parameters', String(definition.parameters.length)],
        ['tables', String(definition.tables.length)],
        ['sections', String(definition.sections.length)],
        ['dependencies', `${graph.nodes.length} nodes, ${graph.edges.length} edges`],
      ],
      useColour,
    ),
  );

  // An area the source never declared is called out, so an empty list is not read as "there are none".
  const undeclared = Object.entries(definition.coverage)
    .filter(([, declared]) => !declared)
    .map(([area]) => area);
  if (undeclared.length > 0) {
    lines.push('');
    lines.push(style(`Not read from this source: ${undeclared.join(', ')}.`, 'dim', useColour));
    lines.push(
      style(
        'These are not empty; they were not available. Do not read them as "none".',
        'dim',
        useColour,
      ),
    );
  }

  if (definition.tables.length > 0) {
    lines.push('');
    lines.push(style('Tables and views', 'bold', useColour));
    lines.push(
      formatTable(
        ['name', 'kind', 'columns'],
        definition.tables.map((table) => [table.name, table.kind, String(table.fields.length)]),
        useColour,
      ),
    );
  }

  if (graph.cycles.length > 0) {
    lines.push('');
    lines.push(style(`${graph.cycles.length} circular dependency detected.`, 'red', useColour));
  }

  if (diagnostics.length > 0) {
    lines.push('');
    lines.push(style('Findings', 'bold', useColour));
    lines.push(formatDiagnostics(diagnostics, useColour));
  }

  return lines.join('\n');
}

export function registerInventoryCommand(program: Command): void {
  withCommon(program.command('inventory [directory]'))
    .description('List every readable report under a directory with its size.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops inventory examples/report-definitions
  $ openreportops inventory . --json
`,
    )
    .action(async (directory: string | undefined, options: CommonOptions) => {
      const useColour = colourEnabled();
      const engine = engineFor(options);

      const inventory = await inventoryReports(engine, directory ?? '.');
      if (!inventory.ok) {
        process.exitCode = fail(
          { code: failureCode(inventory.error), message: inventory.error.message },
          useColour,
        );
        return;
      }

      note(options, `${inventory.value.reports.length} report(s) found.`);

      await emit(options, inventory.value, () =>
        [
          style('Report inventory', 'bold', useColour),
          '',
          formatTable(
            ['report', 'path', 'fields', 'params', 'formulas', 'subreports'],
            inventory.value.reports.map((report) => [
              report.name,
              report.path,
              String(report.fieldCount),
              String(report.parameterCount),
              String(report.formulaCount),
              String(report.subreportCount),
            ]),
            useColour,
          ),
          '',
          // The caveat is printed with the table, not just in the JSON, because a reader of the table is
          // the one most likely to misread a zero.
          style(
            'A count is only shown for an area the report declared. Counts are zero otherwise.',
            'dim',
            useColour,
          ),
        ].join('\n'),
      );
    });
}

export function registerCompareCommand(program: Command): void {
  withCommon(program.command('compare <left> <right>'))
    .description('Compare two reports and report what changed.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops compare before.json after.json
  $ openreportops compare v1.json v2.json --json
`,
    )
    .action(async (left: string, right: string, options: CommonOptions) => {
      const useColour = colourEnabled();
      const engine = engineFor(options);

      const comparison = await compareReportFiles(engine, left, right);
      if (!comparison.ok) {
        process.exitCode = fail(
          { code: failureCode(comparison.error), message: comparison.error.message },
          useColour,
        );
        return;
      }

      await emit(options, comparison.value, () => {
        const { differences, summary } = comparison.value;
        if (differences.length === 0) {
          return style('No structural differences.', 'green', useColour);
        }

        return [
          style(
            `${comparison.value.left.path} → ${comparison.value.right.path}`,
            'bold',
            useColour,
          ),
          '',
          formatSummary(
            { errors: summary.changed, warnings: summary.added, info: summary.removed },
            useColour,
          ),
          '',
          formatTable(
            ['change', 'kind', 'name', 'attribute', 'before', 'after'],
            differences.map((difference) => [
              difference.change,
              difference.kind,
              difference.name,
              difference.property ?? '',
              truncate(difference.before ?? '', 40),
              truncate(difference.after ?? '', 40),
            ]),
            useColour,
          ),
        ].join('\n');
      });
    });
}

export function registerDocumentCommand(program: Command): void {
  withCommon(program.command('document <file>'))
    .description('Generate Markdown or JSON documentation for a report.')
    .option('--format <format>', 'Document format: markdown or json.', 'markdown')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops document report.json --output docs/report.md
  $ openreportops document report.json --format json
`,
    )
    .action(async (file: string, options: CommonOptions & { format?: string }) => {
      const useColour = colourEnabled();
      const format = options.format === 'json' ? 'json' : 'markdown';
      const engine = engineFor(options);

      const document = await documentReport(engine, file, format);
      if (!document.ok) {
        process.exitCode = fail(
          { code: failureCode(document.error), message: document.error.message },
          useColour,
        );
        return;
      }

      // A document is its own product, so the file name is noted on stderr and the content is the output.
      note(options, `${document.value.fileName} (${format})`);

      if (options.output !== undefined) {
        await emit(options, document.value, () => document.value.contents);
        return;
      }

      // Without --output there is no useful JSON wrapper for a document: the content *is* the answer.
      process.stdout.write(document.value.contents);
    });
}

export function registerDependenciesCommand(program: Command): void {
  withCommon(program.command('dependencies <file>'))
    .description('Print the dependency graph for a report.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops dependencies report.json
  $ openreportops dependencies report.json --json
`,
    )
    .action(async (file: string, options: CommonOptions) => {
      const useColour = colourEnabled();
      const engine = engineFor(options);

      const result = await reportDependencies(engine, file);
      if (!result.ok) {
        process.exitCode = fail(
          { code: failureCode(result.error), message: result.error.message },
          useColour,
        );
        return;
      }

      await emit(options, result.value, () => {
        const { graph } = result.value;
        const lines: string[] = [];

        const external = graph.nodes.filter(
          (node) => node.kind === 'table' || node.kind === 'view',
        );
        const internal = graph.nodes.filter(
          (node) => node.kind === 'formula' || node.kind === 'field',
        );

        lines.push(style(`${result.value.report} dependencies`, 'bold', useColour));
        lines.push('');
        lines.push(
          formatPairs(
            [
              ['nodes', String(graph.nodes.length)],
              ['edges', String(graph.edges.length)],
            ],
            useColour,
          ),
        );

        if (external.length > 0) {
          lines.push('');
          lines.push(style('External', 'bold', useColour));
          lines.push(
            formatTable(
              ['name', 'kind', 'declared'],
              external.map((node) => [node.label, node.kind, node.resolved ? 'yes' : 'no']),
              useColour,
            ),
          );
        }

        if (internal.length > 0) {
          lines.push('');
          lines.push(style('Internal', 'bold', useColour));
          lines.push(
            formatTable(
              ['name', 'kind'],
              internal.map((node) => [node.label, node.kind]),
              useColour,
            ),
          );
        }

        if (graph.cycles.length > 0) {
          lines.push('');
          lines.push(style('Circular dependencies', 'bold', useColour));
          for (const cycle of graph.cycles) {
            lines.push(`  ${cycle.map((id) => id.slice(id.indexOf(':') + 1)).join(' → ')}`);
          }
        }

        return lines.join('\n');
      });

      if (result.value.graph.cycles.length > 0) process.exitCode = EXIT.findings;
    });
}

/** Truncates a value for a table cell, marking that it was cut. */
function truncate(value: string, maxLength: number): string {
  const single = value.replace(/\s+/g, ' ');
  return single.length <= maxLength ? single : `${single.slice(0, maxLength - 1)}…`;
}
