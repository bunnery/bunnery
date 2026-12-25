/** The partner's signed webhooks, behind `SignatureGuard`. */
import type { Accepted, PaymentEvent } from "./webhooks.dto";
import type { BunRequest } from "@bunnery/common";
import { Validate, ValidBody } from "@bunnery/nest";
import { parseSignatureInput } from "@bunnery/signatures";
import { Controller, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { AcceptedDto, PaymentEventDto, RefusedDto } from "./webhooks.dto";
import { SignatureGuard } from "./webhooks.guard";

@Controller("webhooks")
@UseGuards(SignatureGuard)
export class WebhooksController {
  /** A settled payment, accepted once per signature. */
  @Post("payments")
  @HttpCode(200)
  @Validate({
    body: PaymentEventDto,
    responses: { 200: AcceptedDto, 401: RefusedDto, 503: RefusedDto },
  })
  payment(@ValidBody() body: PaymentEvent, @Req() req: BunRequest): Accepted {
    // The guard has verified the one signature; its keyid names the partner.
    const [signature] =
      parseSignatureInput(req.get("signature-input") ?? "")?.values() ?? [];
    return {
      accepted: true,
      from: signature?.params.keyid ?? "",
      amount: body.amount,
    };
  }
}
