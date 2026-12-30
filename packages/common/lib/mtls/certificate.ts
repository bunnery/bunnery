/**
 * The one boundary every mode shares: a client certificate the app may
 * believe, or nothing. `clientCertificate(req)` reads it; the sources that
 * feed it are a trusted proxy's header (`forwardedClientCertificate()`), a
 * listener that verified the handshake (`mtls()` on the adapter's `server`
 * option), and the `node:https` front (`serveMtls()`).
 */
import { X509Certificate } from "node:crypto";
import { parseJson } from "@bunnery/contract/lib/json";
import type { BunRequest } from "../BunRequest";
import { SOCKET_FREE } from "../utils/general";
import { isVerifyingServer } from "./listener";
import { thumbprintOf } from "./thumbprint";

/** Who verified a {@link ClientCertificate}. */
export type ClientCertificateSource = "listener" | "front" | "proxy";

/**
 * A client certificate the app may believe: verified by this process, or by
 * a proxy the app trusts. Every member is present on every object, and
 * `undefined` (or empty) when it is not known.
 */
export interface ClientCertificate {
  /**
   * Who verified it: `"listener"` (the `Bun.serve` handshake, which cannot
   * say which certificate it was), `"front"` (`serveMtls()`), or `"proxy"`
   * (a trusted proxy's header).
   */
  readonly source: ClientCertificateSource;
  /**
   * The SHA-256 of the certificate's DER, base64url, unpadded (43
   * characters), as RFC 8705's `x5t#S256`. `undefined` when the listener
   * verified it, since `Bun.serve` cannot say which certificate it was.
   */
  readonly thumbprint: string | undefined;
  /**
   * The parsed leaf certificate, when it is known: from the front, or from a
   * proxy that forwards the certificate itself rather than its thumbprint.
   */
  readonly certificate: X509Certificate | undefined;
  /** The certificate's URI subject alternative names (SPIFFE IDs among them); empty when unknown. */
  readonly uris: readonly string[];
  /** The certificate's DNS subject alternative names; empty when unknown. */
  readonly dnsNames: readonly string[];
  /** The certificate's subject, as `X509Certificate.subject` prints it (`CN=billing-api\nO=Example`); `undefined` when unknown. */
  readonly subject: string | undefined;
}

/** What a request's slot holds: a certificate, or a decided "none". */
type Slot = ClientCertificate | typeof NONE;

/** A request a source decided has no certificate. */
const NONE: unique symbol = Symbol("no client certificate");

/** Each request's certificate, as a source set it. */
const SLOTS = new WeakMap<object, Slot>();

/** An empty, frozen list, shared. */
const EMPTY: readonly string[] = Object.freeze([]);

/** The certificate of a request the listener verified: identity unknown. */
const LISTENER: ClientCertificate = Object.freeze({
  source: "listener",
  thumbprint: undefined,
  certificate: undefined,
  uris: EMPTY,
  dnsNames: EMPTY,
  subject: undefined,
});

/**
 * Reads a subject-alternative-name list as `X509Certificate.subjectAltName`
 * prints it (`URI:spiffe://a, DNS:b.internal`): entries separated by `, `, a
 * value JSON-quoted when it holds a separator.
 */
function readAltNames(text: string | undefined): {
  /** The URI entries. */
  uris: readonly string[];
  /** The DNS entries. */
  dnsNames: readonly string[];
} {
  if (text === undefined || text === "")
    return { uris: EMPTY, dnsNames: EMPTY };
  const uris: string[] = [];
  const dnsNames: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const colon = text.indexOf(":", i);
    if (colon === -1) break;
    const kind = text.slice(i, colon);
    let value: string;
    let next: number;
    if (text.charCodeAt(colon + 1) === 34 /* " */) {
      let j = colon + 2;
      while (j < n && text.charCodeAt(j) !== 34) {
        j += text.charCodeAt(j) === 92 /* \ */ ? 2 : 1;
      }
      try {
        const parsed = parseJson(text.slice(colon + 1, j + 1));
        value = typeof parsed === "string" ? parsed : text.slice(colon + 2, j);
      } catch {
        value = text.slice(colon + 2, j);
      }
      next = text.indexOf(", ", j + 1);
    } else {
      next = text.indexOf(", ", colon + 1);
      value = text.slice(colon + 1, next === -1 ? n : next);
    }
    if (kind === "URI") uris.push(value);
    else if (kind === "DNS") dnsNames.push(value);
    if (next === -1) break;
    i = next + 2;
  }
  return {
    uris: uris.length === 0 ? EMPTY : Object.freeze(uris),
    dnsNames: dnsNames.length === 0 ? EMPTY : Object.freeze(dnsNames),
  };
}

