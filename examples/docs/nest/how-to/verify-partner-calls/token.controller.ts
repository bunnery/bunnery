import type { BunRequest, BunResponse } from "@bunnery/nest";
import type { PartnerVerification } from "@bunnery/security/partners";
import { InjectPartners } from "@bunnery/nest/security";
import { Controller, HttpCode, Post, Req, Res } from "@nestjs/common";
import { TOKENS } from "./partners.service";

/** The token endpoint: a partner trades its id and secret for a token. */
@Controller("oauth")
export class TokenController {
  constructor(
    @InjectPartners() private readonly partners: PartnerVerification,
  ) {}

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
    TOKENS.set(token, { clientId: outcome.client.id, issuedAt: Date.now() });
    res.json({
      access_token: token,
      token_type: outcome.tokenType,
      expires_in: 600,
    });
  }
}
