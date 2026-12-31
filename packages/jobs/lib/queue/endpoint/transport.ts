/**
 * How an `"endpoint"` target's requests reach the executor: through an
 * execute facet. A plain `url` uses the built-in `https` facet; a
 * `provider` brings its own. The target signs every request before the
 * facet sees it and verifies every answer after, so the facet only moves
 * bytes.
 *
 * Internal. Bun only.
 */

import type { ConfiguredProvider } from "../../provider/define";
import type {
  DuplexSession,
  ExecuteCallContext,
  ExecuteEndpoint,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportCapabilities,
} from "../../provider/execute";
import type { Logger } from "../../shared/logger";
import type { RemoteTlsOptions } from "./target";
import type { DatagramResetTokens } from "../../remote/protocol/datagram";
import { DATAGRAM_RESET } from "../../remote/protocol/datagram";
import { readError } from "@bunnery/common/contract";
import { executeReadiness, providerSecrets } from "../../provider/configure";
import { providerCallContext } from "../../provider/context";
import { ProviderError } from "../../provider/errors";
import { redactDetail, redactingLogger } from "../../provider/redact";
import { warnUnmappedThrow } from "../../provider/version";
import { httpsFacet, isLoopback } from "../../providers/https/facet";
import { wsFacet } from "../../providers/ws/facet";
import { tcpFacet } from "../../providers/tcp/facet";
import { udpFacet } from "../../providers/udp/facet";
import { isUdpUrl, parseUdpUrl } from "../../providers/udp/socket";
import { tcpListenFacet } from "../../providers/tcp/listen";
import { udpListenFacet } from "../../providers/udp/listen";
import { parseTcpUrl } from "../../providers/tcp/socket";
import { wsListenFacet } from "../../providers/ws/listen";
import { ConfigError } from "../../shared/errors";
import type { SseFacetOptions } from "./sse";
import { sseFacet } from "./sse";

/** How much two limits may differ before the worker says so. */
const LIMIT_TOLERANCE = 0.1;

/** Where the transport sends, once known. */
export interface LocatedEndpoint {
  /** The URL, parsed. */
  url: URL;
  /** What the record and the logs show: the endpoint's label, else the URL's origin. */
  label: string;
}

/** A provider's failure, as the attempt reads it: retry, or refuse and open the breaker. */
export interface TransportFailure {
  /** `"retry"` counts toward the breaker unless `busy`; `"refused"` opens it at once. */
  kind: "retry" | "refused";
  /** The platform's status, when it gave one. */
  status: number | null;
  /** The provider error's code, e.g. `PROVIDER_AUTH`. */
  problem: string;
  /** What went wrong, for the log and the error. */
  reason: string;
  /** Retried and never counted: the platform throttled. */
  busy?: boolean;
  /** The platform's own wait before a retry, in ms. */
  retryAfterMs?: number;
  /** What the facet threw, read as an `Error`; `undefined` when nothing was thrown. */
  cause: Error | undefined;
}

/** Thrown by {@link EndpointTransport.exchange} when the facet failed to deliver. */
export class TransportFailed extends Error {
  /** How the attempt treats it. */
  readonly failure: TransportFailure;

  constructor(
    /** How the attempt treats it. */
    failure: TransportFailure,
  ) {
    super(failure.reason);
    this.failure = failure;
  }
}

/** One request, before it is signed into a `Request`. */
export interface ExchangeRequest {
  /** `GET` for the handshake, `POST` otherwise. */
  method: "GET" | "POST";
  /** Every header, the protocol's and the target's. */
  headers: Record<string, string>;
  /** The signed body, when there is one. */
  body?: string;
  /** Query parameters added to the endpoint's URL, such as a re-attach's `stream`. */
  search?: Readonly<Record<string, string>>;
  /** Aborts the request: the attempt's signal and its deadline. */
  signal: AbortSignal;
}

/** A transport error made to read as a sentence. */
function messageOf<TError>(error: TError): string {
  return readError(error).message;
}

/** The schemes the built-in `tcp` facet dials. */
const TCP_SCHEMES: ReadonlySet<string> = new Set(["tcp+tls:", "tcp:", "unix:"]);

/** Whether a URL is one the `tcp` facet dials: `tcp+tls:`, `tcp:` or `unix:`. */
export function isTcpUrl(url: URL): boolean {
  return TCP_SCHEMES.has(url.protocol);
}

