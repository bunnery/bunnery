import type { ProviderCallContext } from "./context";
import type { ProviderIdentity } from "./define";
import { ConfigError } from "../shared/errors";

/**
 * The execute facet: how a provider carries a remote worker's signed
 * requests to the platform its executor runs on.
 *
 * @bunnery/jobs builds every request, signs it, and verifies every answer;
 * the facet only moves the bytes. Two shapes:
 *
 * - **exchange**: one signed HTTP-shaped request, one response (`send`);
 * - **session**: a long-lived two-way channel of frames (`open`), which
 *   carries many attempts, their progress and the executor's heartbeats.
 *   Every frame is MAC'd by @bunnery/jobs; the facet only moves them.
 */

/**
 * What a transport declares. The worker reads these instead of knowing
 * transports by name: it takes the smaller of each limit and the remote
 * executor's own, and refuses what the transport cannot carry before
 * sending it.
 */
export interface TransportCapabilities {
  /**
   * The binding it implements, e.g. `"http"`, or a plugin's own id such as
   * `"lambda-invoke"`: 1-32 lowercase letters, digits and dashes. Shown on
   * the Workers page as the worker's binding.
   */
  readonly binding: string;
  /**
   * `"exchange"`: one request, one response, through `send`. `"session"`: a
   * long-lived duplex channel of frames, through `open`.
   */
  readonly shape: "exchange" | "session";
  /**
   * Who dials: the worker (`"forward"`), the executor (`"reverse"`), or both
   * reach a broker (`"brokered"`). An exchange is `"forward"`. A session
   * dialled forward or through a broker has `open`; one the executors dial
   * into (`"reverse"`) has `listen` instead.
   */
  readonly direction: "forward" | "reverse" | "brokered";
  /** Whether the executor can send something while an attempt runs. `false` for unary HTTP, which then has no word from the executor until the answer. */
  readonly streaming: boolean;
  /** Whether the worker can send mid-attempt on the same channel without a new request. `false` for an exchange. */
  readonly duplex: boolean;
  /** Whether messages arrive in the order sent. `true` for an exchange. */
  readonly ordered: boolean;
  /** Whether every message arrives exactly once or the call fails. `true` for an exchange. */
  readonly reliable: boolean;
  /** Whether the transport has flow control of its own. `true` for an exchange. */
  readonly flowControl: boolean;
  /** The largest frame it carries, in bytes. For an exchange, its `maxMessageBytes`. */
  readonly maxFrameBytes: number;
  /**
   * The largest request it carries, in bytes. The worker uses the smaller of
   * this and the executor's own `maxBodyBytes`, and refuses a larger request
   * before sending it, with `RemoteMessageTooLargeError`.
   */
  readonly maxMessageBytes: number;
  /** `"text"` (UTF-8, as HTTP bodies are) or `"binary"`. `"text"` for an exchange. */
  readonly encoding: "text" | "binary";
  /**
   * Whether the transport gives confidentiality and integrity itself: TLS end
   * to end, or a loopback or Unix socket. Declare `false` when in doubt.
   * Requests are signed either way.
   */
  readonly confidential: boolean;
  /** Whether a dropped channel can be reopened to the same executor and resumed. `false` for an exchange. */
  readonly resumable: boolean;
  /**
   * The longest one attempt may take on this path, in ms: a platform's own
   * invocation limit. The worker uses the smaller of this and the executor's
   * `maxDurationMs`.
   */
  readonly maxDurationMs: number;
  /**
   * The most attempts in flight the platform allows, when known: a reserved
   * concurrency cap. The worker holds its attempts in flight under it.
   */
  readonly maxConcurrency?: number;
  /** The shortest idle timeout the transport knows is on its path, in ms, when known. */
  readonly idleTimeoutMs?: number;
}

/** Where to send, as the target's `url` gives it or `locate()` found it. */
export interface ExecuteEndpoint {
  /**
   * The URL to reach, in any scheme the transport understands. `http:` and
   * `ws:` only to a loopback address, and never with credentials in it.
   */
  readonly url: string;
  /**
   * A secret-free label for the Workers page and logs, e.g.
   * `"lambda:reports@eu-west-1"`. Defaults to the URL's origin.
   */
  readonly label?: string;
}

