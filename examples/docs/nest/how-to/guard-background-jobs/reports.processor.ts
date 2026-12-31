import { JobData, Process, Processor } from "@bunnery/nest/jobs";
import { UseGuards } from "@nestjs/common";
import { PausedGuard } from "./paused.guard";

@Processor("reports")
@UseGuards(PausedGuard)
export class ReportsProcessor {
  @Process("monthly")
  monthly(@JobData("customer") customer: string) {
    return `Report for ${customer} is ready`;
  }
}
