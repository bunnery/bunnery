import type { ComputeProvider, StandardSchemaV1 } from "../provider/index";
import type { TcpTlsOptions } from "./tcp/facet";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../provider/index";
import { tcpFacet } from "./tcp/facet";
import { parseTcpUrl } from "./tcp/socket";

export type { TcpTlsOptions } from "./tcp/facet";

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

/** Whether a value is a string, or a non-empty list of strings. */
function pems(value: unknown): boolean {
  return (
    typeof value === "string" ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.every((entry) => typeof entry === "string"))
  );
}

/** Checks the config, as a Standard Schema. */
function validate(input: unknown): StandardSchemaV1.Result<TcpExecuteConfig> {
  if (typeof input !== "object" || input === null) {
    return issue(
      'tcpExecute needs { url }, e.g. { url: "tcp+tls://exec.internal:7443" }',
    );
  }
  const config = input as Partial<TcpExecuteConfig> & Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (key !== "url" && key !== "tls" && config[key] !== undefined) {
      return issue(`tcpExecute does not take ${key}: it takes url, tls`, [key]);
    }
  }
  if (typeof config.url !== "string" || config.url.length === 0) {
    return issue(
      'url is required: the remote executor\'s address, e.g. "tcp+tls://exec.internal:7443"',
      ["url"],
    );
  }
  const parsed = parseTcpUrl(config.url);
  if (!parsed.ok) {
    return issue(`url ${parsed.reason}`, ["url"]);
  }
  const tls = config.tls;
  if (tls !== undefined) {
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
    if (tls.ca !== undefined && !pems(tls.ca)) {
      return issue("tls.ca must be a PEM string or a list of them", [
        "tls",
        "ca",
      ]);
    }
    for (const key of ["serverName", "cert", "key"] as const) {
      if (tls[key] !== undefined && typeof tls[key] !== "string") {
        return issue(`tls.${key} must be a string`, ["tls", key]);
      }
    }
    if ((tls.cert === undefined) !== (tls.key === undefined)) {
      return issue("tls.cert and tls.key go together", ["tls"]);
    }
  }
  return {
    value: {
      url: config.url,
      ...(tls === undefined
        ? {}
        : {
            tls: {
              ...tls,
              ...(Array.isArray(tls.ca) ? { ca: [...tls.ca] } : {}),
            },
          }),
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
