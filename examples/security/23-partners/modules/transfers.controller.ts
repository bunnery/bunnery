/**
 * `@PartnerRoute()` on a controller: every handler here requires
 * `idempotency-key` in the signature, except `search`, whose own
 * `@PartnerRoute()` wins and requires `@query` instead.
 */
import type { VerifiedPartner } from "@bunnery/security/partners";
import { Partner, PartnerGuard, PartnerRoute } from "@bunnery/nest/security";
import { Controller, Get, Post, UseGuards } from "@nestjs/common";

@Controller("partner/transfers")
@UseGuards(PartnerGuard)
@PartnerRoute({ components: ["idempotency-key"] })
export class TransfersController {
  /** `POST /partner/transfers`: the controller's components. */
  @Post()
  create(@Partner() partner: VerifiedPartner): { client: string } {
    return { client: partner.client.id };
  }

  /** `GET /partner/transfers/search`: its own components, not the controller's. */
  @Get("search")
  @PartnerRoute({ components: ["@query"] })
  search(@Partner() partner: VerifiedPartner): { client: string } {
    return { client: partner.client.id };
  }
}
