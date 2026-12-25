/** Payments made safe to retry with `@Idempotent()`; the interceptor is global (see `AppModule`). */
import type { Payment, Receipt, Run } from "./payments.dto";
import { Validate, ValidBody } from "@bunnery/nest";
import { Idempotent } from "@bunnery/nest/cache";
import {
  BadRequestException,
  Controller,
  HttpException,
  Post,
  UseGuards,
} from "@nestjs/common";
import { PaymentDto, ReceiptDto, RunDto } from "./payments.dto";
import { UserGuard } from "./payments.guard";
import { byUser, PaymentsService } from "./payments.service";

@Controller("payments")
@UseGuards(UserGuard)
export class PaymentsController {
  constructor(
    /** Counts the runs. */
    private readonly payments: PaymentsService,
  ) {}

  /** A payment: a retry with the same key gets the first receipt back. */
  @Post()
  @Idempotent({ scope: byUser })
  @Validate({ body: PaymentDto, responses: { 201: ReceiptDto } })
  pay(@ValidBody() body: Payment): Receipt {
    return { run: this.payments.run("pay"), amount: body.amount };
  }

  /** The same, refusing a request without a key. */
  @Post("strict")
  @Idempotent({ scope: byUser, required: true })
  @Validate({ responses: { 201: RunDto } })
  strict(): Run {
    return { run: this.payments.run("strict") };
  }

  /** Refused by the handler: a 4xx, kept and replayed like a success. */
  @Post("refused")
  @Idempotent({ scope: byUser })
  refused(): never {
    this.payments.run("refused");
    throw new BadRequestException("this card is not accepted");
  }

  /** A provider down: a 5xx, released so a retry runs again. */
  @Post("failing")
  @Idempotent({ scope: byUser })
  failing(): never {
    this.payments.run("failing");
    throw new HttpException("the provider is down", 503);
  }

  /** Still running when its duplicate arrives. */
  @Post("slow")
  @Idempotent({ scope: byUser })
  async slow(): Promise<Run> {
    return { run: await this.payments.slow() };
  }

  /** One key space for every caller, in the cache named "keys". */
  @Post("global")
  @Idempotent({ scope: "global", cache: "keys" })
  global(): Run {
    return { run: this.payments.run("global") };
  }

  /** Not marked: the global interceptor lets it through, so it runs every time. */
  @Post("plain")
  plain(): Run {
    return { run: this.payments.run("plain") };
  }
}