/**
 * What the record and the logs call an endpoint: its origin, or for a
 * `tcp` URL (which has none) its scheme and host and port, or its path.
 */
export function endpointOrigin(url: URL): string {
  if (isUdpUrl(url)) {
    const parsed = parseUdpUrl(url);
    return parsed.ok ? parsed.endpoint.label : url.protocol;
  }
  if (!isTcpUrl(url)) {
    return url.origin;
  }
  const parsed = parseTcpUrl(url);
  return parsed.ok ? parsed.endpoint.label : url.protocol;
}

/**
 * Checks an endpoint's URL: `http:` and `ws:` only to a loopback address,
 * and never credentials in it. A `tcp:` URL needs no loopback: its frames
 * are sealed.
 */
function checkUrl(url: URL, from: string): void {
  if (isUdpUrl(url)) {
    const parsed = parseUdpUrl(url);
    if (!parsed.ok) {
      throw new ConfigError(
        `${from} is not a usable udp URL: ${parsed.reason}`,
        { target: "endpoint" },
      );
    }
    return;
  }
  if (isTcpUrl(url)) {
    const parsed = parseTcpUrl(url);
    if (!parsed.ok) {
      throw new ConfigError(
        `${from} is not a usable tcp URL: ${parsed.reason}`,
        {
          target: "endpoint",
        },
      );
    }
    return;
  }
  if (
    (url.protocol === "http:" || url.protocol === "ws:") &&
    !isLoopback(url)
  ) {
    throw new ConfigError(
      `${from} must be encrypted unless it is a loopback address: ${url.protocol} would send every job's data unencrypted to ${url.host}`,
      { target: "endpoint", host: url.host },
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError(
      `${from} must not carry credentials: put a platform's own authentication in its headers`,
      { target: "endpoint" },
    );
  }
}

/**
 * The global `fetch`, with the target's `tls` (a private CA, a server name,
 * a client certificate) and its HTTP version added to every call. The
 * global one alone when the target sets neither.
 */
function fetchWithTls(
  tls: Readonly<RemoteTlsOptions> | undefined,
  httpVersion: "1.1" | "2" | "3" = "1.1",
): typeof fetch {
  if (tls === undefined && httpVersion === "1.1") {
    return globalThis.fetch;
  }
  // Built once: every call adds the same members.
  const extra: { tls?: RemoteTlsOptions; protocol?: "http2" | "http3" } = {};
  if (tls !== undefined) {
    extra.tls = {
      ...tls,
      ...(Array.isArray(tls.ca) ? { ca: [...tls.ca] } : {}),
    };
  }
  if (httpVersion !== "1.1") {
    extra.protocol = httpVersion === "2" ? "http2" : "http3";
  }
  const bound: typeof fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) =>
      globalThis.fetch(input, { ...init, ...extra }),
    { preconnect: globalThis.fetch.preconnect },
  );
  return bound;
}

/**
 * One target's transport: the facet, the endpoint it sends to, and the
 * mapping of the facet's failures onto the attempt's rules.
 */
export class EndpointTransport {
  /** The configured provider, when the target was given one. */
  readonly #provider: ConfiguredProvider | undefined;
  /** The facet in use, once known: the built-in one at once, a provider's once its config is ready. */
  #facet: ExecuteFacet | undefined;
  /** The target's own URL, when it gave one. */
  readonly #url: URL | undefined;
  /** The endpoint, once located. */
  #located: LocatedEndpoint | undefined;
  /** A `locate()` in progress, shared. */
  #locating: Promise<LocatedEndpoint> | undefined;
  /** Where warnings go. */
  readonly #logger: Logger;
  /** Whether the limits' disagreement was logged, so it is said once. */
  #warned = false;
  /** Whether a `conflict` was logged, so it is said once. */
  #conflicted = false;
  /** The target's `tls`, applied to every `fetch` a facet makes through its context. */
  readonly #fetch: typeof fetch;
  /** The target's `tls` as given, for a session facet that dials itself. */
  readonly #tls: Readonly<RemoteTlsOptions> | undefined;
  /** Signs the headers of a channel's opening request. */
  readonly #openHeaders: () => Promise<Record<string, string>>;
  /** Set once the `sse` binding was given up for `http-stream`: why. */
  #fellBack: string | undefined;
  /** Told once the `sse` binding is given up. */
  #onFallBack: ((reason: string) => void) | undefined;
  /** Computes a connection id's stateless-reset token with the worker's key, for a listening datagram facet. */
  #resetTokens: DatagramResetTokens | undefined;

