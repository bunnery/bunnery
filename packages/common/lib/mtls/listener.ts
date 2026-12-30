/**
 * Which `Bun.serve` servers verify their clients' certificates at the
 * handshake. The adapters record theirs at `listen()`, so
 * `clientCertificate(req)` can say that a request arrived over such a
 * listener. Kept free of run-time imports: both adapters load it, and an app that
 * never uses client certificates pays one `WeakSet`.
 *
 * @internal
 */
import type { TLSOptions } from "bun";

/** The servers whose `tls` asks for, and enforces, a client certificate. */
const VERIFYING = new WeakSet<object>();

/** A `Bun.serve` `tls` option: one entry, a list per `serverName`, or none. */
type TlsOption = TLSOptions | readonly TLSOptions[] | null | undefined;

/** Whether `tls` is one `tls` entry rather than a per-`serverName` list. */
function isTlsEntry(tls: TlsOption): tls is TLSOptions {
  return typeof tls === "object" && tls !== null && !Array.isArray(tls);
}

/**
 * Whether a `Bun.serve` `tls` option verifies every client's certificate:
 * `requestCert: true`, `rejectUnauthorized` not `false`, and a `ca` of its
 * own. An array of per-`serverName` entries never counts: Bun skips a
 * per-name `requestCert` when the client sends no SNI.
 */
export function tlsVerifiesClients(tls: TlsOption): boolean {
  if (!isTlsEntry(tls)) return false;
  return (
    tls.requestCert === true &&
    tls.rejectUnauthorized !== false &&
    tls.ca !== undefined &&
    tls.ca !== null
  );
}

/** Records `server` as one whose handshake verified each client's certificate. */
export function markVerifyingServer(server: object, tls: TlsOption): void {
  if (tlsVerifiesClients(tls)) VERIFYING.add(server);
  else VERIFYING.delete(server);
}

/** Whether `server` was recorded by {@link markVerifyingServer}. */
export function isVerifyingServer(server: object | undefined): boolean {
  return server !== undefined && VERIFYING.has(server);
}

/**
 * The adapters' method that replaces the running listener with one using
 * new TLS options; `rotateListener()` calls it.
 *
 * @internal
 */
export const REBIND_LISTENER: unique symbol = Symbol("bunnery.rebindListener");
