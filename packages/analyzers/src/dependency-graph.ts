import {
  normalizeIdentifier,
  tokenizeExpression,
  type ReportDefinition,
} from '@openreportops/core';

import { compareText } from './ordering.js';
import type { DependencyEdge, DependencyGraph, DependencyNode } from './types.js';

/**
 * Builds the dependency graph for a report.
 *
 * The graph is the engine's central structure: validation checks whether its unresolved
 * table and view nodes exist in a schema, comparison diffs its edges, and documentation
 * renders it. It depends only on the normalized definition, never on file-system state or
 * on map iteration order, so two runs over the same input produce identical graphs.
 *
 * Node ids are namespaced (`table:dbo.Orders`, `formula:NetTotal`) because a report may name a
 * formula the same as a section, and collapsing them would lose edges.
 */
export function buildDependencyGraph(definition: ReportDefinition): DependencyGraph {
  const builder = new GraphBuilder(definition);
  return builder.build();
}

class GraphBuilder {
  readonly #definition: ReportDefinition;
  readonly #nodes = new Map<string, DependencyNode>();
  readonly #edges = new Map<string, DependencyEdge>();
  readonly #declaredTables: Set<string>;
  readonly #declaredFields: Set<string>;
  readonly #declaredFormulas: Set<string>;
  readonly #declaredParameters: Set<string>;

  public constructor(definition: ReportDefinition) {
    this.#definition = definition;
    this.#declaredTables = new Set(definition.tables.map((table) => table.name));
    this.#declaredFields = new Set(definition.fields.map((field) => field.name));
    this.#declaredFormulas = new Set(definition.formulas.map((formula) => formula.name));
    this.#declaredParameters = new Set(definition.parameters.map((parameter) => parameter.name));
  }

  public build(): DependencyGraph {
    this.#addNode(ROOT_ID, 'report', this.#definition.name, true);
    this.#addRelations();
    this.#addFields();
    this.#addFormulas();
    this.#addParameters();
    this.#addSections();
    this.#addGroups();
    this.#addSubreports();
    this.#addSelectionFormulas();

    const nodes = [...this.#nodes.values()].sort(
      (left, right) => compareText(left.kind, right.kind) || compareText(left.id, right.id),
    );
    const edges = [...this.#edges.values()].sort(
      (left, right) =>
        compareText(left.from, right.from) ||
        compareText(left.to, right.to) ||
        compareText(left.kind, right.kind),
    );

    return { nodes, edges, cycles: findCycles(nodes, edges) };
  }

  #addNode(id: string, kind: DependencyNode['kind'], label: string, resolved: boolean): void {
    // First writer wins, so a declared asset keeps `resolved: true` when a later, weaker
    // reference to the same name would otherwise reintroduce it as unresolved.
    if (this.#nodes.has(id)) return;
    this.#nodes.set(id, { id, kind, label, resolved });
  }

  #addEdge(from: string, to: string, kind: DependencyEdge['kind']): void {
    this.#edges.set(`${kind}|${from}|${to}`, { from, to, kind });
  }

  #addRelations(): void {
    for (const table of this.#definition.tables) {
      const id = tableId(table.name);
      // A declared table is known to the report. Whether it exists in a database is a
      // separate question, answered by schema validation.
      this.#addNode(id, table.kind === 'view' ? 'view' : 'table', table.name, true);
      this.#addEdge(ROOT_ID, id, 'references');
    }
  }

  #addFields(): void {
    for (const field of this.#definition.fields) {
      const id = `field:${field.name}`;
      this.#addNode(id, 'field', field.name, true);
      this.#addEdge(ROOT_ID, id, 'references');

      if (field.source === undefined) continue;
      const table = tableFromColumnSource(field.source);
      this.#addNode(tableId(table), 'table', table, this.#declaredTables.has(table));
      this.#addEdge(id, tableId(table), 'binds-to');
    }
  }

  #addFormulas(): void {
    for (const formula of this.#definition.formulas) {
      this.#addNode(formulaId(formula.name), 'formula', formula.name, true);
      this.#addEdge(ROOT_ID, formulaId(formula.name), 'references');
    }

    for (const formula of this.#definition.formulas) {
      const from = formulaId(formula.name);

      for (const target of this.#expressionDependencies(formula.text)) {
        this.#addNode(target, nodeKindFor(target), labelOf(target), true);
        this.#addEdge(from, target, 'depends-on');
      }

      for (const token of tokenizeExpression(formula.text)) {
        if (token.kind !== 'database-field' || token.container === undefined) continue;
        const table = normalizeIdentifier(token.container);
        this.#addNode(tableId(table), 'table', table, this.#declaredTables.has(table));
        this.#addEdge(from, tableId(table), 'binds-to');
      }
    }
  }

  #addParameters(): void {
    for (const parameter of this.#definition.parameters) {
      const id = parameterId(parameter.name);
      this.#addNode(id, 'parameter', parameter.name, true);
      this.#addEdge(ROOT_ID, id, 'references');
    }
  }

  #addSections(): void {
    for (const section of this.#definition.sections) {
      const id = `section:${section.name}`;
      this.#addNode(id, 'section', section.name, true);
      this.#addEdge(ROOT_ID, id, 'references');
      for (const rendered of section.fields) {
        this.#addEdge(id, this.#assetId(rendered), 'binds-to');
      }
    }
  }

  #addGroups(): void {
    for (const group of this.#definition.groups) {
      const id = `group:${group.name}`;
      this.#addNode(id, 'group', group.name, true);
      for (const field of group.fields) {
        this.#addEdge(id, this.#assetId(field), 'depends-on');
      }
    }
  }

  #addSubreports(): void {
    for (const subreport of this.#definition.subreports) {
      const id = `subreport:${subreport.name}`;
      this.#addNode(id, 'subreport', subreport.name, true);
      this.#addEdge(ROOT_ID, id, 'references');
      // A link field must exist on both sides of the link, so it is a dependency too.
      for (const field of subreport.linkFields) {
        this.#addEdge(id, this.#assetId(field), 'links-to');
      }
    }
  }

  #addSelectionFormulas(): void {
    const expressions: readonly (readonly [string, string | undefined])[] = [
      ['selectionFormula', this.#definition.selectionFormula],
      ['groupSelectionFormula', this.#definition.groupSelectionFormula],
    ];

    for (const [label, expression] of expressions) {
      if (expression === undefined) continue;
      const from = formulaId(label);
      this.#addNode(from, 'formula', label, true);

      for (const token of tokenizeExpression(expression)) {
        if (token.kind === 'formula') {
          this.#addNode(
            formulaId(token.reference),
            'formula',
            token.reference,
            this.#declaredFormulas.has(token.reference),
          );
          this.#addEdge(from, formulaId(token.reference), 'depends-on');
        } else if (token.kind === 'parameter') {
          this.#addNode(
            parameterId(token.reference),
            'parameter',
            token.reference,
            this.#declaredParameters.has(token.reference),
          );
          this.#addEdge(from, parameterId(token.reference), 'depends-on');
        }
      }
    }
  }

  /**
   * Resolves formula and field references inside an expression.
   *
   * Database columns are excluded deliberately: they become table edges added separately,
   * and mixing them in would make the formula-cycle check report false positives.
   */
  #expressionDependencies(text: string): readonly string[] {
    const dependencies = new Set<string>();
    for (const token of tokenizeExpression(text)) {
      if (token.kind === 'formula') {
        dependencies.add(formulaId(token.reference));
      } else if (token.kind === 'unknown' && this.#declaredFields.has(token.reference)) {
        dependencies.add(`field:${token.reference}`);
      }
    }
    return [...dependencies].sort(compareText);
  }

  #assetId(name: string): string {
    // Formula sigils are unambiguous; otherwise prefer a declared formula over a field.
    if (name.startsWith('@')) return formulaId(name.slice(1));
    if (this.#declaredFormulas.has(name)) return formulaId(name);
    return `field:${name}`;
  }
}

