import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  basenameOf,
  diagnostic,
  err,
  isInsideRoot,
  isRealPathInsideRoot,
  ok,
  type Diagnostic,
  type Result,
} from '@openreportops/shared';
import type { AnalysisReport } from '@openreportops/analyzers';
import { analyzeReport } from '@openreportops/analyzers';
import type { ReportDefinition } from '@openreportops/core';

import { CrystalBridgeError } from './bridge/errors.js';
import { CRYSTAL_RPT_FORMAT } from './bridge-to-definition.js';
import type { EditOperation } from './operations/schemas.js';

/**
 * A rejected edit, with the reason a user needs.
 *
 * Refusals are values rather than exceptions because they are expected: deleting a formula that
 * is still in use is a normal thing to try, and the caller needs the list of usage sites rather
 * than a stack trace.
 */
export interface EditRefusal {
  readonly operation: EditOperation['operation'];
  readonly target: string;
  readonly reason: string;
  /** Where the asset is still used, for a refusal caused by an unresolved dependency. */
  readonly usedBy: readonly string[];
}

/** An edit plan: the operations that will be applied, and everything they imply. */
export interface EditPlan {
  readonly definition: ReportDefinition;
  readonly operations: readonly EditOperation[];
  /** Where the existing report will be copied before any write. */
  readonly backupPath: string;
  /** Where the bridge writes, before the result is promoted into place. */
  readonly workingPath: string;
  readonly finalPath: string;
  readonly allowsInPlaceEdit: boolean;
  readonly diagnostics: readonly Diagnostic[];
}

/** Outcome of applying a plan. */
export interface EditOutcome {
  readonly plan: EditPlan;
  /** Path the finished report was written to. */
  readonly writtenTo: string;
  readonly backupPath: string;
  readonly applied: readonly { readonly operation: string; readonly message: string }[];
}

/** Why a plan could not be built. */
export type PlanFailure =
  | { readonly kind: 'read-only'; readonly message: string }
  | { readonly kind: 'unsafe-path'; readonly message: string }
  | { readonly kind: 'refused'; readonly refusals: readonly EditRefusal[] }
  | { readonly kind: 'not-found'; readonly message: string };

/**
 * Where a backup of an edited report is written.
 *
 * A sibling directory keeps the backup next to the report so a user finds it without being told,
 * and matches the convention used by other reporting tooling. The directory name is fixed rather
 * than configurable so it can be looked for reliably and excluded from version control.
 */
export const BACKUP_DIRECTORY = '_openreportops_backup';

/** True when a path exists and is a regular file. */
async function fileExists(candidate: string): Promise<boolean> {
  try {
    const stats = await stat(candidate);
    return stats.isFile();
  } catch {
    return false;
  }
}

/**
 * Computes the backup path for a report.
 *
 * A timestamp and the file name are both included so repeated edits accumulate instead of
 * overwriting the only good copy.
 */
export function backupPathFor(reportPath: string, timestamp: Date): string {
  const directory = path.join(path.dirname(reportPath), BACKUP_DIRECTORY);
  const stamp = timestamp.toISOString().replace(/[:.]/g, '-');
  return path.join(directory, `${basenameOf(reportPath)}.${stamp}.bak`);
}

/** Where the bridge writes before the result is promoted into place. */
export function workingPathFor(reportPath: string): string {
  return path.join(path.dirname(reportPath), `.${basenameOf(reportPath)}.openreportops.tmp`);
}

/**
 * Decides whether an asset may be deleted.
 *
 * Deleting a formula or table that is still referenced makes a report open with missing objects,
 * which is the failure mode that motivated this whole layer. The check is therefore exhaustive
 * and refuses by default: `force` is required to proceed, and the usage list is always reported so
 * a caller can decide with the facts in hand.
 */
export function checkDeletionSafety(
  report: AnalysisReport,
  operation: Extract<
    EditOperation,
    { operation: 'delete-formula' | 'delete-parameter' | 'remove-table' }
  >,
): readonly EditRefusal[] {
  const target = operation.name;

  const usage = findUsage(report, operation.operation, target);
  if (usage.length === 0) return [];
  if (operation.force === true) return [];

  return [
    {
      operation: operation.operation,
      target,
      reason: `${target} is still used, so deleting it would leave the report referencing a missing object.`,
      usedBy: usage,
    },
  ];
}

