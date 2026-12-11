import type { ConnectionProfile } from '@openreportops/core';

/**
 * Connection profiles for the PostgreSQL adapter.
 *
 * A profile never carries a password. `passwordEnv` names the environment variable holding one, so a
 * profile is safe to write to a config file, print in a diagnostic, or commit.
 *
 * The default is peer or integrated authentication, because the safest credential is one the process
 * never handles.
 */

/** Errors that can arise while turning a profile into driver options. */
export type ProfileError =
  | { readonly kind: 'missing-field'; readonly field: string; readonly message: string }
  | { readonly kind: 'missing-secret'; readonly variable: string; readonly message: string };

/** Driver-ready options, with `undefined` for anything not supplied. */
export interface PostgresConnectionOptions {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user?: string | undefined;
  readonly password?: string | undefined;
  readonly connectionTimeoutMillis: number;
  /** Bounded so a black-holed host fails in seconds rather than minutes. */
  readonly statementTimeoutMs: number;
  readonly ssl: false | { readonly rejectUnauthorized: boolean };
  /** Every statement runs in a read-only transaction, which the server enforces. */
  readonly applicationName: string;
}

export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_QUERY_TIMEOUT_MS = 60_000;

/**
 * Validates a profile and resolves its secret.
 *
 * `user` is optional: when it is absent the driver uses the operating-system account, which is how
 * peer authentication works. When a user is named, a password is required and is read only from the
 * environment variable the profile names.
 */
export function resolvePostgresOptions(
  profile: ConnectionProfile,
  env: NodeJS.ProcessEnv = process.env,
  timeouts: { readonly connectTimeoutMs?: number; readonly queryTimeoutMs?: number } = {},
):
  | { readonly ok: true; readonly options: PostgresConnectionOptions }
  | { readonly ok: false; readonly error: ProfileError } {
  if (profile.server.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'server',
        message: 'A PostgreSQL connection profile needs a host name.',
      },
    };
  }

  if (profile.database.trim().length === 0) {
    return {
      ok: false,
      error: {
        kind: 'missing-field',
        field: 'database',
        message: 'A PostgreSQL connection profile needs a database name.',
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

  const usesSystemAccount = profile.integratedSecurity === true || profile.user === undefined;
  let password: string | undefined;

  if (!usesSystemAccount) {
    const variable = profile.passwordEnv;
    if (variable === undefined || variable.trim().length === 0) {
      return {
        ok: false,
        error: {
          kind: 'missing-secret',
          variable: 'OPENREPORTOPS_DB_PASSWORD',
          message:
            'A password is required when a user name is supplied. Set passwordEnv on the profile to the name of the environment variable holding it, or omit user to use the system account.',
        },
      };
    }

    const value = env[variable];
    if (value === undefined || value.length === 0) {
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

    password = value;
  }

  const queryTimeoutMs = timeouts.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS;

  return {
    ok: true,
    options: {
      host: profile.server,
      port: profile.port ?? 5432,
      database: profile.database,
      ...(usesSystemAccount ? {} : { user: profile.user }),
      ...(password === undefined ? {} : { password }),
      connectionTimeoutMillis: timeouts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
      // Bound the query at the server, which is PostgreSQL's documented mechanism and stricter than
      // a client-side timer: the server aborts the statement rather than the driver abandoning it.
      statementTimeoutMs: queryTimeoutMs,
      // Encryption is on unless the profile explicitly turns it off. A self-signed certificate is
      // rejected unless the profile opts in.
      ssl:
        profile.encrypt === false
          ? false
          : { rejectUnauthorized: profile.trustServerCertificate !== true },
      applicationName: 'OpenReportOps',
    },
  };
}

/** A profile description with no secret in it. */
export function describeProfile(profile: ConnectionProfile): string {
  const port = profile.port === undefined ? '' : `:${profile.port}`;
  const login =
    profile.integratedSecurity === true || profile.user === undefined
      ? 'system account'
      : `user ${profile.user}`;
  return `${profile.driver}://${profile.server}${port}/${profile.database} (${login})`;
}
