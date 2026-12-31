import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportClose,
} from "../../provider/index";
import { ProviderError } from "../../provider/index";
import { WS_CLOSE, WS_SUBPROTOCOL } from "./protocol";
import {
  readAbortReason,
  readAnswer,
  readLogValue,
  member,
  text,
} from "./read";

/**
 * The `ws` execute facet: a session over one WebSocket, dialled by the
 * worker with a signed upgrade. What `wsExecute` configures, and what a
 * remote worker given a `wss:`, `ws:` or `ws+unix:` url uses.
 */

/** The bytes a socket may hold unsent before `send` waits: 1 MiB. */
export const WS_MAX_BUFFERED_BYTES = 1_048_576;

/** No frame limit of its own: the executor's welcome narrows it. Held at 16 MiB. */
export const WS_MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** No session limit of its own: a session outlives any attempt. Held at 24 h. */
export const WS_MAX_DURATION_MS = 86_400_000;

/** Host names `ws:` is accepted for. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** How often a waiting `send` looks at the socket's buffer again, in ms. */
const DRAIN_POLL_MS = 5;

/** How long an upgrade may take before the open fails, in ms. */
const OPEN_TIMEOUT_MS = 15_000;

/** The facet's own settings, after validation. */
export interface WsFacetOptions {
  /** The executor's URL, when the facet should locate it (`wsExecute`); unset, the target's `url` is used. */
  readonly url?: URL;
  /** Headers set on every upgrade, lower-cased names, before the signed ones. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The bytes a socket may hold unsent before `send` waits. Default {@link WS_MAX_BUFFERED_BYTES}. */
  readonly maxBufferedBytes?: number;
}

/** The reason a URL is not a WebSocket endpoint, or `undefined` when it is one. */
export function wsUrlProblem(url: URL): string | undefined {
  if (
    url.protocol !== "wss:" &&
    url.protocol !== "ws:" &&
    url.protocol !== "ws+unix:"
  ) {
    return `url must be wss: (or ws: to a loopback address, or ws+unix: to a Unix socket), not ${url.protocol}`;
  }
  if (url.protocol === "ws:" && !LOOPBACK.test(url.hostname)) {
    return `url must be wss: unless it is a loopback address: ws: would send every job's data unencrypted to ${url.host}`;
  }
  if (
    url.protocol === "ws+unix:" &&
    (url.host !== "" || url.pathname === "/")
  ) {
    return `url must name the socket's path as ws+unix:///path/to.sock, not ${url.href}`;
  }
  if (url.username !== "" || url.password !== "") {
    return "url must not carry credentials: put a platform's own authentication in headers";
  }
  return undefined;
}

/** The first Bun whose WebSocket client checks a `wss:` certificate against `tls.serverName`. */
export const WSS_SERVER_NAME_MIN_BUN = "1.4.4";

/**
 * Why this Bun cannot honour `tls.serverName` on a `wss:` url, or
 * `undefined` when it can. Measured: the WebSocket client of Bun 1.4.2 and
 * 1.4.3 ignores `serverName` and checks the certificate against the URL's
 * host, so a worker pinned to a name would accept any certificate its CA
 * issued for the URL's address; 1.4.4 and later check the name, as `fetch`
 * always has. Decided by the version, not by a probe, like HTTP/3's.
 *
 * @param version the Bun to judge, default the one running.
 */
export function wssServerNameProblem(
  version: string = Bun.version,
): string | undefined {
  // The release a build belongs to: a canary's suffix would otherwise sort
  // it before its own release.
  const release = version.split(/[-+]/, 1)[0]!;
  return Bun.semver.order(release, WSS_SERVER_NAME_MIN_BUN) >= 0
    ? undefined
    : `tls.serverName on a wss: url needs Bun ${WSS_SERVER_NAME_MIN_BUN} or later, whose WebSocket client checks the executor's certificate against it, and this is Bun ${version}`;
}

/** An async queue of frames, read once in order: a socket's inbound side. Shared with `dialWebSocket`. */
export class Inbox {
  /** Frames not yet read. */
  readonly #items: Uint8Array[] = [];
  /** The reader waiting for the next frame, if one is. */
  #wake: (() => void) | undefined;
  /** Set once the socket has ended. */
  #ended = false;

  /** Queues one frame. */
  push(frame: Uint8Array): void {
    this.#items.push(frame);
    this.#wake?.();
  }

  /** Ends the queue: the reader sees the frames left, then the end. */
  end(): void {
    this.#ended = true;
    this.#wake?.();
  }

  /** The frames, in order, until the end. */
  async *frames(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
      } else if (this.#ended) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
        this.#wake = undefined;
      }
    }
  }
}

