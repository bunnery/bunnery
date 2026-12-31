import type { VerifiedPartner } from "@bunnery/security/partners";
import { Partner, PartnerGuard } from "@bunnery/nest/security";
import { Controller, Get, UseGuards } from "@nestjs/common";

/** The partner API: every call is checked before the handler runs. */
@Controller("partner")
@UseGuards(PartnerGuard)
export class OrdersController {
  @Get("orders")
  orders(@Partner() partner: VerifiedPartner) {
    return {
      for: partner.client.id,
      signedWith: partner.keyId ?? null,
      orders: [],
    };
  }
}
