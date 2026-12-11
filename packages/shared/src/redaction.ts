/**
 * Redaction of credentials from text that may become a diagnostic.
 *
 * Database drivers put the whole connection string into their error messages. A CLI that prints that
 * message, or an MCP server that returns it to a model, leaks a production password into a log, a
 * transcript, or a commit. Every driver error therefore passes through `redactSecrets` before a user
 * sees it, and the security suite asserts that a password-shaped value cannot survive it.
 *
 * This is a defence in depth, not the primary control. The primary control is that a password is
 * never stored in a request, a result, or a profile — see `ConnectionProfile` in
 * `@openreportops/core`.
 */

/**
 * Patterns that identify a credential in free text.
 *
 * Ordered so that a key/value pair is handled before the URL form, because the key/value form is far
 * more common in driver messages.
 */
const PATTERNS: readonly { readonly pattern: RegExp; readonly replacement: string }[] = [
  // `Password=hunter2;`, `pwd: 'hunter2'`, and the `options={user:x,password:y,host:z}` shape that a
  // connection failure actually prints. Both `=` and `:` separators are handled, in any case, with or
  // without quotes: a rule that only understood `password=` would miss the most common real message.
  {
    pattern: /((?:password|pwd|passwd)\s*[:=]\s*)("[^"]*"|'[^']*'|[^;,}\s]+)/gi,
    replacement: '$1<redacted>',
  },
  // `Secret=`, `ApiKey=`, `Token=`, `AccessKey=` in the same shapes.
  {
    pattern:
      /((?:secret|api[_-]?key|access[_-]?key|token|client[_-]?secret)\s*[:=]\s*)("[^"]*"|'[^']*'|[^;,}\s]+)/gi,
    replacement: '$1<redacted>',
  },
  // `scheme://user:password@host` — the user name is kept, the password is not.
  { pattern: /(\/\/[^:@/\s]+):([^@/\s]+)@/g, replacement: '$1:<redacted>@' },
  // A quoted key/value pair in either quote style: `"password": "hunter2"` and `{'password':'hunter2'}`.
  // The key quote style is matched rather than assumed, because a driver that formats options with
  // single quotes would otherwise slip through.
  {
    pattern:
      /(["'](?:password|pwd|passwd|secret|token|apiKey|api_key|access_key)["']\s*:\s*)("[^"]*"|'[^']*'|[^,}\s]+)/gi,
    replacement: '$1"<redacted>"',
  },
];

/** What a redacted value is replaced with. Stable so tests and users both recognise it. */
export const REDACTION_PLACEHOLDER = '<redacted>';

/**
 * Replaces credential-shaped values in `text` with a placeholder.
 *
 * Returns the input unchanged when there is nothing to redact, so callers can apply this
 * unconditionally on every message without changing the common case.
 */
export function redactSecrets(text: string): string {
  let redacted = text;
  for (const { pattern, replacement } of PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted;
}

/**
 * Converts an unknown thrown value into a short, credential-free message.
 *
 * Deliberately discards the stack: a stack trace names internal frames, and it is never useful to a
 * user who is being told that a database could not be reached. The message is capped so a driver
 * that echoes an entire catalogue cannot produce an unbounded diagnostic.
 */
export function safeErrorMessage(cause: unknown, maxLength = 400): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  const redacted = redactSecrets(raw).replace(/\s+/g, ' ').trim();
  if (redacted.length === 0) return 'The operation failed with no further detail.';
  return redacted.length > maxLength ? `${redacted.slice(0, maxLength)}…` : redacted;
}
