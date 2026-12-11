/**
 * A `Result` type used for expected, recoverable failures.
 *
 * OpenReportOps distinguishes between *operational* errors (a report file that
 * cannot be parsed, a missing table) and *defects* (programming bugs). Expected
 * failures are returned as `Result` values so callers cannot forget to handle
 * them; defects still throw.
 */
export type Result<T, E = Error> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

/** Wraps a successful value. */
export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

/** Wraps a failed value. */
export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

/**
 * Unwraps a `Result`, throwing the contained error when it is a failure.
 *
 * Use at boundaries where a failure is genuinely exceptional; prefer explicit
 * handling everywhere else.
 */
export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw result.error instanceof Error ? result.error : new Error(String(result.error));
}

/** Maps the success value of a `Result`, leaving failures untouched. */
export function mapResult<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? { ok: true, value: fn(result.value) } : result;
}