/** How a session's channel ended. */
export interface TransportClose {
  /** `true` when either side closed it on purpose; `false` when it dropped. */
  readonly clean: boolean;
  /** The transport's own close code, when it has one (a WebSocket's 1000, say). */
  readonly code?: number | string;
  /** Free text from the transport, safe to log. */
  readonly reason?: string;
}

/**
 * One open session channel, gateway side: what {@link ExecuteFacet.open}
 * resolves. The facet only carries frames; @bunnery/jobs MACs, numbers and
 * reads every one.
 */
export interface DuplexSession {
  /** A secret-free label for the Workers page and logs, e.g. `"wss://exec.example.com"`. */
  readonly label: string;
  /**
   * Sends one frame. Resolves once the transport has taken it (not when the
   * executor has it); rejects when the channel is gone. Frames go out in the
   * order of the calls.
   */
  readonly send: (frame: Uint8Array) => Promise<void>;
  /** The executor's frames, in order, each one whole. Ends when the channel does. */
  readonly frames: AsyncIterable<Uint8Array>;
  /** Settles once, when the channel ends for any reason. */
  readonly closed: Promise<TransportClose>;
  /** Closes the channel. Idempotent. */
  readonly close: (options?: {
    /** The transport's close code, when it has one. */
    readonly code?: number | string;
    /** Free text, safe to log. */
    readonly reason?: string;
  }) => Promise<void>;
  /** Bytes taken by `send` and not yet written to the network, for back-pressure. `0` when unknown. */
  readonly bufferedBytes: () => number;
  /**
   * Reopens the channel to the same executor, when the transport can (a
   * sticky route). Without it, @bunnery/jobs opens a new channel with
   * `open()`.
   */
  readonly reconnect?: () => Promise<DuplexSession>;
}

/** What `open` receives beyond the common call context. */
export interface ExecuteOpenContext extends ProviderCallContext {
  /** What the channel carries: job attempts, from a remote worker. */
  readonly kind: "job";
  /** The endpoint to open the channel to, from the target's `url` or `locate()`. */
  readonly endpoint: ExecuteEndpoint;
  /**
   * Headers to send with the request that opens the channel, when it opens
   * with one (a WebSocket upgrade): the target's own `headers`, the protocol
   * version, a fresh `bun-jobs-id` and its `bun-jobs-signature`. Signed for
   * this open alone: the executor refuses them after 300 s, or a second
   * time. A facet that opens no HTTP request ignores them.
   */
  readonly headers: Readonly<Record<string, string>>;
  /**
   * The target's TLS options, for a facet that dials TLS itself (a
   * WebSocket client). `ctx.fetch` already carries them for HTTP.
   */
  readonly tls?: {
    /** PEM certificate(s) to trust instead of the system's. */
    readonly ca?: string | readonly string[];
    /** The name to check the certificate against. */
    readonly serverName?: string;
    /** A client certificate, PEM, for mutual TLS. */
    readonly cert?: string;
    /** The client certificate's private key, PEM. */
    readonly key?: string;
  };
}

/**
 * What {@link ExecuteFacet.probe} found: whether the platform itself is up
 * (the function deployed, the service running), apart from the executor.
 */
export interface PlatformProbe {
  /** Whether the platform reports it up. */
  readonly ok: boolean;
  /** What it said, safe to log and to show on the Workers page. */
  readonly detail?: string;
  /** How long the probe took, in ms, when measured. */
  readonly latencyMs?: number;
}

/** What `send` receives beyond the common call context. */
export interface ExecuteCallContext extends ProviderCallContext {
  /** What the request carries: a job attempt, sent by a remote worker. */
  readonly kind: "job";
  /** The endpoint the request is addressed to, from the target's `url` or `locate()`. */
  readonly endpoint: ExecuteEndpoint;
  /**
   * The protocol operation, such as `"handshake"`, `"invoke"` or
   * `"cancel"`. For logs and routing only: never branch on it to change
   * what is sent.
   */
  readonly op: string;
}

