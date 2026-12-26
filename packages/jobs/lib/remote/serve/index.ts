/**
 * `@bunnery/jobs/remote/serve`: running a remote executor as a server of its
 * own, with the Bun behaviour a long job and a streamed answer need taken
 * care of.
 *
 * Bun only: it uses `Bun.serve`. An executor on a platform that hands it
 * requests (a Cloudflare Worker, a serverless function) keeps mounting
 * `createRemoteExecutor()`'s fetch handler directly.
 */

import type { RemoteExecutor } from "../executor/types";
import type { BunFile, Server } from "bun";
import process from "node:process";
import { ConfigError } from "../../shared/errors";

/** The server's certificate, for HTTPS. */
export interface ServeHttpTlsOptions {
  /** The PEM certificate chain, or a file holding it (`Bun.file("cert.pem")`). */
  cert: string | BunFile;
  /** The PEM private key, or a file holding it. Never commit one. */
  key: string | BunFile;
  /**
   * PEM certificate(s) of the CA that signs the workers' client
   * certificates. Set, the server requires mutual TLS: a connection without
   * a client certificate this CA signed is refused during the handshake.
   */
  ca?: string | string[];
  /** The key's passphrase, when it has one. */
  passphrase?: string;
}

/** Options for {@link serveHttp}. */
export interface ServeHttpOptions {
  /**
   * The port to listen on. Defaults to the `PORT` environment variable (what
   * Cloud Run, Fly and most platforms set), else `8080`. `0` lets the system
   * choose one; read it back from `port`.
   */
  port?: number;
  /** The address to listen on. Defaults to `"0.0.0.0"`, every interface. */
  hostname?: string;
  /** Serve HTTPS with this certificate. Unset, plain HTTP: put TLS in front of it, or keep it on a private network. */
  tls?: ServeHttpTlsOptions;
  /**
   * Where the executor is mounted: the path the workers' `url` names, e.g.
   * `"/bun-jobs"`. Defaults to `"/"`. Any other path is answered `404`, except
   * `/healthz` and `/readyz`, which are also answered at the server's root
   * for a platform's health checks.
   */
  path?: string;
}

/** A running executor server. */
export interface RemoteHttpServer {
  /** Where it listens, the mount path included: what a worker's `url` names (with the host it is reached by). */
  readonly url: URL;
  /** The port it listens on: the one the system chose when `port` was `0`. */
  readonly port: number;
  /** The Bun server underneath. */
  readonly server: Server<undefined>;
  /**
   * Stops listening. In-flight requests finish first unless `force`, which
   * also cuts open streams: their workers then re-attach or send again.
   */
  stop: (force?: boolean) => Promise<void>;
}

/** The port {@link serveHttp} uses when none is given and `PORT` is unset. */
const DEFAULT_PORT = 8080;

/** The paths answered at the root whatever the mount: the platform's probes. */
const ROOT_PROBES: ReadonlySet<string> = new Set(["/healthz", "/readyz"]);

/** A mount path, checked and without a trailing slash (`""` for the root). */
function mountOf(path: unknown): string {
  if (path === undefined) {
    return "";
  }
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    /[?#\s]/.test(path)
  ) {
    throw new ConfigError(
      `serveHttp(): path must be a path starting with "/", e.g. "/bun-jobs", not ${JSON.stringify(path)}`,
    );
  }
  return path.replace(/\/+$/, "");
}

/** The port to listen on: the option, else `PORT`, else {@link DEFAULT_PORT}. */
function portOf(port: unknown): number {
  const value =
    port ??
    (process.env.PORT === undefined || process.env.PORT === ""
      ? DEFAULT_PORT
      : Number(process.env.PORT));
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 65_535
  ) {
    throw new ConfigError(
      `serveHttp(): port must be a whole number from 0 to 65535${port === undefined ? " (read from the PORT environment variable)" : ""}, not ${JSON.stringify(port ?? process.env.PORT)}`,
    );
  }
  return value;
}

