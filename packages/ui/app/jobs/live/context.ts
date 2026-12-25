import type {
  JobsLive,
  JobsLiveEncryptor,
  JobsLiveOptions,
  JobsLiveSocket,
} from "@bunnery/jobs/api/contract";
import { createContext } from "react";

/** What `LiveProvider` gives the hooks. */
export interface LiveContextValue {
  /** The one connection, or `null` while it is being made or when live updates are off. */
  client: JobsLive | null;
  /** Why live updates are off; `null` while a connection is wanted (see {@link client}). */
  offDetail: string | null;
  /** A note to show while live (e.g. `events: "local"`), or `null`. */
  liveNote: string | null;
  /** `meta.events`. */
  events: "push" | "poll" | "local";
  /** `meta.publishing`. */
  publishing: boolean | null;
}

/** Carries the live connection and what the status needs from `/meta`. */
export const LiveContext = createContext<LiveContextValue | null>(null);

/** The timers `connectJobsLive()` takes for tests. */
export type LiveTimers = NonNullable<
  NonNullable<JobsLiveOptions["~internals"]>["timers"]
>;

/**
 * Overrides for the connection `LiveProvider` makes with `connectJobsLive()`:
 * a socket class, timers, backoff, for tests; and a mounted console's
 * `encryptor`, which encrypts the socket. The app served whole provides none.
 */
export interface LiveClientOverrides {
  /** The socket class, for tests. Ignored with an `encryptor`, which makes its own. Default: the page's `WebSocket`. */
  WebSocket?: new (url: string, protocols: string[]) => JobsLiveSocket;
  /** Encrypts the socket: what `createEncryptor()` of @bunnery/encryption returns. Default: none, plain. */
  encryptor?: JobsLiveEncryptor;
  /** Timers and clock, for tests. Default: the page's. */
  timers?: LiveTimers;
  /** A number in `[0, 1)` for backoff jitter, for tests. Default: `Math.random`. */
  random?: () => number;
  /** The first reconnect delay, in ms. Default: `500`. */
  backoffInitialMs?: number;
  /** The longest reconnect delay, in ms. Default: `30000`. */
  backoffMaxMs?: number;
  /** The heartbeat interval expected until the server's `hello`, in ms. Default: `meta.websocket.heartbeatMs`, else `25000`. */
  heartbeatMs?: number;
  /** Attempts after a connection that never opened before it gives up. Default: `2`. */
  maxRefusedRetries?: number;
  /** Reconnects after a policy close before it gives up. Default: `3`. */
  maxPolicyRetries?: number;
}

/** What {@link LiveOptionsContext} carries: client overrides, or live updates switched off. */
export interface LiveOptions extends LiveClientOverrides {
  /**
   * Keep live updates off (status `"off"`), whatever `/meta` says: for tests
   * that render the whole app with no server to connect to. Defaults to `false`.
   */
  disabled?: boolean;
}

/** Carries {@link LiveOptions} to `LiveProvider`. */
export const LiveOptionsContext = createContext<LiveOptions | null>(null);

/** Shown while live when the API sees only its own process's events (`events: "local"`). */
export const LOCAL_EVENTS_NOTE =
  "Only this API process's events are seen: workers in other processes are not";

/** `connectJobsLive()`'s options for `url`, from the overrides. */
export function jobsLiveOptions(
  url: string,
  overrides: LiveClientOverrides,
  onAuthFailure: ((status: 401 | 403) => void) | undefined,
): JobsLiveOptions {
  const {
    WebSocket: Socket,
    encryptor,
    timers,
    random,
    backoffInitialMs,
    backoffMaxMs,
    heartbeatMs,
    maxRefusedRetries,
    maxPolicyRetries,
  } = overrides;
  return {
    url,
    ...(encryptor === undefined
      ? Socket === undefined
        ? {}
        : {
            createSocket: (to: string, protocols: string[]) =>
              new Socket(to, protocols),
          }
      : { encryptor }),
    ...(backoffInitialMs === undefined && backoffMaxMs === undefined
      ? {}
      : {
          reconnect: {
            ...(backoffInitialMs === undefined
              ? {}
              : { initialMs: backoffInitialMs }),
            ...(backoffMaxMs === undefined ? {} : { maxMs: backoffMaxMs }),
          },
        }),
    ...(heartbeatMs === undefined ? {} : { heartbeatMs }),
    ...(maxRefusedRetries === undefined ? {} : { maxRefusedRetries }),
    ...(maxPolicyRetries === undefined ? {} : { maxPolicyRetries }),
    ...(onAuthFailure === undefined ? {} : { onAuthFailure }),
    ...(timers === undefined && random === undefined
      ? {}
      : {
          "~internals": {
            ...(timers === undefined ? {} : { timers }),
            ...(random === undefined ? {} : { random }),
          },
        }),
  };
}
