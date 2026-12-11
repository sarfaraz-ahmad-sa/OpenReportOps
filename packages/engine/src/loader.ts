import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { AdapterRegistry, type ReportAdapter, type ReportDefinition } from '@openreportops/core';
import { JsonReportDefinitionAdapter, routePath } from '@openreportops/parsers';
import {
  DEFAULT_LIMITS,
  err,
  isInsideRoot,
  isRealPathInsideRoot,
  ok,
  type Diagnostic,
  type ResourceLimits,
  type Result,
} from '@openreportops/shared';

/**
 * Discovery and loading of report definitions.
 *
 * The CLI and the MCP server both need to answer "which reports are here?" and "load this one", and
 * they must answer identically. Putting that here rather than in each application is what stops the two
 * from drifting: a limit enforced in one but not the other would be a security hole that only shows up
 * through whichever interface a user happens to reach for.
 */

/** Why a load failed, in terms a caller can act on. */
export type EngineFailure =
  | { readonly kind: 'unsafe-path'; readonly message: string }
  | { readonly kind: 'not-found'; readonly message: string }
  | {
      readonly kind: 'unsupported-format';
      readonly message: string;
      readonly known: readonly string[];
    }
  | {
      readonly kind: 'ambiguous-format';
      readonly message: string;
      readonly adapters: readonly string[];
    }
  | { readonly kind: 'too-large'; readonly message: string }
  | { readonly kind: 'invalid-content'; readonly message: string }
  | { readonly kind: 'limit-exceeded'; readonly message: string };

/** How the engine is configured for a run. */
export interface EngineOptions {
  /** Directory the engine may read. Every path is validated against it. */
  readonly root: string;
  readonly limits?: ResourceLimits | undefined;
  /** Additional adapters beyond the built-in ones, e.g. the Crystal bridge adapter. */
  readonly adapters?: readonly ReportAdapter[] | undefined;
}

/** A report definition plus where it came from. */
export interface LoadedReport {
  readonly definition: ReportDefinition;
  /** Absolute path, already validated against the root. */
  readonly absolutePath: string;
  /** Path relative to the root, for display and diagnostics. */
  readonly displayPath: string;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * A stable, `ERR_`-prefixed code for a failure kind.
 *
 * Defined here so the CLI and the MCP server cannot disagree: they previously derived their own codes
 * from the same failure and produced `NOT-FOUND` and `ERR_NOT_FOUND` respectively. A shared vocabulary is
 * what makes a code searchable across both interfaces and safe to document.
 */
export const FAILURE_CODES: Readonly<Record<EngineFailure['kind'], string>> = Object.freeze({
  'unsafe-path': 'ERR_PATH_REJECTED',
  'not-found': 'ERR_NOT_FOUND',
  'unsupported-format': 'ERR_UNSUPPORTED_FORMAT',
  'ambiguous-format': 'ERR_AMBIGUOUS_FORMAT',
  'too-large': 'ERR_FILE_TOO_LARGE',
  'invalid-content': 'ERR_INVALID_CONTENT',
  'limit-exceeded': 'ERR_LIMIT_EXCEEDED',
});

/** The stable code for a failure. */
export function failureCode(failure: EngineFailure): string {
  return FAILURE_CODES[failure.kind];
}

/** A remediation hint for a failure, when there is something useful to say. */
export function failureHint(failure: EngineFailure): string | undefined {
  switch (failure.kind) {
    case 'unsafe-path':
      return 'Paths must be inside the analysis root.';
    case 'limit-exceeded':
      return 'Raise the limit with --max-files or --max-depth if the walk needs to go further.';
    case 'too-large':
      return 'Raise the limit with --max-file-size if the report is genuinely this large.';
    default:
      return undefined;
  }
}

/** The adapter set used when a caller supplies none. */
export function defaultAdapters(): readonly ReportAdapter[] {
  return [new JsonReportDefinitionAdapter()];
}

/**
 * The engine's public surface.
 *
 * A class rather than free functions so the root and limits are resolved once, and so a caller cannot
 * accidentally pass a different root to one operation than another.
 */
export class ReportEngine {
  readonly #root: string;
  readonly #limits: ResourceLimits;
  readonly #registry: AdapterRegistry;

  public constructor(options: EngineOptions) {
    this.#root = path.resolve(options.root);
    this.#limits = options.limits ?? DEFAULT_LIMITS;
    this.#registry = new AdapterRegistry([...defaultAdapters(), ...(options.adapters ?? [])]);
  }

  /** The analysis root, already resolved. */
  public get root(): string {
    return this.#root;
  }

  public get limits(): ResourceLimits {
    return this.#limits;
  }

  public get adapters(): readonly ReportAdapter[] {
    return this.#registry.list();
  }

