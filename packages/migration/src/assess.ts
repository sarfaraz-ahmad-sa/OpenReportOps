import type { ReportDefinition } from '@openreportops/core';
import { diagnostic, type Diagnostic } from '@openreportops/shared';

import type { MigrationAssessment, MigrationEffort } from './types.js';

/**
 * Migration readiness assessment.
 *
 * The purpose is to answer a question a team actually asks before committing to a rewrite: *what in
 * this report will not survive the move, and what can be automated?*
 *
 * Two rules shape the output:
 *
 * 1. **A blocker is a concept the target has no equivalent for**, not merely something that needs
 *    work. Anything mechanical is listed as automatable instead, because conflating the two makes an
 *    estimate useless.
 * 2. **An unread area is reported as unknown, never as clean.** If the objects were never read, this
 *    assessment cannot know whether a chart or a cross-tab is present, and saying "nothing to migrate"
 *    would be a false assurance. Effort is `unknown` in that case rather than `low`.
 */

/** Platforms this assessment can target. */
export type MigrationTarget = 'power-bi' | 'ssrs' | 'generic';

/**
 * Every supported target, in a stable order.
 *
 * Exported so a caller building a command-line flag or a schema enum cannot drift from the set the
 * assessment actually understands.
 */
export const MIGRATION_TARGETS: readonly MigrationTarget[] = Object.freeze([
  'generic',
  'power-bi',
  'ssrs',
]);

/** A concept in the source report and how the target handles it. */
interface ConceptRule {
  /** Human-readable concept name, e.g. `cross-tab`. */
  readonly concept: string;
  /** Field the assessment counts and reports. */
  readonly applies: (definition: ReportDefinition) => boolean;
  /** Whether the target has no equivalent, which makes this a blocker. */
  readonly blocking: boolean;
  readonly note: string;
}

/**
 * Per-target rules.
 *
 * Deliberately small and explicit. It would be easy to encode a "modernization score" here, but a
 * score invites a false precision: the honest output is a list of specific concepts with a note on
 * each, so a reader can disagree with a judgement rather than with a number.
 */
const TARGET_RULES: Readonly<Record<MigrationTarget, readonly ConceptRule[]>> = Object.freeze({
  'power-bi': [
    {
      concept: 'formula',
      applies: (definition) => definition.formulas.length > 0,
      blocking: false,
      note: 'Formula expressions must be translated to DAX. Simple arithmetic and CASE expressions map directly; string and date functions need review.',
    },
    {
      concept: 'running-total',
      applies: (definition) => definition.runningTotals.length > 0,
      blocking: false,
      note: 'A running total becomes a measure with a filter over the date or group axis. The reset condition has to be reproduced explicitly.',
    },
    {
      concept: 'cross-tab',
      applies: (definition) => definition.objects.some((object) => object.kind === 'cross-tab'),
      blocking: false,
      note: 'A cross-tab maps to a matrix visual. Due to conditional formatting and subtotal behaviour, expect manual layout work.',
    },
    {
      concept: 'chart',
      applies: (definition) => definition.objects.some((object) => object.kind === 'chart'),
      blocking: false,
      note: 'Charts must be rebuilt as Power BI visuals. Chart type, series, and axis configuration do not transfer.',
    },
    {
      concept: 'subreport',
      applies: (definition) => definition.subreports.length > 0,
      blocking: true,
      note: 'There is no subreport equivalent. Each subreport becomes a separate report page or a drill-through target linked by a relationship, which is a design decision rather than a mechanical conversion.',
    },
    {
      concept: 'record-selection',
      applies: (definition) =>
        definition.selectionFormula !== undefined && definition.selectionFormula.length > 0,
      blocking: false,
      note: 'A record selection formula becomes either a Power Query filter or a measure filter. Row-level security may be the better model if it encodes user scope.',
    },
    {
      concept: 'parameter',
      applies: (definition) => definition.parameters.length > 0,
      blocking: false,
      note: 'Parameters become slicers or What-if parameters. A range parameter needs a table and a measure to reproduce.',
    },
    {
      concept: 'page-setup',
      applies: (definition) => definition.pageSetup !== undefined,
      blocking: true,
      note: 'Physical page setup has no equivalent. Power BI paginated reports are a separate product; a regular report is not paginated at all.',
    },
    {
      concept: 'suppression',
      applies: (definition) =>
        definition.objects.some((object) => object.conditionalFormulas !== undefined),
      blocking: false,
      note: 'Conditional suppression becomes a visual-level filter. Each condition has to be rewritten as DAX.',
    },
  ],
  ssrs: [
    {
      concept: 'formula',
      applies: (definition) => definition.formulas.length > 0,
      blocking: false,
      note: 'Expressions must be translated to Visual Basic. Crystal and VB differ in string, date, and null handling, which is where most manual work happens.',
    },
    {
      concept: 'running-total',
      applies: (definition) => definition.runningTotals.length > 0,
      blocking: false,
      note: 'RunningValue replaces a running total. The reset scope has to be supplied explicitly.',
    },
    {
      concept: 'cross-tab',
      applies: (definition) => definition.objects.some((object) => object.kind === 'cross-tab'),
      blocking: false,
      note: 'A cross-tab maps to a Tablix with a column group. Most formatting transfers, but cell-level conditional formatting usually needs review.',
    },
    {
      concept: 'chart',
      applies: (definition) => definition.objects.some((object) => object.kind === 'chart'),
      blocking: false,
      note: 'Crystal chart objects map to SSRS charts, and the mapping is closer than for Power BI, but series expressions still need rewriting.',
    },
    {
      concept: 'subreport',
      applies: (definition) => definition.subreports.length > 0,
      blocking: false,
      note: 'A subreport maps to an SSRS subreport. Parameter passing must be rewired, and the child report has to be deployed alongside the parent.',
    },
    {
      concept: 'page-setup',
      applies: (definition) => definition.pageSetup !== undefined,
      blocking: false,
      note: 'Page setup maps to report properties. Paper size and margins transfer; section-level page breaks may not.',
    },
  ],
  generic: [],
});

