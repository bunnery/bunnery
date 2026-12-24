/**
 * Outbound trust: a private CA added to the public roots, not in place of
 * them. A bare `tls.ca` on `fetch` replaces the roots, so public sites stop
 * verifying.
 */
import { X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { pemCertificates } from "./thumbprint";

/** The bundled public roots, copied once. */
let roots: readonly string[] | undefined;

/**
 * The public roots (`tls.rootCertificates`) plus `extra`, for `fetch`'s
 * `tls.ca`: a server signed by the private CA verifies, and public servers
 * still do.
 *
 * ```ts
 * const ca = withRoots(await Bun.file("partner-ca.pem").text());
 * await fetch(url, { tls: { ca, cert, key } });
 * ```
 *
 * Each extra PEM is checked to hold at least one certificate that parses;
 * every certificate in it is added. Compute it once, at setup.
 *
 * @throws TypeError for a PEM with no certificate, or one that does not parse.
 */
export function withRoots(extra: string | readonly string[]): string[] {
  roots ??= Object.freeze([...rootCertificates]);
  const out = [...roots];
  for (const pem of typeof extra === "string" ? [extra] : extra) {
    if (typeof pem !== "string") {
      throw new TypeError("withRoots(): each extra CA must be PEM text");
    }
    const certificates = pemCertificates(pem);
    if (certificates.length === 0) {
      throw new TypeError("withRoots(): an extra CA holds no PEM certificate");
    }
    for (const der of certificates) {
      const certificate = new X509Certificate(der);
      out.push(certificate.toString());
    }
  }
  return out;
}
