import type { ComputeProvider, StandardSchemaV1 } from "../provider/index";
import type { TcpTlsOptions } from "./tcp/facet";
import type { TcpListenTlsOptions } from "./tcp/listen";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../provider/index";
import { tcpFacet } from "./tcp/facet";
import { tcpListenFacet } from "./tcp/listen";
import { parseTcpUrl } from "./tcp/socket";

export type { TcpTlsOptions } from "./tcp/facet";
export type { TcpListenTlsOptions } from "./tcp/listen";

/**
 * `tcpExecute`: an execute provider that reaches a remote executor over a
 * TCP, TLS or Unix-socket session, binary frames behind a length. Built on
 * the public plugin API alone, like any third-party provider. A remote
 * worker given a `tcp+tls:`, `tcp:` or `unix:` URL uses the same transport.
 */

/** What `tcpExecute` takes. */
export interface TcpExecuteConfig {
  /**
   * Where the executor is: `tcp+tls://exec.internal:7443` (TLS),
   * `tcp://10.0.0.5:7443` (plain TCP: every frame after the handshake is
   * sealed with AES-256-GCM, unless the host is a loopback address) or
   * `unix:///run/executor.sock`. A port left out is 7443. No credentials,
   * path, query or fragment.
   */
  url: string;
  /** TLS for a `tcp+tls:` URL: a private CA, the name to check, a client certificate. Refused for the other schemes. */
  tls?: TcpTlsOptions;
}

/** One validation issue. */
function issue(
  message: string,
  path: string[] = [],
): StandardSchemaV1.FailureResult {
  return { issues: [{ message, path }] };
}

/** Whether a value is a string. */
function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** Whether a value is unset or a string. */
function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

/** Whether a value is a string, or a non-empty list of strings. */
function isPems(value: unknown): value is string | readonly string[] {
  return (
    typeof value === "string" ||
    (Array.isArray(value) && value.length > 0 && value.every(isString))
  );
}

/** A PEM string or list as the config keeps it: a list copied. */
function pemsCopy(value: string | readonly string[]): string | string[] {
  return typeof value === "string" ? value : [...value];
}

/** Checks the config, as a Standard Schema. */
function validate(input: unknown): StandardSchemaV1.Result<TcpExecuteConfig> {
  if (typeof input !== "object" || input === null) {
    return issue(
      'tcpExecute needs { url }, e.g. { url: "tcp+tls://exec.internal:7443" }',
    );
  }
  for (const key of Object.keys(input)) {
    if (
      key !== "url" &&
      key !== "tls" &&
      Reflect.get(input, key) !== undefined
    ) {
      return issue(`tcpExecute does not take ${key}: it takes url, tls`, [key]);
    }
  }
  const url = "url" in input ? input.url : undefined;
  if (typeof url !== "string" || url.length === 0) {
    return issue(
      'url is required: the remote executor\'s address, e.g. "tcp+tls://exec.internal:7443"',
      ["url"],
    );
  }
  const parsed = parseTcpUrl(url);
  if (!parsed.ok) {
    return issue(`url ${parsed.reason}`, ["url"]);
  }
  const tls = "tls" in input ? input.tls : undefined;
  if (tls === undefined) {
    return { value: { url } };
  }
  if (tls === null || typeof tls !== "object" || Array.isArray(tls)) {
    return issue("tls must be { ca?, serverName?, cert?, key? }", ["tls"]);
  }
  if (parsed.endpoint.scheme !== "tcp+tls") {
    return issue(
      `tls applies to a tcp+tls: URL only, and this one is ${parsed.endpoint.scheme}:`,
      ["tls"],
    );
  }
  for (const key of Object.keys(tls)) {
    if (!["ca", "serverName", "cert", "key"].includes(key)) {
      return issue(
        `tls does not take ${key}: it takes ca, serverName, cert, key`,
        ["tls", key],
      );
    }
  }
  const ca = "ca" in tls ? tls.ca : undefined;
  if (ca !== undefined && !isPems(ca)) {
    return issue("tls.ca must be a PEM string or a list of them", [
      "tls",
      "ca",
    ]);
  }
  const serverName = "serverName" in tls ? tls.serverName : undefined;
  if (!isOptionalString(serverName)) {
    return issue("tls.serverName must be a string", ["tls", "serverName"]);
  }
  const cert = "cert" in tls ? tls.cert : undefined;
  if (!isOptionalString(cert)) {
    return issue("tls.cert must be a string", ["tls", "cert"]);
  }
  const key = "key" in tls ? tls.key : undefined;
  if (!isOptionalString(key)) {
    return issue("tls.key must be a string", ["tls", "key"]);
  }
  if ((cert === undefined) !== (key === undefined)) {
    return issue("tls.cert and tls.key go together", ["tls"]);
  }
  return {
    value: {
      url,
      tls: {
        ...(ca === undefined ? {} : { ca: pemsCopy(ca) }),
        ...(serverName === undefined ? {} : { serverName }),
        ...(cert === undefined ? {} : { cert }),
        ...(key === undefined ? {} : { key }),
      },
    },
  };
}

