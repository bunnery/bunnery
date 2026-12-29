import type { PaymentEventDto } from "./webhooks.dto";
import { Validate, ValidBody } from "@bunnery/nest";
import { Controller, HttpCode, Post, UseGuards } from "@nestjs/common";
import { SignatureGuard } from "./signature.guard";
import { paymentEvent } from "./webhooks.dto";

@Controller("webhooks")
@UseGuards(SignatureGuard)
export class WebhooksController {
  @Post("payments")
  @HttpCode(200)
  @Validate({ body: paymentEvent })
  payment(@ValidBody() event: PaymentEventDto) {
    return { accepted: true, amount: event.amount };
  }
}
