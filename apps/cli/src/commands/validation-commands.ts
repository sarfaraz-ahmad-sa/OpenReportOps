import type { DatabaseAdapter } from '@openreportops/core';
import type { Command } from 'commander';

import {
  EXIT,
  emit,
  engineFor,
  fail,
  note,
  readSchemaSnapshot,
  usage,
  type CommonOptions,
} from './common.js';
import {
  colourEnabled,
  formatDiagnostics,
  formatPairs,
  formatSummary,
  formatTable,
  style,
} from '../output.js';
import {
  assessReportMigration,
  documentMigrationAssessment,
  failureCode,
  MIGRATION_TARGETS,
  validateReportFile,
} from '@openreportops/engine';

/**
 * Validation, database, and migration commands.
 *
 * These are the commands where a wrong exit code does real damage: a CI job that treats a report with
 * missing columns as a pass is worse than no check at all. The exit codes are therefore explicit here
 * rather than inferred from whether the command printed anything.
 */

/** Options shared by the commands that take a schema. */
interface SchemaOptions extends CommonOptions {
  readonly schema?: string | undefined;
  readonly checkDataTypes?: boolean | undefined;
}

export function registerValidateCommand(program: Command): void {
  program
    .command('validate <file>')
    .description('Validate a report, optionally against a schema snapshot.')
    .option(
      '--schema <file>',
      'Schema snapshot to check against. Without one, database checks are reported as not performed.',
    )
    .option(
      '--check-data-types',
      'Also compare field data types. Off by default; mismatches are often false positives.',
    )
    .option('--json', 'Emit JSON instead of human-readable text.')
    .option('--output <file>', 'Write the result to a file instead of stdout.')
    .option('--root <directory>', 'Analysis root.', process.cwd())
    .option('--verbose', 'Include additional diagnostics on stderr.')
    .option('--quiet', 'Suppress progress output on stderr.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops validate report.json
  $ openreportops validate report.json --schema schema-snapshot.json

Exit codes:
  0  no error-severity findings
  1  error-severity findings
  2  usage error
  3  the report could not be read
`,
    )
    .action(async (file: string, options: SchemaOptions) => {
      const useColour = colourEnabled();
      const engine = engineFor(options);

      let schema;
      if (options.schema !== undefined) {
        const loaded = await readSchemaSnapshot(options.schema);
        if (!loaded.ok) {
          process.exitCode = fail({ code: 'ERR_SCHEMA', message: loaded.error }, useColour);
          return;
        }
        schema = loaded.value;
        note(
          options,
          `Checking against ${schema.source} snapshot${schema.database === undefined ? '' : ` for ${schema.database}`}.`,
        );
      } else {
        // Said on stderr so it appears even in a pipeline, because the alternative is a user believing a
        // clean run means the database was checked.
        note(
          options,
          style(
            'No --schema given: the report is not being compared against a database.',
            'yellow',
            useColour,
          ),
        );
      }

      const result = await validateReportFile(engine, file, {
        ...(schema === undefined ? {} : { schema }),
        ...(options.checkDataTypes === undefined ? {} : { checkDataTypes: options.checkDataTypes }),
      });

      if (!result.ok) {
        process.exitCode = fail(
          { code: failureCode(result.error), message: result.error.message },
          useColour,
        );
        return;
      }

      await emit(options, result.value, () =>
        [
          style(`Validation: ${result.value.report}`, 'bold', useColour),
          '',
          formatPairs(
            [
              ['path', result.value.path],
              ['checked tables', result.value.scope.checkedMissingTables ? 'yes' : 'no'],
              ['checked columns', result.value.scope.checkedMissingColumns ? 'yes' : 'no'],
              ['schemas', result.value.scope.schemaSources.join(', ') || 'none'],
            ],
            useColour,
          ),
          '',
          formatSummary(result.value.summary, useColour),
          result.value.diagnostics.length === 0 ? '' : '',
          formatDiagnostics(result.value.diagnostics, useColour),
        ]
          .filter((line) => line !== '')
          .join('\n'),
      );

      process.exitCode = result.value.summary.errors > 0 ? EXIT.findings : EXIT.success;
    });
}

export function registerDatabaseCommand(program: Command): void {
  const database = program
    .command('database')
    .description('Read-only database operations. Nothing here writes to a database.');

  database
    .command('snapshot')
    .description('Capture a read-only schema snapshot from a database.')
    .requiredOption(
      '--driver <driver>',
      `Database driver: ${['sql-server', 'mysql', 'postgresql'].join(', ')}.`,
    )
    .requiredOption('--server <host>', 'Database host.')
    .requiredOption('--database <name>', 'Database name.')
    .option(
      '--user <name>',
      'User name. Omit for integrated or system authentication where the driver supports it.',
    )
    .option(
      '--password-env <variable>',
      'Name of the environment variable holding the password. The password is never taken as an argument.',
    )
    .option('--port <n>', 'Port.', (value) => Number(value))
    .option(
      '--output <file>',
      'Write the snapshot to a file. Required: a snapshot on stdout is rarely what you want.',
    )
    .option('--json', 'Emit the snapshot as JSON on stdout when --output is not used.')
    .option('--verbose', 'Include additional diagnostics on stderr.')
    .option('--quiet', 'Suppress progress output on stderr.')
    .addHelpText(
      'after',
      `
The password is read from an environment variable you name, never from an argument, so it does not appear
in shell history or in a process listing.

Examples:
  $ export OPENREPORTOPS_DB_PASSWORD='...'
  $ openreportops database snapshot --driver sql-server --server sql01 --database Retail \\
      --user report_user --password-env OPENREPORTOPS_DB_PASSWORD --output retail-snapshot.json
`,
    )
    .action(async (options: Record<string, string | number | boolean | undefined>) => {
      const useColour = colourEnabled();
      const driver = String(options['driver']);
      // Each adapter is imported lazily, so a user of one database does not pay for the others'
      // transitive driver dependencies. The map is typed by the interface the command uses.
      type SchemaCapture = DatabaseAdapter['captureSchema'];
      const adapters: Record<string, () => Promise<{ captureSchema: SchemaCapture }>> = {
        'sql-server': async () =>
          new (await import('@openreportops/adapter-sql-server')).SqlServerAdapter(),
        mysql: async () => new (await import('@openreportops/adapter-mysql')).MysqlAdapter(),
        postgresql: async () =>
          new (await import('@openreportops/adapter-postgresql')).PostgresAdapter(),
      };

      const create = adapters[driver];
      if (create === undefined) {
        process.exitCode = usage(
          `Unknown driver "${driver}". Use one of: ${Object.keys(adapters).join(', ')}.`,
        );
        return;
      }

      const adapter = await create();
      note(
        options,
        `Reading the catalogue read-only. Nothing will be written to ${String(options['database'])}.`,
      );

      const result = await adapter.captureSchema({
        profile: {
          driver,
          server: String(options['server']),
          database: String(options['database']),
          ...(options['user'] === undefined ? {} : { user: String(options['user']) }),
          ...(options['passwordEnv'] === undefined
            ? {}
            : { passwordEnv: String(options['passwordEnv']) }),
          ...(options['port'] === undefined ? {} : { port: Number(options['port']) }),
        },
        limits: { maxTables: 20_000, maxColumnsPerTable: 2_000, queryTimeoutMs: 60_000 },
      });

      if (!result.ok) {
        process.exitCode = fail({ code: result.code, message: result.reason }, useColour);
        return;
      }

      for (const entry of result.diagnostics) {
        process.stderr.write(`${formatDiagnostics([entry], useColour)}\n`);
      }

      const outputPath = options['output'] === undefined ? undefined : String(options['output']);
      if (outputPath === undefined) {
        // A snapshot is data, so JSON on stdout is the sensible default when no file was named.
        process.stdout.write(`${JSON.stringify(result.snapshot, null, 2)}\n`);
        note(options, 'Wrote the snapshot to stdout. Use --output to write a file.');
        return;
      }

      const { writeFile } = await import('node:fs/promises');
      await writeFile(outputPath, `${JSON.stringify(result.snapshot, null, 2)}\n`, 'utf8');
      note(options, `Wrote ${outputPath}`);
    });

  database
    .command('verify <file>')
    .description('Check a report against a schema snapshot for missing tables and columns.')
    .requiredOption('--schema <file>', 'Schema snapshot to check against.')
    .option('--json', 'Emit JSON instead of human-readable text.')
    .option('--output <file>', 'Write the result to a file instead of stdout.')
    .option('--root <directory>', 'Analysis root.', process.cwd())
    .option('--quiet', 'Suppress progress output on stderr.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops database verify report.json --schema retail-snapshot.json
`,
    )
    .action(async (file: string, options: SchemaOptions) => {
      const useColour = colourEnabled();
      const engine = engineFor(options);

      const loaded = await readSchemaSnapshot(String(options.schema));
      if (!loaded.ok) {
        process.exitCode = fail({ code: 'ERR_SCHEMA', message: loaded.error }, useColour);
        return;
      }

      const result = await validateReportFile(engine, file, { schema: loaded.value });
      if (!result.ok) {
        process.exitCode = fail(
          { code: failureCode(result.error), message: result.error.message },
          useColour,
        );
        return;
      }

      const databaseFindings = result.value.diagnostics.filter(
        (entry) =>
          entry.code.includes('table') ||
          entry.code.includes('column') ||
          entry.code.includes('view'),
      );

      await emit(options, { ...result.value, databaseFindings }, () =>
        [
          style(`Database verification: ${result.value.report}`, 'bold', useColour),
          '',
          formatPairs(
            [
              ['schema source', result.value.scope.schemaSources.join(', ') || 'none'],
              [
                'missing tables',
                String(
                  databaseFindings.filter((entry) => entry.code.includes('table-missing')).length,
                ),
              ],
              [
                'missing columns',
                String(
                  databaseFindings.filter((entry) => entry.code.includes('column-missing')).length,
                ),
              ],
            ],
            useColour,
          ),
          '',
          databaseFindings.length === 0
            ? style(
                'Every table and column the report uses exists in the schema.',
                'green',
                useColour,
              )
            : formatDiagnostics(databaseFindings, useColour),
        ].join('\n'),
      );

      process.exitCode = databaseFindings.some((entry) => entry.severity === 'error')
        ? EXIT.findings
        : EXIT.success;
    });
}