/**
 * An execute provider that reaches a remote executor over one long-lived
 * TCP, TLS or Unix-socket connection per session: the worker sends job
 * attempts and the executor answers with progress, logs and outcomes on the
 * same channel. The binding is `tcp`; the executor is served with
 * `serveTcp()` from `@bunnery/jobs/remote/serve`, or any executor that
 * speaks the protocol's binary frames.
 *
 * Exported by `@bunnery/jobs/providers/tcp`:
 *
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   provider: tcpExecute({
 *     url: "tcp+tls://media.internal:7443",
 *     tls: { ca: process.env.MEDIA_CA },
 *   }),
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * ```
 *
 * It does what a plain `{ url: "tcp+tls://…", secret }` endpoint does, and is
 * listed by the management API's `GET /providers` like any configured
 * provider.
 *
 * @throws {ConfigError} for a config it refuses: a URL that is not
 *   `tcp+tls:`, `tcp:` or `unix:`, one with credentials or a path, or `tls`
 *   on a URL that is not `tcp+tls:`.
 */
export const tcpExecute: ComputeProvider<
  TcpExecuteConfig,
  TcpExecuteConfig,
  false,
  true
> = defineComputeProvider<TcpExecuteConfig, TcpExecuteConfig>({
  name: "@bunnery/jobs:tcp",
  version: "0.1.0",
  kind: "tcp",
  displayName: "TCP",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<TcpExecuteConfig, TcpExecuteConfig>(validate, {
    vendor: "bun-jobs",
  }),
  secrets: ["tls.key"],
  describe: (config): Record<string, string> => {
    const parsed = parseTcpUrl(config.url);
    return parsed.ok
      ? {
          scheme: parsed.endpoint.scheme,
          endpoint: parsed.endpoint.label,
          sealed: parsed.endpoint.confidential ? "no" : "yes",
        }
      : {};
  },
  execute: (config) => {
    const parsed = parseTcpUrl(config.url);
    if (!parsed.ok) {
      throw new TypeError(`tcpExecute: url ${parsed.reason}`);
    }
    return tcpFacet({
      endpoint: parsed.endpoint,
      url: config.url,
      ...(config.tls === undefined ? {} : { tls: config.tls }),
    });
  },
});

