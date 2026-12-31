import { ClientCertificateGuard } from "@bunnery/nest/mtls";
import { Injectable } from "@nestjs/common";
import { PartnersService } from "./partners.service";

/** Lets through the certificates the registry lists when the request comes. */
@Injectable()
export class RegistryGuard extends ClientCertificateGuard {
  constructor(partners: PartnersService) {
    super({ thumbprints: () => partners.invoiceReaders() });
  }
}