export function registerMigrationCommand(program: Command): void {
  const migration = program
    .command('migration')
    .description('Assess what it would take to move a report to another platform.');

  migration
    .command('assess <file>')
    .description('Assess migration readiness for a target platform.')
    .option('--target <target>', `Target platform: ${MIGRATION_TARGETS.join(', ')}.`, 'generic')
    .option('--markdown', 'Render the assessment as a Markdown document instead of a summary.')
    .option('--json', 'Emit JSON instead of human-readable text.')
    .option('--output <file>', 'Write the result to a file instead of stdout.')
    .option('--root <directory>', 'Analysis root.', process.cwd())
    .option('--quiet', 'Suppress progress output on stderr.')
    .addHelpText(
      'after',
      `
Examples:
  $ openreportops migration assess report.json --target power-bi
  $ openreportops migration assess report.json --target ssrs --markdown --output plan.md
`,
    )
    .action(
      async (file: string, options: CommonOptions & { target?: string; markdown?: boolean }) => {
        const useColour = colourEnabled();
        const target = (MIGRATION_TARGETS as readonly string[]).includes(options.target ?? '')
          ? (options.target as 'power-bi' | 'ssrs' | 'generic')
          : 'generic';
        const engine = engineFor(options);

        if (options.markdown === true) {
          const document = await documentMigrationAssessment(engine, file, target);
          if (!document.ok) {
            process.exitCode = fail(
              { code: failureCode(document.error), message: document.error.message },
              useColour,
            );
            return;
          }
          if (options.output === undefined) {
            process.stdout.write(document.value.contents);
          } else {
            await emit(options, document.value, () => document.value.contents);
          }
          return;
        }

        const assessment = await assessReportMigration(engine, file, target);
        if (!assessment.ok) {
          process.exitCode = fail(
            { code: failureCode(assessment.error), message: assessment.error.message },
            useColour,
          );
          return;
        }

        await emit(options, assessment.value, () =>
          [
            style(`Migration assessment: ${assessment.value.report}`, 'bold', useColour),
            '',
            formatPairs(
              [
                ['source', assessment.value.sourcePlatform],
                ['target', target],
                ['effort', assessment.value.effort],
                ['blockers', String(assessment.value.blockers.length)],
                ['automatable', String(assessment.value.automatable.length)],
              ],
              useColour,
            ),
            assessment.value.effort === 'unknown'
              ? `\n${style('Effort is unknown because part of the report was not read.', 'yellow', useColour)}`
              : '',
            assessment.value.blockers.length === 0
              ? ''
              : `\n${style('Blockers', 'bold', useColour)}\n${formatTable(
                  ['concept', 'what it means'],
                  assessment.value.blockers.map((entry) => [
                    entry.location ?? entry.code,
                    entry.message,
                  ]),
                  useColour,
                )}`,
            assessment.value.notes.length === 0
              ? ''
              : `\n${style('Notes', 'bold', useColour)}\n${assessment.value.notes.map((entry) => `  ${entry.message}`).join('\n')}`,
          ]
            .filter((line) => line !== '')
            .join('\n'),
        );
      },
    );
}