/** What `tcpListen` takes. */
export interface TcpListenConfig {
  /**
   * Where the worker listens: `tcp+tls://0.0.0.0:7443` (TLS, which needs
   * `tls`), `tcp://0.0.0.0:7443` (plain TCP: every frame after the
   * handshake is sealed with AES-256-GCM, unless the address is a loopback
   * one) or `unix:///run/worker.sock`. A port left out is 7443. The target
   * then names no `listen` of its own.
   */
  url: string;
  /** The certificate the executors verify, and mutual TLS: required for a `tcp+tls:` URL, refused for the other schemes. */
  tls?: TcpListenTlsOptions;
  /**
   * The most bytes one connection queues for the network before its
   * session is ended: an executor that reads slower than the worker sends.
   * Default 4 MiB (`4_194_304`), at least 64 KiB.
   */
  maxBufferedBytes?: number;
  /**
   * The largest frame accepted from an executor, in bytes; a length above
   * it closes the connection. Default 16 MiB (`16_777_216`), at least 64 KiB.
   */
  maxFrameBytes?: number;
}

/** The keys `tcpListen` takes. */
const LISTEN_KEYS = ["url", "tls", "maxBufferedBytes", "maxFrameBytes"];

/** Checks a byte bound, or says what is wrong with it. */
function checkBytes(
  value: unknown,
  key: string,
  max: number,
): StandardSchemaV1.FailureResult | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 64 * 1024 ||
    value > max
  ) {
    return issue(
      `${key} must be a whole number of bytes from 65536 to ${max}, not ${JSON.stringify(value)}`,
      [key],
    );
  }
  return undefined;
}

/** Checks `tcpListen`'s config, as a Standard Schema. */
function validateListen(
  input: unknown,
): StandardSchemaV1.Result<TcpListenConfig> {
  if (typeof input !== "object" || input === null) {
    return issue(
      'tcpListen needs { url }, e.g. { url: "tcp+tls://0.0.0.0:7443", tls: { cert, key } }',
    );
  }
  for (const key of Object.keys(input)) {
    if (!LISTEN_KEYS.includes(key) && Reflect.get(input, key) !== undefined) {
      return issue(
        `tcpListen does not take ${key}: it takes ${LISTEN_KEYS.join(", ")}`,
        [key],
      );
    }
  }
  const url = "url" in input ? input.url : undefined;
  if (typeof url !== "string" || url.length === 0) {
    return issue(
      'url is required: the address to listen on, e.g. "tcp+tls://0.0.0.0:7443"',
      ["url"],
    );
  }
  const parsed = parseTcpUrl(url);
  if (!parsed.ok) {
    return issue(`url ${parsed.reason}`, ["url"]);
  }
  const given = "tls" in input ? input.tls : undefined;
  if (given === undefined && parsed.endpoint.scheme === "tcp+tls") {
    return issue(
      "tls is required on a tcp+tls: URL: the certificate the executors verify, { cert, key }",
      ["tls"],
    );
  }
  let tls: TcpListenTlsOptions | undefined;
  if (given !== undefined) {
    if (given === null || typeof given !== "object" || Array.isArray(given)) {
      return issue("tls must be { cert, key, ca?, requestCert? }", ["tls"]);
    }
    if (parsed.endpoint.scheme !== "tcp+tls") {
      return issue(
        `tls applies to a tcp+tls: URL only, and this one is ${parsed.endpoint.scheme}:`,
        ["tls"],
      );
    }
    for (const key of Object.keys(given)) {
      if (!["cert", "key", "ca", "requestCert"].includes(key)) {
        return issue(
          `tls does not take ${key}: it takes cert, key, ca, requestCert`,
          ["tls", key],
        );
      }
    }
    const cert = "cert" in given ? given.cert : undefined;
    if (typeof cert !== "string" || cert.length === 0) {
      return issue("tls.cert is required: PEM text", ["tls", "cert"]);
    }
    const key = "key" in given ? given.key : undefined;
    if (typeof key !== "string" || key.length === 0) {
      return issue("tls.key is required: PEM text", ["tls", "key"]);
    }
    const ca = "ca" in given ? given.ca : undefined;
    if (ca !== undefined && !isPems(ca)) {
      return issue("tls.ca must be a PEM string or a list of them", [
        "tls",
        "ca",
      ]);
    }
    const requestCert = "requestCert" in given ? given.requestCert : undefined;
    if (requestCert !== undefined && typeof requestCert !== "boolean") {
      return issue("tls.requestCert must be true or false", [
        "tls",
        "requestCert",
      ]);
    }
    tls = {
      cert,
      key,
      ...(ca === undefined ? {} : { ca: pemsCopy(ca) }),
      ...(requestCert === undefined ? {} : { requestCert }),
    };
  }
  const maxBufferedBytes =
    "maxBufferedBytes" in input ? input.maxBufferedBytes : undefined;
  const maxFrameBytes =
    "maxFrameBytes" in input ? input.maxFrameBytes : undefined;
  const bounds =
    checkBytes(maxBufferedBytes, "maxBufferedBytes", Number.MAX_SAFE_INTEGER) ??
    checkBytes(maxFrameBytes, "maxFrameBytes", 0xff_ff_ff_ff);
  if (bounds !== undefined) {
    return bounds;
  }
  return {
    value: {
      url,
      ...(tls === undefined ? {} : { tls }),
      ...(typeof maxBufferedBytes === "number" ? { maxBufferedBytes } : {}),
      ...(typeof maxFrameBytes === "number" ? { maxFrameBytes } : {}),
    },
  };
}