/** A failure to open, as the worker reads it: `transient`, so it dials again. */
function openFailed(
  url: string,
  detail: string,
  cause?: ErrorOptions["cause"],
): ProviderError {
  return new ProviderError(
    `the WebSocket to ${url} did not open: ${detail}`,
    "transient",
    cause === undefined ? undefined : { cause },
  );
}

/** What the executor's refusal of a signature says, for the worker's breaker. */
const SIGNATURE_REFUSALS: Readonly<Record<string, string>> = {
  SIGNATURE_MISSING:
    "something on the way removed the upgrade's signature headers",
  SIGNATURE_INVALID: "the two sides do not share the key",
  SIGNATURE_TIMESTAMP: "the two clocks are more than 300 seconds apart",
};

/** How long the second look at a refused upgrade may take, in ms. */
const REFUSAL_TIMEOUT_MS = 5_000;

/**
 * Asks `url` the upgrade again with `fetch`, and answers the `auth` error
 * its answer names when it refused the upgrade's signature; `undefined`
 * for anything else, which stays a transient failure to open.
 */
async function refusalOf(
  url: URL,
  headers: Readonly<Record<string, string>>,
  tls: BunFetchRequestInitTLS | undefined,
  signal: AbortSignal,
  label: string,
  detail: string,
): Promise<ProviderError | undefined> {
  if (headers["bun-jobs-signature"] === undefined) {
    return undefined;
  }
  const unix = url.protocol === "ws+unix:";
  const target = unix ? "http://localhost/" : url.href.replace(/^ws/, "http");
  try {
    const response = await fetch(target, {
      headers: {
        ...headers,
        upgrade: "websocket",
        connection: "Upgrade",
        "sec-websocket-version": "13",
        "sec-websocket-key": btoa(
          String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
        ),
        "sec-websocket-protocol": WS_SUBPROTOCOL,
      },
      redirect: "manual",
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(REFUSAL_TIMEOUT_MS),
      ]),
      ...(unix ? { unix: url.pathname } : {}),
      ...(tls === undefined ? {} : { tls }),
    });
    if (response.status !== 401) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    const problem = await response
      .json()
      .then(readAnswer)
      .catch(() => undefined);
    const code = text(member(problem, "code")) ?? "";
    const why = SIGNATURE_REFUSALS[code];
    if (why === undefined) {
      return undefined;
    }
    return new ProviderError(
      `the executor at ${label} refused the WebSocket upgrade (${code}): ${why}`,
      "auth",
      { status: 401, platformCode: code, cause: new Error(detail) },
    );
  } catch {
    return undefined;
  }
}

/** The TLS options Bun's WebSocket client takes, from the target's. */
function clientTls(
  tls: ExecuteOpenContext["tls"],
): BunFetchRequestInitTLS | undefined {
  if (tls === undefined) {
    return undefined;
  }
  return {
    ...(tls.ca === undefined
      ? {}
      : { ca: typeof tls.ca === "string" ? tls.ca : [...tls.ca] }),
    ...(tls.serverName === undefined ? {} : { serverName: tls.serverName }),
    ...(tls.cert === undefined ? {} : { cert: tls.cert }),
    ...(tls.key === undefined ? {} : { key: tls.key }),
  };
}

/** A secret-free label: the URL without its query. */
function labelOf(url: URL): string {
  return url.protocol === "ws+unix:"
    ? `ws+unix://${url.pathname}`
    : `${url.protocol}//${url.host}${url.pathname}`;
}

