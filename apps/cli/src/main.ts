#!/usr/bin/env node
import { Command, CommanderError } from 'commander';

import {
  registerCompareCommand,
  registerDependenciesCommand,
  registerDocumentCommand,
  registerInspectCommand,
  registerInventoryCommand,
} from './commands/report-commands.js';
import {
  registerDatabaseCommand,
  registerMigrationCommand,
  registerValidateCommand,
} from './commands/validation-commands.js';
import { EXIT } from './commands/common.js';
import { colourEnabled, style } from './output.js';

/**
 * The `openreportops` command-line interface.
 *
 * Only commands with a working implementation are registered. A `--help` that listed a command that does
 * nothing would be worse than a shorter list, because a user would trust it.
 *
 * Exit codes are documented in the help text and enforced by each command: a report with error-severity
 * findings exits 1, so a CI job cannot mistake a broken report for a pass.
 */

const VERSION = '0.1.0';

const program = new Command();

program
  .name('openreportops')
  .description(
    [
      'Understand, inspect, validate, edit, and modernize reporting systems.',
      '',
      'Reads report definitions locally. Nothing is uploaded, and no database connection is opened',
      'unless a database command asks for one.',
    ].join('\n'),
  )
  .version(VERSION, '--version', 'Print the version and exit.')
  .configureHelp({ sortSubcommands: true, showGlobalOptions: false })
  // Override commander's own exit handling so a usage error can be mapped onto the documented exit code.
  // Without this, commander calls `process.exit(1)`, which makes the documented "2 for a usage error"
  // false and makes a typo indistinguishable from a finding.
  .exitOverride()
  .addHelpText(
    'after',
    `
Exit codes:
  0  success, and nothing wrong was found
  1  the command ran and found error-severity problems
  2  the arguments were wrong
  3  the command could not run (unreadable input, unsupported format, or a resource limit)

Examples:
  $ openreportops inspect report.json
  $ openreportops inventory ./reports --json
  $ openreportops validate report.json --schema snapshot.json
  $ openreportops compare before.json after.json
  $ openreportops document report.json --output docs/report.md
  $ openreportops dependencies report.json
  $ openreportops database snapshot --driver sql-server --server sql01 --database Retail \\
      --password-env OPENREPORTOPS_DB_PASSWORD --output snapshot.json
  $ openreportops database verify report.json --schema snapshot.json
  $ openreportops migration assess report.json --target power-bi

Documentation: https://github.com/sarfaraz-ahmad-sa/OpenReportOps
`,
  );

registerInspectCommand(program);
registerInventoryCommand(program);
registerCompareCommand(program);
registerDocumentCommand(program);
registerDependenciesCommand(program);
registerValidateCommand(program);
registerDatabaseCommand(program);
registerMigrationCommand(program);

// An unknown command is a usage error, not a crash, and the exit code says which.
program.showSuggestionAfterError(true);
program.configureOutput({
  outputError: (message, write) => write(style(message, 'red', colourEnabled())),
});

try {
  await program.parseAsync(process.argv);
} catch (cause) {
  if (cause instanceof CommanderError) {
    // Help and version are not failures, even though commander reports them through the same channel.
    if (cause.code === 'commander.helpDisplayed' || cause.code === 'commander.version') {
      process.exitCode = EXIT.success;
    } else if (cause.code === 'commander.help') {
      // Help requested for a subcommand: commander already wrote it, so this is a clean exit.
      process.exitCode = EXIT.success;
    } else {
      // Every other commander error is an argument problem, which is what exit code 2 is for.
      process.exitCode = EXIT.usage;
    }
  } else {
    // A defect in a command must be loud locally and opaque remotely. The message goes to stderr; the
    // exit code tells a caller that this was not a finding about their report.
    process.stderr.write(
      `openreportops: unexpected failure: ${cause instanceof Error ? cause.message : 'unknown error'}\n`,
    );
    process.exitCode = EXIT.failure;
  }
}
