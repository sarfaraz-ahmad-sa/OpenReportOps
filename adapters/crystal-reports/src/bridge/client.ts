import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface, type Interface } from 'node:readline';

import { CrystalBridgeError, type CrystalErrorCode } from './errors.js';
import {
  BRIDGE_PROTOCOL_VERSION,
  decodeResponse,
  encodeMessage,
  isSuccess,
  type BridgeEditResult,
  type BridgeHandshake,
  type BridgeOperation,
  type BridgeRequestId,
  type BridgeResponse,
} from './protocol.js';

/** Bounded stderr retention, so a chatty bridge cannot exhaust memory. */
const MAX_STDERR_CHARACTERS = 8_192;

/** Configuration for reaching a bridge process. */
export interface BridgeClientOptions {
  /** Executable to launch, e.g. the bridge binary or `dotnet`. */
  readonly command: string;
  /** Arguments passed to `command`. */
  readonly args?: readonly string[];
  readonly cwd?: string;
  /** Per-request timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** Timeout for the initial handshake, which also pays process start-up cost. */
  readonly handshakeTimeoutMs?: number;
}

/** The surface the rest of the engine uses, so tests can substitute a fake bridge. */
export interface BridgeClient {
  /** Version and capability report from the bridge. Cached after the first call. */
  handshake(): Promise<BridgeHandshake>;
  /** Runs one operation. */
  call<R>(operation: BridgeOperation, params: unknown): Promise<R>;
  /** Runs an edit session: several operations, one load, one save. */
  editSession(params: unknown): Promise<BridgeEditResult>;
  /** Whether the bridge currently reports `operation` as available. */
  supports(operation: BridgeOperation): Promise<boolean>;
  /** Recent bridge diagnostics, for local troubleshooting only. */
  diagnostics(): string;
  /** Stops the bridge process. Safe to call more than once. */
  dispose(): Promise<void>;
}

interface PendingEntry {
  readonly resolve: (value: BridgeResponse) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

/**
 * Talks to a Crystal bridge process over stdio.
 *
 * Design notes:
 *
 * - Requests are matched to responses by id, so a bridge that answers out of order still works.
 *   A response with an unknown id is a protocol violation: the stream can no longer be trusted
 *   to carry request/response pairs, so guessing would hide the real problem.
 * - Every request has a timeout. A hung Crystal runtime is a real possibility, and without a
 *   timeout the engine would hang with it.
 * - `stderr` is captured to a bounded buffer for local diagnostics. It is never forwarded to an
 *   MCP client, because runtime messages routinely contain filesystem paths.
 * - Failure to start is reported as environmental, which the CLI turns into installation
 *   guidance rather than a stack trace.
 */
export class ProcessBridgeClient implements BridgeClient {
  readonly #command: string;
  readonly #args: readonly string[];
  readonly #cwd: string | undefined;
  readonly #timeoutMs: number;
  readonly #handshakeTimeoutMs: number;
  readonly #pending = new Map<BridgeRequestId, PendingEntry>();
  #child: ChildProcessWithoutNullStreams | undefined;
  #stdout: Interface | undefined;
  #nextId = 1;
  #handshake: BridgeHandshake | undefined;
  #stderr = '';
  #disposed = false;
  /**
   * A terminal failure, remembered so later calls fail with the real cause.
   *
   * Two failures are terminal: the process could not be started, or it broke the protocol so badly
   * that no further response can be trusted. Without this, a client whose bridge could not be started
   * keeps an unusable child handle and every later request waits for the full timeout; and a client
   * that saw a protocol violation would report the next failure as "bridge unavailable", hiding the
   * real problem. In a CLI that is one 30-second hang per command; in an MCP server it is a hang per
   * tool call.
   */
  #startupError: CrystalBridgeError | undefined;

  public constructor(options: BridgeClientOptions) {
    this.#command = options.command;
    this.#args = options.args ?? [];
    this.#cwd = options.cwd;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#handshakeTimeoutMs = options.handshakeTimeoutMs ?? 60_000;
  }

  public async handshake(): Promise<BridgeHandshake> {
    if (this.#handshake !== undefined) return this.#handshake;

    const result = await this.#request<BridgeHandshake>('handshake', {}, this.#handshakeTimeoutMs);
    if (result.protocolVersion !== BRIDGE_PROTOCOL_VERSION) {
      throw new CrystalBridgeError(
        'ERR_BRIDGE_PROTOCOL',
        `The Crystal bridge speaks protocol ${result.protocolVersion}, but this build expects ${BRIDGE_PROTOCOL_VERSION}.`,
        'Update the bridge and the engine to matching versions.',
      );
    }
    // A bridge that answers but has no runtime is a successful handshake with an unavailable
    // runtime, which is a different state from an unreachable bridge. Letting it through means
    // `capabilities()` can report `runtime-missing` and give installation guidance instead of
    // claiming the bridge could not be reached.
    this.#handshake = result;
    return result;
  }

  public async call<R>(operation: BridgeOperation, params: unknown): Promise<R> {
    await this.handshake();
    return this.#request<R>(operation, params, this.#timeoutMs);
  }

  public async editSession(params: unknown): Promise<BridgeEditResult> {
    return this.call<BridgeEditResult>('edit-session', params);
  }

  public async supports(operation: BridgeOperation): Promise<boolean> {
    try {
      const handshake = await this.handshake();
      return handshake.operations.includes(operation);
    } catch {
      // A bridge that cannot be reached supports nothing. Reporting an error here would make
      // every capability question throw, and callers only need a yes or no.
      return false;
    }
  }

  public diagnostics(): string {
    return this.#stderr;
  }

  public async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;

    this.#failAll(
      new CrystalBridgeError(
        'ERR_BRIDGE_UNAVAILABLE',
        'The Crystal bridge was stopped before it answered.',
      ),
    );

