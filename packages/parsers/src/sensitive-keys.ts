/**
 * Key names that indicate a stored credential.
 *
 * Matching is done on a normalized key (lower-cased, non-alphanumerics removed) so that
 * `connectionString`, `connection_string`, and `Connection-String` are all detected.
 */
const SENSITIVE_KEY_PATTERN =
  /(connectionstring|password|passwd|pwd|userid|username|credentials?|accesstoken|refreshtoken|apikey|clientsecret|secret|privatekey|sas|bearer)/;

/**
 * True when a key name indicates credential-shaped data.
 *
 * Exported so that every layer applies one policy: a value stored under such a key must
 * never be copied into output, diagnostic, or metadata.
 */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key.toLowerCase().replace(/[^a-z0-9]/g, ''));
}

/** Guards against pathological nesting in hostile exports. */
const MAX_SCAN_DEPTH = 64;

/**
 * Finds where a document carries credential-shaped data, without reading the values.
 *
 * Returns JSON-pointer-style paths such as `/dataSources/0/connectionString`. Values are
 * deliberately never returned: this function exists so OpenReportOps can warn a user
 * that their export contains a secret, and that it was dropped, without the secret
 * itself ever reaching a log, a diagnostic, or an MCP client.
 */
export function findSensitiveKeys(value: unknown, path = ''): readonly string[] {
  return scan(value, path, 0);
}

function scan(value: unknown, path: string, depth: number): string[] {
  if (depth > MAX_SCAN_DEPTH || value === null || typeof value !== 'object') return [];

  const found: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      found.push(...scan(entry, `${path}/${index}`, depth + 1));
    });
    return found;
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const childPath = `${path}/${key}`;
    if (isSensitiveKey(key)) {
      found.push(childPath);
      // Do not descend into a secret-bearing subtree: nothing useful is there, and it
      // may hold the secret itself.
      continue;
    }
    found.push(...scan(entry, childPath, depth + 1));
  }
  return found;
}
