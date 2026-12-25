/**
 * The parameter decorator of `@bunnery/nest/mtls`: the request's client
 * certificate as a handler parameter.
 */
import type { BunRequest } from "@bunnery/common";
import type { ExecutionContext } from "@nestjs/common";
import type { ClientCertificate as BelievedCertificate } from "@bunnery/common/mtls";
import { clientCertificate } from "@bunnery/common/mtls";
import { createParamDecorator } from "@nestjs/common";

/**
 * A client certificate the app may believe, as `clientCertificate(req)` of
 * `@bunnery/common/mtls` reports it: who verified it (`source`), its
 * `thumbprint`, the parsed `certificate`, its `uris`, `dnsNames` and
 * `subject`. The type of a `@ClientCertificate()` parameter, with
 * `undefined` for a request without one. Declared here, beside the
 * decorator, so that one import names both.
 */
export type ClientCertificate = BelievedCertificate;

/** What the decorator reads: the HTTP request's certificate, or none. */
function readCertificate(
  _data: unknown,
  context: ExecutionContext,
): BelievedCertificate | undefined {
  if (context.getType<string>() !== "http") return undefined;
  return clientCertificate(context.switchToHttp().getRequest<BunRequest>());
}

/**
 * The request's client certificate as a handler parameter: what
 * `clientCertificate(req)` of `@bunnery/common/mtls` reports, a
 * `ClientCertificate` or `undefined`. It is never an unverified value: a
 * certificate is reported only when a trusted proxy's header
 * (`forwardedClientCertificate()`), a listener that verified the handshake
 * (`mtls()` in the adapter's `server.tls`), or an in-process caller vouched
 * for it. On a context other than HTTP it is `undefined`.
 *
 * ```ts
 * @Post("orders")
 * @UseGuards(new ClientCertificateGuard({ uris: ["spiffe://example.test/billing-api"] }))
 * create(@ClientCertificate() certificate: ClientCertificate) {
 *   return { from: certificate.uris[0] };
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-redeclare -- merged with the type above on purpose, so one import names the decorator and its parameter's type
export const ClientCertificate: () => ParameterDecorator =
  createParamDecorator(readCertificate);
