import { ClientCertificate, ClientCertificateGuard } from "@bunnery/nest/mtls";
import { Controller, Post, UseGuards } from "@nestjs/common";

// The SHA-256 thumbprint of the one partner certificate these routes accept.
const PARTNER = "CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds";

@Controller("orders")
@UseGuards(new ClientCertificateGuard({ thumbprints: [PARTNER] }))
export class OrdersController {
  @Post()
  create(@ClientCertificate() certificate: ClientCertificate) {
    return `Order accepted from ${certificate.thumbprint}`;
  }
}
