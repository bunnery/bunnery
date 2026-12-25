/**
 * The partner API: every route behind `PartnerGuard`, the verified partner
 * read with `@Partner()`, and payments requiring `idempotency-key` in the
 * signature (`@PartnerRoute()`).
 */
import type { VerifiedPartner } from "@bunnery/security/partners";
import { Partner, PartnerGuard, PartnerRoute } from "@bunnery/nest/security";
import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";

@Controller("partner")
@UseGuards(PartnerGuard)
export class OrdersController {
  /** `GET /partner/orders`: who called, and with which key. */
  @Get("orders")
  list(@Partner() partner: VerifiedPartner): {
    client: string;
    keyId: string | null;
  } {
    return { client: partner.client.id, keyId: partner.keyId ?? null };
  }

  /** `POST /partner/payments`: only with `idempotency-key` signed. */
  @Post("payments")
  @PartnerRoute({ components: ["idempotency-key"] })
  pay(
    @Partner() partner: VerifiedPartner,
    @Body() body: unknown,
  ): { client: string; body: unknown } {
    return { client: partner.client.id, body };
  }
}
