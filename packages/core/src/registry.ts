import type { ReportAdapter } from './adapter.js';

/**
 * Holds the set of adapters OpenReportOps can route to.
 *
 * Registration is explicit so that the set of enabled parsers is visible in one
 * place and cannot be changed implicitly by importing a module for its side
 * effects.
 */
export class AdapterRegistry {
  readonly #adapters: ReportAdapter[] = [];

  public constructor(adapters: readonly ReportAdapter[] = []) {
    for (const adapter of adapters) this.register(adapter);
  }

  /** Registers an adapter, rejecting duplicate ids. */
  public register(adapter: ReportAdapter): void {
    if (this.#adapters.some((existing) => existing.id === adapter.id)) {
      throw new Error(`Adapter id is already registered: ${adapter.id}`);
    }
    this.#adapters.push(adapter);
  }

  /** All registered adapters, in registration order. */
  public list(): readonly ReportAdapter[] {
    return [...this.#adapters];
  }

  /** Looks up an adapter by id. */
  public get(id: string): ReportAdapter | undefined {
    return this.#adapters.find((adapter) => adapter.id === id);
  }
}