/** Checks `tls`, or a `ConfigError` naming what is wrong. */
function tlsOf(tls: unknown): ServeHttpTlsOptions | undefined {
  if (tls === undefined) {
    return undefined;
  }
  const value = tls as Partial<ServeHttpTlsOptions> | null;
  const material = (entry: unknown): boolean =>
    (typeof entry === "string" && entry.length > 0) || entry instanceof Blob;
  if (
    value === null ||
    typeof value !== "object" ||
    !material(value.cert) ||
    !material(value.key)
  ) {
    throw new ConfigError(
      "serveHttp(): tls must be { cert, key, ca?, passphrase? }, with cert and key as PEM strings or files",
    );
  }
  const { ca, passphrase } = value;
  if (
    ca !== undefined &&
    !(typeof ca === "string" && ca.length > 0) &&
    !(
      Array.isArray(ca) &&
      ca.length > 0 &&
      ca.every((entry) => typeof entry === "string" && entry.length > 0)
    )
  ) {
    throw new ConfigError(
      "serveHttp(): tls.ca must be a PEM string or a list of them: the CA that signs the workers' client certificates",
    );
  }
  if (passphrase !== undefined && typeof passphrase !== "string") {
    throw new ConfigError("serveHttp(): tls.passphrase must be a string");
  }
  return value as ServeHttpTlsOptions;
}

/**
 * Serves a remote executor over HTTP with `Bun.serve`: the handshake, unary
 * and streamed invokes, re-attachment, `cancel`, `status`, and `/healthz` and
 * `/readyz`.
 *
 * What it takes care of: every request the executor answers has Bun's idle
 * timer turned off (`server.timeout(request, 0)`), because a long job is a
 * silent request until its answer, and a stream may go quiet between
 * frames; and the executor's own answer writes a stream's first bytes at
 * once, which is what lets a worker's `fetch()` resolve. Its idle timer
 * still closes keep-alive connections nobody uses.
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { serveHttp } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, handlers });
 * const server = serveHttp(executor, { path: "/bun-jobs" });
 * console.log(`executor at ${server.url}`);
 * ```
 *
 * @throws {ConfigError} for an unusable option, before anything listens.
 */
export function serveHttp(
  // Only its fetch handler is called, so a wrapper around the executor's
  // handler serves too.
  executor: RemoteExecutor | ((request: Request) => Promise<Response>),
  options: ServeHttpOptions = {},
): RemoteHttpServer {
  if (typeof executor !== "function") {
    throw new ConfigError(
      "serveHttp(): the first argument is the executor createRemoteExecutor() returns",
    );
  }
  if (options === null || typeof options !== "object") {
    throw new ConfigError("serveHttp(): options must be an object");
  }
  const mount = mountOf(options.path);
  const port = portOf(options.port);
  const hostname = options.hostname ?? "0.0.0.0";
  if (typeof hostname !== "string" || hostname.length === 0) {
    throw new ConfigError("serveHttp(): hostname must be a non-empty string");
  }
  const tls = tlsOf(options.tls);

  const notFound = (): Response =>
    Response.json(
      {
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: `The remote executor is mounted at ${mount === "" ? "/" : mount}`,
      },
      {
        status: 404,
        headers: { "content-type": "application/problem+json" },
      },
    );

  const server = Bun.serve({
    port,
    hostname,
    ...(tls === undefined
      ? {}
      : {
          tls: {
            ...tls,
            ...(tls.ca === undefined
              ? {}
              : { requestCert: true, rejectUnauthorized: true }),
          },
        }),
    fetch(request, bunServer) {
      const { pathname } = new URL(request.url);
      const mounted =
        mount === "" ||
        pathname === mount ||
        pathname.startsWith(`${mount}/`) ||
        ROOT_PROBES.has(pathname);
      if (!mounted) {
        return notFound();
      }
      // Bun's idle timer cuts a quiet stream, and a pending GET; today it
      // spares a pending POST (oven-sh/bun#51770), which may change, so every
      // request the executor answers has it turned off.
      bunServer.timeout(request, 0);
      return executor(request);
    },
  });

  const shown =
    hostname === "0.0.0.0" || hostname === "::" ? "localhost" : hostname;
  const url = new URL(
    `${tls === undefined ? "http" : "https"}://${shown.includes(":") ? `[${shown}]` : shown}:${server.port}${mount === "" ? "/" : mount}`,
  );
  return {
    url,
    port: server.port ?? port,
    server,
    stop: (force = false) => server.stop(force),
  };
}
