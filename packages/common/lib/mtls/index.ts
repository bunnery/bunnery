/**
 * `@bunnery/common/mtls`: client certificates in, client certificates out.
 *
 * - **The boundary**: `clientCertificate(req)`, a verified certificate or
 *   `undefined`, whichever source fed it.
 * - **Sources**: `forwardedClientCertificate()` (a trusted proxy's header),
 *   `mtls()` (a `Bun.serve` listener that verifies the handshake),
 *   `serveMtls()` (a `node:https` front that also says which certificate).
 * - **Authorising**: `requireClientCertificate()`, and `certificateBound()`
 *   for RFC 8705 certificate-bound tokens.
 * - **Thumbprints**: `normalizeThumbprint()`, `thumbprintOf()`.
 * - **Outbound**: `withRoots()`, a private CA added to the public roots.
 * - **Operations**: `checkMtlsTls()`, `certificateExpiry()`, `rotateListener()`.
 *
 * Test certificates: `@bunnery/common/mtls/testing`; on the command line,
 * `bunnery-tls`.
 */
export {
  type ClientCertificate,
  type ClientCertificateSource,
  clientCertificate,
} from "./certificate";
export {
  type ForwardedCertificateHeader,
  type ForwardedCertificatePreset,
  type ForwardedClientCertificateOptions,
  forwardedClientCertificate,
} from "./forwarded";
export {
  type RequireClientCertificateOptions,
  type ThumbprintList,
  requireClientCertificate,
} from "./require";
export { type ClientCertificateProblemCode } from "./problem";
export { type CertificateConfirmation, certificateBound } from "./bound";
export { normalizeThumbprint, thumbprintOf } from "./thumbprint";
export { withRoots } from "./roots";
export {
  type CertificateExpiry,
  type MtlsOptions,
  type MtlsTls,
  type PemInput,
  certificateExpiry,
  checkMtlsTls,
  mtls,
} from "./tls";
export {
  type FetchTarget,
  type MtlsFront,
  type ServeMtlsOptions,
  serveMtls,
} from "./front";
export { type RotatableAdapter, rotateListener } from "./rotate";
