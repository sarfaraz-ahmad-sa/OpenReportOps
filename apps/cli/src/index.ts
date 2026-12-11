/**
 * OpenReportOps command-line interface.
 *
 * The commands live under `commands/`; this module re-exports them so the package has a single public
 * entry point and the tests can import a command without starting the process.
 */
export * from './commands/common.js';
export * from './commands/report-commands.js';
export * from './commands/validation-commands.js';
export * from './output.js';
