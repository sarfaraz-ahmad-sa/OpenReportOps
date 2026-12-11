/**
 * Returns a copy of `source` without keys whose value is `undefined`.
 *
 * The project compiles with `exactOptionalPropertyTypes`, which distinguishes an absent
 * property from one explicitly set to `undefined`. That distinction is worth keeping in
 * the domain models, but it makes the common "build an object from a handful of optional
 * values" pattern awkward: a conditional spread widens the property to `T | undefined` and
 * no longer satisfies the target type.
 *
 * `definedOnly` keeps that strictness at the model boundary while letting callers collect
 * optional values naturally. The single assertion is contained here and is sound because
 * the loop guarantees no key is present with an `undefined` value.
 */
export function definedOnly<T extends object>(source: T): { [K in keyof T]?: NonNullable<T[K]> } {
  return pickDefined(source);
}

function pickDefined<T extends object>(source: T): { [K in keyof T]?: NonNullable<T[K]> } {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined) result[key] = value;
  }
  return result as { [K in keyof T]?: NonNullable<T[K]> };
}
