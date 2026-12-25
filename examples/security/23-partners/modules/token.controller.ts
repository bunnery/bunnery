/**
 * The token endpoint, the app's own: `@InjectPartners()` gives the
 * module's verification, whose `authenticateClient()` answers the client
 * or why it was refused.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { PartnerVerification } from "@bunnery/security/partners";
import { InjectPartners } from "@bunnery/nest/security";
import { Controller, HttpCode, Post, Req, Res } from "@nestjs/common";
import { TOKENS } from "./partners.service";

@Controller("oauth")
export class TokenController {
  /** @param partners The verification `SecurityModule` was given. */
  constructor(
    @InjectPartners() private readonly partners: PartnerVerification,
  ) {}

  /** `POST /oauth/token`: a token for an authenticated client. */
  @Post("token")
  @HttpCode(200)
  async token(@Req() req: BunRequest, @Res() res: BunResponse): Promise<void> {
    const outcome = await this.partners.authenticateClient(req);
    res.set("cache-control", "no-store");
    if (!outcome.ok) {
      res
        .status(outcome.status)
        .json({ error: outcome.error, error_description: outcome.description });
      return;
    }
    const token = crypto.randomUUID();
    TOKENS.set(token, {
      clientId: outcome.client.id,
      confirmation: outcome.confirmation,
      issuedAt: Date.now(),
    });
    res.json({
      access_token: token,
      token_type: outcome.tokenType,
      expires_in: 600,
    });
  }
}