/**
 * The execute facet, host side: carries a remote worker's requests to its
 * executor. Made by a provider's `execute(config, context)`, usually with
 * {@link exchangeTransport}.
 */
export interface ExecuteFacet {
  /** What the transport is and can do. Checked when the provider is configured. */
  readonly capabilities: TransportCapabilities;
  /**
   * Sends one request and returns the platform's response. Required for the
   * exchange shape.
   *
   * `request` is complete and **already signed**: its body must reach the
   * executor byte for byte, and its `bun-jobs-*` headers unchanged. Add the
   * platform's own headers (a token) and carry the bytes any way the
   * platform allows (an invoke API, a private network). The response is
   * verified before anything in it is believed, so a facet cannot change an
   * outcome, only fail to deliver one.
   *
   * Throw a `ProviderError` when the platform did not answer normally: its
   * kind says how the worker counts it. A non-2xx answer from the
   * *executor* (401, 404, 429, 5xx) is returned as the `Response`, not
   * thrown, so the worker applies the protocol's own rules to it.
   */
  readonly send?: (
    request: Request,
    context: ExecuteCallContext,
  ) => Promise<Response>;
  /**
   * Opens one session channel to the executor. Required for the session
   * shape, and refused on an exchange. @bunnery/jobs sends `hello` first,
   * and holds as many channels as the target's `sessions` says.
   *
   * Throw a `ProviderError` when the platform refused or could not be
   * reached: its kind says how the worker counts it.
   */
  readonly open?: (context: ExecuteOpenContext) => Promise<DuplexSession>;
  /**
   * Listens for executors dialling in, for a session whose direction is
   * `"reverse"`: yields one channel per executor connection, as it arrives,
   * and ends once `context.signal` aborts, closing the listener. The
   * executor sends `hello` first on each, and @bunnery/jobs verifies it
   * before anything else crosses.
   *
   * `context.endpoint.url` is the target's `listen` address and
   * `context.tls` its TLS; `context.headers` is empty. Throw a
   * `ProviderError` from the iterator when the address cannot be listened
   * on: the worker logs it and tries again.
   */
  readonly listen?: (
    context: ExecuteOpenContext,
  ) => AsyncIterable<DuplexSession>;
  /**
   * Asks the platform, not the executor, whether it is up: a control-plane
   * read such as a function's state. Called only when the target's
   * `health.probePlatform` is `true`, on its readiness interval; its answer
   * is shown on the Workers page and never decides where work goes.
   */
  readonly probe?: (context: ProviderCallContext) => Promise<PlatformProbe>;
  /**
   * Finds the endpoint, when the config names one rather than giving a URL:
   * a function's URL, a service's address. Optional: without it the
   * target's `url` is used. Called before the first request, and again after
   * a `misconfigured` `ProviderError`.
   */
  readonly locate?: (context: ProviderCallContext) => Promise<ExecuteEndpoint>;
  /**
   * The package entry of the runtime adapter or server the executor side
   * uses, e.g. `"@acme/bun-jobs-provider-acme/runtime"`, for the docs and the
   * UI. Informative only: the host never imports it.
   */
  readonly runtime?: string;
}

/** What {@link exchangeTransport} takes: the exchange's `send` and its limits; the rest is filled in. */
export interface ExchangeTransportOptions {
  /** Sends one already-signed request. See {@link ExecuteFacet.send}. */
  readonly send: (
    request: Request,
    context: ExecuteCallContext,
  ) => Promise<Response>;
  /** The binding id, e.g. `"http"` or `"lambda-invoke"`. */
  readonly binding: string;
  /** The longest one attempt may take on this path, in ms. */
  readonly maxDurationMs: number;
  /** The largest request it carries, in bytes. */
  readonly maxMessageBytes: number;
  /** Whether the executor can answer as a stream. Defaults to `false`. */
  readonly streaming?: boolean;
  /** Whether the path is encrypted end to end (TLS, loopback). Defaults to `false`. */
  readonly confidential?: boolean;
  /** The platform's in-flight cap, when known. */
  readonly maxConcurrency?: number;
  /** The shortest idle timeout on the path, in ms, when known. */
  readonly idleTimeoutMs?: number;
  /** Finds the endpoint. See {@link ExecuteFacet.locate}. */
  readonly locate?: (context: ProviderCallContext) => Promise<ExecuteEndpoint>;
  /** The executor side's package entry, informative. See {@link ExecuteFacet.runtime}. */
  readonly runtime?: string;
}