const ROOT_ID = 'report:root';

function tableId(name: string): string {
  return `table:${name}`;
}

function formulaId(name: string): string {
  return `formula:${name}`;
}

function parameterId(name: string): string {
  return `parameter:${name}`;
}

function nodeKindFor(id: string): DependencyNode['kind'] {
  if (id.startsWith('formula:')) return 'formula';
  if (id.startsWith('parameter:')) return 'parameter';
  return 'field';
}

function labelOf(id: string): string {
  const separator = id.indexOf(':');
  return separator === -1 ? id : id.slice(separator + 1);
}

/** Extracts `dbo.Orders` from `dbo.Orders.OrderId`, leaving an unqualified name alone. */
function tableFromColumnSource(source: string): string {
  const normalized = normalizeIdentifier(source);
  const separator = normalized.lastIndexOf('.');
  return separator <= 0 ? normalized : normalized.slice(0, separator);
}

/**
 * Finds cycles with an iterative depth-first search.
 *
 * Iterative rather than recursive on purpose: a hostile report can nest thousands of formula
 * references, and a recursive walk would overflow the stack instead of reporting the cycle.
 * Each cycle is rotated to start at its smallest id, so the output is deterministic
 * regardless of traversal order.
 */
export function findCycles(
  nodes: readonly DependencyNode[],
  edges: readonly DependencyEdge[],
): readonly (readonly string[])[] {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const targets = adjacency.get(edge.from);
    if (targets === undefined) adjacency.set(edge.from, [edge.to]);
    else targets.push(edge.to);
  }
  for (const targets of adjacency.values()) targets.sort(compareText);

  const known = new Set(nodes.map((node) => node.id));
  const state = new Map<string, 'grey' | 'black'>();
  const cycles: string[][] = [];
  const seenCycles = new Set<string>();

  for (const start of nodes) {
    if (state.has(start.id)) continue;

    const path: string[] = [start.id];
    const stack: { id: string; index: number }[] = [{ id: start.id, index: 0 }];
    state.set(start.id, 'grey');

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame === undefined) break;
      const targets = adjacency.get(frame.id) ?? [];

      if (frame.index >= targets.length) {
        state.set(frame.id, 'black');
        path.pop();
        stack.pop();
        continue;
      }

      const target = targets[frame.index];
      frame.index += 1;
      if (target === undefined || !known.has(target)) continue;

      const targetState = state.get(target);
      if (targetState === 'grey') {
        const cycleStart = path.lastIndexOf(target);
        if (cycleStart !== -1) {
          const cycle = rotateToSmallest(path.slice(cycleStart));
          const key = cycle.join('>');
          if (!seenCycles.has(key)) {
            seenCycles.add(key);
            cycles.push(cycle);
          }
        }
        continue;
      }
      if (targetState === 'black') continue;

      state.set(target, 'grey');
      path.push(target);
      stack.push({ id: target, index: 0 });
    }
  }

  return cycles.sort((left, right) => compareText(left[0] ?? '', right[0] ?? ''));
}

function rotateToSmallest(cycle: readonly string[]): string[] {
  let pivot = 0;
  for (let index = 1; index < cycle.length; index += 1) {
    const candidate = cycle[index];
    const current = cycle[pivot];
    if (candidate !== undefined && current !== undefined && candidate < current) pivot = index;
  }
  return [...cycle.slice(pivot), ...cycle.slice(0, pivot)];
}
