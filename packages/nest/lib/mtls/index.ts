/**
 * `@bunnery/nest/mtls`: client certificates on a Nest application. The
 * sources (`forwardedClientCertificate()` behind a proxy, `mtls()` for the
 * adapter's own listener) are @bunnery/common's, from
 * `@bunnery/common/mtls`; this entry adds the handler parameter and the
 * guard.
 *
 * ```ts
 * @Post("orders")
 * @UseGuards(new ClientCertificateGuard({ uris: ["spiffe://example.test/billing-api"] }))
 * create(@ClientCertificate() certificate: ClientCertificate) {}
 * ```
 */
export { ClientCertificate } from "./mtls.decorator";
export { ClientCertificateGuard } from "./mtls.guard";
export type { ClientCertificateGuardOptions } from "./mtls.interface";
