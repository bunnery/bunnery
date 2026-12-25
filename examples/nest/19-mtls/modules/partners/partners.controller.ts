/** Partner routes, each guarded by its client certificate in another way. */
import { ClientCertificate, ClientCertificateGuard } from "@bunnery/nest/mtls";
import { Controller, Get, Post, UseGuards } from "@nestjs/common";
import { BILLING_URI, REPORTS_NAME } from "./partners.constants";
import { RegistryGuard } from "./partners.guard";

@Controller("partner")
export class PartnersController {
  /** Only the billing partner, by its SPIFFE ID. */
  @Post("orders")
  @UseGuards(new ClientCertificateGuard({ uris: [BILLING_URI] }))
  order(@ClientCertificate() certificate: ClientCertificate) {
    return { from: certificate.uris[0] };
  }

  /** A test of the app's own: the reports partner, by its subject. */
  @Get("reports")
  @UseGuards(
    new ClientCertificateGuard({
      match: (certificate) =>
        certificate.subject?.split("\n").includes(`CN=${REPORTS_NAME}`) ===
        true,
    }),
  )
  reports(@ClientCertificate() certificate: ClientCertificate) {
    return { subject: certificate.subject };
  }

  /** Whoever the registry lists now. */
  @Get("registered")
  @UseGuards(RegistryGuard)
  registered(@ClientCertificate() certificate: ClientCertificate) {
    return { thumbprint: certificate.thumbprint };
  }

  /** Any believed certificate. */
  @Get("any")
  @UseGuards(ClientCertificateGuard)
  any(@ClientCertificate() certificate: ClientCertificate) {
    return { source: certificate.source };
  }

  /** What the app believes about the caller, unguarded. */
  @Get("whoami")
  whoami(@ClientCertificate() certificate: ClientCertificate | undefined) {
    return {
      believed:
        certificate === undefined
          ? null
          : {
              source: certificate.source,
              thumbprint: certificate.thumbprint ?? null,
            },
    };
  }
}
