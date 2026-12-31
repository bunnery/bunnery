/**
 * Direct mTLS with identity: a `node:https` front that verifies the client
 * certificate and hands each request to the router's socket-free `fetch()`
 * with the certificate attached. `Bun.serve` verifies client certificates
 * but does not say which one it was; `node:https` in Bun does.
 */
import { readError } from "@bunnery/contract/lib/readError";
import { X509Certificate } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:https";
import type { Server } from "node:https";
import type { Socket } from "node:net";
import { Readable } from "node:stream";
import { TLSSocket } from "node:tls";
import type { PeerCertificate } from "node:tls";
import { ConfigError } from "../errors";
import type { FetchInit } from "../BunRouter";
import { noopLogger, resolveLogger } from "../logging";
import type { LoggerLike } from "../logging";
import { checkMtlsTls, crlList, pemText, mtls } from "./tls";
import type { MtlsOptions } from "./tls";

/** What `serveMtls()` hands requests to: a `BunRouter` or either adapter. */
export interface FetchTarget {
  /** The socket-free `fetch()` of a router or adapter. */
  fetch: (input: Request, init?: FetchInit) => Promise<Response>;
}

/** Options of {@link serveMtls}. */
export interface ServeMtlsOptions {
  /** The port to listen on; `0` for one the OS picks. */
  readonly port: number;
  /** The address to bind. Default `"127.0.0.1"`. */
  readonly hostname?: string;
  /** The server certificate and key, and the client CA (and CRL), checked as `mtls()` checks them. */
  readonly tls: Omit<MtlsOptions, "logger">;
  /**
   * `"require"` (the default): a client without a valid certificate is
   * refused at the handshake. `"request"`: a certificate is asked for, and a
   * client without one (or with one that does not verify) reaches the
   * routes, where `clientCertificate(req)` is `undefined`, so each route
   * decides.
   */
  readonly mode?: "require" | "request";
  /** Where errors of the front go. Any `LoggerLike`; default the console. */
  readonly logger?: LoggerLike;
}

/** The running front, from {@link serveMtls}. */
export interface MtlsFront {
  /** The `node:https` server. */
  readonly server: Server;
  /** The port it listens on. */
  readonly port: number;
  /** Its origin, `https://<hostname>:<port>`. */
  readonly url: URL;
  /**
   * Replaces the server certificate, the client CA and the CRL in place
   * (`setSecureContext`): new connections use them, open ones keep theirs.
   * Checked as `mtls()` checks its options.
   */
  reload: (tls: Omit<MtlsOptions, "logger">) => void;
  /** Stops listening and closes every connection. */
  close: () => Promise<void>;
}

/** The port of `address`, as `server.address()` answers once listening. */
function boundPort(address: ReturnType<Server["address"]>): number {
  return typeof address === "object" && address !== null ? address.port : 0;
}

/** The first Bun whose `node:https` reports the peer certificate's contents. */
const FRONT_MIN_BUN = [1, 5, 0] as const;

/** Whether `version` (`x.y.z…`) is at least {@link FRONT_MIN_BUN}. */
export function frontSupported(version: string): boolean {
  const parts = version.split(/[.+-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    const have = parts[i] ?? 0;
    if (have !== FRONT_MIN_BUN[i]) return have > FRONT_MIN_BUN[i];
  }
  return true;
}

/** The secure-context options `node:https` takes, from {@link ServeMtlsOptions.tls}. */
function contextOptions(tls: Omit<MtlsOptions, "logger">): {
  cert: string;
  key: string;
  ca: string;
  crl?: string[];
  passphrase?: string;
} {
  const checked = mtls({ ...tls, logger: noopLogger });
  checkMtlsTls(checked);
  const cert = pemText(checked.cert);
  const key = pemText(checked.key);
  const ca = pemText(checked.ca);
  const crl = checked.crl === undefined ? undefined : pemText(checked.crl);
  if (
    cert === undefined ||
    key === undefined ||
    ca === undefined ||
    (checked.crl !== undefined && crl === undefined)
  ) {
    throw new ConfigError(
      "serveMtls(): could not read cert, key, clientCa or crl",
    );
  }
  return {
    cert,
    key,
    ca,
    ...(crl === undefined ? {} : { crl: crlList(crl) }),
    ...(tls.passphrase === undefined ? {} : { passphrase: tls.passphrase }),
  };
}

/** The request headers of `message`, as a `Headers`. */
function headersOf(message: IncomingMessage): Headers {
  const headers = new Headers();
  const raw = message.rawHeaders;
  for (let i = 0; i < raw.length; i += 2) {
    headers.append(raw[i], raw[i + 1]);
  }
  return headers;
}

/** Writes `response` to `res`, streaming its body. */
async function writeResponse(
  response: Response,
  res: ServerResponse,
  head: boolean,
): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(response.status, response.statusText || undefined, headers);
  if (head || response.body === null) {
    res.end();
    return;
  }
  for await (const chunk of response.body) {
    if (!res.write(chunk)) {
      await new Promise<void>((resolve) => res.once("drain", resolve));
    }
  }
  res.end();
}

