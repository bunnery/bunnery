/** `@Encrypted()` on a method: this route is encrypted, and its neighbours are as they were. */
import type { Card, CardLength, Payment, Receipt } from "./payments.dto";
import { Validate, ValidBody } from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import { Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import {
  CardDto,
  CardLengthDto,
  PaymentDto,
  PaymentParamsDto,
  ProblemDto,
  ReceiptDto,
} from "./payments.dto";
import { OwnAccountGuard, SignedInGuard } from "./payments.guard";
import { PaymentsService } from "./payments.service";

@Controller("payments")
export class PaymentsController {
  constructor(
    /** The payments. */
    private readonly payments: PaymentsService,
  ) {}

  /** Read from the bottom up: who is there, then open the request, then whose account it is. */
  @Post()
  @UseGuards(OwnAccountGuard) // 3. reads the body
  @Encrypted() // 2. opens the request
  @UseGuards(SignedInGuard) // 1. nothing is opened for a stranger
  @Validate({
    body: PaymentDto,
    responses: { 201: ReceiptDto, 401: ProblemDto, 403: ProblemDto },
  })
  pay(@ValidBody() body: Payment): Receipt {
    return this.payments.pay(body);
  }

  /** A `GET` has no body to encrypt; its answer is encrypted. */
  @Get(":id")
  @Encrypted()
  @Validate({
    params: PaymentParamsDto,
    responses: { 200: ReceiptDto, 404: ProblemDto },
  })
  one(@Param("id") id: string): Receipt {
    return this.payments.find(id);
  }

  /** The same without encryption: the control. */
  @Post("plain")
  @Validate({ body: PaymentDto, responses: { 201: ReceiptDto } })
  plain(@ValidBody() body: Payment): Receipt {
    return this.payments.pay(body);
  }

  /** One encrypted value in a plain body. */
  @Post("card")
  @Validate({ body: CardDto, responses: { 201: CardLengthDto } })
  async card(@ValidBody() body: Card): Promise<CardLength> {
    return { length: (await this.payments.open(body.card)).length };
  }
}
