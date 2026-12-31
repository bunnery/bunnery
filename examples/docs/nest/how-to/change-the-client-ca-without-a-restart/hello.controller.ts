import { ClientCertificate, ClientCertificateGuard } from "@bunnery/nest/mtls";
import { Controller, Get, UseGuards } from "@nestjs/common";

@Controller("hello")
export class HelloController {
  @Get()
  @UseGuards(ClientCertificateGuard)
  hello(@ClientCertificate() certificate: ClientCertificate) {
    // "listener": the listener checked the certificate against the client CA.
    return { checkedBy: certificate.source };
  }
}