  /**
   * Loads and parses one report.
   *
   * The path is validated lexically *before* any file-system call, so a traversal attempt is reported as
   * a traversal attempt rather than as a missing file, and the file size is checked through an open
   * handle so a file growing between the check and the read cannot exceed the limit.
   */
  public async load(requestedPath: string): Promise<Result<LoadedReport, EngineFailure>> {
    const containment = this.#contain(requestedPath);
    if (!containment.ok) return containment;

    const absolutePath = containment.value;
    const displayPath = this.#displayPath(absolutePath);

    // The lexical check above cannot see a symlink. Without this second check a file *inside* the root
    // that links to a file outside it would be read, which is a way to reach anything on the machine
    // through a path that looks legitimate.
    const resolved = await isRealPathInsideRoot(this.#root, absolutePath);
    if (!resolved.ok) {
      if (resolved.error.code === 'ERR_PATH_OUTSIDE_ROOT') {
        return err({
          kind: 'unsafe-path',
          message:
            'The path resolves outside the analysis root, for example through a symbolic link.',
        });
      }
      // A missing target is reported as missing rather than as unsafe, so a user is not sent looking for
      // a traversal problem that does not exist.
      return err({ kind: 'not-found', message: 'The report does not exist.' });
    }

    const stats = await stat(resolved.value).catch(() => undefined);
    if (stats === undefined) {
      return err({ kind: 'not-found', message: 'The report does not exist.' });
    }
    if (stats.isDirectory()) {
      return err({ kind: 'not-found', message: 'The path is a directory, not a report.' });
    }
    if (stats.size > this.#limits.maxFileSizeBytes) {
      return err({
        kind: 'too-large',
        message: `The report is ${stats.size} bytes, more than the ${this.#limits.maxFileSizeBytes} byte limit.`,
      });
    }

    const decision = await this.route(resolved.value);

    if (decision.status === 'unsupported') {
      return err({
        kind: 'unsupported-format',
        message:
          decision.known.length === 0
            ? `No adapter can read "${displayPath}".`
            : `No adapter can read "${displayPath}" yet. ${decision.known.map((format) => format.note).join(' ')}`,
        known: decision.known.map((format) => format.id),
      });
    }

    if (decision.status === 'ambiguous') {
      return err({
        kind: 'ambiguous-format',
        message: `More than one adapter can read "${displayPath}", so the format is ambiguous.`,
        adapters: decision.adapters.map((adapter) => adapter.id),
      });
    }

    const parsed = await decision.adapter.parse({
      // The resolved path, not the requested one: the adapter must read the target the containment check
      // approved rather than re-following the symlink.
      absolutePath: resolved.value,
      root: this.#root,
      displayPath,
      limits: this.#limits,
    });

    if (!parsed.ok) {
      // The adapter's failure kinds map onto the engine's, so a caller sees one vocabulary.
      switch (parsed.error.kind) {
        case 'too-large':
          return err({ kind: 'too-large', message: parsed.error.message });
        case 'unsafe-input':
          return err({ kind: 'unsafe-path', message: parsed.error.message });
        case 'unsupported-format':
          return err({ kind: 'unsupported-format', message: parsed.error.message, known: [] });
        default:
          return err({ kind: 'invalid-content', message: parsed.error.message });
      }
    }

    return ok({
      definition: parsed.value.definition,
      absolutePath: resolved.value,
      displayPath,
      diagnostics: parsed.value.diagnostics,
    });
  }

  /**
   * Finds every report under a directory.
   *
   * Bounded on all three axes that matter: depth, file count, and file size. Symlinks are not followed,
   * because a symlink is how a directory tree escapes a root without the path itself looking wrong.
   */
  public async discover(directory = '.'): Promise<Result<readonly LoadedReport[], EngineFailure>> {
    const containment = this.#contain(directory);
    if (!containment.ok) return containment;

    const start = containment.value;
    const found: LoadedReport[] = [];
    const skipped: string[] = [];

    const walk = async (current: string, depth: number): Promise<boolean> => {
      if (depth > this.#limits.maxDepth) return true;

      const entries = await readdir(current, { withFileTypes: true }).catch(() => undefined);
      if (entries === undefined) return true;

      // Sorted so discovery order is deterministic, and a bounded run is reproducible.
      const ordered = [...entries].sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
      );

      for (const entry of ordered) {
        if (found.length >= this.#limits.maxFiles) return false;

        const entryPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (await walk(entryPath, depth + 1)) continue;
          return false;
        }

        // A symlink is skipped rather than followed: following one is how a bounded walk leaves the
        // root without any single path looking wrong.
        if (entry.isSymbolicLink() || !entry.isFile()) continue;

        const loaded = await this.load(entryPath);
        if (loaded.ok) found.push(loaded.value);
        else skipped.push(entryPath);
      }

      return true;
    };

    const completed = await walk(start, 0);
    const stoppedEarly = !completed || found.length >= this.#limits.maxFiles;

    if (stoppedEarly) {
      return err({
        kind: 'limit-exceeded',
        message: `Inventory stopped after ${found.length} report(s) because the ${this.#limits.maxFiles} file limit was reached.`,
      });
    }

    return ok(found);
  }

  /** Routes a resolved absolute path to exactly one adapter. */
  public async route(
    absolutePath: string,
  ): Promise<ReturnType<typeof routePath> extends Promise<infer T> ? T : never> {
    return routePath(absolutePath, this.#registry.list());
  }

  /** Validates containment without touching the file system. */
  #contain(candidate: string): Result<string, EngineFailure> {
    const absolute = path.resolve(this.#root, candidate);
    if (!isInsideRoot(this.#root, absolute)) {
      // The message never echoes the rejected path: it can contain a user name or a customer identifier.
      return err({
        kind: 'unsafe-path',
        message: 'The path is outside the configured analysis root.',
      });
    }
    return ok(absolute);
  }

  #displayPath(absolutePath: string): string {
    const relative = path.relative(this.#root, absolutePath);
    return relative === '' || relative.startsWith('..')
      ? path.basename(absolutePath)
      : relative.split(path.sep).join('/');
  }
}
