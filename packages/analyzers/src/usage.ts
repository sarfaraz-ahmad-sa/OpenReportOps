import { tokenizeExpression, type ReportDefinition } from '@openreportops/core';

import { compareText } from './ordering.js';
import type { AssetUsage, FormulaAnalysis, UsageSite } from './types.js';

/**
 * Finds every place a named report asset is used.
 *
 * Guarded destructive edits depend on this: deleting a formula that is bound to a section
 * object, referenced by another formula, or used in a selection formula would silently break
 * the report. Editorial control requires knowing all of those sites, not just the obvious one.
 */
export function analyzeAssetUsage(
  definition: ReportDefinition,
  assetNames: readonly string[],
): readonly AssetUsage[] {
  const wanted = new Set(assetNames);
  const sites = new Map<string, UsageSite[]>();
  for (const name of assetNames) sites.set(name, []);

  const record = (name: string, site: UsageSite): void => {
    if (!wanted.has(name)) return;
    sites.get(name)?.push(site);
  };

  for (const section of definition.sections) {
    for (const rendered of section.fields) {
      const name = stripSigil(rendered);
      record(name, { where: section.name, context: 'section', usage: 'renders' });

      // A section renders a summary as `SumOfX`, not as an object bound to `X`, so the
      // underlying field or formula would otherwise look unused.
      const summarised = summaryTargetOf(name);
      if (summarised !== undefined) {
        record(summarised, {
          where: section.name,
          context: 'section',
          usage: `summarised as ${name}`,
        });
      }
    }
  }

  for (const object of definition.objects) {
    if (object.boundTo !== undefined) {
      record(stripSigil(object.boundTo), { where: object.name, context: 'object', usage: 'bound' });
    }
    // `embeddedFields` is derived by the parser, but an adapter from another source may not
    // populate it, so the object's own text is tokenized too. Both are recorded; `dedupe`
    // collapses the overlap.
    const embedded = new Set([
      ...(object.embeddedFields ?? []),
      ...tokenizeExpression(object.text ?? '')
        .filter(
          (token) =>
            token.kind === 'formula' || token.kind === 'database-field' || token.kind === 'unknown',
        )
        .map((token) => token.reference),
    ]);
    for (const field of embedded) {
      record(stripSigil(field), {
        where: object.name,
        context: 'object',
        usage: 'embedded in text',
      });
    }
  }

  for (const formula of definition.formulas) {
    for (const token of tokenizeExpression(formula.text)) {
      if (token.kind === 'formula' || token.kind === 'unknown') {
        record(stripSigil(token.reference), {
          where: formula.name,
          context: 'formula',
          usage: 'referenced by formula',
        });
      }
    }
  }

  for (const [label, expression] of [
    ['selectionFormula', definition.selectionFormula],
    ['groupSelectionFormula', definition.groupSelectionFormula],
  ] as const) {
    if (expression === undefined) continue;
    for (const token of tokenizeExpression(expression)) {
      record(stripSigil(token.reference), {
        where: label,
        context: 'selection-formula',
        usage: 'filtered',
      });
    }
  }

  for (const group of definition.groups) {
    for (const field of group.fields) {
      record(stripSigil(field), { where: group.name, context: 'section', usage: 'grouped by' });
    }
  }

  for (const sort of definition.sorts) {
    record(stripSigil(sort.field), { where: sort.field, context: 'section', usage: 'sorted by' });
  }

  return assetNames
    .map((name) => ({ name, sites: dedupe(sites.get(name) ?? []) }))
    .sort((left, right) => compareText(left.name, right.name));
}

