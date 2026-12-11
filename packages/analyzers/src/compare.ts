import type {
  ReportDefinition,
  ReportField,
  ReportFormula,
  ReportGroup,
  ReportObject,
  ReportParameter,
  ReportRunningTotal,
  ReportSection,
  ReportSort,
  ReportTable,
  SubreportLink,
} from '@openreportops/core';

import { compareText } from './ordering.js';
import type { ComparisonReport, Difference } from './types.js';

/** One side of a comparison, identified as the user would name it. */
export interface ComparisonSide {
  readonly definition: ReportDefinition;
  /** Path shown in the report, normally relative to the analysis root. */
  readonly path: string;
}

/**
 * Compares two report definitions.
 *
 * Deterministic and structure-aware: differences are keyed by stable identity (a formula by
 * name, a parameter by name) rather than by array position, so reordering a report in its
 * designer does not produce a wall of false differences. Within an item, only attributes that
 * carry meaning for that kind are compared, which is why a text-object diff does not report
 * an irrelevant geometry change as a formula change.
 *
 * Deliberately *not* included: timestamps, provenance, and analysis metadata. Comparing two
 * runs of the same file must yield zero differences.
 */
export function compareReports(left: ComparisonSide, right: ComparisonSide): ComparisonReport {
  const differences: Difference[] = [];

  differences.push(
    ...compareNamed(
      'parameter',
      left.definition.parameters,
      right.definition.parameters,
      parameterKey,
      describeParameter,
    ),
  );
  differences.push(
    ...compareNamed(
      'field',
      left.definition.fields,
      right.definition.fields,
      fieldKey,
      describeField,
    ),
  );
  differences.push(
    ...compareNamed(
      'formula',
      left.definition.formulas,
      right.definition.formulas,
      formulaKey,
      describeFormula,
    ),
  );
  differences.push(
    ...compareNamed(
      'table',
      left.definition.tables,
      right.definition.tables,
      tableKey,
      describeTable,
    ),
  );
  differences.push(
    ...compareNamed(
      'section',
      left.definition.sections,
      right.definition.sections,
      sectionKey,
      describeSection,
    ),
  );
  differences.push(
    ...compareNamed(
      'object',
      left.definition.objects,
      right.definition.objects,
      objectKey,
      describeObject,
    ),
  );
  differences.push(
    ...compareNamed(
      'group',
      left.definition.groups,
      right.definition.groups,
      groupKey,
      describeGroup,
    ),
  );
  differences.push(
    ...compareNamed('sort', left.definition.sorts, right.definition.sorts, sortKey, describeSort),
  );
  differences.push(
    ...compareNamed(
      'running-total',
      left.definition.runningTotals,
      right.definition.runningTotals,
      runningTotalKey,
      describeRunningTotal,
    ),
  );
  differences.push(
    ...compareNamed(
      'subreport',
      left.definition.subreports,
      right.definition.subreports,
      subreportKey,
      describeSubreport,
    ),
  );

  differences.push(...compareProperties(left.definition, right.definition));

  const ordered = differences.sort(
    (a, b) =>
      compareText(a.kind, b.kind) ||
      compareText(a.name, b.name) ||
      compareText(a.property ?? '', b.property ?? ''),
  );

  return {
    left: { name: left.definition.name, path: left.path },
    right: { name: right.definition.name, path: right.path },
    differences: ordered,
    summary: {
      added: ordered.filter((difference) => difference.change === 'added').length,
      removed: ordered.filter((difference) => difference.change === 'removed').length,
      changed: ordered.filter((difference) => difference.change === 'changed').length,
    },
    diagnostics: [],
  };
}

/**
 * Compares two collections keyed by a stable identity.
 *
 * When two items share a key the later one is used, matching the report platforms' own
 * last-definition-wins behaviour. The parser already warns about duplicates, so silently
 * collapsing them here cannot hide a problem the user was not told about.
 */