/** Assesses what it would take to migrate a report to a target platform. */
export function assessMigration(
  definition: ReportDefinition,
  target: MigrationTarget = 'generic',
  options: { readonly sourcePlatform?: string } = {},
): MigrationAssessment {
  const blockers: Diagnostic[] = [];
  const automatable: Diagnostic[] = [];
  const notes: Diagnostic[] = [];

  // An area the source never declared cannot be assessed. Reporting it as clean would be the same
  // mistake the coverage flags exist to prevent.
  const unreadAreas = unreadAreasOf(definition);
  for (const area of unreadAreas) {
    blockers.push(
      diagnostic(
        'migration.area-unread',
        'warning',
        `The ${area} of this report were not read, so this assessment cannot say whether any of them need migration work.`,
        {
          location: area,
          hint: 'Re-run the analysis with a source that can report this area, or review it by hand before estimating.',
        },
      ),
    );
  }

  const rules = TARGET_RULES[target];
  const applicable = rules.filter((rule) => rule.applies(definition));

  for (const rule of applicable) {
    if (rule.blocking) {
      blockers.push(
        diagnostic(`migration.blocker.${rule.concept}`, 'error', rule.note, {
          location: rule.concept,
          hint: 'This needs a design decision; it cannot be automated.',
        }),
      );
    } else {
      automatable.push(
        diagnostic(`migration.work.${rule.concept}`, 'info', rule.note, { location: rule.concept }),
      );
    }
  }

  if (definition.tables.length > 0) {
    automatable.push(
      diagnostic(
        'migration.work.datasource',
        'info',
        `${definition.tables.length} relation(s) need their data source recreated on the target platform, including any SQL commands as native queries.`,
        { location: 'tables' },
      ),
    );
  }

  if (target === 'generic') {
    notes.push(
      diagnostic(
        'migration.target-unspecified',
        'info',
        'No target platform was given, so this is a general readiness report rather than a target-specific plan.',
        { hint: 'Pass --target power-bi or --target ssrs for a plan tailored to a platform.' },
      ),
    );
  }

  return {
    report: definition.name,
    sourcePlatform: options.sourcePlatform ?? definition.format,
    effort: estimateEffort(blockers, automatable, { unreadAreas }),
    blockers: sortDiagnostics(blockers),
    automatable: sortDiagnostics(automatable),
    notes: sortDiagnostics(notes),
    definition,
  };
}

