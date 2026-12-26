/**
 * The dialler every reversed binding shares: an executor that connects out
 * to a remote worker that listens, and keeps its sessions there. Internal
 * to `./remote/serve`; `dialWebSocket` is it over WebSockets, and a reverse
 * TCP dialler is it over TCP.
 *
 * It knows nothing of the channel: the binding hands it `connect(address)`,
 * which opens one channel to an address and resolves the executor's side of
 * it. On that it keeps `sessions` sessions open, each its own slot:
 *
 * - a slot dials, and the executor sends its `hello` and reads the
 *   worker's `welcome`;
 * - when the channel drops, the session is held, and the slot dials again
 *   to resume it: the worker's own address first (`welcome.resumeAt`), then
 *   the shared one. A session not resumed within `abandonAfterMs` is given
 *   up, its outcomes kept for the worker's `status`, and a new one opened;
 * - a failed dial waits, from 500 ms doubling to 30 s, with jitter; a
 *   welcome resets it. A worker that refuses the executor (its name, or the
 *   key) is dialled again only after 30 s, and the refusal is logged with
 *   its code;
 * - `healthPort` serves `/healthz`, and `/readyz` with `200` only while at
 *   least one session is connected;
 * - `stop()` drains the executor (no new attempt, every session told,
 *   in-flight attempts finish and send their outcomes) before it closes;
 *   `stop(true)` cuts every channel at once.
 */

import type { ExecutorDial } from "../executor/dial";
import type { ExecutorSessionIO, RemoteExecutor } from "../executor/types";
import type { Server } from "bun";
import { ConfigError } from "../../shared/errors";
import { readExecutorDialer } from "../executor/dial";

/** The first wait before dialling again, in ms. */
export const DIAL_BACKOFF_MS = 500;

/** The longest wait between two dials, in ms: also the wait after a refusal. */
export const DIAL_BACKOFF_CAP_MS = 30_000;

/** How long a dropped session is held for a resume by default, in ms: a worker's default resume window of 30 s, and 30 s more. */
export const DIAL_ABANDON_AFTER_MS = 60_000;

/** The bounds of `sessions`. */
const SESSIONS = { min: 1, max: 64, fallback: 1 };

/** The bounds of `abandonAfterMs`. */
const ABANDON = { min: 1_000, max: 3_600_000 };

/** The refusals that mean this executor is not let in: dialled again only after the cap. */
const REFUSALS: ReadonlySet<string> = new Set([
  "EXECUTOR_UNKNOWN",
  "ISOLATION_REQUIRED",
  "SIGNATURE_MISSING",
  "SIGNATURE_INVALID",
  "SIGNATURE_TIMESTAMP",
  "REPLAYED",
  "UNSUPPORTED_PROTOCOL",
]);

/** How a channel ended, as its binding reads its close. */
export interface DialClose {
  /** The protocol's code the close carried (`EXECUTOR_UNKNOWN`, `DRAINING`), when it carried one. */
  readonly code?: string;
}

/** One channel a binding opened: the executor's side of it, and its end. */
export interface DialConnection {
  /** The executor's side of the channel. */
  readonly io: ExecutorSessionIO;
  /** Settles once, when the channel ends. */
  readonly closed: Promise<DialClose>;
}

/** The options every dialler takes, after validation. */
export interface DialerSettings {
  /** How many sessions to keep open, from 1 to 64. */
  readonly sessions: number;
  /** How long a dropped session is held for a resume, in ms. */
  readonly abandonAfterMs: number;
  /** The port of the health server, when one is wanted. */
  readonly healthPort?: number;
  /** The name the `hello` carries, when not the executor's own. */
  readonly name?: string;
}

/** What a binding gives {@link createDialer}. */
export interface DialerBinding extends DialerSettings {
  /** The function's name, for errors and logs: `"dialWebSocket()"`. */
  readonly fn: string;
  /** The worker's shared address. */
  readonly url: URL;
  /** Opens one channel to `address` (the shared address, or a worker's own), or rejects. */
  readonly connect: (
    address: string,
    signal: AbortSignal,
  ) => Promise<DialConnection>;
  /** A secret-free label for an address, for logs. */
  readonly label: (address: string) => string;
}

