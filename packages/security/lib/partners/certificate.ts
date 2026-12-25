/**
 * The client certificate a call came with, as the certificate rows read it:
 * @bunnery/common's `./mtls`, whose sources (the `Bun.serve` handshake,
 * `serveMtls()`, a trusted proxy's header through
 * `forwardedClientCertificate()`) decide it. Not exported from the entry.
 */
export {
  type ClientCertificate as CallCertificate,
  certificateBound,
  clientCertificate,
} from "@bunnery/common/mtls";