/**
 * Makes an exchange-shaped execute facet from a `send` and its limits,
 * filling the fields every request/response transport shares: forward,
 * ordered, reliable, flow-controlled, text, neither duplex nor resumable.
 *
 * ```ts
 * execute: (config) => exchangeTransport({
 *   binding: "acme-invoke",
 *   maxDurationMs: 15 * 60_000,
 *   maxMessageBytes: 6 * 1024 * 1024,
 *   confidential: true,
 *   send: async (request, ctx) => {
 *     request.headers.set("authorization", `Bearer ${config.token}`);
 *     return await ctx.fetch(request, { redirect: "manual", signal: ctx.signal });
 *   },
 * }),
 * ```
 *
 * @throws {ConfigError} when `send` is not a function, the binding is not
 *   1-32 lowercase letters, digits and dashes, or a limit is not a positive
 *   whole number.
 */
export function exchangeTransport(
  options: ExchangeTransportOptions,
): ExecuteFacet {
  if (typeof options !== "object" || options === null) {
    throw new ConfigError("exchangeTransport needs an options object");
  }
  const capabilities: TransportCapabilities = Object.freeze({
    binding: options.binding,
    shape: "exchange",
    direction: "forward",
    streaming: options.streaming ?? false,
    duplex: false,
    ordered: true,
    reliable: true,
    flowControl: true,
    maxFrameBytes: options.maxMessageBytes,
    maxMessageBytes: options.maxMessageBytes,
    encoding: "text",
    confidential: options.confidential ?? false,
    resumable: false,
    maxDurationMs: options.maxDurationMs,
    ...(options.maxConcurrency === undefined
      ? {}
      : { maxConcurrency: options.maxConcurrency }),
    ...(options.idleTimeoutMs === undefined
      ? {}
      : { idleTimeoutMs: options.idleTimeoutMs }),
  } satisfies TransportCapabilities);
  return checkExecuteFacet(
    undefined,
    Object.freeze({
      capabilities,
      send: options.send,
      ...(options.locate === undefined ? {} : { locate: options.locate }),
      ...(options.runtime === undefined ? {} : { runtime: options.runtime }),
    }),
  );
}

/** A malformed execute facet, as a `ConfigError` naming the provider. */
function malformed(
  identity: ProviderIdentity | undefined,
  what: string,
): ConfigError {
  return identity === undefined
    ? new ConfigError(`An execute facet ${what}`)
    : new ConfigError(
        `Compute provider ${identity.name}'s execute facet ${what}`,
        { provider: identity.name },
      );
}

/** Whether a value is a whole number of at least 1. */
function positiveWhole(value: number | undefined): boolean {
  return value !== undefined && Number.isSafeInteger(value) && value >= 1;
}

/**
 * The session shape's members: `open` when the worker dials (forward or
 * through a broker), `listen` when the executors dial in (reverse), never
 * both, and no `send`.
 */
function checkSessionMembers(
  identity: ProviderIdentity | undefined,
  candidate: Partial<ExecuteFacet>,
  capabilities: Partial<TransportCapabilities>,
): void {
  if (capabilities.direction === "reverse") {
    if (typeof candidate.listen !== "function") {
      throw malformed(
        identity,
        'has direction "reverse" (the executors dial in) and needs a listen function',
      );
    }
    if (candidate.open !== undefined) {
      throw malformed(
        identity,
        'has direction "reverse" and must not have open: the executors dial in, so the worker opens nothing',
      );
    }
  } else if (
    capabilities.direction !== "forward" &&
    capabilities.direction !== "brokered"
  ) {
    throw malformed(
      identity,
      'has shape "session", whose direction must be "forward", "reverse" or "brokered"',
    );
  } else if (candidate.listen !== undefined) {
    throw malformed(
      identity,
      `has direction "${capabilities.direction}" and must not have listen, which is for direction "reverse" (the executors dial in)`,
    );
  } else if (typeof candidate.open !== "function") {
    throw malformed(identity, 'has shape "session" and needs an open function');
  }
  if (candidate.send !== undefined) {
    throw malformed(
      identity,
      'has shape "session" and must not have send, an exchange member',
    );
  }
  if (capabilities.duplex !== true) {
    throw malformed(identity, 'has shape "session", which is duplex: true');
  }
}

