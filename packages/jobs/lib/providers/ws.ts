import type { ComputeProvider, StandardSchemaV1 } from "../provider/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../provider/index";
import { WS_MAX_BUFFERED_BYTES, wsFacet, wsUrlProblem } from "./ws/facet";
import {
  WS_LISTEN_MAX_BUFFERED_BYTES,
  wsListenFacet,
  wsListenUrlProblem,
} from "./ws/listen";

/**
 * `wsExecute`: an execute provider that reaches a remote executor over one
 * WebSocket per session, opened with a signed upgrade. Built on the public
 * plugin API alone, like any third-party provider. A remote worker given a
 * `wss:`, `ws:` or `ws+unix:` url uses the same transport.
 */

/** What `wsExecute` takes. */
export interface WsExecuteConfig {
  /**
   * Where the executor is: `wss://worker.example.com/jobs`. `ws:` only to a
   * loopback address (`localhost`, `127.0.0.1`, `[::1]`); `ws+unix:///path`
   * for a Unix socket on this machine. No credentials in the URL: put a
   * platform's own authentication in `headers`.
   */
  url: string;
  /**
   * Headers set on every upgrade request: a platform's own authentication,
   * say. The protocol's own (`bun-jobs-protocol`, `bun-jobs-signature`,
   * `bun-jobs-id`) and the WebSocket handshake's (`sec-websocket-*`,
   * `upgrade`, `connection`) cannot be set. `authorization`,
   * `proxy-authorization`, `cookie` and `x-api-key` are redacted from what
   * the provider logs.
   */
  headers?: Record<string, string>;
  /**
   * The bytes a socket may hold unsent before the worker waits to send
   * more, from 16384 to 268435456. Default 1048576 (1 MiB). Bun's client
   * buffers without a limit, so this is what keeps a slow network from
   * growing the worker's memory.
   */
  maxBufferedBytes?: number;
}

/** Headers the provider may not set: the protocol's own, and the handshake's. */
const RESERVED = new Set([
  "bun-jobs-protocol",
  "bun-jobs-signature",
  "bun-jobs-id",
  "upgrade",
  "connection",
  "host",
]);

/** The bounds of `maxBufferedBytes`. */
const MIN_BUFFERED = 16_384;
const MAX_BUFFERED = 268_435_456;

/** One validation issue. */
function issue(
  message: string,
  path: string[] = [],
): StandardSchemaV1.FailureResult {
  return { issues: [{ message, path }] };
}

/** Checks the config, as a Standard Schema. */
function validate(input: unknown): StandardSchemaV1.Result<WsExecuteConfig> {
  if (typeof input !== "object" || input === null) {
    return issue(
      'wsExecute needs { url }, e.g. { url: "wss://worker.example.com/jobs" }',
    );
  }
  const config = input as Partial<WsExecuteConfig> & Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (
      key !== "url" &&
      key !== "headers" &&
      key !== "maxBufferedBytes" &&
      config[key] !== undefined
    ) {
      return issue(
        `wsExecute does not take ${key}: it takes url, headers, maxBufferedBytes`,
        [key],
      );
    }
  }
  if (typeof config.url !== "string" || config.url.length === 0) {
    return issue(
      'url is required: the remote executor\'s address, e.g. "wss://worker.example.com/jobs"',
      ["url"],
    );
  }
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    return issue(`url is not a URL: ${JSON.stringify(config.url)}`, ["url"]);
  }
  const problem = wsUrlProblem(url);
  if (problem !== undefined) {
    return issue(problem, ["url"]);
  }
  url.hash = "";
  const buffered = config.maxBufferedBytes;
  if (
    buffered !== undefined &&
    (typeof buffered !== "number" ||
      !Number.isInteger(buffered) ||
      buffered < MIN_BUFFERED ||
      buffered > MAX_BUFFERED)
  ) {
    return issue(
      `maxBufferedBytes must be a whole number from ${MIN_BUFFERED} to ${MAX_BUFFERED}, not ${JSON.stringify(buffered)}`,
      ["maxBufferedBytes"],
    );
  }
  const headers: Record<string, string> = {};
  if (config.headers !== undefined) {
    if (
      config.headers === null ||
      typeof config.headers !== "object" ||
      Array.isArray(config.headers)
    ) {
      return issue("headers must be an object of header names and values", [
        "headers",
      ]);
    }
    for (const [name, value] of Object.entries(config.headers)) {
      const lower = name.toLowerCase();
      if (RESERVED.has(lower) || lower.startsWith("sec-websocket-")) {
        return issue(`headers cannot set ${lower}: the worker writes it`, [
          "headers",
          name,
        ]);
      }
      if (typeof value !== "string") {
        return issue(`header ${lower} must be a string`, ["headers", name]);
      }
      headers[lower] = value;
    }
  }
  return {
    value: {
      url: url.href,
      headers,
      ...(buffered === undefined ? {} : { maxBufferedBytes: buffered }),
    },
  };
}