function compareNamed<T>(
  kind: Difference['kind'],
  left: readonly T[],
  right: readonly T[],
  keyOf: (item: T) => string,
  describe: (item: T) => Readonly<Record<string, string>>,
): Difference[] {
  const differences: Difference[] = [];
  const leftByKey = indexByKey(left, keyOf);
  const rightByKey = indexByKey(right, keyOf);

  for (const [key, leftItem] of leftByKey) {
    const rightItem = rightByKey.get(key);
    if (rightItem === undefined) {
      differences.push({ change: 'removed', kind, name: key, before: render(describe(leftItem)) });
      continue;
    }

    const leftAttributes = describe(leftItem);
    const rightAttributes = describe(rightItem);
    for (const attribute of Object.keys(leftAttributes).sort(compareText)) {
      const before = leftAttributes[attribute] ?? '';
      const after = rightAttributes[attribute] ?? '';
      if (before === after) continue;
      differences.push({ change: 'changed', kind, name: key, property: attribute, before, after });
    }
  }

  for (const [key, rightItem] of rightByKey) {
    if (leftByKey.has(key)) continue;
    // A change of text is far more useful than a dump of every attribute, and the attributes
    // are already visible in the `changed` entries for items present on both sides.
    differences.push({ change: 'added', kind, name: key, after: render(describe(rightItem)) });
  }

  return differences;
}

function indexByKey<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T> {
  const indexed = new Map<string, T>();
  for (const item of items) indexed.set(keyOf(item), item);
  return indexed;
}

