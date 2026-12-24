/**
 * RFC 8705 certificate-bound tokens: a token issued over mTLS carries the
 * certificate's thumbprint in `cnf["x5t#S256"]`, and is good only with that
 * certificate.
 */
import type { ClientCertificate } from "./certificate";

/** A token's confirmation claim (`cnf`), as RFC 7800 and RFC 8705 define it. */
export interface CertificateConfirmation {
  /** The SHA-256 thumbprint of the certificate the token is bound to, base64url. */
  readonly "x5t#S256"?: string;
}

/**
 * Whether a token whose confirmation claim is `cnf` may be used with
 * `certificate`: `cnf["x5t#S256"]` equals the certificate's thumbprint
 * (RFC 8705, section 3). `false` when either is missing, and for a request
 * verified by a `Bun.serve` listener, which has no thumbprint. On `false`,
 * answer `401`.
 *
 * ```ts
 * if (!certificateBound(claims.cnf, clientCertificate(req))) return res.status(401).end();
 * ```
 */
export function certificateBound(
  cnf: CertificateConfirmation | null | undefined,
  certificate: ClientCertificate | undefined,
): boolean {
  if (cnf === null || typeof cnf !== "object") return false;
  const bound = cnf["x5t#S256"];
  const thumbprint = certificate?.thumbprint;
  if (typeof bound !== "string" || thumbprint === undefined) return false;
  // base64url without padding is the JOSE form; tolerate a padded value.
  return (
    (bound.endsWith("=") ? bound.replace(/=+$/, "") : bound) === thumbprint
  );
}