/**
 * Serves `target` (a `BunRouter` or an adapter) over a `node:https` front
 * that requires and verifies client certificates, so each handler can read
 * **which** certificate it was:
 *
 * ```ts
 * const front = await serveMtls(adapter, {
 *   port: 8443,
 *   tls: { cert, key, clientCa, crl },
 * });
 * // a handler: clientCertificate(req) → { source: "front", thumbprint, certificate, uris, … }
 * ```
 *
 * Each request is handed to `target.fetch()` with the peer's address
 * (`remoteAddress`) and the verified certificate (`clientCertificate`).
 *
 * Limits: no WebSockets (an upgrade is answered `501`), no HTTP/2, and each
 * body crosses from `node:http` to a `Request` and back, streamed. `reload()`
 * swaps the certificate, the client CA and the CRL in place, which
 * `Bun.serve` cannot.
 *
 * @throws ConfigError for what `mtls()` refuses, or on a Bun whose
 *   `node:https` does not report the peer certificate (before 1.5.0).
 */
export async function serveMtls(
  target: FetchTarget,
  options: ServeMtlsOptions,
): Promise<MtlsFront> {
  if (!frontSupported(Bun.version)) {
    throw new ConfigError(
      `serveMtls(): Bun ${Bun.version}'s node:https does not report the client certificate's contents; it needs Bun ${FRONT_MIN_BUN.join(".")} or later`,
    );
  }
  if (typeof target?.fetch !== "function") {
    throw new ConfigError(
      "serveMtls(): the target must have a fetch(request, init) method (a BunRouter or an adapter)",
    );
  }
  const mode = options.mode ?? "require";
  if (mode !== "require" && mode !== "request") {
    throw new ConfigError(
      `serveMtls(): mode must be "require" or "request", got ${JSON.stringify(mode)}`,
    );
  }
  const logger = resolveLogger(options.logger);
  // Warnings once, through the app's logger.
  mtls({ ...options.tls, logger });
  const hostname = options.hostname ?? "127.0.0.1";
  /** The bound port, once listening; the fallback `Host` of a request without one. */
  let port = 0;
  const server = createServer(
    {
      ...contextOptions(options.tls),
      requestCert: true,
      rejectUnauthorized: mode === "require",
    },
    (message: IncomingMessage, res: ServerResponse) => {
      const socket = message.socket;
      let certificate: X509Certificate | undefined;
      if (socket instanceof TLSSocket && socket.authorized) {
        // An empty object, or null, when the client sent none.
        const peer: Partial<PeerCertificate> | null =
          socket.getPeerCertificate(false);
        if (peer?.raw !== undefined && peer.raw.length > 0) {
          certificate = new X509Certificate(peer.raw);
        }
      }
      const method = message.method ?? "GET";
      const host = message.headers.host ?? `${hostname}:${port}`;
      const body: ReadableStream<Uint8Array> | undefined =
        method === "GET" || method === "HEAD"
          ? undefined
          : Readable.toWeb(message);
      const request = new Request(`https://${host}${message.url ?? "/"}`, {
        method,
        headers: headersOf(message),
        ...(body === undefined ? {} : { body, duplex: "half" }),
      });
      const remoteAddress = socket.remoteAddress;
      target
        .fetch(request, {
          ...(remoteAddress === undefined ? {} : { remoteAddress }),
          ...(certificate === undefined
            ? {}
            : { clientCertificate: certificate }),
        })
        .then((response) => writeResponse(response, res, method === "HEAD"))
        .catch((error: unknown) => {
          logger.error("serveMtls(): the request failed", {
            error: readError(error),
          });
          if (!res.headersSent) {
            res.writeHead(500, { "content-type": "text/plain" });
            res.end("Internal Server Error");
          } else {
            res.destroy();
          }
        });
    },
  );
  server.on("upgrade", (_message: IncomingMessage, socket: Socket) => {
    socket.end(
      "HTTP/1.1 501 Not Implemented\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\nserveMtls() does not serve WebSocket upgrades\n",
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, hostname, () => {
      server.off("error", reject);
      resolve();
    });
  });
  port = boundPort(server.address());
  const url = new URL(
    `https://${hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`,
  );
  return {
    server,
    port,
    url,
    reload(tls) {
      mtls({ ...tls, logger });
      server.setSecureContext(contextOptions(tls));
    },
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
