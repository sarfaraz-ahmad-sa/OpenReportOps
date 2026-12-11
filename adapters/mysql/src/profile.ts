import type { ConnectionProfile } from '@openreportops/core';

/**
 * Connection profiles for the MySQL and MariaDB adapter.
 *
 * A profile never carries a password. `passwordEnv` names the environment variable holding one, so a
 * profile is safe to write to a config file, print in a diagnostic, or commit.
 */

/** Errors that can arise while turning a profile into driver options. */
export type ProfileError =
  | { readonly kind: 'missing-field'; readonly field: string; readonly message: string }
  | { readonly kind: 'missing-secret'; readonly variable: string; readonly message: string };

/** Driver-ready options, with `undefined` for anything not supplied. */
export interface MysqlConnectionOptions {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly connectTimeout: number;
  /** Bounded so a black-holed host fails in seconds rather than minutes. */
  readonly ssl: boolean | { readonly rejectUnauthorized: boolean };
  /** Multiple statements are disabled: only the adapter's own single statements may run. */
  readonly multipleStatements: false;
  /** Rows come back as plain objects rather than tuples, so mapping is by name. */
  readonly rowsAsArray: false;
  readonly namedPlaceholders: true;
  readonly dateStrings: true;
}

export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_QUERY_TIMEOUT_MS = 60_000;

/**
 * Validates a profile and resolves its secret.
 *
 * MySQL has no integrated-authentication equivalent, so a user name and a password are both required;
 * the password is only ever read from the environment variable the profile names.
 */
export function resolveMysqlOptions(
  profile: ConnectionProfile,
  env: NodeJS.ProcessEnv = process.env,
  timeouts: { readonly connectTimeoutMs?: number } = {},
):
  | { readonly ok: true; readonly options: MysqlConnectionOptions }
  | { readonly ok: false; readonly error: ProfileError } {
  if (profile.server.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'server',
        message: 'A MySQL connection profile needs a host name.',
      },
    };
  }

  if (profile.database.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'database',
        message: 'A MySQL connection profile needs a database name.',
      },
    };
  }

  if (profile.user === undefined || profile.user.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'user',
        message:
          'A MySQL connection profile needs a user name; MySQL has no integrated authentication.',
      },
    };
  }

  if (profile.port !== undefined && (profile.port <= 0 || profile.port > 65_535)) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'port',
        message: 'The port must be between 1 and 65535.',
      },
    };
  }

  const variable = profile.passwordEnv;
  if (variable === undefined || variable.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-secret',
        variable: 'OPENREPORTOPS_DB_PASSWORD',
        message:
          'A password is required. Set passwordEnv on the profile to the name of the environment variable holding it.',
      },
    };
  }

  const password = env[variable];
  if (password === undefined || password.length === 0) {
    // The message names the variable, never its value.
    return {
      ok: false,
      error: {
        kind: 'missing-secret',
        variable,
        message: `The environment variable "${variable}" is not set, so the database password could not be read.`,
      },
    };
  }

  return {
    ok: true,
    options: {
      host: profile.server,
      port: profile.port ?? 3306,
      database: profile.database,
      user: profile.user,
      password,
      connectTimeout: timeouts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
      // Encryption is on unless the profile explicitly turns it off. A self-signed certificate is
      // rejected unless the profile opts in, so a default configuration cannot silently accept one.
      ssl:
        profile.encrypt === false
          ? false
          : { rejectUnauthorized: profile.trustServerCertificate !== true },
      multipleStatements: false,
      rowsAsArray: false,
      namedPlaceholders: true,
      dateStrings: true,
    },
  };
}

/** A profile description with no secret in it. */
export function describeProfile(profile: ConnectionProfile): string {
  const port = profile.port === undefined ? '' : `:${profile.port}`;
  return `${profile.driver}://${profile.server}${port}/${profile.database} (user ${profile.user ?? 'unset'})`;
}