/**
 * An execute provider that reaches a remote executor over a WebSocket: one
 * socket per session, opened with the subprotocol `bun-jobs.v1` and an
 * upgrade signed like the handshake's `GET`, each session frame one text
 * message. A dropped socket is dialled again and the session resumed. The
 * binding is `ws`; the limits are the executor's own.
 *
 * Exported by `@bunnery/jobs/providers/ws`:
 *
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   provider: wsExecute({ url: "wss://media.example.com/jobs" }),
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * ```
 *
 * It does what a plain `{ url: "wss://…", secret }` endpoint does. Serve
 * the executor's side with `serveWebSocket` from
 * `@bunnery/jobs/remote/serve`.
 *
 * @throws {ConfigError} for a config it refuses: a URL that is not `wss:`
 *   (or `ws:` to a loopback address, or `ws+unix:`), one with credentials in
 *   it, a header the worker writes itself, or a `maxBufferedBytes` out of
 *   range.
 */
export const wsExecute: ComputeProvider<
  WsExecuteConfig,
  WsExecuteConfig,
  false,
  true
> = defineComputeProvider<WsExecuteConfig, WsExecuteConfig>({
  name: "@bunnery/jobs:ws",
  version: "0.1.0",
  kind: "ws",
  displayName: "WebSocket",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<WsExecuteConfig, WsExecuteConfig>(validate, {
    vendor: "bun-jobs",
  }),
  secrets: [
    "headers.authorization",
    "headers.proxy-authorization",
    "headers.cookie",
    "headers.x-api-key",
  ],
  describe: (config) => {
    const url = new URL(config.url);
    return {
      scheme: url.protocol.slice(0, -1),
      host: url.protocol === "ws+unix:" ? url.pathname : url.host,
    };
  },
  execute: (config) =>
    wsFacet({
      url: new URL(config.url),
      headers: config.headers ?? {},
      maxBufferedBytes: config.maxBufferedBytes ?? WS_MAX_BUFFERED_BYTES,
    }),
});

/** What `wsListen` takes. */
export interface WsListenConfig {
  /**
   * Where the worker listens for executors: `wss://0.0.0.0:8443/jobs`
   * with `tls`, `ws:` only on a loopback address, or `ws+unix:///path`
   * for executors on this machine. A string is the address alone.
   */
  listen: string | WsListenAddressConfig;
  /**
   * The bytes a socket may hold unsent before the worker waits to send
   * more, from 16384 to 268435456. Default 1048576 (1 MiB).
   */
  maxBufferedBytes?: number;
}

/** The address and certificate `wsListen` listens with. */
export interface WsListenAddressConfig {
  /** The address, as in {@link WsListenConfig.listen}. */
  url: string;
  /** The listener's certificate, for `wss:`. Read the key from the environment or a secret store; never commit one. */
  tls?: {
    /** The certificate chain, PEM. */
    cert: string;
    /** Its private key, PEM. */
    key: string;
    /** The certificates an executor's client certificate is checked against, PEM. */
    ca?: string | string[];
    /** Ask each executor for a client certificate, checked against `ca`. Default `false`. */
    requestCert?: boolean;
  };
}

/** Whether `value` is an object whose members can be read by name. */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/** The names of `value`'s own members that hold something other than `undefined`. */
function definedKeys(value: object): string[] {
  return Object.keys(value).filter(
    (key) => Reflect.get(value, key) !== undefined,
  );
}

/** Whether `value` is a list of strings. */
function isTextList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

