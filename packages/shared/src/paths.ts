import { realpath } from 'node:fs/promises';
import path from 'node:path';

import type { ErrorCode } from './errors.js';
import { err, ok, type Result } from './result.js';

/**
 * Error raised when a path fails a safety check.
 *
 * The message never contains the rejected absolute path: callers may log
 * diagnostics, and absolute paths can leak usernames or customer identifiers.
 */
export class PathSafetyError extends Error {
  public readonly code: ErrorCode;

  public constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'PathSafetyError';
    this.code = code;
  }
}

/** True when the current platform compares file names case-insensitively. */
const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

function normalizeForComparison(value: string): string {
  const resolved = path.resolve(value);
  return CASE_INSENSITIVE ? resolved.toLowerCase() : resolved;
}

/**
 * Returns `true` when `candidate` is `root` itself or lives inside `root`.
 *
 * This is a purely lexical check: it does not touch the file system and
 * therefore does not follow symbolic links. Use {@link isRealPathInsideRoot} when
 * the caller needs symlink-aware guarantees.
 */
export function isInsideRoot(root: string, candidate: string): boolean {
  if (candidate.includes('\0')) return false;
  const normalizedRoot = normalizeForComparison(root);
  const normalizedCandidate = normalizeForComparison(candidate);
  if (normalizedCandidate === normalizedRoot) return true;
  const relative = path.relative(normalizedRoot, normalizedCandidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Joins `segments` onto `root` and verifies the result cannot escape it.
 *
 * Traversal sequences (`..`), absolute overrides, and NUL bytes are rejected.
 */
export function resolveInsideRoot(
  root: string,
  ...segments: readonly string[]
): Result<string, PathSafetyError> {
  for (const segment of segments) {
    if (segment.includes('\0')) {
      return err(new PathSafetyError('ERR_INVALID_INPUT', 'Path segment contains a NUL byte.'));
    }
  }

  const candidate = path.resolve(root, ...segments);
  if (!isInsideRoot(root, candidate)) {
    return err(
      new PathSafetyError(
        'ERR_PATH_OUTSIDE_ROOT',
        'Resolved path escapes the configured analysis root. Relative traversal is not permitted.',
      ),
    );
  }
  return ok(candidate);
}

/**
 * Symlink-aware containment check.
 *
 * Resolves both `root` and `candidate` with `realpath`, then re-validates the
 * lexical rule. Missing paths are reported as `ERR_FILE_NOT_FOUND` rather than
 * being silently treated as safe.
 */
export async function isRealPathInsideRoot(
  root: string,
  candidate: string,
): Promise<Result<string, PathSafetyError>> {
  let realRoot: string;
  let realCandidate: string;
  try {
    realRoot = await realpath(root);
  } catch {
    return err(new PathSafetyError('ERR_FILE_NOT_FOUND', 'Analysis root does not exist.'));
  }
  try {
    realCandidate = await realpath(candidate);
  } catch {
    return err(new PathSafetyError('ERR_FILE_NOT_FOUND', 'Target path does not exist.'));
  }

  if (!isInsideRoot(realRoot, realCandidate)) {
    return err(
      new PathSafetyError(
        'ERR_PATH_OUTSIDE_ROOT',
        'Target path resolves outside the configured analysis root, for example through a symbolic link.',
      ),
    );
  }
  return ok(realCandidate);
}

/** Strips any directory components, returning only the final path segment. */
export function basenameOf(value: string): string {
  return path.basename(value);
}

/**
 * Produces a display path relative to `root` using forward slashes.
 *
 * Relative paths keep generated documentation portable and avoid leaking the
 * absolute location of the machine that produced the output.
 */
export function toDisplayPath(root: string, absolutePath: string): string {
  const relative = path.relative(root, absolutePath);
  if (relative === '' || relative.startsWith('..')) {
    return basenameOf(absolutePath);
  }
  return relative.split(path.sep).join('/');
}
