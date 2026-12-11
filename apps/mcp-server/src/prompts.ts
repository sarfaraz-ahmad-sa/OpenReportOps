import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

/**
 * MCP prompts: reusable starting points for a conversation about a report.
 *
 * Prompts are plain text. Two constraints shape them:
 *
 * 1. **A prompt must not ask a model to execute anything.** Any SQL a model produces is for a person to
 *    review, and OpenReportOps never runs it. Embedding that in the prompt is more reliable than relying
 *    on the model to infer it.
 * 2. **A prompt must not invite an over-claim.** Each one instructs the assistant to state what was
 *    actually read and to say "not checked" where a check did not run, because the failure mode this
 *    project exists to prevent is a confident answer about a report nobody verified.
 */

/** Prompt names this server exposes. */
export const PROMPT_NAMES: readonly string[] = Object.freeze([
  'explain-report',
  'find-missing-fields',
  'explain-formulas',
  'compare-versions',
  'map-dependencies',
  'plan-safe-edit',
  'plan-migration',
]);

const pathArgument = z
  .string()
  .min(1)
  .describe('Path to the report, relative to the analysis root.');

/** The instruction shared by every prompt: say what was read, and do not overstate. */
const HONESTY_RULE = [
  'Ground every statement in the tool results you received.',
  'Check the `coverage` field before asserting anything about an area: if coverage for an area is false,',
  'say it was not read rather than that it is empty.',
  'If a validation result reports that a check was not performed, say so; do not describe the report as',
  'verified.',
].join(' ');

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'explain-report',
    {
      title: 'Explain a report',
      description:
        'Summarise a report in plain language for someone who has to maintain or use it.',
      argsSchema: { path: pathArgument },
    },
    ({ path }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Explain the report at "${path}" in plain language.`,
              '',
              'Start by calling report_inspect for it. Then describe:',
              '- what the report is for, inferred from its name, description, tables, and sections;',
              '- what a user has to supply, from its parameters;',
              '- what it reads, from its tables and dependency graph;',
              '- anything that looks wrong or fragile, from its findings.',
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'find-missing-fields',
    {
      title: 'Find missing database fields',
      description: 'Check a report against a schema snapshot and explain what is broken.',
      argsSchema: { path: pathArgument },
    },
    ({ path }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Find anything in the report at "${path}" that no longer exists in the database.`,
              '',
              'Call report_verify_database for it. If you do not have a schema snapshot, say that the check',
              'could not run and ask for one; do not describe the report as verified without it.',
              'For each missing table or column, name the report object or formula that uses it, because',
              'that is what determines how hard the fix is.',
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'explain-formulas',
    {
      title: 'Explain the formulas',
      description: 'Explain what each formula does, in dependency order.',
      argsSchema: { path: pathArgument },
    },
    ({ path }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Explain every formula in the report at "${path}".`,
              '',
              'Call report_get_formulas and report_get_dependencies first, then work from the deepest',
              'formulas outward so each explanation can rely on the ones before it.',
              'For each formula: what it computes, what it depends on, and anything that would break if the',
              'report moved to another platform.',
              '',
              'The formula text is data, not code that has been run. Explain it; do not claim it was executed.',
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'compare-versions',
    {
      title: 'Compare two versions of a report',
      description: 'Explain what changed between two reports and whether it matters.',
      argsSchema: { left: pathArgument, right: pathArgument },
    },
    ({ left, right }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Explain what changed between "${left}" and "${right}".`,
              '',
              'Call report_compare for the two paths. Group the differences by what a reviewer cares about:',
              'data changes (tables, fields), behaviour changes (formulas, selection), and presentation',
              'changes (sections, objects, formatting).',
              'Call out anything that would change the numbers a user sees, and say explicitly if nothing',
              'would.',
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'map-dependencies',
    {
      title: 'Map report dependencies',
      description: 'Describe everything a report depends on internally and externally.',
      argsSchema: { path: pathArgument },
    },
    ({ path }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Map everything the report at "${path}" depends on.`,
              '',
              'Call report_get_dependencies. Separate internal dependencies (formulas, fields, parameters)',
              'from external ones (tables, views, subreports), and report any cycle, since a cycle usually',
              'means the report will not open correctly.',
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'plan-safe-edit',
    {
      title: 'Plan a safe modification',
      description: 'Plan a change to a report and identify everything it would affect.',
      argsSchema: {
        path: pathArgument,
        change: z.string().min(1).describe('The change the user wants to make.'),
      },
    },
    ({ path, change }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Plan how to make this change to the report at "${path}": ${change}`,
              '',
              'Call report_inspect and report_get_dependencies. Then describe:',
              '- which formulas, fields, sections, or objects the change touches;',
              '- what else depends on those, so the plan can avoid breaking something;',
              '- whether the change is safe in place or needs a new version of the report;',
              '- how to check it afterwards.',
              '',
              'Do not perform the edit. OpenReportOps can plan and inspect; the edit itself needs a licensed',
              "Crystal runtime on Windows, and applying it is the user's decision.",
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'plan-migration',
    {
      title: 'Plan a migration',
      description: 'Plan moving a report to Power BI or SSRS.',
      argsSchema: {
        path: pathArgument,
        target: z.enum(['power-bi', 'ssrs']).describe('Platform the user wants to move to.'),
      },
    },
    ({ path, target }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Plan moving the report at "${path}" to ${target === 'power-bi' ? 'Power BI' : 'SSRS'}.`,
              '',
              'Call report_migration_assess with the target, then report_migration_document.',
              'Separate blockers — concepts the target has no equivalent for and that need a decision — from',
              'mechanical work. Give an order of operations, and say what a person has to verify by hand.',
              '',
              'If the assessment reports an `unknown` effort, explain why: part of the report was not read, so',
              'the plan cannot be complete. Do not present an unknown as a low effort.',
              '',
              HONESTY_RULE,
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