function dedupe(sites: readonly UsageSite[]): readonly UsageSite[] {
  const seen = new Set<string>();
  const unique: UsageSite[] = [];
  for (const site of sites) {
    const key = `${site.context}|${site.where}|${site.usage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(site);
  }
  return unique.sort(
    (left, right) =>
      compareText(left.context, right.context) ||
      compareText(left.where, right.where) ||
      compareText(left.usage, right.usage),
  );
}

/**
 * Prefixes report platforms use for aggregate renderings.
 *
 * Recognising the convention is a heuristic, so it only ever *adds* usage sites. That is the
 * safe direction: an extra site makes a destructive edit more cautious, never less.
 */
const SUMMARY_PREFIXES = [
  'DistinctCountOf',
  'AverageOf',
  'MaximumOf',
  'MinimumOf',
  'CountOf',
  'SumOf',
] as const;

/** Returns `X` for `SumOfX`, or `undefined` when the name is not a summary rendering. */
export function summaryTargetOf(name: string): string | undefined {
  for (const prefix of SUMMARY_PREFIXES) {
    if (name.startsWith(prefix) && name.length > prefix.length) return name.slice(prefix.length);
  }
  return undefined;
}

function stripSigil(name: string): string {
  return name.startsWith('@') || name.startsWith('?') || name.startsWith('#')
    ? name.slice(1)
    : name;
}

/**
 * Analyzes formula dependencies, separating what the producer declared from what the
 * expression text actually contains.
 *
 * Both directions are reported. `declaredExtra` means the producer listed a dependency the
 * text does not show, which is usually a stale declaration or a dependency through a
 * database object. `undeclared` means the text uses something the producer did not list,
 * which is the more dangerous case because tooling that trusts the declaration will miss it.
 */
export function analyzeFormulas(definition: ReportDefinition): readonly FormulaAnalysis[] {
  const declaredFormulas = new Set(definition.formulas.map((formula) => formula.name));
  const declaredFields = new Set(definition.fields.map((field) => field.name));
  const known = new Set([...declaredFormulas, ...declaredFields]);

  const direct = new Map<string, readonly string[]>();
  for (const formula of definition.formulas) {
    const fromText = tokenizeExpression(formula.text)
      .filter(
        (token) =>
          token.kind === 'formula' || (token.kind === 'unknown' && known.has(token.reference)),
      )
      .map((token) => token.reference);
    direct.set(formula.name, [...new Set(fromText)].sort(compareText));
  }

  const depths = computeDepths(direct, declaredFormulas);

  return definition.formulas
    .map((formula) => {
      const inferred = direct.get(formula.name) ?? [];
      const declared = formula.dependsOn.map(stripSigil);
      const inferredSet = new Set(inferred);
      const declaredSet = new Set(declared);
      return {
        name: formula.name,
        inferred,
        declaredExtra: declared.filter((entry) => !inferredSet.has(entry)).sort(compareText),
        undeclared: inferred.filter((entry) => !declaredSet.has(entry)).sort(compareText),
        depth: depths.get(formula.name) ?? 1,
      };
    })
    .sort((left, right) => compareText(left.name, right.name));
}

/**
 * Computes nesting depth for each formula.
 *
 * Depth is memoized and the walk is bounded by the number of formulas, so a cyclic formula
 * graph terminates with depth `-1` rather than recursing forever. A formula on a cycle has no
 * well-defined depth, and reporting it as `-1` is more useful than a stack overflow.
 */
function computeDepths(
  direct: ReadonlyMap<string, readonly string[]>,
  formulaNames: ReadonlySet<string>,
): ReadonlyMap<string, number> {
  const depths = new Map<string, number>();
  const visiting = new Set<string>();

  const depthOf = (name: string): number => {
    const cached = depths.get(name);
    if (cached !== undefined) return cached;
    if (visiting.has(name)) return -1;

    visiting.add(name);
    let depth = 1;
    for (const dependency of direct.get(name) ?? []) {
      if (!formulaNames.has(dependency)) continue;
      const childDepth = depthOf(dependency);
      if (childDepth === -1) {
        depth = -1;
        break;
      }
      depth = Math.max(depth, childDepth + 1);
    }
    visiting.delete(name);
    depths.set(name, depth);
    return depth;
  };

  for (const name of formulaNames) depthOf(name);
  return depths;
}