function render(attributes: Readonly<Record<string, string>>): string {
  return Object.entries(attributes)
    .filter(([, value]) => value !== '')
    .sort(([a], [b]) => compareText(a, b))
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

const parameterKey = (parameter: ReportParameter): string => parameter.name;
function describeParameter(parameter: ReportParameter): Record<string, string> {
  return {
    kind: parameter.kind,
    valueType: parameter.valueType,
    required: String(parameter.isRequired),
    hasDefault: String(parameter.hasDefault),
  };
}

const fieldKey = (field: ReportField): string => field.name;
function describeField(field: ReportField): Record<string, string> {
  return {
    dataType: field.dataType,
    source: field.source ?? '',
  };
}

const formulaKey = (formula: ReportFormula): string => formula.name;
function describeFormula(formula: ReportFormula): Record<string, string> {
  return {
    kind: formula.kind,
    // Whitespace is normalized so a reformatted expression is not reported as a change in
    // behaviour, while a genuine edit still is.
    text: normalizeExpression(formula.text),
    dependsOn: [...formula.dependsOn].sort(compareText).join(','),
  };
}

const tableKey = (table: ReportTable): string => table.name;
function describeTable(table: ReportTable): Record<string, string> {
  return {
    kind: table.kind,
    provider: table.provider ?? '',
    server: table.server ?? '',
    database: table.database ?? '',
    commandText: normalizeExpression(table.commandText ?? ''),
  };
}

const sectionKey = (section: ReportSection): string => section.name;
function describeSection(section: ReportSection): Record<string, string> {
  return {
    kind: section.kind,
    level: section.level === undefined ? '' : String(section.level),
    fields: [...section.fields].sort(compareText).join(','),
  };
}

const objectKey = (object: ReportObject): string => object.name;
function describeObject(object: ReportObject): Record<string, string> {
  const conditional = Object.entries(object.conditionalFormulas ?? {})
    .sort(([a], [b]) => compareText(a, b))
    .map(([name, formula]) => `${name}:${normalizeExpression(formula)}`)
    .join(',');
  return {
    kind: object.kind,
    section: object.section,
    boundTo: object.boundTo ?? '',
    text: normalizeExpression(object.text ?? ''),
    font: describeFont(object),
    geometry: describeGeometry(object),
    conditionalFormulas: conditional,
  };
}

function describeFont(object: ReportObject): string {
  const font = object.font;
  if (font === undefined) return '';
  return [
    font.family ?? '',
    font.size === undefined ? '' : String(font.size),
    font.bold === true ? 'bold' : '',
    font.italic === true ? 'italic' : '',
    font.underline === true ? 'underline' : '',
    font.color ?? '',
  ].join('/');
}

function describeGeometry(object: ReportObject): string {
  const geometry = object.geometry;
  if (geometry === undefined) return '';
  // Position is included because a layout change is exactly what a reviewer wants to see.
  return [geometry.x, geometry.y, geometry.width, geometry.height, geometry.unit].join(',');
}

const groupKey = (group: ReportGroup): string => group.name;
function describeGroup(group: ReportGroup): Record<string, string> {
  return {
    fields: [...group.fields].sort(compareText).join(','),
    direction: group.direction ?? '',
  };
}

const sortKey = (sort: ReportSort): string => sort.field;
function describeSort(sort: ReportSort): Record<string, string> {
  return { direction: sort.direction };
}

const runningTotalKey = (total: ReportRunningTotal): string => total.name;
function describeRunningTotal(total: ReportRunningTotal): Record<string, string> {
  return {
    field: total.field ?? '',
    operation: total.operation,
    evaluateOn: total.evaluateOn,
    resetOn: total.resetOn,
  };
}

const subreportKey = (subreport: SubreportLink): string => subreport.name;
function describeSubreport(subreport: SubreportLink): Record<string, string> {
  return {
    target: subreport.target,
    linkFields: [...subreport.linkFields].sort(compareText).join(','),
  };
}

/** Report-level attributes that have no collection of their own. */
function compareProperties(left: ReportDefinition, right: ReportDefinition): Difference[] {
  const differences: Difference[] = [];
  const attributes: readonly (readonly [string, string | undefined, string | undefined])[] = [
    ['name', left.name, right.name],
    ['description', left.description, right.description],
    [
      'selectionFormula',
      normalizeExpression(left.selectionFormula ?? ''),
      normalizeExpression(right.selectionFormula ?? ''),
    ],
    [
      'groupSelectionFormula',
      normalizeExpression(left.groupSelectionFormula ?? ''),
      normalizeExpression(right.groupSelectionFormula ?? ''),
    ],
    ['pageSetup', describePageSetup(left), describePageSetup(right)],
  ];

  for (const [property, before, after] of attributes) {
    if ((before ?? '') === (after ?? '')) continue;
    differences.push({
      change: 'changed',
      kind: 'property',
      name: property,
      property,
      before: before ?? '',
      after: after ?? '',
    });
  }
  return differences;
}

function describePageSetup(definition: ReportDefinition): string {
  const setup = definition.pageSetup;
  if (setup === undefined) return '';
  const margins = setup.margins;
  return [
    setup.paperSize ?? '',
    setup.orientation ?? '',
    setup.width === undefined ? '' : String(setup.width),
    setup.height === undefined ? '' : String(setup.height),
    setup.unit,
    margins === undefined
      ? ''
      : `${margins.top}/${margins.right}/${margins.bottom}/${margins.left}`,
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/**
 * Removes whitespace that carries no meaning, so a reformatted expression compares equal.
 *
 * Report designers reflow expressions constantly: indentation changes, spaces appear around
 * operators. Whitespace is therefore dropped *outside* braces and quotes only. Inside `{...}`
 * and inside a string literal every character is significant — `{dbo.Orders.Customer Name}`
 * is a single reference whose name contains a space, and `"a  b"` is not the same literal as
 * `"a b"` — so those regions pass through untouched.
 */
export function normalizeExpression(text: string): string {
  let normalized = '';
  let braceDepth = 0;
  let quote: '"' | "'" | undefined;

  for (const character of text) {
    if (quote !== undefined) {
      normalized += character;
      if (character === quote) quote = undefined;
      continue;
    }
    if (braceDepth === 0 && (character === '"' || character === "'")) {
      quote = character;
      normalized += character;
      continue;
    }
    if (character === '{') braceDepth += 1;
    else if (character === '}' && braceDepth > 0) braceDepth -= 1;

    if (braceDepth === 0 && /\s/.test(character)) continue;
    normalized += character;
  }

  return normalized;
}
