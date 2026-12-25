import type { ComputeProvider, StandardSchemaV1 } from "../provider/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../provider/index";
import { httpsFacet, isLoopback } from "./https/facet";

/**
 * `httpsExecute`: an execute provider that reaches a remote executor over
 * HTTPS, one signed request per call. Built on the public plugin API alone,
 * like any third-party provider. A remote worker given a plain `url` uses
 * the same transport.
 */

/** What `httpsExecute` takes. */
export interface HttpsExecuteConfig {
  /**
   * Where the executor is: `https://worker.example.com/jobs`. `http:` only to
   * a loopback address (`localhost`, `127.0.0.1`, `[::1]`). No credentials in
   * the URL: put a platform's own authentication in `headers`.
   */
  url: string;
  /**
   * Headers set on every request: a platform's own authentication, say. The
   * protocol's own (`bun-jobs-protocol`, `bun-jobs-signature`, `bun-jobs-id`),
   * `content-type` and `content-length` cannot be set. `authorization`,
   * `proxy-authorization`, `cookie` and `x-api-key` are redacted from what
   * the provider logs.
   */
  headers?: Record<string, string>;
}

/** Headers the provider may not set: the protocol's own, and the body's. */
const RESERVED = new Set([
  "bun-jobs-protocol",
  "bun-jobs-signature",
  "bun-jobs-id",
  "content-type",
  "content-length",
]);

/** One validation issue. */
function issue(
  message: string,
  path: string[] = [],
): StandardSchemaV1.FailureResult {
  return { issues: [{ message, path }] };
}

/** Checks the config, as a Standard Schema. */
function validate(input: unknown): StandardSchemaV1.Result<HttpsExecuteConfig> {
  if (typeof input !== "object" || input === null) {
    return issue(
      'httpsExecute needs { url }, e.g. { url: "https://worker.example.com/jobs" }',
    );
  }
  const config = input as Partial<HttpsExecuteConfig> & Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (key !== "url" && key !== "headers" && config[key] !== undefined) {
      return issue(`httpsExecute does not take ${key}: it takes url, headers`, [
        key,
      ]);
    }
  }
  if (typeof config.url !== "string" || config.url.length === 0) {
    return issue(
      'url is required: the remote executor\'s address, e.g. "https://worker.example.com/jobs"',
      ["url"],
    );
  }
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    return issue(`url is not a URL: ${JSON.stringify(config.url)}`, ["url"]);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return issue(
      `url must be https: (or http: to a loopback address), not ${url.protocol}`,
      ["url"],
    );
  }
  if (url.protocol === "http:" && !isLoopback(url)) {
    return issue(
      `url must be https: unless it is a loopback address: http: would send every job's data unencrypted to ${url.host}`,
      ["url"],
    );
  }
  if (url.username !== "" || url.password !== "") {
    return issue(
      "url must not carry credentials: put a platform's own authentication in headers",
      ["url"],
    );
  }
  url.hash = "";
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
      if (RESERVED.has(lower)) {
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
  // Normalised: the URL without a fragment, header names lower-cased.
  return { value: { url: url.href, headers } };
}

/**
 * An execute provider that reaches a remote executor over HTTPS: each
 * request the worker signs is sent with `fetch`, and its answer returned for
 * the worker to verify. The binding is `http`; the limits are the
 * executor's own.
 *
 * Exported by `@bunnery/jobs/providers/https`:
 *
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   provider: httpsExecute({
 *     url: "https://media.example.com/jobs",
 *     headers: { authorization: `Bearer ${process.env.PLATFORM_TOKEN}` },
 *   }),
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * ```
 *
 * It does what a plain `{ url, secret }` endpoint does, and is listed by the
 * management API's `GET /providers` like any configured provider.
 *
 * @throws {ConfigError} for a config it refuses: a URL that is not `https:`
 *   (or `http:` to a loopback address), one with credentials in it, or a
 *   header the worker writes itself.
 */
export const httpsExecute: ComputeProvider<
  HttpsExecuteConfig,
  HttpsExecuteConfig,
  false,
  true
> = defineComputeProvider<HttpsExecuteConfig, HttpsExecuteConfig>({
  name: "@bunnery/jobs:https",
  version: "0.1.0",
  kind: "https",
  displayName: "HTTPS",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<HttpsExecuteConfig, HttpsExecuteConfig>(validate, {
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
    return { scheme: url.protocol.slice(0, -1), host: url.host };
  },
  execute: (config) =>
    httpsFacet({ url: new URL(config.url), headers: config.headers ?? {} }),
});
