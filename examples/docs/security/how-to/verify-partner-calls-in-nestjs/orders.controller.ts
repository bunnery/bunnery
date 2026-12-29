import type { VerifiedPartner } from "@bunnery/security/partners";
import { Partner, PartnerGuard } from "@bunnery/nest/security";
import { Controller, Get, UseGuards } from "@nestjs/common";

@Controller("partner")
@UseGuards(PartnerGuard)
export class OrdersController {
  @Get("orders")
  list(@Partner() partner: VerifiedPartner) {
    return { client: partner.client.id, keyId: partner.keyId };
  }
}
