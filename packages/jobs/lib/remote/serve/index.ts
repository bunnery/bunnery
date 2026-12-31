/**
 * `@bunnery/jobs/remote/serve`: running a remote executor as a server of its
 * own, with the Bun behaviour a long job and a streamed answer need taken
 * care of.
 *
 * `serveHttp` serves HTTP; `serveTcp` serves sessions over TCP, TLS or a
 * Unix socket; `serveUdp` over UDP, experimental.
 *
 * Bun only: it uses `Bun.serve` and `Bun.listen`. An executor on a platform that hands it
 * requests (a Cloudflare Worker, a serverless function) keeps mounting
 * `createRemoteExecutor()`'s fetch handler directly. `dialWebSocket`,
 * `dialTcp` and `dialUdp` turn it round, for an executor no worker can
 * reach: each dials a worker that listens.
 */

import type { RemoteExecutor } from "../executor/types";
import type { BunFile, Server } from "bun";
import { ConfigError } from "../../shared/errors";
import { mountOf, portOf, ROOT_PROBES, tlsOf } from "./options";

export type { RemoteDialer } from "./dialer";
export type { DialTcpOptions } from "./dialTcp";
export { dialTcp } from "./dialTcp";
export type { DialUdpOptions } from "./dialUdp";
export { dialUdp } from "./dialUdp";
export type { DialWebSocketOptions } from "./dialWebSocket";
export { dialWebSocket } from "./dialWebSocket";
export type { RemoteWebSocketServer, ServeWebSocketOptions } from "./websocket";
export { serveWebSocket } from "./websocket";

export { type RemoteTcpServer, serveTcp, type ServeTcpOptions } from "./tcp";
export { type RemoteUdpServer, serveUdp, type ServeUdpOptions } from "./udp";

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
  /**
   * Also serve HTTP/2 on the same port. Experimental, as Bun marks its
   * HTTP/2 server. Default `false`.
   *
   * With `tls`, a client that offers HTTP/2 gets it and any other gets
   * HTTP/1.1: what a worker's `httpVersion: "2"` needs. Without `tls`, a
   * client that opens with HTTP/2 directly (prior knowledge, h2c) gets
   * HTTP/2 in clear, and HTTP/1.1 is still answered on the port: for an h2c
   * front end such as Cloud Run's end-to-end HTTP/2, never for a worker,
   * whose `fetch` does not speak h2c.
   *
   * With `http3` as well, the TCP port answers HTTP/2 and HTTP/1.1 and the
   * UDP port answers HTTP/3, each request on the version its client chose.
   */
  http2?: boolean;
  /**
   * Also serve HTTP/3 (QUIC, over UDP) on the same port number: what a
   * worker's `httpVersion: "3"` needs. Experimental, as Bun marks its
   * HTTP/3 server. Default `false`. Needs `tls`, since HTTP/3 is always
   * encrypted: refused without it.
   *
   * The TCP port still answers HTTP/1.1 (and HTTP/2 with `http2`), and its
   * answers carry Bun's `Alt-Svc` header naming the HTTP/3 port. The path to
   * the executor must carry UDP to that port for an HTTP/3 request to
   * arrive.
   */
  http3?: boolean;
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
  const mount = mountOf(options.path, "serveHttp()");
  const port = portOf(options.port, "serveHttp()", DEFAULT_PORT);
  const hostname = options.hostname ?? "0.0.0.0";
  if (typeof hostname !== "string" || hostname.length === 0) {
    throw new ConfigError("serveHttp(): hostname must be a non-empty string");
  }
  const tls = tlsOf(options.tls, "serveHttp()");
  if (options.http2 !== undefined && typeof options.http2 !== "boolean") {
    throw new ConfigError("serveHttp(): http2 must be true or false");
  }
  const http2 = options.http2 === true;
  if (options.http3 !== undefined && typeof options.http3 !== "boolean") {
    throw new ConfigError("serveHttp(): http3 must be true or false");
  }
  const http3 = options.http3 === true;
  if (http3 && tls === undefined) {
    throw new ConfigError(
      "serveHttp(): http3 needs tls: HTTP/3 is always encrypted",
    );
  }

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
    ...(http2 ? { http2: true } : {}),
    ...(http3 ? { http3: true } : {}),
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
