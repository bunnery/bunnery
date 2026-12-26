import type { ExecutionContext } from "@nestjs/common";
import { Throttle } from "@bunnery/nest";
import {
  BadRequestException,
  Controller,
  Get,
  ParseIntPipe,
  Query,
} from "@nestjs/common";
import { planOf } from "./accounts.service";

/** Three reports a minute on the pro plan, one on free. */
const perPlan = (context: ExecutionContext) =>
  planOf(context) === "pro" ? 3 : 1;

@Controller("reports")
export class ReportsController {
  /** Only reports that worked count toward the limit. */
  @Throttle({
    default: { limit: perPlan, ttl: "1m", skipFailedRequests: true },
  })
  @Get()
  report(@Query("month", ParseIntPipe) month: number) {
    if (month < 1 || month > 12) {
      throw new BadRequestException("month is 1 to 12");
    }
    return { month };
  }
}
