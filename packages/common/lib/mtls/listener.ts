/**
 * Which `Bun.serve` servers verify their clients' certificates at the
 * handshake. The adapters record theirs at `listen()`, so
 * `clientCertificate(req)` can say that a request arrived over such a
 * listener. Kept free of imports: both adapters load it, and an app that
 * never uses client certificates pays one `WeakSet`.
 *
 * @internal
 */

/** The servers whose `tls` asks for, and enforces, a client certificate. */
const VERIFYING = new WeakSet<object>();

/** The parts of a `tls` option that decide whether clients are verified. */
interface ClientVerifyingTls {
  /** Bun's `requestCert`. */
  readonly requestCert?: unknown;
  /** Bun's `rejectUnauthorized`; Bun's default with `requestCert` is to reject. */
  readonly rejectUnauthorized?: unknown;
  /** The CA client certificates must chain to. */
  readonly ca?: unknown;
}

/**
 * Whether a `Bun.serve` `tls` option verifies every client's certificate:
 * `requestCert: true`, `rejectUnauthorized` not `false`, and a `ca` of its
 * own. An array of per-`serverName` entries never counts: Bun skips a
 * per-name `requestCert` when the client sends no SNI.
 */
export function tlsVerifiesClients(tls: unknown): boolean {
  if (typeof tls !== "object" || tls === null || Array.isArray(tls)) {
    return false;
  }
  const options = tls as ClientVerifyingTls;
  return (
    options.requestCert === true &&
    options.rejectUnauthorized !== false &&
    options.ca !== undefined &&
    options.ca !== null
  );
}

/** Records `server` as one whose handshake verified each client's certificate. */
export function markVerifyingServer(server: object, tls: unknown): void {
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