  constructor(
    /** The target's URL, if it gave one. */
    url: URL | undefined,
    /** The target's provider, if it gave one. */
    provider: ConfiguredProvider | undefined,
    /** The worker's logger. */
    logger: Logger,
    /** The target's TLS settings, when it gave some. */
    tls?: Readonly<RemoteTlsOptions>,
    /** Signs the headers of a channel's opening request, fresh for each open. */
    openHeaders: () => Promise<Record<string, string>> = async () => ({}),
    /** The record's name for the address, when `url` is where the worker listens rather than its origin. */
    label?: string,
    /** Whether the worker listens for executors: a plain `url` is then the built-in WebSocket or TCP listener's address. */
    listens = false,
    /** The `sse` binding's signer and verifier, when the target asks for that binding. */
    sse?: Omit<SseFacetOptions, "elsewhere">,
    /** The HTTP version of the requests the target's `fetch` makes; `"1.1"` leaves `fetch` its default. */
    httpVersion: "1.1" | "2" | "3" = "1.1",
  ) {
    this.#openHeaders = openHeaders;
    this.#url = url;
    this.#provider = provider;
    this.#fetch = fetchWithTls(tls, httpVersion);
    this.#tls = tls;
    this.#logger = logger;
    if (provider === undefined) {
      // A plain url: the built-in facet of its scheme, as `httpsExecute`,
      // `wsExecute` or `tcpExecute` builds it; a plain listen, the built-in
      // WebSocket or TCP listener.
      const tcp =
        url === undefined || !isTcpUrl(url) ? undefined : parseTcpUrl(url);
      const udp =
        url === undefined || !isUdpUrl(url) ? undefined : parseUdpUrl(url);
      this.#facet = listens
        ? tcp?.ok === true
          ? tcpListenFacet({ endpoint: tcp.endpoint })
          : udp?.ok === true
            ? udpListenFacet({ endpoint: udp.endpoint })
            : wsListenFacet()
        : sse !== undefined
          ? sseFacet({
              ...sse,
              elsewhere: (reason) => this.#fallBack(reason),
            })
          : tcp?.ok === true
            ? tcpFacet({ endpoint: tcp.endpoint })
            : udp?.ok === true
              ? udpFacet({ endpoint: udp.endpoint })
              : url !== undefined && url.protocol.startsWith("ws")
                ? wsFacet()
                : httpsFacet();
    } else {
      this.#facet = executeReadiness(provider.execute!).settled();
    }
    if (url !== undefined && this.#facet?.locate === undefined) {
      this.#located = { url, label: label ?? endpointOrigin(url) };
    }
  }