/**
 * Estimates the size of the work.
 *
 * Deliberately coarse: `low`, `medium`, `high`, or `unknown`. A numeric estimate would imply a
 * precision this analysis does not have — it cannot know how a team's conventions map onto the target.
 * An unread area forces `unknown`, because in that case the assessment genuinely does not know.
 */
function estimateEffort(
  blockers: readonly Diagnostic[],
  automatable: readonly Diagnostic[],
  context: { readonly unreadAreas: readonly string[] },
): MigrationEffort {
  if (context.unreadAreas.length > 0) return 'unknown';
  if (blockers.length === 0 && automatable.length <= 3) return 'low';
  if (blockers.length <= 1 && automatable.length <= 8) return 'medium';
  return 'high';
}

/** Areas the source never declared, so the assessment is blind to them. */
function unreadAreasOf(definition: ReportDefinition): readonly string[] {
  const areas: readonly (readonly [string, boolean])[] = [
    ['objects', definition.coverage.objects],
    ['formulas', definition.coverage.formulas],
    ['parameters', definition.coverage.parameters],
    ['subreports', definition.coverage.subreports],
    ['running totals', definition.coverage.runningTotals],
    ['tables', definition.coverage.tables],
    ['page setup', definition.coverage.pageSetup],
  ];
  return areas.filter(([, declared]) => !declared).map(([label]) => label);
}

/** Renders an assessment as Markdown. */
export function renderAssessmentMarkdown(assessment: MigrationAssessment): {
  fileName: string;
  contents: string;
} {
  const lines = [
    `# Migration assessment: ${assessment.report}`,
    '',
    '> Generated by OpenReportOps. Do not edit by hand; regenerate instead.',
    '',
    `| Property | Value |`,
    `| --- | --- |`,
    `| Source platform | ${assessment.sourcePlatform} |`,
    `| Estimated effort | **${assessment.effort}** |`,
    `| Blockers | ${assessment.blockers.length} |`,
    `| Automatable steps | ${assessment.automatable.length} |`,
    '',
  ];

  if (assessment.effort === 'unknown') {
    lines.push(
      'Effort is `unknown` because part of the report was not read. The findings below cover only what',
      'was available; do not read the absence of a finding as the absence of work.',
      '',
    );
  }

  lines.push('## Blockers', '');
  if (assessment.blockers.length === 0) {
    lines.push('No concept was found that the target has no equivalent for.', '');
  } else {
    for (const blocker of assessment.blockers) {
      lines.push(`### ${blocker.location ?? blocker.code}`, '', blocker.message, '');
      if (blocker.hint !== undefined) lines.push(`_${blocker.hint}_`, '');
    }
  }

  lines.push('## Automatable work', '');
  if (assessment.automatable.length === 0) {
    lines.push('Nothing mechanical was identified.', '');
  } else {
    for (const item of assessment.automatable) {
      lines.push(`- **${item.location ?? item.code}** — ${item.message}`);
    }
    lines.push('');
  }

  if (assessment.notes.length > 0) {
    lines.push('## Notes about this assessment', '');
    for (const note of assessment.notes) {
      lines.push(`- ${note.message}${note.hint === undefined ? '' : ` _${note.hint}_`}`);
    }
    lines.push('');
  }

  lines.push(
    '## How to read this',
    '',
    '- A **blocker** is a concept the target platform has no equivalent for. It needs a design decision.',
    '- **Automatable work** is mechanical: translatable, scriptable, or a direct rebuild.',
    '- This is a readiness report, not a project plan. Review it against your own conventions before',
    '  committing to a scope.',
    '',
  );

  return { fileName: 'migration-assessment.md', contents: `${lines.join('\n')}\n` };
}

function sortDiagnostics(diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return [...diagnostics].sort(
    (left, right) =>
      compare(left.location ?? '', right.location ?? '') || compare(left.code, right.code),
  );
}

function compare(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
