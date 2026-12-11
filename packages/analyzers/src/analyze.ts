import { diagnostic, type Diagnostic } from '@openreportops/shared';
import { tokenizeExpression, type ReportDefinition } from '@openreportops/core';

import { buildDependencyGraph } from './dependency-graph.js';
import { analyzeAssetUsage, analyzeFormulas } from './usage.js';
import type { AnalysisReport } from './types.js';

/**
 * Runs the full single-report analysis pipeline.
 *
 * Deterministic by construction: the same `ReportDefinition` always produces the same report,
 * because every stage sorts its output. Callers depend on this — a diff of two analysis runs is
 * expected to be empty, and generated documentation must be reproducible in CI.
 */
export function analyzeReport(definition: ReportDefinition): AnalysisReport {
  const dependencies = buildDependencyGraph(definition);
  const formulas = analyzeFormulas(definition);
  const formulaUsage = analyzeAssetUsage(
    definition,
    definition.formulas.map((formula) => formula.name),
  );

  return {
    definition,
    dependencies,
    formulas,
    fieldUsage: analyzeAssetUsage(
      definition,
      definition.fields.map((field) => field.name),
    ),
    parameterUsage: analyzeAssetUsage(
      definition,
      definition.parameters.map((parameter) => parameter.name),
    ),
    formulaUsage,
    diagnostics: analysisDiagnostics(definition, formulas, formulaUsage, dependencies.cycles),
  };
}

/** Findings that only become visible once the whole report is considered together. */
function analysisDiagnostics(
  definition: ReportDefinition,
  formulas: AnalysisReport['formulas'],
  formulaUsage: AnalysisReport['formulaUsage'],
  cycles: readonly (readonly string[])[],
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const declaredFormulas = new Set(definition.formulas.map((formula) => formula.name));

  for (const cycle of cycles) {
    diagnostics.push(
      diagnostic(
        'report.formula.cycle',
        'error',
        `Circular dependency between formulas: ${cycle.map(labelOf).join(' -> ')}.`,
        { hint: 'A formula cannot depend on itself, directly or through another formula.' },
      ),
    );
  }

  for (const formula of definition.formulas) {
    for (const token of tokenizeExpression(formula.text)) {
      if (token.kind !== 'formula' || declaredFormulas.has(token.reference)) continue;
      diagnostics.push(
        diagnostic(
          'report.formula.reference-unknown',
          'warning',
          `Formula "${formula.name}" references {@${token.reference}}, which the report does not define.`,
          { location: formula.name },
        ),
      );
    }
  }

  for (const formula of formulas) {
    if (formula.undeclared.length === 0) continue;
    diagnostics.push(
      diagnostic(
        'report.formula.dependency-undeclared',
        'info',
        `Formula "${formula.name}" uses ${formula.undeclared.map((name) => `"${name}"`).join(', ')} without declaring it.`,
        {
          location: formula.name,
          hint: 'Declared dependencies are advisory, but tooling that trusts them will miss these.',
        },
      ),
    );
  }

  diagnostics.push(...unusedFormulaDiagnostics(definition, formulaUsage));
  return diagnostics;
}

/**
 * Reports formulas that nothing uses.
 *
 * Only evaluated when object placement is known. If a document never declared its objects,
 * "no object binds this formula" is an absence of data, not evidence of disuse, and reporting
 * it would be exactly the "missing read as empty" mistake the coverage flags prevent.
 */
function unusedFormulaDiagnostics(
  definition: ReportDefinition,
  formulaUsage: AnalysisReport['formulaUsage'],
): Diagnostic[] {
  const placementKnown = definition.coverage.objects || definition.objects.length > 0;
  if (!placementKnown) return [];

  const used = new Set(
    formulaUsage.filter((usage) => usage.sites.length > 0).map((usage) => usage.name),
  );

  return definition.formulas
    .filter((formula) => !used.has(formula.name))
    .map((formula) =>
      diagnostic(
        'report.formula.unused',
        'info',
        `Formula "${formula.name}" is not rendered by any section or object, and no other formula uses it.`,
        { location: formula.name },
      ),
    );
}

function labelOf(id: string): string {
  const separator = id.indexOf(':');
  return separator === -1 ? id : id.slice(separator + 1);
}
