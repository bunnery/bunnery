import { BunIdempotencyInterceptor, Idempotent } from "@bunnery/nest/cache";
import { Body, Controller, Post, UseInterceptors } from "@nestjs/common";
import { accountOf } from "./accounts.service";
import { PaymentDto } from "./payments.dto";
import { PaymentsService } from "./payments.service";

@Controller("payments")
@UseInterceptors(BunIdempotencyInterceptor)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @Idempotent({ scope: accountOf, required: true })
  pay(@Body() body: PaymentDto) {
    return this.payments.charge(body.amount);
  }
}
