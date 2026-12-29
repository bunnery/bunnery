import { ClientCertificate, ClientCertificateGuard } from "@bunnery/nest/mtls";
import { Controller, Get, Post, UseGuards } from "@nestjs/common";
import { RegistryGuard } from "./registry.guard";

const BILLING = "spiffe://example.test/ns/prod/sa/billing-api";

@Controller()
export class PartnersController {
  /** Only the billing service, by its SPIFFE ID. */
  @Post("orders")
  @UseGuards(new ClientCertificateGuard({ uris: [BILLING] }))
  order(@ClientCertificate() certificate: ClientCertificate) {
    return { from: certificate.uris[0] };
  }

  /** A test of your own: any service of the production namespace. */
  @Get("reports")
  @UseGuards(
    new ClientCertificateGuard({
      match: (certificate) =>
        certificate.uris.some((uri) =>
          uri.startsWith("spiffe://example.test/ns/prod/"),
        ),
    }),
  )
  reports(@ClientCertificate() certificate: ClientCertificate) {
    return { for: certificate.uris[0] };
  }

  /** Whoever the registry lists now. */
  @Get("invoices")
  @UseGuards(RegistryGuard)
  invoices(@ClientCertificate() certificate: ClientCertificate) {
    return { for: certificate.uris[0] };
  }
}