/**
 * A {@link ClientCertificate} from a parsed certificate.
 *
 * @internal
 */
export function fromCertificate(
  certificate: X509Certificate,
  source: ClientCertificateSource,
): ClientCertificate {
  const names = readAltNames(certificate.subjectAltName);
  return Object.freeze({
    source,
    thumbprint: thumbprintOf(certificate),
    certificate,
    uris: names.uris,
    dnsNames: names.dnsNames,
    subject: certificate.subject,
  });
}

/**
 * A {@link ClientCertificate} known only by its thumbprint (already in the
 * one form).
 *
 * @internal
 */
export function fromThumbprint(
  thumbprint: string,
  source: ClientCertificateSource,
): ClientCertificate {
  return Object.freeze({
    source,
    thumbprint,
    certificate: undefined,
    uris: EMPTY,
    dnsNames: EMPTY,
    subject: undefined,
  });
}

/**
 * Sets the certificate a source decided for `req`: a certificate, or
 * `undefined` for "this request has none", which a later read reports
 * without asking the listener.
 *
 * @internal
 */
export function setClientCertificate(
  req: object,
  certificate: ClientCertificate | undefined,
): void {
  SLOTS.set(req, certificate ?? NONE);
}

/**
 * The certificate a socket-free `fetch()` recorded on `request`, as
 * `FetchInit.clientCertificate` gave it: `undefined` for a served request,
 * `null` for a socket-free one that named none.
 */
function readFrontCertificate(
  request: Request,
): X509Certificate | Uint8Array | null | undefined {
  if (!(SOCKET_FREE in request)) return undefined;
  const exchange = request[SOCKET_FREE];
  if (
    typeof exchange !== "object" ||
    exchange === null ||
    !("clientCertificate" in exchange)
  ) {
    return null;
  }
  const given = exchange.clientCertificate;
  return given instanceof X509Certificate || given instanceof Uint8Array
    ? given
    : null;
}

/**
 * Whether `req` came with a certificate named by its caller: a socket-free
 * `fetch()` with `clientCertificate`, which is how `serveMtls()` hands one
 * over. Such a certificate was verified at a handshake, so a forwarded
 * header must not replace it.
 * @internal
 */
export function hasFrontCertificate(req: BunRequest): boolean {
  const given = readFrontCertificate(req.request);
  return given !== undefined && given !== null;
}

/**
 * The client certificate the app may believe for `req`, or `undefined`.
 *
 * - Behind a proxy, what `forwardedClientCertificate()` read from a trusted
 *   proxy's header (`source: "proxy"`); from any other peer, nothing.
 * - Over an adapter listening with `mtls()` (a handshake that required and
 *   verified a certificate), `source: "listener"` with no thumbprint:
 *   `Bun.serve` does not say which certificate it was.
 * - Through `serveMtls()`, or a socket-free `fetch()` given
 *   `clientCertificate` in its init, `source: "front"` with the parsed
 *   certificate.
 *
 * A request none of those covers answers `undefined`, never an unverified
 * value. Reading it costs a `WeakMap` lookup.
 */
export function clientCertificate(
  req: BunRequest,
): ClientCertificate | undefined {
  const slot = SLOTS.get(req);
  if (slot !== undefined) return slot === NONE ? undefined : slot;
  const given = readFrontCertificate(req.request);
  if (given !== undefined) {
    // Socket-free: no handshake happened, so only a certificate the caller
    // named counts.
    if (given === null) {
      SLOTS.set(req, NONE);
      return undefined;
    }
    const certificate = fromCertificate(
      given instanceof X509Certificate ? given : new X509Certificate(given),
      "front",
    );
    SLOTS.set(req, certificate);
    return certificate;
  }
  return isVerifyingServer(req.server) ? LISTENER : undefined;
}
