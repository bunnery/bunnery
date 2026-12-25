/** A gateway message behind the guard: there is no HTTP request to read a certificate from. */
import { ClientCertificateGuard } from "@bunnery/nest/mtls";
import { UseGuards } from "@nestjs/common";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";

@WebSocketGateway({ path: "/partner-events" })
export class PartnerEventsGateway {
  /** How many times the guarded handler ran. */
  ran = 0;

  @SubscribeMessage("order")
  @UseGuards(ClientCertificateGuard)
  order(): string {
    this.ran++;
    return "accepted";
  }
}
