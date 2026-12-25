/**
 * A mistake on purpose: `@Partner()` on a route `PartnerGuard` does not
 * guard. The parameter throws, so the call gets an error answer, never a
 * handler run with no partner.
 */
import type { VerifiedPartner } from "@bunnery/security/partners";
import { Partner } from "@bunnery/nest/security";
import { Controller, Get } from "@nestjs/common";

@Controller("open")
export class OpenController {
  /** `GET /open/whoami`: never runs. */
  @Get("whoami")
  whoami(@Partner() partner: VerifiedPartner): { client: string } {
    return { client: partner.client.id };
  }
}