/** Opens one socket and resolves the session over it once the upgrade succeeds. */
async function openSocket(
  ctx: ExecuteOpenContext,
  options: WsFacetOptions,
): Promise<DuplexSession> {
  const url = new URL(ctx.endpoint.url);
  const label = ctx.endpoint.label ?? labelOf(url);
  const limit = options.maxBufferedBytes ?? WS_MAX_BUFFERED_BYTES;
  const headers: Record<string, string> = {
    ...options.headers,
    ...ctx.headers,
  };
  const tls = clientTls(ctx.tls);
  if (url.protocol === "wss:" && ctx.tls?.serverName !== undefined) {
    // A url a provider located is first seen here; the target's own url is
    // refused at setup, with the same words.
    const problem = wssServerNameProblem();
    if (problem !== undefined) {
      throw new ProviderError(problem, "misconfigured");
    }
  }
  if (ctx.signal.aborted) {
    throw ctx.signal.reason;
  }
  // Bun's client takes headers, protocols and tls in a second argument
  // object, beyond the DOM's constructor.
  const ws = new WebSocket(url.href, {
    headers,
    protocols: [WS_SUBPROTOCOL],
    ...(tls === undefined ? {} : { tls }),
  });
  const inbox = new Inbox();
  const encoder = new TextEncoder();
  let settle!: (close: TransportClose) => void;
  const closed = new Promise<TransportClose>((resolve) => {
    settle = resolve;
  });
  /** `ended` once the socket has closed; `failed` once a send threw on it. */
  const state = { ended: false, failed: false };
  let failure: string | undefined;
  ws.addEventListener("message", (event) => {
    const data = readLogValue(event.data);
    if (typeof data === "string") {
      inbox.push(encoder.encode(data));
    } else {
      // The binding carries text: a binary message is the executor's error.
      ws.close(4400, "binary message");
    }
  });
  ws.addEventListener("error", (event) => {
    const message = readLogValue(Reflect.get(event, "message"));
    failure = (typeof message === "string" && message) || "error";
  });
  ws.addEventListener("close", (event) => {
    state.ended = true;
    inbox.end();
    settle({
      clean: event.wasClean,
      code: event.code,
      ...(event.reason === "" ? {} : { reason: event.reason }),
    });
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(openFailed(label, `no upgrade within ${OPEN_TIMEOUT_MS}ms`));
    }, OPEN_TIMEOUT_MS);
    const abort = (): void => {
      clearTimeout(timer);
      ws.close();
      reject(readAbortReason(ctx.signal.reason));
    };
    ctx.signal.addEventListener("abort", abort, { once: true });
    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        ctx.signal.removeEventListener("abort", abort);
        if (ws.protocol !== WS_SUBPROTOCOL) {
          ws.close(4400, "subprotocol");
          reject(
            openFailed(
              label,
              `the server did not agree the ${WS_SUBPROTOCOL} subprotocol`,
            ),
          );
          return;
        }
        resolve();
      },
      { once: true },
    );
    void closed.then(async (close) => {
      clearTimeout(timer);
      ctx.signal.removeEventListener("abort", abort);
      if (ws.protocol !== "" || ctx.signal.aborted) {
        // Settled already: the socket opened first, or the abort said why.
        return;
      }
      const detail =
        failure ??
        `closed with ${String(close.code)} ${close.reason ?? ""}`.trim();
      // Bun's client does not say why an upgrade was refused (1.4.2 not even
      // the status), so the same upgrade is asked again with `fetch`, which
      // reads the answer. Its signature was refused, so it is not spent.
      reject(
        (await refusalOf(url, headers, tls, ctx.signal, label, detail)) ??
          openFailed(label, detail),
      );
    });
  });

  /** Waits while the socket holds more than `limit` bytes unsent. */
  const room = async (): Promise<void> => {
    while (!state.ended && ws.bufferedAmount > limit) {
      await Bun.sleep(DRAIN_POLL_MS);
    }
  };
  const textOf = new TextDecoder();
  let chain: Promise<void> = Promise.resolve();
  return {
    label,
    send: (frame) => {
      // In call order: each send waits for the one before it.
      const sent = chain.then(async () => {
        await room();
        if (state.failed || state.ended || ws.readyState !== WebSocket.OPEN) {
          throw new Error(`the WebSocket to ${label} is closed`);
        }
        try {
          ws.send(textOf.decode(frame));
        } catch (error) {
          // A frame that did not go has spent its place in the session's
          // sequence: nothing more may go on this socket, or the executor
          // would see a gap. The session resumes on another.
          state.failed = true;
          ws.close(WS_CLOSE.busy, "BUSY");
          throw error;
        }
      });
      chain = sent.catch(() => {});
      return sent;
    },
    frames: inbox.frames(),
    closed,
    close: async (close) => {
      if (state.ended) {
        return;
      }
      const code =
        typeof close?.code === "number" &&
        (close.code === 1000 || (close.code >= 3000 && close.code <= 4999))
          ? close.code
          : 1000;
      ws.close(code, close?.reason ?? "");
      await closed;
    },
    bufferedBytes: () => ws.bufferedAmount,
  };
}

/**
 * Builds the facet. An upgrade that fails (a refused connection, a `401`,
 * a timeout) is a `transient` `ProviderError`, so the worker dials again on
 * its own schedule; once open, the session's frames go one text message
 * each.
 */
export function wsFacet(options: WsFacetOptions = {}): ExecuteFacet {
  const { url } = options;
  return {
    capabilities: {
      binding: "ws",
      shape: "session",
      direction: "forward",
      streaming: true,
      duplex: true,
      ordered: true,
      reliable: true,
      flowControl: true,
      maxFrameBytes: WS_MAX_FRAME_BYTES,
      maxMessageBytes: WS_MAX_FRAME_BYTES,
      encoding: "text",
      // wss:, or ws: to a loopback address, or a Unix socket: the URL rules
      // allow nothing else.
      confidential: true,
      // A new socket to the same URL reaches the same executor when one
      // instance serves it, or a sticky route does.
      resumable: true,
      maxDurationMs: WS_MAX_DURATION_MS,
    },
    ...(url === undefined
      ? {}
      : {
          locate: async () => ({ url: url.href, label: labelOf(url) }),
        }),
    open: async (ctx) => await openSocket(ctx, options),
  };
}