    this.#stdout?.close();
    const child = this.#child;
    this.#child = undefined;
    if (child === undefined) return;

    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      const timeout = setTimeout(resolve, 2_000);
      timeout.unref();
      child.once('exit', () => {
        clearTimeout(timeout);
        resolve();
      });
      child.kill();
    });
  }

  async #request<R>(operation: BridgeOperation, params: unknown, timeoutMs: number): Promise<R> {
    const child = this.#ensureStarted();
    const id = this.#nextId;
    this.#nextId += 1;

    const response = await new Promise<BridgeResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(
          new CrystalBridgeError(
            'ERR_BRIDGE_TIMEOUT',
            `The Crystal bridge did not answer the "${operation}" request in time.`,
            'A large report can take a while; raise the timeout with --bridge-timeout-ms if this is expected.',
          ),
        );
      }, timeoutMs);
      timer.unref();

      this.#pending.set(id, { resolve, reject, timer });

      try {
        child.stdin.write(
          encodeMessage({ protocol: BRIDGE_PROTOCOL_VERSION, id, operation, params }),
        );
      } catch {
        this.#pending.delete(id);
        clearTimeout(timer);
        reject(
          new CrystalBridgeError(
            'ERR_BRIDGE_UNAVAILABLE',
            'The Crystal bridge closed its input stream.',
          ),
        );
      }
    });

    if (!isSuccess(response)) {
      throw new CrystalBridgeError(
        response.error.code as CrystalErrorCode,
        response.error.message,
        response.error.hint,
      );
    }
    return response.result as R;
  }

  #ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.#startupError !== undefined) throw this.#startupError;
    if (this.#child !== undefined) return this.#child;
    if (this.#disposed) {
      throw new CrystalBridgeError(
        'ERR_BRIDGE_UNAVAILABLE',
        'The Crystal bridge has already been stopped.',
      );
    }

    const child = spawn(this.#command, [...this.#args], {
      ...(this.#cwd === undefined ? {} : { cwd: this.#cwd }),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    child.on('error', () => {
      // A spawn failure is terminal for this client: the executable is not going to appear, so every
      // later request must fail immediately rather than wait for a response that cannot come.
      this.#startupError = new CrystalBridgeError(
        'ERR_BRIDGE_UNAVAILABLE',
        'The Crystal bridge could not be started.',
        'Set OPENREPORTOPS_CRYSTAL_BRIDGE to the bridge executable path.',
      );
      this.#failAll(this.#startupError);
      this.#child = undefined;
    });
    child.on('exit', () => {
      const exited = new CrystalBridgeError(
        'ERR_BRIDGE_UNAVAILABLE',
        'The Crystal bridge exited unexpectedly.',
      );
      this.#failAll(exited);
      this.#child = undefined;
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-MAX_STDERR_CHARACTERS);
    });

    const stdout = createInterface({ input: child.stdout });
    stdout.on('line', (line) => {
      this.#handleLine(line);
    });

    this.#child = child;
    this.#stdout = stdout;
    return child;
  }

  #handleLine(line: string): void {
    const response = decodeResponse(line);
    if (response === undefined) {
      this.#breakProtocol(
        new CrystalBridgeError(
          'ERR_BRIDGE_PROTOCOL',
          'The Crystal bridge produced output that is not a valid response.',
          'Check the bridge log on stderr; the installed bridge may not match this engine version.',
        ),
      );
      return;
    }

    const entry = this.#pending.get(response.id);
    if (entry === undefined) {
      this.#breakProtocol(
        new CrystalBridgeError(
          'ERR_BRIDGE_PROTOCOL',
          'The Crystal bridge answered an unknown request id.',
        ),
      );
      return;
    }

    this.#pending.delete(response.id);
    clearTimeout(entry.timer);
    entry.resolve(response);
  }

  /**
   * Records a failure that makes the stream untrustworthy, then fails every pending request with it.
   *
   * A timeout is deliberately *not* routed through here: a slow response may still arrive, and the
   * next request may well succeed, so a timeout must not disable the client permanently.
   */
  #breakProtocol(error: CrystalBridgeError): void {
    this.#startupError = error;
    this.#failAll(error);
  }

  #failAll(error: Error): void {
    for (const [, entry] of this.#pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.#pending.clear();
  }
}