/**
 * An execute provider for a worker that listens: each remote executor dials
 * the worker over TCP, TLS or a Unix socket, for an executor with no inbound
 * path (behind NAT, a worker pool with ingress off). One connection is one
 * session, carrying binary frames behind a length exactly as `tcpExecute`'s
 * do; the binding is `tcp-reverse`.
 *
 * Exported by `@bunnery/jobs/providers/tcp`:
 *
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   provider: tcpListen({
 *     url: "tcp+tls://0.0.0.0:7443",
 *     tls: { cert: process.env.WORKER_CERT!, key: process.env.WORKER_KEY! },
 *   }),
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * ```
 *
 * It does what a plain `{ listen: "tcp+tls://…", secret }` target does,
 * which also takes `executors` and `advertise`. The worker claims only as
 * many jobs as the connected executors have room for, and none while none
 * is connected.
 *
 * @throws {ConfigError} for a config it refuses: a URL that is not
 *   `tcp+tls:`, `tcp:` or `unix:`, `tcp+tls:` without `tls`, `tls` on a URL
 *   that is not `tcp+tls:`, `tls` without `cert` and `key`, or a byte bound
 *   under 64 KiB.
 */
export const tcpListen: ComputeProvider<
  TcpListenConfig,
  TcpListenConfig,
  false,
  true
> = defineComputeProvider<TcpListenConfig, TcpListenConfig>({
  name: "@bunnery/jobs:tcp-reverse",
  version: "0.1.0",
  kind: "tcp-reverse",
  displayName: "TCP (executors dial in)",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<TcpListenConfig, TcpListenConfig>(validateListen, {
    vendor: "bun-jobs",
  }),
  secrets: ["tls.key"],
  describe: (config): Record<string, string> => {
    const parsed = parseTcpUrl(config.url);
    return parsed.ok
      ? {
          scheme: parsed.endpoint.scheme,
          listen: parsed.endpoint.label,
          sealed: parsed.endpoint.confidential ? "no" : "yes",
        }
      : {};
  },
  execute: (config) => {
    const parsed = parseTcpUrl(config.url);
    if (!parsed.ok) {
      throw new TypeError(`tcpListen: url ${parsed.reason}`);
    }
    return tcpListenFacet({
      endpoint: parsed.endpoint,
      url: config.url,
      ...(config.tls === undefined ? {} : { tls: config.tls }),
      ...(config.maxBufferedBytes === undefined
        ? {}
        : { maxBufferedBytes: config.maxBufferedBytes }),
      ...(config.maxFrameBytes === undefined
        ? {}
        : { maxFrameBytes: config.maxFrameBytes }),
    });
  },
});