  /** The record's name for the endpoint: its label, else its URL's origin, once known. */
  label(): string | undefined {
    return (
      this.#located?.label ??
      (this.#url === undefined ? undefined : endpointOrigin(this.#url))
    );
  }

  /**
   * Gives the `sse` binding up for `http-stream`, once: a session's request
   * reached an instance that does not hold the session, so the host has
   * several and its sessions cannot work. From here on {@link sessions} is
   * `false`, and what the sessions carried is settled over plain HTTP.
   */
  #fallBack(reason: string): void {
    if (this.#fellBack !== undefined) {
      return;
    }
    this.#fellBack = reason;
    this.#facet = httpsFacet();
    this.#logger.warn(
      `The remote executor at ${this.name()} cannot hold sse sessions: ${reason}. The worker uses http-stream instead. The sse binding needs one executor instance, or routing that keeps a session's requests on one`,
      { endpoint: this.name(), binding: "sse" },
    );
    this.#onFallBack?.(reason);
  }

  /**
   * Gives a listening datagram facet the worker's reset tokens: what its
   * `welcome` carries and what it answers an unknown connection id with.
   */
  resetTokens(tokens: DatagramResetTokens): void {
    this.#resetTokens = tokens;
  }

  /** Tells `listener` once the `sse` binding is given up for `http-stream`. */
  onFallBack(listener: (reason: string) => void): void {
    this.#onFallBack = listener;
  }

  /** Why the `sse` binding was given up, once it was. */
  fellBack(): string | undefined {
    return this.#fellBack;
  }

  /** The endpoint as messages name it: {@link label}, else the provider that will locate it. */
  name(): string {
    return (
      this.label() ??
      `behind provider ${this.#provider?.provider.name ?? "https"}`
    );
  }

  /** The facet's shape, settling the facet first: a {@link TransportFailed} when it cannot be. */
  async shape(): Promise<"exchange" | "session"> {
    const facet = await this.#ready();
    return facet.capabilities.shape === "session" ? "session" : "exchange";
  }

  /** Whether the facet carries sessions (`shape: "session"`), once known. */
  sessions(): boolean {
    return this.#facet?.capabilities.shape === "session";
  }

  /**
   * Opens one session through the facet's `open()`. A throw is a
   * {@link TransportFailed}, as `exchange`'s is; an abort rethrows its reason.
   */
  async open(signal: AbortSignal): Promise<DuplexSession> {
    const endpoint = await this.endpoint(signal);
    const facet = await this.#ready();
    if (typeof facet.open !== "function") {
      throw new TransportFailed({
        kind: "refused",
        status: null,
        problem: "PROVIDER_MISCONFIGURED",
        reason: "its provider's execute facet has no open()",
        cause: undefined,
      });
    }
    try {
      return await facet.open({
        ...this.#context(signal),
        kind: "job",
        endpoint: { url: endpoint.url.href, label: endpoint.label },
        headers: await this.#openHeaders(),
        ...(this.#tls === undefined ? {} : { tls: this.#tls }),
      } satisfies ExecuteOpenContext);
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      throw this.#failure(error, "open");
    }
  }

  /**
   * Listens for executors through a reverse facet's `listen()`: one channel
   * per connection, ending when `signal` aborts. A facet that has none, or
   * whose config is unusable, throws a {@link TransportFailed} from the
   * iterator.
   */
  async *listen(signal: AbortSignal): AsyncGenerator<DuplexSession> {
    const facet = await this.#ready();
    const endpoint = this.#located ?? (await this.endpoint(signal));
    if (typeof facet.listen !== "function") {
      throw new TransportFailed({
        kind: "refused",
        status: null,
        problem: "PROVIDER_MISCONFIGURED",
        reason: "its provider's execute facet has no listen()",
        cause: undefined,
      });
    }
    try {
      yield* facet.listen({
        ...this.#context(signal),
        kind: "job",
        endpoint: { url: endpoint.url.href, label: endpoint.label },
        headers: {},
        ...(this.#tls === undefined ? {} : { tls: this.#tls }),
        ...(this.#resetTokens === undefined
          ? {}
          : { [DATAGRAM_RESET]: this.#resetTokens }),
      } satisfies ExecuteOpenContext);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      throw this.#failure(error, "listen");
    }
  }

  /** The binding the facet declares, once known. */
  binding(): string {
    return this.#facet?.capabilities.binding ?? "http";
  }

  /** Whether the facet can carry a streamed answer: it declares `streaming`. */
  streams(): boolean {
    return this.#facet?.capabilities.streaming === true;
  }

  /**
   * Asks the platform itself whether it is up, through the facet's
   * `probe()`: its answer with the time it took, or `undefined` when the
   * facet has none or is not ready. A probe that throws is `ok: false`,
   * with its message.
   */
  async probe(signal: AbortSignal): Promise<
    | {
        /** Whether the platform reports itself up. */
        ok: boolean;
        /** What it said. */
        detail?: string;
        /** How long the probe took, in ms. */
        latencyMs?: number;
      }
    | undefined
  > {
    const probe = this.#facet?.probe;
    if (typeof probe !== "function") {
      return undefined;
    }
    const started = performance.now();
    // What the record shows is redacted of the provider's secrets.
    const secrets =
      this.#provider === undefined ? [] : providerSecrets(this.#provider);
    try {
      const answer = await probe(
        this.#context(AbortSignal.any([signal, AbortSignal.timeout(10_000)])),
      );
      return {
        ok: answer?.ok === true,
        ...(typeof answer?.detail === "string"
          ? { detail: redactDetail(answer.detail, secrets) }
          : {}),
        latencyMs:
          typeof answer?.latencyMs === "number"
            ? answer.latencyMs
            : Math.round(performance.now() - started),
      };
    } catch (error) {
      return {
        ok: false,
        detail: redactDetail(
          error instanceof Error ? error.message : String(error),
          secrets,
        ),
        latencyMs: Math.round(performance.now() - started),
      };
    }
  }

  /** The facet's capabilities, once known. */
  capabilities(): TransportCapabilities | undefined {
    return this.#facet?.capabilities;
  }

  /** The facet, waiting for a provider's config when it is still validating. */
  async #ready(): Promise<ExecuteFacet> {
    if (this.#facet !== undefined) {
      return this.#facet;
    }
    try {
      this.#facet = await executeReadiness(this.#provider!.execute!).settle();
    } catch (error) {
      throw new TransportFailed({
        kind: "refused",
        status: null,
        problem: "PROVIDER_MISCONFIGURED",
        reason: `its provider ${this.#provider!.provider.name} has no usable config: ${messageOf(error)}`,
        cause: readError(error),
      });
    }
    if (this.#url !== undefined && this.#facet.locate !== undefined) {
      throw new TransportFailed({
        kind: "refused",
        status: null,
        problem: "PROVIDER_MISCONFIGURED",
        reason: `its provider ${this.#provider!.provider.name} finds the endpoint itself, and the target gives a url too: give one or the other`,
        cause: undefined,
      });
    }
    return this.#facet;
  }

  /** The endpoint, locating it first when the facet can. */
  async endpoint(signal: AbortSignal): Promise<LocatedEndpoint> {
    if (this.#located !== undefined) {
      return this.#located;
    }
    const facet = await this.#ready();
    if (facet.locate === undefined) {
      if (this.#url === undefined) {
        throw new TransportFailed({
          kind: "refused",
          status: null,
          problem: "PROVIDER_MISCONFIGURED",
          reason: `its provider ${this.#provider?.provider.name ?? ""} cannot find the endpoint (it has no locate), and the target gives no url`,
          cause: undefined,
        });
      }
      this.#located = { url: this.#url, label: endpointOrigin(this.#url) };
      return this.#located;
    }
    const locate = facet.locate;
    this.#locating ??= (async () => {
      let found: ExecuteEndpoint;
      try {
        found = await locate(this.#context(signal));
      } catch (error) {
        throw this.#failure(error, "locate");
      }
      let url: URL;
      try {
        url = new URL(found.url);
        checkUrl(url, "the endpoint its provider located");
      } catch (error) {
        throw new TransportFailed({
          kind: "refused",
          status: null,
          problem: "PROVIDER_MISCONFIGURED",
          reason: `its provider located an endpoint it cannot use: ${messageOf(error)}`,
          cause: readError(error),
        });
      }
      url.hash = "";
      this.#located = {
        url,
        label:
          typeof found.label === "string" && found.label.length > 0
            ? found.label
            : endpointOrigin(url),
      };
      return this.#located;
    })().finally(() => {
      this.#locating = undefined;
    });
    return await this.#locating;
  }

  /**
   * Sends one signed request through the facet. Resolves with whatever the
   * executor answered; throws {@link TransportFailed} when the facet could
   * not deliver it, and the signal's reason when it aborted.
   */
  async exchange(op: string, request: ExchangeRequest): Promise<Response> {
    const endpoint = await this.endpoint(request.signal);
    const facet = await this.#ready();
    let href = endpoint.url.href;
    if (request.search !== undefined) {
      const url = new URL(href);
      for (const [name, value] of Object.entries(request.search)) {
        url.searchParams.set(name, value);
      }
      href = url.href;
    }
    const signed = new Request(href, {
      method: request.method,
      headers: request.headers,
      redirect: "manual",
      signal: request.signal,
      ...(request.body === undefined ? {} : { body: request.body }),
    });
    try {
      return await facet.send!(signed, {
        ...this.#context(request.signal),
        kind: "job",
        endpoint: { url: endpoint.url.href, label: endpoint.label },
        op,
      } satisfies ExecuteCallContext);
    } catch (error) {
      if (request.signal.aborted) {
        throw request.signal.reason;
      }
      throw this.#failure(error, op);
    }
  }

  /**
   * The smaller of each limit, the executor's and the transport's, with one
   * `warn` per target when the transport's is more than 10% below the
   * executor's: the executor promises more than the path between them can
   * carry.
   */
  reconcile(executor: {
    /** The executor's `maxDurationMs`. */
    maxDurationMs: number;
    /** The executor's `maxBodyBytes`. */
    maxBodyBytes: number;
  }): {
    /** The longest one invoke may run, in ms. */
    maxDurationMs: number;
    /** The largest request body, in bytes. */
    maxBodyBytes: number;
  } {
    const capabilities = this.#facet?.capabilities;
    if (capabilities === undefined) {
      return executor;
    }
    const maxDurationMs = Math.min(
      executor.maxDurationMs,
      capabilities.maxDurationMs,
    );
    const maxBodyBytes = Math.min(
      executor.maxBodyBytes,
      capabilities.maxMessageBytes,
    );
    const below = (transport: number, remote: number): boolean =>
      transport < remote * (1 - LIMIT_TOLERANCE);
    // On udp and udp-reverse the transport's message bound is the worker's
    // own `maxMessageBytes`, and serveUdp and dialUdp advertise their
    // ceiling: a smaller one is the worker's choice, not a path that cannot
    // carry it.
    const bodyBelow =
      capabilities.binding !== "udp" &&
      capabilities.binding !== "udp-reverse" &&
      below(capabilities.maxMessageBytes, executor.maxBodyBytes);
    if (
      !this.#warned &&
      (below(capabilities.maxDurationMs, executor.maxDurationMs) || bodyBelow)
    ) {
      this.#warned = true;
      this.#logger.warn(
        `The remote executor at ${this.name()} advertises limits its transport (${capabilities.binding}) cannot carry: the worker uses the smaller of each`,
        {
          endpoint: this.name(),
          binding: capabilities.binding,
          executor: {
            maxDurationMs: executor.maxDurationMs,
            maxBodyBytes: executor.maxBodyBytes,
          },
          transport: {
            maxDurationMs: capabilities.maxDurationMs,
            maxMessageBytes: capabilities.maxMessageBytes,
          },
        },
      );
    }
    return { maxDurationMs, maxBodyBytes };
  }

  /** The platform's in-flight cap, when the facet declares one. */
  maxConcurrency(): number | undefined {
    return this.#facet?.capabilities.maxConcurrency;
  }

  /** A call context for the facet: the signal, a redacting logger, the global `fetch`. */
  #context(signal: AbortSignal) {
    const logger =
      this.#provider === undefined
        ? this.#logger
        : redactingLogger(
            this.#logger.child({ provider: this.#provider.provider.name }),
            providerSecrets(this.#provider),
          );
    return providerCallContext(signal, logger, this.#fetch);
  }

  /** What a facet's throw means for the attempt. */
  #failure<TError>(error: TError, op: string): TransportFailed {
    if (error instanceof TransportFailed) {
      return error;
    }
    const provider = this.#provider?.provider;
    const own = provider === undefined;
    const name = provider?.name ?? "https";
    if (!(error instanceof ProviderError)) {
      if (provider !== undefined) {
        warnUnmappedThrow(provider, this.#logger, error);
      }
      return new TransportFailed({
        kind: "retry",
        status: null,
        problem: "PROVIDER_TRANSIENT",
        reason: own
          ? `the request failed: ${messageOf(error)}`
          : `its provider ${name} failed to ${op === "locate" ? "locate the endpoint" : `send the ${op}`}: ${messageOf(error)}`,
        cause: readError(error),
      });
    }
    // The built-in facet's message is already the sentence the attempt
    // reports; a provider's is prefixed with who said it.
    const reason = own
      ? error.message
      : `its provider ${name} reported ${error.code}${error.platformCode === undefined ? "" : ` (${error.platformCode})`}: ${error.message}`;
    const base = {
      status: error.status ?? null,
      problem: error.code,
      reason,
      cause: readError(own && error.cause !== undefined ? error.cause : error),
    };
    switch (error.kind) {
      case "auth":
        return new TransportFailed({ kind: "refused", ...base });
      case "misconfigured":
        // Located again on the next try: the endpoint may have moved.
        if (this.#facet?.locate !== undefined) {
          this.#located = undefined;
        }
        return new TransportFailed({ kind: "refused", ...base });
      case "throttled":
        return new TransportFailed({
          kind: "retry",
          ...base,
          busy: true,
          ...(error.retryAfterMs === undefined
            ? {}
            : { retryAfterMs: error.retryAfterMs }),
        });
      case "quota":
        return new TransportFailed({
          kind: "retry",
          ...base,
          ...(error.retryAfterMs === undefined
            ? {}
            : { retryAfterMs: error.retryAfterMs }),
        });
      case "conflict":
        if (!this.#conflicted) {
          this.#conflicted = true;
          this.#logger.error(
            `Compute provider ${name} reported a conflict while sending a remote worker's ${op}: an execute facet should never see one, so this is a provider bug. It is retried as a transport failure`,
            { provider: name, op },
          );
        }
        return new TransportFailed({ kind: "retry", ...base });
      default:
        return new TransportFailed({ kind: "retry", ...base });
    }
  }
}
