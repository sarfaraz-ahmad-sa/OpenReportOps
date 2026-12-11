import { describe, expect, it } from 'vitest';

import { REDACTION_PLACEHOLDER, redactSecrets, safeErrorMessage } from './redaction.js';

/**
 * These cases use the shapes database drivers actually produce. That matters: a redaction pattern
 * that only handles a synthetic `password=...` is no protection against a real driver that writes
 * the whole connection string into its message.
 */
describe('redactSecrets', () => {
  it('redacts a SQL Server connection string, keeping the non-secret parts', () => {
    const message =
      "Login failed for user 'sa'. Server=prod-sql;Database=Sales;User Id=sa;Password=Hunter2!;Encrypt=true";
    const redacted = redactSecrets(message);

    expect(redacted).not.toContain('Hunter2!');
    expect(redacted).toContain('Password=<redacted>');
    // The rest must survive, or the message stops being useful.
    expect(redacted).toContain('Server=prod-sql');
    expect(redacted).toContain('Database=Sales');
  });

  it('redacts a quoted and a case-varied password', () => {
    expect(redactSecrets("PWD='s3cret'")).toBe('PWD=<redacted>');
    expect(redactSecrets('password=hunter2')).toBe('password=<redacted>');
    expect(redactSecrets('Passwd = spaced')).toBe('Passwd = <redacted>');
  });

  it('redacts a password inside a connection URL but keeps the user name', () => {
    const redacted = redactSecrets(
      'connect ECONNREFUSED postgresql://report_user:pa55w0rd@10.0.0.5:5432/retail',
    );
    expect(redacted).not.toContain('pa55w0rd');
    expect(redacted).toContain('report_user:<redacted>@10.0.0.5:5432');
  });

  it('redacts a driver options object with a colon separator', () => {
    // This is the shape a connection failure actually prints, and an earlier implementation that only
    // understood `password=value` let it through.
    const redacted = redactSecrets(
      'connect ECONNREFUSED: options={user:report_user,password:hunter2,host:db}',
    );
    expect(redacted).not.toContain('hunter2');
    expect(redacted).toContain('password:<redacted>');
    expect(redacted).toContain('user:report_user');
  });

  it('redacts a quoted password pair in either quote style', () => {
    for (const message of [
      '{"server":"x","password":"hunter2","database":"y"}',
      "{'server':'x','password':'hunter2','database':'y'}",
    ]) {
      const redacted = redactSecrets(message);
      expect(redacted, message).not.toContain('hunter2');
      expect(redacted, message).toContain('database');
    }
  });

  it('redacts other credential-shaped keys', () => {
    for (const key of ['secret', 'api_key', 'apiKey', 'access_key', 'token', 'client_secret']) {
      const redacted = redactSecrets(`${key}=abcdef123456`);
      expect(redacted, key).not.toContain('abcdef123456');
      expect(redacted, key).toContain(REDACTION_PLACEHOLDER);
    }
  });

  it('leaves a message with nothing to redact exactly as it was', () => {
    const message = 'connect ECONNREFUSED 10.0.0.5:1433';
    expect(redactSecrets(message)).toBe(message);
  });

  it('is idempotent, so applying it twice cannot corrupt a message', () => {
    const once = redactSecrets('Server=x;Password=hunter2;');
    expect(redactSecrets(once)).toBe(once);
  });

  it('does not rely on the secret being short', () => {
    const long = `Password=${'a'.repeat(400)};`;
    expect(redactSecrets(long)).not.toContain('a'.repeat(400));
  });
});

describe('safeErrorMessage', () => {
  it('redacts and collapses whitespace so a message cannot smuggle a newline into output', () => {
    const message = safeErrorMessage(new Error('Server=x\nPassword=hunter2\n    more   detail'));
    expect(message).not.toContain('hunter2');
    expect(message).not.toContain('\n');
  });

  it('never returns a stack trace, even from an Error with one', () => {
    const error = new Error('boom');
    error.stack = 'Error: boom\n    at Secret.internal (/home/user/.config/secret.js:1:1)';
    const message = safeErrorMessage(error);
    expect(message).toBe('boom');
    expect(message).not.toContain('at Secret.internal');
    expect(message).not.toContain('/home/user');
  });

  it('caps an unbounded driver message', () => {
    const message = safeErrorMessage(new Error('x'.repeat(5_000)), 100);
    expect(message.length).toBeLessThanOrEqual(101);
  });

  it('handles a thrown non-Error without inventing detail', () => {
    expect(safeErrorMessage(undefined)).toMatch(/no further detail/);
    expect(safeErrorMessage({ odd: true })).toMatch(/no further detail/);
    expect(safeErrorMessage('a raw string')).toBe('a raw string');
  });
});