function findUsage(
  report: AnalysisReport,
  kind: Extract<
    EditOperation,
    { operation: 'delete-formula' | 'delete-parameter' | 'remove-table' }
  >['operation'],
  target: string,
): readonly string[] {
  const sites: string[] = [];

  if (kind === 'remove-table') {
    for (const node of report.dependencies.edges) {
      if (node.to !== `table:${target}` && node.to !== `view:${target}`) continue;
      sites.push(describeNode(report, node.from));
    }
    return dedupe(sites);
  }

  const pool = kind === 'delete-parameter' ? report.parameterUsage : report.formulaUsage;
  const entry = pool.find((usage) => usage.name === target);
  for (const site of entry?.sites ?? []) {
    sites.push(`${site.usage} in ${site.where}`);
  }
  return dedupe(sites);
}

function describeNode(report: AnalysisReport, id: string): string {
  const node = report.dependencies.nodes.find((entry) => entry.id === id);
  const label = node?.label ?? id;
  switch (node?.kind) {
    case 'field':
      return `field ${label}`;
    case 'formula':
      return `formula ${label}`;
    case 'section':
      return `section ${label}`;
    case 'group':
      return `group ${label}`;
    case 'subreport':
      return `subreport ${label}`;
    default:
      return label;
  }
}

function dedupe(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

/**
 * Reasons an edit cannot be performed in place.
 *
 * Reported before any work happens, so a user learns that in-place editing is unavailable for a
 * given report rather than discovering it after a file has been written.
 */
export function inPlaceEditObstacles(
  report: AnalysisReport,
  options: { readonly allowInPlace: boolean },
): readonly string[] {
  const obstacles: string[] = [];
  if (!options.allowInPlace) {
    obstacles.push(
      'In-place editing was not requested; pass --in-place to overwrite the original report.',
    );
  }

  // Only a report read from an actual .rpt file through the bridge can be written back. An export
  // is a snapshot: editing it would produce a file Crystal Reports never reads.
  if (report.definition.provenance.sourceFormat !== CRYSTAL_RPT_FORMAT) {
    obstacles.push(
      'This artifact is not an .rpt file read through the Crystal bridge, so it cannot be written back to Crystal Reports. Use --output to write an edited copy instead.',
    );
  }

  return obstacles;
}

/**
 * Builds an edit plan, validating every operation before anything is touched.
 *
 * The whole batch is checked up front. A plan that would fail on its third operation must fail
 * before the first one runs, otherwise a partially applied batch is the result — the exact
 * situation the one-backup-one-save design exists to avoid.
 */
export async function planEdit(options: {
  readonly reportPath: string;
  readonly root: string;
  readonly definition: ReportDefinition;
  readonly operations: readonly EditOperation[];
  readonly outputPath?: string;
  readonly allowInPlace: boolean;
  readonly now: Date;
}): Promise<Result<EditPlan, PlanFailure>> {
  // Traversal is rejected lexically before any file-system call, so a path that escapes the root is
  // reported as a traversal attempt rather than as a missing file.
  if (!isInsideRoot(options.root, options.reportPath)) {
    return err({
      kind: 'unsafe-path',
      message: 'The report path is outside the configured analysis root.',
    });
  }

  if (!(await fileExists(options.reportPath))) {
    return err({ kind: 'not-found', message: 'The report file does not exist.' });
  }

  const containment = await isRealPathInsideRoot(options.root, options.reportPath);
  if (!containment.ok) {
    return err({ kind: 'unsafe-path', message: containment.error.message });
  }

  const report = analyzeReport(options.definition);

  const refusals: EditRefusal[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const operation of options.operations) {
    switch (operation.operation) {
      case 'delete-formula':
      case 'delete-parameter':
      case 'set-parameter': {
        // Existence is checked first for parameters: refusing because "the parameter is still used"
        // would be misleading when the parameter does not exist at all.
        if (
          operation.operation !== 'delete-formula' &&
          !report.definition.parameters.some((parameter) => parameter.name === operation.name)
        ) {
          refusals.push({
            operation: operation.operation,
            target: operation.name,
            reason: 'No such parameter exists in the report.',
            usedBy: [],
          });
          break;
        }

        if (operation.operation !== 'set-parameter') {
          refusals.push(...checkDeletionSafety(report, operation));
        }
        break;
      }
      case 'remove-table': {
        // The report is expected to declare a table it removes, so an unknown name is worth flagging.
        // `add-table` and `set-command-sql` are the opposite case: they exist precisely to introduce
        // or replace a table, so no declaration is expected yet.
        if (report.definition.tables.some((table) => table.name === operation.name)) {
          refusals.push(...checkDeletionSafety(report, operation));
          break;
        }

        diagnostics.push(
          diagnostic(
            'crystal.edit.table-unknown',
            'warning',
            `Table "${operation.name}" is not among the tables this report currently declares.`,
            { hint: 'Removing a table the report does not declare has no effect.' },
          ),
        );
        break;
      }
      default:
        break;
    }
  }

  if (refusals.length > 0) return err({ kind: 'refused', refusals });

  const finalPath = options.outputPath ?? options.reportPath;

  if (finalPath === options.reportPath) {
    const obstacles = inPlaceEditObstacles(report, { allowInPlace: options.allowInPlace });
    if (obstacles.length > 0) {
      return err({ kind: 'read-only', message: obstacles.join(' ') });
    }
  }

  if (options.outputPath !== undefined) {
    const outputContainment = await isRealPathInsideRoot(options.root, path.dirname(finalPath));
    if (!outputContainment.ok) {
      return err({
        kind: 'unsafe-path',
        message: 'The output directory must exist and be inside the configured analysis root.',
      });
    }
  }

  return ok({
    definition: options.definition,
    operations: options.operations,
    backupPath: backupPathFor(options.reportPath, options.now),
    workingPath: workingPathFor(options.reportPath),
    finalPath,
    allowsInPlaceEdit: options.allowInPlace,
    diagnostics,
  });
}

/**
 * Copies the original report to the backup location.
 *
 * Refuses to overwrite an existing backup: if a collision happens, something is wrong with the
 * caller's assumptions and destroying an earlier backup to hide it would be the worst outcome.
 */
export async function createBackup(plan: EditPlan): Promise<Result<string, CrystalBridgeError>> {
  try {
    await mkdir(path.dirname(plan.backupPath), { recursive: true, mode: 0o700 });
    const existing = await stat(plan.backupPath).catch(() => undefined);
    if (existing !== undefined) {
      return err(
        new CrystalBridgeError(
          'ERR_CRYSTAL_REPORT_SAVE_FAILED',
          'A backup of this report already exists for this timestamp.',
          'Retry; if it recurs, the system clock may be moving backwards.',
        ),
      );
    }
    await copyFile(plan.finalPath, plan.backupPath);
    return ok(plan.backupPath);
  } catch {
    return err(
      new CrystalBridgeError(
        'ERR_CRYSTAL_REPORT_SAVE_FAILED',
        'The original report could not be backed up, so the edit was abandoned.',
        'Check that the report is not open in another process and that its directory is writable.',
      ),
    );
  }
}

/**
 * Promotes a written report into its final location.
 *
 * `rename` within one directory is atomic on every supported platform, so a reader either sees the
 * old report or the new one and never a partial write. The temporary file lives beside the target
 * precisely so the rename stays within one filesystem.
 */
export async function promoteWorkingFile(
  plan: EditPlan,
): Promise<Result<string, CrystalBridgeError>> {
  try {
    await rename(plan.workingPath, plan.finalPath);
    return ok(plan.finalPath);
  } catch {
    return err(
      new CrystalBridgeError(
        'ERR_CRYSTAL_REPORT_SAVE_FAILED',
        'The edited report could not be moved into place.',
        'The original report is unchanged; a backup may have been created.',
      ),
    );
  }
}

/** Removes a working file, ignoring the case where it was never created. */
export async function discardWorkingFile(plan: EditPlan): Promise<void> {
  await rm(plan.workingPath, { force: true }).catch(() => undefined);
}