/** Checks `wsListen`'s config, as a Standard Schema. */
function validateListen(
  input: unknown,
): StandardSchemaV1.Result<WsListenConfig> {
  if (!isRecord(input)) {
    return issue(
      'wsListen needs { listen }, e.g. { listen: "wss://0.0.0.0:8443/jobs" }',
    );
  }
  const config = input;
  for (const key of definedKeys(config)) {
    if (key !== "listen" && key !== "maxBufferedBytes") {
      return issue(
        `wsListen does not take ${key}: it takes listen, maxBufferedBytes`,
        [key],
      );
    }
  }
  const raw = "listen" in config ? config.listen : undefined;
  const address = typeof raw === "string" ? { url: raw } : raw;
  if (
    !isRecord(address) ||
    !("url" in address) ||
    typeof address.url !== "string" ||
    address.url.length === 0
  ) {
    return issue(
      'listen is required: where the worker listens, e.g. "wss://0.0.0.0:8443/jobs" or { url, tls }',
      ["listen"],
    );
  }
  for (const key of definedKeys(address)) {
    if (key !== "url" && key !== "tls") {
      return issue(`listen does not take ${key}: it takes url, tls`, [
        "listen",
        key,
      ]);
    }
  }
  let url: URL;
  try {
    url = new URL(address.url);
  } catch {
    return issue(`listen is not a URL: ${JSON.stringify(address.url)}`, [
      "listen",
    ]);
  }
  const given = "tls" in address ? address.tls : undefined;
  if (given !== undefined && !isRecord(given)) {
    return issue("listen.tls needs cert and key, PEM text", ["listen", "tls"]);
  }
  const cert = given !== undefined && "cert" in given ? given.cert : undefined;
  const key = given !== undefined && "key" in given ? given.key : undefined;
  if (
    given !== undefined &&
    (typeof cert !== "string" || typeof key !== "string")
  ) {
    return issue("listen.tls needs cert and key, PEM text", ["listen", "tls"]);
  }
  const ca = given !== undefined && "ca" in given ? given.ca : undefined;
  if (ca !== undefined && typeof ca !== "string" && !isTextList(ca)) {
    return issue("listen.tls.ca must be PEM text or a list of it", [
      "listen",
      "tls",
      "ca",
    ]);
  }
  const requestCert =
    given !== undefined && "requestCert" in given
      ? given.requestCert
      : undefined;
  if (requestCert !== undefined && typeof requestCert !== "boolean") {
    return issue("listen.tls.requestCert must be true or false", [
      "listen",
      "tls",
      "requestCert",
    ]);
  }
  const tls: WsListenAddressConfig["tls"] =
    given === undefined || typeof cert !== "string" || typeof key !== "string"
      ? undefined
      : {
          cert,
          key,
          ...(ca === undefined
            ? {}
            : { ca: typeof ca === "string" ? ca : [...ca] }),
          ...(requestCert === undefined ? {} : { requestCert }),
        };
  const problem = wsListenUrlProblem(url, tls);
  if (problem !== undefined) {
    return issue(problem, ["listen"]);
  }
  url.hash = "";
  const buffered =
    "maxBufferedBytes" in config ? config.maxBufferedBytes : undefined;
  if (
    buffered !== undefined &&
    (typeof buffered !== "number" ||
      !Number.isInteger(buffered) ||
      buffered < MIN_BUFFERED ||
      buffered > MAX_BUFFERED)
  ) {
    return issue(
      `maxBufferedBytes must be a whole number from ${MIN_BUFFERED} to ${MAX_BUFFERED}, not ${JSON.stringify(buffered)}`,
      ["maxBufferedBytes"],
    );
  }
  return {
    value: {
      listen: { url: url.href, ...(tls === undefined ? {} : { tls }) },
      ...(buffered === undefined ? {} : { maxBufferedBytes: buffered }),
    },
  };
}

/**
 * An execute provider for executors that dial in: the worker listens with
 * `Bun.serve`, and each executor that connects opens one session on a
 * WebSocket of its own, with the subprotocol `bun-jobs.v1`. Its first
 * frame, the executor's signed `hello`, is checked before anything else
 * crosses. The binding is `ws-reverse`.
 *
 * Exported by `@bunnery/jobs/providers/ws`:
 *
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   provider: wsListen({
 *     listen: { url: "wss://0.0.0.0:8443/jobs", tls: { cert, key } },
 *   }),
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * ```
 *
 * It does what a plain `{ listen: "wss://…", secret }` target does, which
 * also takes `executors` and `advertise`. Executors dial in with
 * `dialWebSocket` from `@bunnery/jobs/remote/serve`.
 *
 * @throws {ConfigError} for a config it refuses: an address that is not
 *   `wss:` (or `ws:` on a loopback address, or `ws+unix:`), `wss:` without
 *   `tls`, or a `maxBufferedBytes` out of range.
 */
export const wsListen: ComputeProvider<
  WsListenConfig,
  WsListenConfig,
  false,
  true
> = defineComputeProvider<WsListenConfig, WsListenConfig>({
  name: "@bunnery/jobs:ws-reverse",
  version: "0.1.0",
  kind: "ws-reverse",
  displayName: "WebSocket (executors dial in)",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<WsListenConfig, WsListenConfig>(validateListen, {
    vendor: "bun-jobs",
  }),
  secrets: ["listen.tls.key"],
  describe: (config) => {
    const address =
      typeof config.listen === "string"
        ? { url: config.listen }
        : config.listen;
    const url = new URL(address.url);
    return {
      scheme: url.protocol.slice(0, -1),
      host: url.protocol === "ws+unix:" ? url.pathname : url.host,
    };
  },
  execute: (config) =>
    wsListenFacet({
      listen:
        typeof config.listen === "string"
          ? { url: config.listen }
          : config.listen,
      maxBufferedBytes: config.maxBufferedBytes ?? WS_LISTEN_MAX_BUFFERED_BYTES,
    }),
});