/** A running dialler: the executor's sessions to a listening worker. */
export interface RemoteDialer {
  /** The worker's address it dials. */
  readonly url: URL;
  /** Whether at least one session is connected now: what `/readyz` says. */
  readonly connected: boolean;
  /** How many sessions are connected now. */
  readonly sessions: number;
  /**
   * Stops. Unless `force`, the executor drains first: no new attempt is
   * taken, each session is told, and in-flight attempts finish and send
   * their outcomes (`drain()`'s grace) before every channel closes. With
   * `force`, every channel is cut at once, and the worker asks about the
   * attempts it had there.
   */
  stop: (force?: boolean) => Promise<void>;
}

/** A whole number within bounds, or a `ConfigError`. */
function readWholeIn(
  value: unknown,
  key: string,
  min: number,
  max: number,
  fn: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new ConfigError(
      `${fn}: ${key} must be a whole number from ${min} to ${max}, not ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/** Checks the options every dialler takes. */
export function readDialerSettings(
  options: {
    /** Sessions held open at once; checked, since a JavaScript caller can pass anything. */
    readonly sessions?: number;
    /** How long a dropped session may stay unresumed, in milliseconds. */
    readonly abandonAfterMs?: number;
    /** The port of the `/readyz` and `/healthz` listener. */
    readonly healthPort?: number;
    /** The name the worker's `executors` list accepts. */
    readonly name?: string;
  },
  fn: string,
): DialerSettings {
  const sessions =
    options.sessions === undefined
      ? SESSIONS.fallback
      : readWholeIn(
          options.sessions,
          "sessions",
          SESSIONS.min,
          SESSIONS.max,
          fn,
        );
  const abandonAfterMs =
    options.abandonAfterMs === undefined
      ? DIAL_ABANDON_AFTER_MS
      : readWholeIn(
          options.abandonAfterMs,
          "abandonAfterMs",
          ABANDON.min,
          ABANDON.max,
          fn,
        );
  const healthPort =
    options.healthPort === undefined
      ? undefined
      : readWholeIn(options.healthPort, "healthPort", 0, 65_535, fn);
  const { name } = options;
  if (name !== undefined && (typeof name !== "string" || name.length === 0)) {
    throw new ConfigError(
      `${fn}: name must be a non-empty string: the name the worker's executors list accepts`,
    );
  }
  return {
    sessions,
    abandonAfterMs,
    ...(healthPort === undefined ? {} : { healthPort }),
    ...(name === undefined ? {} : { name }),
  };
}

/** Waits `ms`, or less when `signal` aborts first. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** A wait of about `ms`: from half of it to all of it. */
function jittered(ms: number): number {
  return Math.round(ms * (0.5 + Math.random() / 2));
}

