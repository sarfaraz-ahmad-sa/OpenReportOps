import type { ConnectionProfile } from '@openreportops/core';

/**
 * Connection profiles for the SQL Server adapter.
 *
 * A profile never carries a password. `passwordEnv` names the environment variable that holds one, so
 * a profile is safe to write to a config file, print in a diagnostic, or commit, and the secret is
 * read only at the moment of connection.
 *
 * The default is integrated security, because the safest credential is one the process does not
 * handle at all.
 */

/** Errors that can arise while turning a profile into driver options. */
export type ProfileError =
  | { readonly kind: 'missing-field'; readonly field: string; readonly message: string }
  | { readonly kind: 'missing-secret'; readonly variable: string; readonly message: string };

/** Driver-ready options, with `undefined` for anything not supplied. */
export interface SqlServerConnectionOptions {
  readonly server: string;
  readonly database: string;
  readonly port: number;
  readonly user?: string | undefined;
  readonly password?: string | undefined;
  readonly options: {
    readonly encrypt: boolean;
    readonly trustServerCertificate: boolean;
    /** Bounded so a black-holed host fails in seconds rather than minutes. */
    readonly connectTimeout: number;
    readonly requestTimeout: number;
    /** Read-only intent, which the server enforces for the session. */
    readonly appName: string;
  };
}

/** Default connect and query timeouts, in milliseconds. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_QUERY_TIMEOUT_MS = 60_000;

/**
 * Validates a profile and resolves its secret.
 *
 * Separated from the adapter so the rules are testable without a driver, and so every adapter applies
 * the same ones: a missing field is reported by name, and a missing secret names the variable the user
 * needs to set rather than echoing anything from the environment.
 */
export function resolveSqlServerOptions(
  profile: ConnectionProfile,
  env: NodeJS.ProcessEnv = process.env,
  timeouts: { readonly connectTimeoutMs?: number; readonly queryTimeoutMs?: number } = {},
):
  | { readonly ok: true; readonly options: SqlServerConnectionOptions }
  | { readonly ok: false; readonly error: ProfileError } {
  if (profile.server.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'server',
        message: 'A SQL Server connection profile needs a server name.',
      },
    };
  }

  if (profile.database.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'database',
        message: 'A SQL Server connection profile needs a database name.',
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

  const usesIntegratedSecurity = profile.integratedSecurity === true || profile.user === undefined;
  let password: string | undefined;

  if (!usesIntegratedSecurity) {
    const variable = profile.passwordEnv;
    if (variable === undefined || variable.trim().length === 0) {
      return {
        ok: false,
        error: {
          kind: 'missing-secret',
          variable: 'OPENREPORTOPS_DB_PASSWORD',
          message:
            'A password is required for a SQL user login. Set passwordEnv on the profile to the name of the environment variable holding it.',
        },
      };
    }

    const value = env[variable];
    if (value === undefined || value.length === 0) {
      // The message names the variable, never its value, and never says whether it looked plausible.
      return {
        ok: false,
        error: {
          kind: 'missing-secret',
          variable,
          message: `The environment variable "${variable}" is not set, so the database password could not be read.`,
        },
      };
    }

    password = value;
  }

  return {
    ok: true,
    options: {
      server: profile.server,
      database: profile.database,
      port: profile.port ?? 1433,
      ...(usesIntegratedSecurity ? {} : { user: profile.user }),
      ...(password === undefined ? {} : { password }),
      options: {
        // Encryption is on unless the profile explicitly turns it off, so a default configuration
        // cannot silently send credentials in the clear.
        encrypt: profile.encrypt !== false,
        trustServerCertificate: profile.trustServerCertificate === true,
        connectTimeout: timeouts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
        requestTimeout: timeouts.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS,
        appName: 'OpenReportOps',
      },
    },
  };
}

/**
 * A profile description with no secret in it.
 *
 * Used for reporting which connection was used, so a user can confirm the target without the output
 * ever containing a credential.
 */
export function describeProfile(profile: ConnectionProfile): string {
  const login =
    profile.integratedSecurity === true || profile.user === undefined
      ? 'integrated security'
      : `user ${profile.user}`;
  const port = profile.port === undefined ? '' : `:${profile.port}`;
  return `${profile.driver}://${profile.server}${port}/${profile.database} (${login})`;
}
