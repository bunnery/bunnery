/** A guard over the registry: the thumbprints are read on each request, so a rotation needs no restart. */
import { ClientCertificateGuard } from "@bunnery/nest/mtls";
import { Injectable } from "@nestjs/common";
import { PartnersRegistry } from "./partners.service";

@Injectable()
export class RegistryGuard extends ClientCertificateGuard {
  constructor(registry: PartnersRegistry) {
    super({ thumbprints: () => registry.current() });
  }
}