/** A problem answer for the health server. */
function unready(reason: string): Response {
  return Response.json(
    { ready: false, reason },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

/**
 * Starts dialling: `binding.sessions` slots, each keeping one session to
 * the worker. Returns at once; the sessions open in the background.
 *
 * @throws {ConfigError} when `executor` is not one `createRemoteExecutor()` made.
 */
export function createDialer(
  executor: RemoteExecutor,
  binding: DialerBinding,
): RemoteDialer {
  const dialer = readExecutorDialer(executor);
  if (typeof executor !== "function" || dialer === undefined) {
    throw new ConfigError(
      `${binding.fn}: the first argument is the executor createRemoteExecutor() returns`,
    );
  }
  const shared = binding.url.href;
  const stopping = new AbortController();
  const signal = stopping.signal;
  /** Set by `stop()`: no new session is opened, held ones may still resume. */
  let winding = false;
  const dials: ExecutorDial[] = [];
  /** The channels open now, so a forced stop cuts them. */
  const channels = new Set<DialConnection>();

  /** One slot: dials, serves, dials again, until stopped. */
  const slot = async (dial: ExecutorDial): Promise<void> => {
    let backoff = DIAL_BACKOFF_MS;
    /** When the held session dropped, for `abandonAfterMs`. */
    let droppedAt: number | undefined;
    /** Whether the last failure was logged as a warning already. */
    let warned = false;
    while (!signal.aborted) {
      if (!dial.held) {
        droppedAt = undefined;
        if (winding || dialer.draining()) {
          return;
        }
      } else if (
        droppedAt !== undefined &&
        Date.now() - droppedAt >= binding.abandonAfterMs
      ) {
        dialer.log(
          "warn",
          `${binding.fn}: a session to ${binding.label(shared)} was not resumed within abandonAfterMs; its outcomes are kept for the worker to ask about`,
          { abandonAfterMs: binding.abandonAfterMs },
        );
        await dial.abandon("not resumed within abandonAfterMs");
        continue;
      }
      // A resume needs the worker that holds the session: its own address
      // first, then the shared one.
      const resumeAt = dial.held ? dial.resumeAt : undefined;
      const addresses =
        resumeAt === undefined || resumeAt === shared
          ? [shared]
          : [resumeAt, shared];
      let refusal: { code: string; detail: string } | undefined;
      let failure: string | undefined;
      let served = false;
      for (const address of addresses) {
        if (signal.aborted) {
          return;
        }
        let connection: DialConnection;
        try {
          connection = await binding.connect(address, signal);
        } catch (error) {
          failure = `${binding.label(address)}: ${error instanceof Error ? error.message : String(error)}`;
          continue;
        }
        channels.add(connection);
        const run = await dial
          .run(connection.io, { fresh: !winding && !dialer.draining() })
          .finally(() => channels.delete(connection));
        if (run.kind !== "refused") {
          served = true;
          // It was carried until now: the resume clock starts again.
          droppedAt = run.kind === "detached" ? Date.now() : undefined;
          break;
        }
        // The worker's close says why it refused, when it says; on a stream
        // binding its signed refusal frame did.
        const close =
          run.code === undefined
            ? await Promise.race([
                connection.closed,
                pause(1_000, signal).then((): DialClose => ({})),
              ])
            : { code: run.code };
        if (close.code !== undefined && REFUSALS.has(close.code)) {
          refusal = { code: close.code, detail: run.detail };
          break;
        }
        failure = `${binding.label(address)}: ${run.detail}`;
      }
      if (signal.aborted) {
        return;
      }
      if (served) {
        backoff = DIAL_BACKOFF_MS;
        warned = false;
        await pause(jittered(backoff), signal);
        continue;
      }
      if (refusal !== undefined) {
        dialer.log(
          "warn",
          `${binding.fn}: the worker at ${binding.label(shared)} refused this executor (${refusal.code}): ${refusal.detail}; dialling again in ${DIAL_BACKOFF_CAP_MS / 1000}s`,
          { code: refusal.code },
        );
        await pause(DIAL_BACKOFF_CAP_MS, signal);
        continue;
      }
      dialer.log(
        warned ? "debug" : "warn",
        `${binding.fn}: could not reach the worker at ${failure ?? binding.label(shared)}; dialling again`,
        { waitMs: backoff },
      );
      warned = true;
      const left =
        droppedAt === undefined
          ? Number.POSITIVE_INFINITY
          : droppedAt + binding.abandonAfterMs - Date.now();
      await pause(Math.max(0, Math.min(jittered(backoff), left)), signal);
      backoff = Math.min(backoff * 2, DIAL_BACKOFF_CAP_MS);
    }
  };

  for (let index = 0; index < binding.sessions; index += 1) {
    dials.push(dialer.open(binding.name));
  }
  const slots = dials.map((dial) => slot(dial));

  const connectedCount = (): number =>
    dials.filter((dial) => dial.connected).length;

  let health: Server<undefined> | undefined;
  if (binding.healthPort !== undefined) {
    health = Bun.serve({
      port: binding.healthPort,
      hostname: "0.0.0.0",
      async fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/readyz" && connectedCount() === 0) {
          return unready("not connected to a worker");
        }
        if (pathname === "/healthz" || pathname === "/readyz") {
          return await executor(request);
        }
        return Response.json(
          {
            type: "about:blank",
            title: "Not Found",
            status: 404,
            detail: "This server answers /healthz and /readyz",
          },
          {
            status: 404,
            headers: { "content-type": "application/problem+json" },
          },
        );
      },
    });
  }

  let stopped: Promise<void> | undefined;
  return {
    url: binding.url,
    get connected() {
      return connectedCount() > 0;
    },
    get sessions() {
      return connectedCount();
    },
    stop: (force = false) => {
      stopped ??= (async () => {
        winding = true;
        if (force) {
          stopping.abort();
          await Promise.all(dials.map((dial) => dial.abandon("stopped")));
          for (const connection of channels) {
            await connection.io.close({ reason: "DRAINING" }).catch(() => {});
          }
        } else {
          await executor.drain();
          stopping.abort();
          for (const connection of channels) {
            await connection.io.close({ reason: "DRAINING" }).catch(() => {});
          }
        }
        await Promise.all(slots);
        await health?.stop(true);
      })();
      return stopped;
    },
  };
}
