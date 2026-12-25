/**
 * The client certificate a call came with, as the certificate rows read it.
 *
 * A stand-in for @bunnery/common's `./mtls` (`clientCertificate(req)` and
 * `certificateBound()`), which is being built: until it lands nothing sets
 * a certificate, so every request has none. When it lands, this module
 * re-exports those two and the stand-in goes, with no change to the rows
 * that call it. Not exported from the entry.
 */
import type { BunRequest } from "@bunnery/common";

/** The part of `./mtls`' `ClientCertificate` the checks read. */
export interface CallCertificate {
  /** The SHA-256 of the certificate's DER, base64url, unpadded; `undefined` when the verifier cannot say which certificate it was. */
  readonly thumbprint: string | undefined;
}

/** Each request's certificate, as a source set it. */
const SLOTS = new WeakMap<object, CallCertificate>();

/**
 * Sets the certificate a verified source decided for `req`. Only tests call
 * it until `./mtls` lands, standing in for its sources.
 *
 * @internal
 */
export function setCallCertificate(
  req: object,
  certificate: CallCertificate,
): void {
  SLOTS.set(req, certificate);
}

/** The client certificate the app may believe for `req`, or `undefined`. */
export function clientCertificate(
  req: BunRequest,
): CallCertificate | undefined {
  return SLOTS.get(req);
}

/**
 * Whether a token bound by `cnf` may be used with `certificate`:
 * `cnf["x5t#S256"]` equals its thumbprint (RFC 8705 §3). `false` when either
 * is missing.
 */
export function certificateBound(
  cnf: { readonly "x5t#S256"?: string } | undefined,
  certificate: CallCertificate | undefined,
): boolean {
  const bound = cnf?.["x5t#S256"];
  const thumbprint = certificate?.thumbprint;
  if (typeof bound !== "string" || thumbprint === undefined) return false;
  return (
    (bound.endsWith("=") ? bound.replace(/=+$/, "") : bound) === thumbprint
  );
}
