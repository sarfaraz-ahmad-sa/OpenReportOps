/**
 * Locale-independent string ordering.
 *
 * `String.prototype.localeCompare` depends on the host's ICU data and default locale, so
 * the same input can produce a different order on two machines. Every sort in OpenReportOps
 * that affects output — graph nodes, diff entries, inventory rows — uses this comparator
 * instead, because "deterministic output" is a promise the project makes and a diff of two
 * runs must be empty.
 */
export function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Sorts a copy of `values` using {@link compareText}. */
export function sorted(values: readonly string[]): readonly string[] {
  return [...values].sort(compareText);
}