/** A binding id's shape. */
const BINDING = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * Internal: the registration check. An exchange needs `send` and must not
 * have the session members; a session must not have `send`, and needs
 * `open` when it dials forward or through a broker, or `listen` when the
 * executors dial in. Every
 * capability is checked once, so a remote worker never meets a shape it
 * cannot read.
 *
 * @throws {ConfigError} naming the member at fault.
 */
export function checkExecuteFacet(
  /** The provider, for the message; `undefined` from {@link exchangeTransport}. */
  identity: ProviderIdentity | undefined,
  /**
   * What the definition's `execute` returned: its type says what it should
   * be, and a provider written in JavaScript can still answer anything.
   */
  facet: ExecuteFacet,
): ExecuteFacet {
  if (typeof facet !== "object" || facet === null) {
    throw malformed(identity, "must be an object");
  }
  const candidate: Partial<ExecuteFacet> = facet;
  const capabilities: Partial<TransportCapabilities> | undefined =
    candidate.capabilities;
  if (typeof capabilities !== "object" || capabilities === null) {
    throw malformed(identity, "needs capabilities");
  }
  if (capabilities.shape === "session") {
    checkSessionMembers(identity, candidate, capabilities);
  } else if (capabilities.shape === "exchange") {
    if (typeof candidate.send !== "function") {
      throw malformed(
        identity,
        'has shape "exchange" and needs a send function',
      );
    }
    for (const member of ["open", "listen"] as const) {
      if (Reflect.get(candidate, member) !== undefined) {
        throw malformed(
          identity,
          `has shape "exchange" and must not have ${member}, a session member`,
        );
      }
    }
    if (capabilities.direction !== "forward") {
      throw malformed(
        identity,
        'has shape "exchange", whose direction must be "forward"',
      );
    }
  } else {
    throw malformed(identity, 'needs a shape of "exchange" or "session"');
  }
  if (candidate.probe !== undefined && typeof candidate.probe !== "function") {
    throw malformed(identity, "has a probe that is not a function");
  }
  if (
    candidate.locate !== undefined &&
    typeof candidate.locate !== "function"
  ) {
    throw malformed(identity, "has a locate that is not a function");
  }
  if (
    candidate.runtime !== undefined &&
    typeof candidate.runtime !== "string"
  ) {
    throw malformed(identity, "has a runtime that is not a string");
  }
  if (
    typeof capabilities.binding !== "string" ||
    !BINDING.test(capabilities.binding)
  ) {
    throw malformed(
      identity,
      'needs a binding of 1-32 lowercase letters, digits and dashes, e.g. "http"',
    );
  }
  for (const flag of [
    "streaming",
    "duplex",
    "ordered",
    "reliable",
    "flowControl",
    "confidential",
    "resumable",
  ] as const) {
    if (typeof capabilities[flag] !== "boolean") {
      throw malformed(identity, `needs ${flag}, a boolean`);
    }
  }
  if (capabilities.encoding !== "text" && capabilities.encoding !== "binary") {
    throw malformed(identity, 'needs an encoding of "text" or "binary"');
  }
  for (const limit of [
    "maxFrameBytes",
    "maxMessageBytes",
    "maxDurationMs",
  ] as const) {
    if (!positiveWhole(capabilities[limit])) {
      throw malformed(identity, `needs ${limit}, a positive whole number`);
    }
  }
  for (const limit of ["maxConcurrency", "idleTimeoutMs"] as const) {
    if (
      capabilities[limit] !== undefined &&
      !positiveWhole(capabilities[limit])
    ) {
      throw malformed(
        identity,
        `has a ${limit} that is not a positive whole number`,
      );
    }
  }
  return facet;
}
